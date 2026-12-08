import { Router, type Request, type Response, type NextFunction } from 'express'
import prisma from './prisma'
import { RolUsuario, type EstadoCuenta, type PlanKineq } from './generated/prisma/client'
import { normalizeEmail, requireRole } from './auth'
import { mpConfig } from './mercadoPago'

// Suscripción de los consultorios a Kineq (freemium): el plan Gratis no vence
// y tiene las funciones básicas; los planes pagos (débito automático mensual
// con Mercado Pago — preapproval cobrado en la cuenta de Kineq,
// MP_ACCESS_TOKEN, no la del consultorio) suman las funciones 👑. Nunca se
// bloquea la cuenta: sin plan pago solo se cierran esas funciones.

/** Profesionales activos permitidos en el plan Gratis. */
export const GRATIS_MAX_PROFESIONALES = 1

// ponytail: precios y límites en código; si cambian seguido, pasarlos a una tabla.
export const PLANES: Record<PlanKineq, { nombre: string; precio: number | null; maxProfesionales: number | null }> = {
  ESENCIAL: { nombre: 'Kineq Esencial', precio: 49900, maxProfesionales: 3 },
  CONSULTORIO: { nombre: 'Kineq Consultorio', precio: 99900, maxProfesionales: 10 },
  INSTITUCIONAL: { nombre: 'Kineq Institucional', precio: null, maxProfesionales: null },
}

type CuentaConsultorio = { estadoCuenta: EstadoCuenta; plan: PlanKineq | null; pruebaHasta: Date | null }

/** true = tiene las funciones de los planes pagos (plan vigente, cortesía o prueba legado vigente). */
export function tienePlanPago(c: CuentaConsultorio, ahora = new Date()) {
  if (c.estadoCuenta === 'CORTESIA' || c.estadoCuenta === 'ACTIVA') return true
  return c.estadoCuenta === 'PRUEBA' && !!c.pruebaHasta && c.pruebaHasta > ahora
}

/** Máximo de profesionales activos; null = sin límite (cortesía, prueba, institucional). */
export function limiteProfesionales(c: CuentaConsultorio, ahora = new Date()): number | null {
  if (!tienePlanPago(c, ahora)) return GRATIS_MAX_PROFESIONALES
  if (c.estadoCuenta !== 'ACTIVA' || !c.plan) return null
  return PLANES[c.plan].maxProfesionales
}

export function resumenCuenta(c: CuentaConsultorio, ahora = new Date()) {
  const dias = c.pruebaHasta ? Math.ceil((c.pruebaHasta.getTime() - ahora.getTime()) / 86_400_000) : null
  return {
    estado: c.estadoCuenta,
    plan: c.plan,
    pruebaHasta: c.pruebaHasta,
    diasPrueba: c.estadoCuenta === 'PRUEBA' && dias !== null && dias > 0 ? dias : null,
    pago: tienePlanPago(c, ahora),
  }
}

export const MENSAJE_PLAN_PAGO = 'Esta función es de los planes pagos. Elegí un plan en Configuración → Plan para usarla.'

export async function consultorioTienePlanPago(consultorioId: number) {
  const c = await prisma.consultorio.findUnique({ where: { id: consultorioId }, select: { estadoCuenta: true, plan: true, pruebaHasta: true } })
  return !!c && tienePlanPago(c)
}

// Middleware para rutas 👑 (ej. /api/estadisticas): 402 sin plan pago.
export async function requierePlanPago(req: Request, res: Response, next: NextFunction) {
  if (await consultorioTienePlanPago(req.usuario!.consultorioId)) return next()
  res.status(402).json({ error: MENSAJE_PLAN_PAGO, code: 'PLAN_REQUERIDO' })
}

// ---- Mercado Pago (preapproval) -------------------------------------------

function tokenKineq() {
  return process.env.MP_ACCESS_TOKEN?.trim() ?? ''
}

export function suscripcionDisponible() {
  return !!tokenKineq()
}

async function mpFetch(path: string, init?: RequestInit) {
  const res = await fetch(`https://api.mercadopago.com${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${tokenKineq()}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error(`Mercado Pago ${res.status}: ${String(body.message ?? body.error ?? 'error')}`)
  return body
}

const referencia = (consultorioId: number, plan: PlanKineq) => `kineq:${consultorioId}:${plan}`

function leerReferencia(ref: unknown): { consultorioId: number; plan: PlanKineq } | null {
  const m = /^kineq:(\d+):(ESENCIAL|CONSULTORIO)$/.exec(String(ref ?? ''))
  return m ? { consultorioId: Number(m[1]), plan: m[2] as PlanKineq } : null
}

/** Crea la suscripción en Mercado Pago y devuelve el link para que el consultorio cargue su medio de pago. */
export async function crearSuscripcion(opts: { consultorioId: number; plan: PlanKineq; payerEmail: string; pruebaHasta: Date | null }) {
  const precio = PLANES[opts.plan].precio
  if (!precio) throw new Error('plan sin precio publicado')
  const ahora = new Date()
  // Si todavía queda prueba, el primer débito es al terminarla.
  const inicio = opts.pruebaHasta && opts.pruebaHasta > ahora ? opts.pruebaHasta : null
  const body = await mpFetch('/preapproval', {
    method: 'POST',
    body: JSON.stringify({
      reason: PLANES[opts.plan].nombre,
      external_reference: referencia(opts.consultorioId, opts.plan),
      payer_email: opts.payerEmail,
      back_url: `${mpConfig().frontendUrl}/?suscripcion=volver`,
      status: 'pending',
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: precio,
        currency_id: 'ARS',
        ...(inicio ? { start_date: inicio.toISOString() } : {}),
      },
    }),
  })
  if (typeof body.init_point !== 'string') throw new Error('Mercado Pago no devolvió el link de suscripción')
  return { url: body.init_point }
}

/**
 * Trae la suscripción de Mercado Pago y actualiza el consultorio. Nunca confía
 * en el aviso: verifica referencia, monto y moneda contra el plan.
 * `soloConsultorioId` limita la sincronización a un consultorio (vuelta del pago).
 */
export async function sincronizarSuscripcion(preapprovalId: string, soloConsultorioId?: number) {
  const p = await mpFetch(`/preapproval/${encodeURIComponent(preapprovalId)}`)
  const ref = leerReferencia(p.external_reference)
  if (!ref || (soloConsultorioId !== undefined && ref.consultorioId !== soloConsultorioId)) return 'no_corresponde' as const
  const recurring = (p.auto_recurring ?? {}) as { transaction_amount?: number; currency_id?: string }
  if (recurring.currency_id !== 'ARS' || Number(recurring.transaction_amount) < (PLANES[ref.plan].precio ?? Infinity)) return 'no_corresponde' as const

  const consultorio = await prisma.consultorio.findUnique({ where: { id: ref.consultorioId } })
  if (!consultorio) return 'no_corresponde' as const
  const status = String(p.status)

  if (status === 'authorized') {
    const anterior = consultorio.mpPreapprovalId
    await prisma.consultorio.update({
      where: { id: consultorio.id },
      data: { estadoCuenta: 'ACTIVA', plan: ref.plan, mpPreapprovalId: preapprovalId },
    })
    // Cambio de plan: la suscripción anterior se cancela para no cobrar doble.
    if (anterior && anterior !== preapprovalId) {
      await mpFetch(`/preapproval/${encodeURIComponent(anterior)}`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) }).catch((err) =>
        console.error('[suscripcion] no se pudo cancelar la suscripción anterior', { consultorioId: consultorio.id, message: err instanceof Error ? err.message : String(err) }),
      )
    }
    return 'activa' as const
  }
  // ponytail: solo miramos el estado de la suscripción (paused/cancelled). Si
  // hace falta reaccionar a cada débito rechazado, escuchar también
  // subscription_authorized_payment.
  if ((status === 'paused' || status === 'cancelled') && consultorio.mpPreapprovalId === preapprovalId) {
    // Cancelada: vuelve al plan Gratis (o a la prueba legado, si todavía le queda).
    const quedaPrueba = consultorio.pruebaHasta && consultorio.pruebaHasta > new Date()
    await prisma.consultorio.update({
      where: { id: consultorio.id },
      data: { estadoCuenta: quedaPrueba ? 'PRUEBA' : 'GRATIS', mpPreapprovalId: null },
    })
    return 'suspendida' as const
  }
  return 'sin_cambios' as const
}

// ---- Rutas /api/suscripcion -----------------------------------------------

export const suscripcionRouter = Router()

function contarProfesionalesActivos(consultorioId: number) {
  return prisma.profesional.count({ where: { consultorioId, activo: true, deletedAt: null } })
}

// Estado de la cuenta + planes. Con ?preapproval_id= (vuelta de Mercado Pago)
// sincroniza esa suscripción antes de responder, por si el aviso no llegó.
suscripcionRouter.get('/', async (req, res) => {
  const consultorioId = req.usuario!.consultorioId
  const preapprovalId = String(req.query.preapproval_id ?? '')
  if (preapprovalId && suscripcionDisponible() && /^[\w-]{6,64}$/.test(preapprovalId)) {
    await sincronizarSuscripcion(preapprovalId, consultorioId).catch((err) =>
      console.error('[suscripcion] no se pudo sincronizar', { consultorioId, message: err instanceof Error ? err.message : String(err) }),
    )
  }
  const consultorio = await prisma.consultorio.findUnique({
    where: { id: consultorioId },
    select: { estadoCuenta: true, plan: true, pruebaHasta: true },
  })
  if (!consultorio) return res.status(404).json({ error: 'consultorio not found' })
  res.json({
    ...resumenCuenta(consultorio),
    disponible: suscripcionDisponible(),
    profesionalesActivos: await contarProfesionalesActivos(consultorioId),
    planes: Object.entries(PLANES).map(([id, p]) => ({ id, ...p })),
  })
})

suscripcionRouter.post('/', requireRole(RolUsuario.ADMINISTRADOR), async (req, res) => {
  const consultorioId = req.usuario!.consultorioId
  const plan = String(req.body?.plan ?? '')
  if (plan !== 'ESENCIAL' && plan !== 'CONSULTORIO') return res.status(400).json({ error: 'Elegí el plan Esencial o Consultorio.' })
  const email = normalizeEmail(String(req.body?.email || req.usuario!.email))
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Ingresá un email válido.' })
  if (!suscripcionDisponible()) return res.status(503).json({ error: 'El pago de planes todavía no está habilitado. Escribinos para activarlo.' })

  const max = PLANES[plan].maxProfesionales
  const activos = await contarProfesionalesActivos(consultorioId)
  if (max !== null && activos > max) {
    return res.status(409).json({ error: `Tenés ${activos} profesionales activos y el plan ${PLANES[plan].nombre} admite hasta ${max}. Elegí un plan mayor o desactivá profesionales.` })
  }
  const consultorio = await prisma.consultorio.findUnique({ where: { id: consultorioId }, select: { pruebaHasta: true } })
  try {
    res.json(await crearSuscripcion({ consultorioId, plan, payerEmail: email, pruebaHasta: consultorio?.pruebaHasta ?? null }))
  } catch (err) {
    console.error('[suscripcion] no se pudo crear', { consultorioId, message: err instanceof Error ? err.message : String(err) })
    res.status(502).json({ error: 'No pudimos iniciar la suscripción con Mercado Pago. Probá de nuevo en unos minutos.' })
  }
})

/** Para el alta de profesionales: mensaje de error si el plan no admite uno más, o null. */
export async function excedeLimiteProfesionales(consultorioId: number): Promise<string | null> {
  const c = await prisma.consultorio.findUnique({ where: { id: consultorioId }, select: { estadoCuenta: true, plan: true, pruebaHasta: true } })
  const max = c ? limiteProfesionales(c) : null
  if (max === null || !c) return null
  if ((await contarProfesionalesActivos(consultorioId)) < max) return null
  const nombre = c.plan && tienePlanPago(c) ? PLANES[c.plan].nombre : 'Gratis'
  return `Tu plan ${nombre} admite hasta ${max} ${max === 1 ? 'profesional activo' : 'profesionales activos'}. Pasate a un plan mayor en Configuración → Plan.`
}
