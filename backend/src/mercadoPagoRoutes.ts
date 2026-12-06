import { Router, type Request, type Response } from 'express'
import jwt from 'jsonwebtoken'
import prisma from './prisma'
import { RolUsuario } from './generated/prisma/client'
import { requireRole } from './auth'
import { conectarCuenta, firmaWebhookValida, mpConfig, procesarPago, urlAutorizacion, vencerSenas } from './mercadoPago'
import { bearerValido } from './whatsappNotificaciones'
import { sincronizarSuscripcion } from './suscripcion'

// Conexión de la cuenta de Mercado Pago del consultorio (Configuración →
// Reservas online → Cobro de señas). El `state` del OAuth es un JWT firmado
// con el consultorio y el usuario: el callback no confía en nada más.

const STATE_PROPOSITO = 'mp-connect'

function firmarState(consultorioId: number, usuarioId: number) {
  return jwt.sign({ c: consultorioId, u: usuarioId, p: STATE_PROPOSITO }, process.env.JWT_SECRET as string, { expiresIn: '10m' })
}

function leerState(state: string): { consultorioId: number } | null {
  try {
    const payload = jwt.verify(state, process.env.JWT_SECRET as string) as { c?: number; p?: string }
    return payload.p === STATE_PROPOSITO && Number.isInteger(payload.c) ? { consultorioId: payload.c as number } : null
  } catch {
    return null
  }
}

export const mercadoPagoRouter = Router()

mercadoPagoRouter.get('/', requireRole(RolUsuario.ADMINISTRADOR), async (req, res) => {
  const config = mpConfig()
  const cuenta = await prisma.mercadoPagoCuenta.findUnique({
    where: { consultorioId: req.usuario!.consultorioId },
    select: { mpUserId: true, liveMode: true, createdAt: true },
  })
  res.json({ disponible: config.configurado, conectada: !!cuenta, cuenta })
})

mercadoPagoRouter.post('/conectar', requireRole(RolUsuario.ADMINISTRADOR), (req, res) => {
  const config = mpConfig()
  if (!config.configurado) {
    console.error('[mercadopago] integración sin configurar', { faltan: config.faltan })
    return res.status(503).json({ error: 'La conexión con Mercado Pago todavía no está habilitada en Kineq.' })
  }
  res.json({ url: urlAutorizacion(firmarState(req.usuario!.consultorioId, req.usuario!.id)) })
})

mercadoPagoRouter.delete('/', requireRole(RolUsuario.ADMINISTRADOR), async (req, res) => {
  const consultorioId = req.usuario!.consultorioId
  await prisma.$transaction([
    prisma.mercadoPagoCuenta.deleteMany({ where: { consultorioId } }),
    // Sin cuenta no se puede cobrar: la seña se apaga para no frenar reservas.
    prisma.consultorio.update({ where: { id: consultorioId }, data: { senaActiva: false } }),
  ])
  res.status(204).end()
})

// GET /mercadopago/callback — Mercado Pago vuelve acá después de autorizar.
export async function mercadoPagoCallback(req: Request, res: Response) {
  const config = mpConfig()
  const volver = (resultado: string) => res.redirect(`${config.frontendUrl}/?mp=${resultado}`)
  const estado = leerState(String(req.query.state ?? ''))
  const code = String(req.query.code ?? '')
  if (!estado || !code || req.query.error) return volver('error')
  try {
    await conectarCuenta(estado.consultorioId, code)
    volver('conectado')
  } catch (err) {
    console.error('[mercadopago] no se pudo conectar la cuenta', { consultorioId: estado.consultorioId, message: err instanceof Error ? err.message : String(err) })
    volver('error')
  }
}

// POST /public/mercadopago/webhook?consultorio=ID — aviso de pago. Solo se usa
// como disparador: el pago se verifica siempre consultándolo a Mercado Pago.
export async function mercadoPagoWebhook(req: Request, res: Response) {
  const consultorioId = Number(req.query.consultorio)
  const dataId = String(req.query['data.id'] ?? req.body?.data?.id ?? '')
  const tipo = String(req.query.type ?? req.body?.type ?? '')
  const secret = mpConfig().webhookSecret
  if (secret && !firmaWebhookValida({ signature: req.header('x-signature'), requestId: req.header('x-request-id'), dataId, secret })) {
    return res.status(401).json({ error: 'firma inválida' })
  }
  // Suscripciones a Kineq (cuenta de Kineq, avisos del panel de la app).
  if (tipo === 'subscription_preapproval' && dataId) {
    try {
      return res.status(200).json({ ok: true, resultado: await sincronizarSuscripcion(dataId) })
    } catch (err) {
      console.error('[suscripcion] webhook falló', { message: err instanceof Error ? err.message : String(err) })
      return res.status(500).json({ error: 'reintentar' })
    }
  }
  if (tipo !== 'payment' || !dataId || !Number.isInteger(consultorioId)) return res.status(200).json({ ok: true })
  try {
    const resultado = await procesarPago(consultorioId, dataId)
    res.status(200).json({ ok: true, resultado })
  } catch (err) {
    console.error('[mercadopago] webhook falló', { consultorioId, message: err instanceof Error ? err.message : String(err) })
    // 500: Mercado Pago reintenta el aviso más tarde.
    res.status(500).json({ error: 'reintentar' })
  }
}

// GET /cron/reservas — vence las señas no pagadas (Vercel Cron, CRON_SECRET).
export async function cronReservasHandler(req: Request, res: Response) {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16 || !bearerValido(req.headers.authorization, secret)) return res.status(401).json({ error: 'unauthorized' })
  try {
    res.json({ vencidas: await vencerSenas() })
  } catch (err) {
    console.error('[reservas] cron falló', { message: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: 'failed' })
  }
}
