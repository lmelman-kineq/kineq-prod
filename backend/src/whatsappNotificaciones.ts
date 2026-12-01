import type { Request, Response } from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'
import prisma from './prisma'
import type { Prisma } from './generated/prisma/client'
import type { TipoNotificacionWhatsapp } from './generated/prisma/enums'
import {
  type WhatsappConfig,
  destinatarioPermitido,
  enHorarioSilencio,
  enmascararTelefono,
  enviarPlantilla,
  finDelSilencio,
  loadWhatsappConfig,
  normalizarTelefonoWhatsapp,
  parametrosPlantilla,
  payloadPlantilla,
  puedeEnviar,
} from './whatsapp'

// Ciclo de vida de los avisos de turnos por WhatsApp. No hay hooks en las
// rutas de turnos: cada ejecución (cron o manual) DETECTA qué corresponde
// enviar a partir del estado vigente de Turno:
//   CANCELACION   turno CANCELADO desde WHATSAPP_EVENTOS_DESDE, todavía futuro
//   RECORDATORIO_* turno ASIGNADO cuyo inicio-24h / inicio-2h venció en los últimos
//                 toleranciaMinutos (si venció en horario de silencio, cuenta desde que terminó)
// Sin ventana de antigüedad: un evento no se pierde porque el cron corra poco
// o haya estado apagado; lo único que lo invalida es el estado vigente.
// y RECLAMA cada envío insertando una fila con unique (turnoId, tipo,
// turnoInicio): si dos ejecuciones se pisan, solo una gana el insert. Justo
// antes de llamar a Meta se relee el turno y se revalida todo. Reprogramar,
// eliminar o cambiar de estado no requiere invalidar nada: el turno deja de
// detectarse o la revalidación lo descarta.
//
//   RESERVA       solo turnos con origen AUTORESERVA (el paciente reservó desde la
//                 página pública), creados desde WHATSAPP_EVENTOS_DESDE. Un turno
//                 creado por el consultorio desde Kineq no lleva aviso de reserva.

const HORA_MS = 60 * 60 * 1000
const MAX_INTENTOS = 3
const BACKOFF_BASE_MS = 5 * 60 * 1000
// Una fila ENVIANDO más vieja que esto quedó colgada (la función murió a
// mitad del envío): pasa a INCIERTA para revisión manual, nunca se reenvía sola.
const ENVIANDO_COLGADA_MS = 10 * 60 * 1000
const LOTE = 50

const ANTICIPACION_MS: Partial<Record<TipoNotificacionWhatsapp, number>> = {
  RECORDATORIO_24H: 24 * HORA_MS,
  RECORDATORIO_2H: 2 * HORA_MS,
}

const INCLUDE_TURNO = { paciente: true, profesional: true, consultorio: true } as const
type TurnoCompleto = Prisma.TurnoGetPayload<{ include: typeof INCLUDE_TURNO }>

export type ResumenProceso = {
  estado: 'deshabilitado' | 'configuracion_incompleta' | 'ok' | 'abortado_auth'
  aceptadas: number
  descartadas: number
  fallidas: number
  inciertas: number
  reintentos: number
}

// Pura: por qué NO corresponde enviar esta notificación ahora (null = enviar).
export function motivoDescarte(
  tipo: TipoNotificacionWhatsapp,
  turnoInicio: Date,
  turno: TurnoCompleto | null,
  now: Date,
  requiereConsentimiento = true,
): string | null {
  if (!turno || turno.eliminadoAt) return 'turno inexistente o eliminado'
  if (turno.inicio.getTime() !== turnoInicio.getTime()) return 'turno reprogramado'
  if (turno.inicio <= now) return 'turno ya pasó'
  const estadoEsperado = tipo === 'CANCELACION' ? 'CANCELADO' : 'ASIGNADO'
  if (turno.estado !== estadoEsperado) return `estado ${turno.estado} no elegible`
  if (!turno.consultorio.activo) return 'consultorio inactivo'
  if (!turno.paciente.activo) return 'paciente inactivo'
  const optIn = turno.paciente.whatsappOptInAt
  if (!optIn && requiereConsentimiento) return 'paciente sin consentimiento de WhatsApp'
  // Nunca avisos de eventos anteriores al consentimiento: evita una ráfaga
  // retroactiva al habilitar la integración o al registrar el opt-in.
  if (tipo === 'CANCELACION' && !turno.canceladoAt) return 'cancelación sin fecha'
  if (optIn && tipo === 'RESERVA' && turno.createdAt < optIn) return 'reserva anterior al consentimiento'
  if (optIn && tipo === 'CANCELACION' && turno.canceladoAt! < optIn) return 'cancelación anterior al consentimiento'
  const anticipacion = ANTICIPACION_MS[tipo]
  if (anticipacion && turno.createdAt.getTime() > turno.inicio.getTime() - anticipacion) {
    return 'reservado con menos anticipación que el recordatorio'
  }
  return null
}

function esUniqueViolation(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'code' in err && err.code === 'P2002'
}

async function detectarCandidatos(config: WhatsappConfig, now: Date): Promise<{ tipo: TipoNotificacionWhatsapp; turno: TurnoCompleto }[]> {
  const base = {
    eliminadoAt: null,
    inicio: { gt: now },
    consultorio: { activo: true },
    paciente: { activo: true, ...(config.requireOptIn ? { whatsappOptInAt: { not: null } } : {}) },
    // Reserva online con seña sin pagar: todavía no está confirmada, no se avisa
    // nada (el aviso de reserva sale cuando se paga). Una seña VENCIDA
    // (reserva no confirmada) tampoco genera aviso de cancelación.
    OR: [{ senaEstado: null }, { senaEstado: 'PAGADA' as const }],
  }
  const desdeEvento = config.eventosDesde!
  const toleranciaMs = config.toleranciaMinutos * 60 * 1000
  const silencioMs = ((config.silencio.hasta - config.silencio.desde + 24) % 24) * HORA_MS

  const cancelaciones = await prisma.turno.findMany({
    where: { ...base, estado: 'CANCELADO', canceladoAt: { gte: desdeEvento }, notificacionesWhatsapp: { none: { tipo: 'CANCELACION' } } },
    include: INCLUDE_TURNO,
    orderBy: { canceladoAt: 'asc' },
    take: LOTE,
  })
  const reservas = await prisma.turno.findMany({
    where: { ...base, estado: 'ASIGNADO', origen: 'AUTORESERVA', createdAt: { gte: desdeEvento }, notificacionesWhatsapp: { none: { tipo: 'RESERVA' } } },
    include: INCLUDE_TURNO,
    orderBy: { createdAt: 'asc' },
    take: LOTE,
  })

  const recordatorios: { tipo: TipoNotificacionWhatsapp; turno: TurnoCompleto }[] = []
  for (const tipo of ['RECORDATORIO_24H', 'RECORDATORIO_2H'] as const) {
    const anticipacion = ANTICIPACION_MS[tipo]!
    const hasta = new Date(now.getTime() + anticipacion)
    // Se mira hacia atrás también lo que venció durante el último silencio.
    const desde = new Date(hasta.getTime() - toleranciaMs - silencioMs)
    const turnos = await prisma.turno.findMany({
      where: {
        ...base,
        estado: 'ASIGNADO',
        inicio: { gt: now, gte: desde, lte: hasta },
        notificacionesWhatsapp: { none: { tipo, turnoInicio: { gte: desde, lte: hasta } } },
      },
      include: INCLUDE_TURNO,
      orderBy: { inicio: 'asc' },
      // ponytail: el rango incluye turnos ya vencidos que se filtran acá
      // abajo; con > 500 turnos en ~10 h por corrida, empujar el filtro a SQL.
      take: 500,
    })
    for (const turno of turnos) {
      const habilitado = finDelSilencio(config, new Date(turno.inicio.getTime() - anticipacion), turno.consultorio.zonaHoraria)
      if (habilitado <= now && now.getTime() - habilitado.getTime() <= toleranciaMs) recordatorios.push({ tipo, turno })
    }
  }

  return [
    ...cancelaciones.map((turno) => ({ tipo: 'CANCELACION' as const, turno })),
    ...reservas.map((turno) => ({ tipo: 'RESERVA' as const, turno })),
    ...recordatorios,
  ]
}

type Notif = { id: number; consultorioId: number; turnoId: number; tipo: TipoNotificacionWhatsapp; turnoInicio: Date; intentos: number }

async function despachar(notif: Notif, config: WhatsappConfig, now: Date, fetchImpl: typeof fetch, resumen: ResumenProceso): Promise<'ok' | 'auth'> {
  const log = { notificacionId: notif.id, consultorioId: notif.consultorioId, turnoId: notif.turnoId, tipo: notif.tipo }
  const descartar = async (motivo: string) => {
    await prisma.notificacionWhatsapp.update({ where: { id: notif.id }, data: { estado: 'DESCARTADA', ultimoError: motivo } })
    console.info('[whatsapp] descartada', { ...log, motivo })
    resumen.descartadas++
    return 'ok' as const
  }

  // Revalidación con el estado vigente, siempre acotada al consultorio de la fila.
  const turno = await prisma.turno.findFirst({ where: { id: notif.turnoId, consultorioId: notif.consultorioId }, include: INCLUDE_TURNO })
  const motivo = motivoDescarte(notif.tipo, notif.turnoInicio, turno, now, config.requireOptIn)
  if (motivo || !turno) return descartar(motivo ?? 'turno inexistente')

  const to = normalizarTelefonoWhatsapp(turno.paciente.telefono, config.defaultCountryCode)
  if (!to) return descartar('teléfono inválido o ambiguo')
  if (!destinatarioPermitido(config, to)) return descartar('destinatario fuera de la allowlist (modo prueba)')

  const parametros = parametrosPlantilla(notif.tipo, {
    pacienteNombre: turno.paciente.nombre,
    profesionalNombre: `${turno.profesional.nombre} ${turno.profesional.apellido}`,
    consultorioNombre: turno.consultorio.nombre,
    inicio: turno.inicio,
    zonaHoraria: turno.consultorio.zonaHoraria,
  })
  // La llamada a Meta va fuera de cualquier transacción de base.
  const resultado = await enviarPlantilla(config, payloadPlantilla(to, config.templates[notif.tipo], parametros), fetchImpl)
  console.info('[whatsapp] envío', { ...log, to: enmascararTelefono(to), resultado: resultado.tipo, ...('error' in resultado ? { error: resultado.error } : {}) })

  if (resultado.tipo === 'aceptado') {
    await prisma.notificacionWhatsapp.update({ where: { id: notif.id }, data: { estado: 'ACEPTADA', wamid: resultado.wamid, aceptadaAt: new Date(), ultimoError: null } })
    resumen.aceptadas++
  } else if (resultado.tipo === 'reintentable' && notif.intentos < MAX_INTENTOS) {
    const proximoIntentoAt = new Date(now.getTime() + BACKOFF_BASE_MS * 2 ** (notif.intentos - 1))
    await prisma.notificacionWhatsapp.update({ where: { id: notif.id }, data: { estado: 'PENDIENTE', proximoIntentoAt, ultimoError: resultado.error } })
    resumen.reintentos++
  } else if (resultado.tipo === 'incierto') {
    await prisma.notificacionWhatsapp.update({ where: { id: notif.id }, data: { estado: 'INCIERTA', ultimoError: resultado.error } })
    resumen.inciertas++
  } else {
    await prisma.notificacionWhatsapp.update({ where: { id: notif.id }, data: { estado: 'FALLIDA', ultimoError: resultado.error } })
    resumen.fallidas++
  }
  return resultado.tipo === 'auth' ? 'auth' : 'ok'
}

export async function procesarNotificacionesWhatsapp(
  opts: { now?: Date; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; presupuestoMs?: number } = {},
): Promise<ResumenProceso> {
  const now = opts.now ?? new Date()
  const fetchImpl = opts.fetchImpl ?? fetch
  const inicioReloj = Date.now()
  const presupuestoMs = opts.presupuestoMs ?? 45_000
  const resumen: ResumenProceso = { estado: 'ok', aceptadas: 0, descartadas: 0, fallidas: 0, inciertas: 0, reintentos: 0 }

  const config = loadWhatsappConfig(opts.env)
  if (!config.enabled || !config.automationEnabled) return { ...resumen, estado: 'deshabilitado' }
  if (!puedeEnviar(config) || !config.eventosDesde) {
    console.warn('[whatsapp] configuración incompleta, no se envía nada', { errores: config.eventosDesde ? config.errores : [...config.errores, 'falta WHATSAPP_EVENTOS_DESDE'] })
    return { ...resumen, estado: 'configuracion_incompleta' }
  }

  await prisma.notificacionWhatsapp.updateMany({
    where: { estado: 'ENVIANDO', reclamadaAt: { lt: new Date(now.getTime() - ENVIANDO_COLGADA_MS) } },
    data: { estado: 'INCIERTA', ultimoError: 'ejecución interrumpida durante el envío' },
  })

  const conTiempo = () => Date.now() - inicioReloj < presupuestoMs

  // 1) Reintentos vencidos. El claim es un updateMany condicionado al estado:
  // solo una ejecución concurrente obtiene count === 1.
  const pendientes = await prisma.notificacionWhatsapp.findMany({
    where: { estado: 'PENDIENTE', proximoIntentoAt: { lte: now } },
    include: { consultorio: true },
    orderBy: { proximoIntentoAt: 'asc' },
    take: LOTE,
  })
  for (const p of pendientes) {
    if (!conTiempo()) return resumen
    if (enHorarioSilencio(config, now, p.consultorio.zonaHoraria)) continue
    const { count } = await prisma.notificacionWhatsapp.updateMany({
      where: { id: p.id, estado: 'PENDIENTE' },
      data: { estado: 'ENVIANDO', intentos: { increment: 1 }, reclamadaAt: now },
    })
    if (count !== 1) continue
    if ((await despachar({ ...p, intentos: p.intentos + 1 }, config, now, fetchImpl, resumen)) === 'auth') return { ...resumen, estado: 'abortado_auth' }
  }

  // 2) Eventos y recordatorios nuevos. En horario de silencio no se reclama
  // nada; lo que venza durante el silencio sale en la primera corrida después.
  for (const { tipo, turno } of await detectarCandidatos(config, now)) {
    if (!conTiempo()) return resumen
    if (enHorarioSilencio(config, now, turno.consultorio.zonaHoraria)) continue
    let notif: Notif
    try {
      notif = await prisma.notificacionWhatsapp.create({
        data: { consultorioId: turno.consultorioId, turnoId: turno.id, tipo, turnoInicio: turno.inicio, estado: 'ENVIANDO', intentos: 1, reclamadaAt: now },
      })
    } catch (err) {
      if (esUniqueViolation(err)) continue // otra ejecución ya lo reclamó
      throw err
    }
    if ((await despachar(notif, config, now, fetchImpl, resumen)) === 'auth') return { ...resumen, estado: 'abortado_auth' }
  }
  return resumen
}

export function bearerValido(header: string | undefined, secret: string): boolean {
  const sha = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(sha(header ?? ''), sha(`Bearer ${secret}`))
}

// GET /cron/whatsapp — invocado por Vercel Cron (Authorization: Bearer
// $CRON_SECRET) o a mano con curl. Fuera de /api a propósito: no usa la
// sesión de usuario. Sin CRON_SECRET configurado, siempre 401.
export async function cronWhatsappHandler(req: Request, res: Response) {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 16 || !bearerValido(req.headers.authorization, secret)) {
    return res.status(401).json({ error: 'unauthorized' })
  }
  try {
    res.json(await procesarNotificacionesWhatsapp())
  } catch (err) {
    console.error('[whatsapp] cron failed', { errorCode: err instanceof Error ? err.name : 'unknown', message: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: 'failed to process whatsapp notifications' })
  }
}
