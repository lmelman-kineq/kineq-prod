import { createHmac, timingSafeEqual } from 'node:crypto'
import prisma from './prisma'
import { cifradoConfigurado, cifrar, descifrar } from './cifrado'
import { renumerarSesionesPaciente } from './sesionesPack'

// Señas con Mercado Pago (Checkout Pro) sobre la cuenta de cada consultorio,
// conectada por OAuth ("Conectar con Mercado Pago"). Reglas:
// - Un pago nunca se da por bueno por el webhook ni por la URL de regreso:
//   siempre se consulta GET /v1/payments/:id con el token del consultorio y
//   se verifica turno (external_reference), monto y moneda.
// - La seña retiene el horario SENA_MINUTOS; si no se paga, el turno se
//   cancela (VENCIDA) y el horario se libera.
// - Una devolución la maneja el consultorio a mano desde Mercado Pago.

export const SENA_MINUTOS = 15
const API = 'https://api.mercadopago.com'
const TIMEOUT_MS = 10_000
// Renovar el token si vence en menos de esto (duran 180 días).
const RENOVAR_ANTES_MS = 7 * 24 * 60 * 60 * 1000

type Fetch = typeof fetch

export function mpConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = {
    clientId: env.MP_CLIENT_ID?.trim() ?? '',
    clientSecret: env.MP_CLIENT_SECRET?.trim() ?? '',
    redirectUri: env.MP_REDIRECT_URI?.trim() ?? '',
    webhookSecret: env.MP_WEBHOOK_SECRET?.trim() ?? '',
    apiPublicUrl: (env.API_PUBLIC_URL?.trim() ?? '').replace(/\/$/, ''),
    // Con varios dominios (separados por coma), el primero es el de la app.
    frontendUrl: (env.FRONTEND_ORIGIN?.split(',')[0]?.trim() || 'http://localhost:5173').replace(/\/$/, ''),
  }
  const faltan = [
    !config.clientId && 'MP_CLIENT_ID',
    !config.clientSecret && 'MP_CLIENT_SECRET',
    !config.redirectUri && 'MP_REDIRECT_URI',
    !cifradoConfigurado() && 'KINEQ_SECRET_KEY',
  ].filter(Boolean) as string[]
  return { ...config, faltan, configurado: faltan.length === 0 }
}

export function urlAutorizacion(state: string, env?: NodeJS.ProcessEnv): string {
  const c = mpConfig(env)
  const q = new URLSearchParams({ client_id: c.clientId, response_type: 'code', platform_id: 'mp', state, redirect_uri: c.redirectUri })
  return `https://auth.mercadopago.com/authorization?${q}`
}

type TokenMp = { access_token: string; refresh_token?: string; user_id: number | string; expires_in: number; live_mode?: boolean }

async function pedirToken(body: Record<string, string>, fetchImpl: Fetch): Promise<TokenMp> {
  const res = await fetchImpl(`${API}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const data = (await res.json().catch(() => null)) as (TokenMp & { message?: string; error?: string }) | null
  if (!res.ok || !data?.access_token) throw new Error(`Mercado Pago OAuth ${res.status}: ${data?.message ?? data?.error ?? 'sin detalle'}`)
  return data
}

async function guardarToken(consultorioId: number, t: TokenMp) {
  const datos = {
    mpUserId: String(t.user_id),
    accessTokenEnc: cifrar(t.access_token),
    refreshTokenEnc: t.refresh_token ? cifrar(t.refresh_token) : null,
    liveMode: t.live_mode !== false,
    expiraAt: new Date(Date.now() + (Number(t.expires_in) || 15_552_000) * 1000),
  }
  await prisma.mercadoPagoCuenta.upsert({ where: { consultorioId }, create: { consultorioId, ...datos }, update: datos })
}

export async function conectarCuenta(consultorioId: number, code: string, fetchImpl: Fetch = fetch) {
  const c = mpConfig()
  const token = await pedirToken({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'authorization_code', code, redirect_uri: c.redirectUri }, fetchImpl)
  await guardarToken(consultorioId, token)
}

// Token de acceso vigente del consultorio (renueva si está por vencer), o null.
export async function tokenConsultorio(consultorioId: number, fetchImpl: Fetch = fetch): Promise<string | null> {
  const cuenta = await prisma.mercadoPagoCuenta.findUnique({ where: { consultorioId } })
  if (!cuenta) return null
  if (cuenta.expiraAt.getTime() - Date.now() < RENOVAR_ANTES_MS && cuenta.refreshTokenEnc) {
    const c = mpConfig()
    try {
      const nuevo = await pedirToken({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token', refresh_token: descifrar(cuenta.refreshTokenEnc) }, fetchImpl)
      await guardarToken(consultorioId, nuevo)
      return nuevo.access_token
    } catch (err) {
      console.error('[mercadopago] no se pudo renovar el token', { consultorioId, message: err instanceof Error ? err.message : String(err) })
      if (cuenta.expiraAt.getTime() <= Date.now()) return null
    }
  }
  return descifrar(cuenta.accessTokenEnc)
}

export async function crearPreferencia(opts: {
  token: string
  turnoId: number
  consultorioId: number
  consultorioNombre: string
  slug: string
  codigo: string
  monto: number
  venceAt: Date
  email: string
}, fetchImpl: Fetch = fetch): Promise<{ id: string; url: string }> {
  const c = mpConfig()
  const volver = `${c.frontendUrl}/reservar/${encodeURIComponent(opts.slug)}?reserva=${opts.codigo}`
  const body: Record<string, unknown> = {
    items: [{ id: `turno-${opts.turnoId}`, title: `Seña de turno · ${opts.consultorioNombre}`, quantity: 1, unit_price: opts.monto, currency_id: 'ARS' }],
    external_reference: `turno:${opts.turnoId}`,
    payer: { email: opts.email },
    back_urls: { success: volver, pending: volver, failure: volver },
    expires: true,
    expiration_date_to: opts.venceAt.toISOString().replace('Z', '+00:00'),
  }
  // Mercado Pago solo redirige automáticamente y avisa a URLs públicas https.
  if (volver.startsWith('https://')) body.auto_return = 'approved'
  if (c.apiPublicUrl.startsWith('https://')) body.notification_url = `${c.apiPublicUrl}/public/mercadopago/webhook?consultorio=${opts.consultorioId}`

  const res = await fetchImpl(`${API}/checkout/preferences`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const data = (await res.json().catch(() => null)) as { id?: string; init_point?: string; message?: string } | null
  if (!res.ok || !data?.id || !data.init_point) throw new Error(`Mercado Pago preferencia ${res.status}: ${data?.message ?? 'sin detalle'}`)
  return { id: data.id, url: data.init_point }
}

type PagoMp = { id: number | string; status: string; external_reference?: string; transaction_amount?: number; currency_id?: string; date_approved?: string }

async function obtenerPago(token: string, paymentId: string, fetchImpl: Fetch): Promise<PagoMp> {
  const res = await fetchImpl(`${API}/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const data = (await res.json().catch(() => null)) as PagoMp | null
  if (!res.ok || !data) throw new Error(`Mercado Pago pago ${res.status}`)
  return data
}

// Pura: x-signature "ts=...,v1=..." con HMAC-SHA256 del manifiesto
// "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" (formato del SDK oficial).
export function firmaWebhookValida(opts: { signature?: string; requestId?: string; dataId?: string; secret: string }): boolean {
  const partes = Object.fromEntries((opts.signature ?? '').split(',').map((p) => p.split('=').map((x) => x.trim())))
  const ts = partes.ts
  const v1 = partes.v1
  if (!ts || !v1) return false
  const manifiesto = [opts.dataId && `id:${opts.dataId}`, opts.requestId && `request-id:${opts.requestId}`, `ts:${ts}`].filter(Boolean).join(';') + ';'
  const esperado = createHmac('sha256', opts.secret).update(manifiesto).digest('hex')
  const a = Buffer.from(esperado)
  const b = Buffer.from(v1)
  return a.length === b.length && timingSafeEqual(a, b)
}

export type ResultadoPago = 'pagada' | 'pagada_tarde' | 'sin_cambios' | 'no_corresponde'

// Consulta el pago en Mercado Pago (con el token del consultorio) y, si está
// aprobado y corresponde a un turno de ese consultorio por el monto de la
// seña, la marca pagada. Idempotente.
export async function procesarPago(consultorioId: number, paymentId: string, fetchImpl: Fetch = fetch): Promise<ResultadoPago> {
  const token = await tokenConsultorio(consultorioId, fetchImpl)
  if (!token) return 'no_corresponde'
  const pago = await obtenerPago(token, paymentId, fetchImpl)
  const turnoId = Number(/^turno:(\d+)$/.exec(pago.external_reference ?? '')?.[1])
  if (!turnoId) return 'no_corresponde'
  const turno = await prisma.turno.findFirst({ where: { id: turnoId, consultorioId } })
  if (!turno || !turno.senaEstado || !turno.senaMonto) return 'no_corresponde'
  if (pago.status !== 'approved') return 'sin_cambios'
  if (pago.currency_id !== 'ARS' || (pago.transaction_amount ?? 0) < turno.senaMonto) {
    console.error('[mercadopago] pago aprobado que no coincide con la seña', { consultorioId, turnoId, paymentId })
    return 'no_corresponde'
  }
  if (turno.senaEstado === 'PAGADA') return 'sin_cambios'

  const pagadaAt = pago.date_approved ? new Date(pago.date_approved) : new Date()
  if (turno.senaEstado === 'PENDIENTE') {
    const { count } = await prisma.turno.updateMany({
      where: { id: turno.id, senaEstado: 'PENDIENTE' },
      data: { senaEstado: 'PAGADA', senaPagadaAt: pagadaAt, mpPaymentId: String(pago.id) },
    })
    return count === 1 ? 'pagada' : 'sin_cambios'
  }
  // Pagó después de que venció la reserva: el turno ya está cancelado y el
  // horario pudo haberse ocupado. Queda registrado para que el consultorio lo
  // resuelva (reagendar o devolver la seña desde Mercado Pago).
  await prisma.turno.update({
    where: { id: turno.id },
    data: {
      senaEstado: 'PAGADA',
      senaPagadaAt: pagadaAt,
      mpPaymentId: String(pago.id),
      notas: [turno.notas, 'Seña pagada después de vencer la reserva: reagendar o devolver desde Mercado Pago.'].filter(Boolean).join(' — '),
    },
  })
  return 'pagada_tarde'
}

// Cancela las reservas cuya seña no se pagó a tiempo (libera el horario).
export async function vencerSenas(ahora = new Date()): Promise<number> {
  const vencidos = await prisma.turno.findMany({
    where: { senaEstado: 'PENDIENTE', senaVenceAt: { lt: ahora }, estado: 'ASIGNADO' },
    select: { id: true, consultorioId: true, pacienteId: true },
  })
  for (const t of vencidos) {
    const { count } = await prisma.turno.updateMany({
      where: { id: t.id, senaEstado: 'PENDIENTE' },
      data: { senaEstado: 'VENCIDA', estado: 'CANCELADO', canceladoAt: ahora },
    })
    if (count === 1) await renumerarSesionesPaciente(t.consultorioId, t.pacienteId)
  }
  return vencidos.length
}
