import { Router } from 'express'
import prisma from './prisma'
import type { EstadoTurno, ModalidadAtencion } from './generated/prisma/enums'
import { diaSemana, fechaLocal, slotsDelDia, sumarDias, type Franja } from './disponibilidad'
import { renumerarSesionesPaciente } from './sesionesPack'
import { randomBytes } from 'node:crypto'
import { SENA_MINUTOS, crearPreferencia, procesarPago, tokenConsultorio } from './mercadoPago'
import { tienePlanPago } from './suscripcion'

// Página pública de reservas: /public/reservas/:slug. Sin sesión. Solo
// responde si el consultorio está activo y activó las reservas online; todo
// se acota a ese consultorio y nunca devuelve datos de otros pacientes.

const router = Router()

// Turnos que ocupan el horario del profesional (un cancelado/reprogramado lo libera).
const ESTADOS_OCUPAN: EstadoTurno[] = ['ASIGNADO', 'EN_ESPERA', 'ATENDIENDO', 'FINALIZADO', 'AUSENTE']
const MAX_DIAS_CONSULTA = 42
const MIN_MS = 60 * 1000

async function consultorioPublico(slug: string) {
  return prisma.consultorio.findFirst({
    where: {
      slug,
      activo: true,
      reservasOnlineActivas: true,
    },
    include: { mercadoPagoCuenta: { select: { id: true } } },
  })
}

// Monto de seña a cobrar, o null si el consultorio no cobra seña. La seña es
// función 👑: sin plan pago las reservas online siguen, pero sin seña.
function senaDe(consultorio: Parameters<typeof tienePlanPago>[0] & { senaActiva: boolean; senaMonto: number | null; mercadoPagoCuenta: { id: number } | null }): number | null {
  if (!tienePlanPago(consultorio)) return null
  return consultorio.senaActiva && consultorio.senaMonto && consultorio.mercadoPagoCuenta ? consultorio.senaMonto : null
}
type ConsultorioPublico = NonNullable<Awaited<ReturnType<typeof consultorioPublico>>>

// Profesionales reservables: activos, no archivados, que aceptan reservas.
async function profesionalesReservables(consultorioId: number) {
  return prisma.profesional.findMany({
    where: { consultorioId, activo: true, deletedAt: null, aceptaReservasOnline: true },
    select: { id: true, nombre: true, apellido: true, titulo: true, especialidades: { select: { especialidadId: true } } },
    orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
  })
}

function nombreProfesional(p: { nombre: string; apellido: string; titulo?: string | null }) {
  return [p.titulo, p.nombre, p.apellido].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

type SlotPublico = { hora: string; inicio: string; profesionalIds: number[] }

// Horarios por día para los profesionales candidatos, unidos por hora.
async function calcularDisponibilidad(consultorio: ConsultorioPublico, profesionalIds: number[], desde: string, hasta: string, ahora: Date) {
  const franjas = await prisma.disponibilidadHoraria.findMany({ where: { consultorioId: consultorio.id } })
  const bloqueos = await prisma.fechaBloqueada.findMany({ where: { consultorioId: consultorio.id, desde: { lte: hasta }, hasta: { gte: desde } } })
  const ocupados = await prisma.turno.findMany({
    where: {
      consultorioId: consultorio.id,
      profesionalId: { in: profesionalIds },
      eliminadoAt: null,
      estado: { in: ESTADOS_OCUPAN },
      inicio: { gte: new Date(Date.parse(`${desde}T00:00:00Z`) - 2 * 24 * 60 * MIN_MS), lte: new Date(Date.parse(`${hasta}T00:00:00Z`) + 2 * 24 * 60 * MIN_MS) },
      // Una reserva con seña sin pagar y vencida ya no retiene el horario.
      OR: [{ senaEstado: null }, { senaEstado: { not: 'PENDIENTE' } }, { senaVenceAt: { gte: ahora } }],
    },
    select: { profesionalId: true, inicio: true, duracionMinutos: true },
  })

  const dias: Record<string, SlotPublico[]> = {}
  for (let fecha = desde; fecha <= hasta; fecha = sumarDias(fecha, 1)) {
    if (bloqueos.some((b) => b.desde <= fecha && fecha <= b.hasta)) {
      dias[fecha] = []
      continue
    }
    const dia = diaSemana(fecha)
    const porHora = new Map<string, SlotPublico>()
    for (const profesionalId of profesionalIds) {
      const propias = franjas.filter((f) => f.profesionalId === profesionalId)
      const base = propias.length ? propias : franjas.filter((f) => f.profesionalId === null)
      const delDia: Franja[] = base.filter((f) => f.diaSemana === dia).map(({ desde: d, hasta: h }) => ({ desde: d, hasta: h }))
      if (!delDia.length) continue
      const slots = slotsDelDia({
        fecha,
        zonaHoraria: consultorio.zonaHoraria,
        franjas: delDia,
        duracionMin: consultorio.duracionTurnoMinutos,
        intervaloMin: consultorio.intervaloTurnoMinutos,
        ocupados: ocupados
          .filter((t) => t.profesionalId === profesionalId)
          .map((t) => ({ inicio: t.inicio, fin: new Date(t.inicio.getTime() + t.duracionMinutos * MIN_MS) })),
        ahora,
        anticipacionMin: consultorio.anticipacionReservaMinutos,
      })
      for (const s of slots) {
        const existente = porHora.get(s.hora)
        if (existente) existente.profesionalIds.push(profesionalId)
        else porHora.set(s.hora, { hora: s.hora, inicio: s.inicio.toISOString(), profesionalIds: [profesionalId] })
      }
    }
    dias[fecha] = [...porHora.values()].sort((a, b) => a.hora.localeCompare(b.hora))
  }
  return dias
}

// Candidatos para una especialidad (y opcionalmente un profesional puntual).
function candidatos(profesionales: Awaited<ReturnType<typeof profesionalesReservables>>, especialidadId: number, profesionalId?: number) {
  return profesionales
    .filter((p) => p.especialidades.some((e) => e.especialidadId === especialidadId))
    .filter((p) => profesionalId === undefined || p.id === profesionalId)
    .map((p) => p.id)
}

router.get('/:slug', async (req, res) => {
  const consultorio = await consultorioPublico(req.params.slug)
  if (!consultorio) return res.status(404).json({ error: 'Esta página de reservas no está disponible.' })

  const profesionales = await profesionalesReservables(consultorio.id)
  const especialidadIds = [...new Set(profesionales.flatMap((p) => p.especialidades.map((e) => e.especialidadId)))]
  const especialidades = await prisma.especialidad.findMany({
    where: { id: { in: especialidadIds }, activo: true, OR: [{ consultorioId: consultorio.id }, { consultorioId: null, ocultaPara: { none: { consultorioId: consultorio.id } } }] },
    select: { id: true, nombre: true, color: true },
    orderBy: { nombre: 'asc' },
  })
  const visibles = new Set(especialidades.map((e) => e.id))

  res.json({
    consultorio: {
      nombre: consultorio.nombre,
      direccion: consultorio.direccion,
      ciudad: consultorio.ciudad,
      telefono: consultorio.telefono,
      zonaHoraria: consultorio.zonaHoraria,
      duracionTurnoMinutos: consultorio.duracionTurnoMinutos,
      ventanaReservaDias: consultorio.ventanaReservaDias,
      modalidadAtencion: consultorio.modalidadAtencion,
      soloConsulta: consultorio.reservasSoloConsulta,
      senaMonto: senaDe(consultorio),
      senaMinutos: SENA_MINUTOS,
      hoy: fechaLocal(new Date(), consultorio.zonaHoraria),
    },
    especialidades,
    profesionales: profesionales.map((p) => ({
      id: p.id,
      nombre: nombreProfesional(p),
      especialidadIds: p.especialidades.map((e) => e.especialidadId).filter((id) => visibles.has(id)),
    })),
  })
})

router.get('/:slug/disponibilidad', async (req, res) => {
  const consultorio = await consultorioPublico(req.params.slug)
  if (!consultorio) return res.status(404).json({ error: 'Esta página de reservas no está disponible.' })

  const especialidadId = Number(req.query.especialidadId)
  const profesionalId = req.query.profesionalId ? Number(req.query.profesionalId) : undefined
  const fecha = /^\d{4}-\d{2}-\d{2}$/
  const desdePedido = String(req.query.desde ?? '')
  const hastaPedido = String(req.query.hasta ?? '')
  if (!Number.isInteger(especialidadId) || !fecha.test(desdePedido) || !fecha.test(hastaPedido)) {
    return res.status(400).json({ error: 'parámetros inválidos' })
  }

  const ahora = new Date()
  const hoy = fechaLocal(ahora, consultorio.zonaHoraria)
  const limite = sumarDias(hoy, consultorio.ventanaReservaDias)
  const desde = desdePedido < hoy ? hoy : desdePedido
  let hasta = hastaPedido > limite ? limite : hastaPedido
  if (hasta > sumarDias(desde, MAX_DIAS_CONSULTA)) hasta = sumarDias(desde, MAX_DIAS_CONSULTA)
  if (desde > hasta) return res.json({ dias: {} })

  const ids = candidatos(await profesionalesReservables(consultorio.id), especialidadId, profesionalId)
  if (!ids.length) return res.json({ dias: {} })
  res.json({ dias: await calcularDisponibilidad(consultorio, ids, desde, hasta, ahora) })
})

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type DatosReserva = { nombre: string; documento: string; telefono: string; email: string; nota: string | null }

// Pura: datos del paciente normalizados, o el mensaje de error.
export function validarDatosReserva(body: Record<string, unknown>): DatosReserva | string {
  const nombre = String(body.nombre ?? '').replace(/\s+/g, ' ').trim()
  const documento = String(body.documento ?? '').replace(/[.\s-]/g, '')
  const telefono = String(body.telefono ?? '').replace(/[^\d+]/g, '')
  const email = String(body.email ?? '').trim().toLowerCase()
  const nota = String(body.nota ?? '').trim()
  if (nombre.length < 3 || nombre.length > 120) return 'Ingresá tu nombre y apellido.'
  if (!/^\d{6,12}$/.test(documento)) return 'Ingresá un DNI válido (solo números).'
  if (!/^\+?\d{8,15}$/.test(telefono)) return 'Ingresá un teléfono válido con código de área.'
  if (!EMAIL.test(email) || email.length > 191) return 'Ingresá un email válido.'
  if (nota.length > 500) return 'La nota puede tener hasta 500 caracteres.'
  return { nombre, documento, telefono, email, nota: nota || null }
}

router.post('/:slug', async (req, res) => {
  const consultorio = await consultorioPublico(req.params.slug)
  if (!consultorio) return res.status(404).json({ error: 'Esta página de reservas no está disponible.' })

  const datos = validarDatosReserva(req.body ?? {})
  if (typeof datos === 'string') return res.status(400).json({ error: datos })

  const especialidadId = Number(req.body.especialidadId)
  const profesionalPedido = req.body.profesionalId ? Number(req.body.profesionalId) : undefined
  const inicio = new Date(String(req.body.inicio ?? ''))
  if (!Number.isInteger(especialidadId) || Number.isNaN(inicio.getTime())) return res.status(400).json({ error: 'Elegí especialidad, día y horario.' })

  let modalidad: ModalidadAtencion | null = null
  if (consultorio.modalidadAtencion === 'COMBINADA') {
    if (!['PRESENCIAL', 'VIRTUAL'].includes(req.body.modalidad)) return res.status(400).json({ error: 'Elegí si el turno es presencial o virtual.' })
    modalidad = req.body.modalidad
  }

  try {
    // El horario tiene que seguir libre: se recalcula la disponibilidad real
    // de ese día, nunca se confía en lo que mandó la página.
    const profesionales = await profesionalesReservables(consultorio.id)
    const ids = candidatos(profesionales, especialidadId, profesionalPedido)
    const fecha = fechaLocal(inicio, consultorio.zonaHoraria)
    const ahora = new Date()
    const hoy = fechaLocal(ahora, consultorio.zonaHoraria)
    if (!ids.length || fecha < hoy || fecha > sumarDias(hoy, consultorio.ventanaReservaDias)) {
      return res.status(409).json({ error: 'Ese horario ya no está disponible. Elegí otro.' })
    }
    const slot = (await calcularDisponibilidad(consultorio, ids, fecha, fecha, ahora))[fecha]?.find((s) => s.inicio === inicio.toISOString())
    if (!slot) return res.status(409).json({ error: 'Ese horario ya no está disponible. Elegí otro.' })
    const profesionalId = slot.profesionalIds[0]

    // Paciente: por DNI dentro del consultorio; si no existe se crea. Un
    // paciente existente no se modifica (ni teléfono ni email).
    let paciente = await prisma.paciente.findFirst({ where: { consultorioId: consultorio.id, documento: datos.documento } })
    if (paciente && !paciente.activo) {
      return res.status(409).json({ error: 'No pudimos registrar la reserva con ese DNI. Comunicate con el consultorio.' })
    }
    if (!paciente) {
      paciente = await prisma.paciente.create({
        data: { consultorioId: consultorio.id, nombre: datos.nombre, apellido: '', documento: datos.documento, telefono: datos.telefono, email: datos.email },
      })
    }

    // ponytail: chequeo y alta no son atómicos; dos reservas al mismo horario
    // en el mismo instante podrían entrar las dos (la agenda interna ya admite
    // superposición). Si pasa en la práctica: lock por profesional en MySQL.
    const senaMonto = senaDe(consultorio)
    const codigo = randomBytes(16).toString('base64url')
    const senaVenceAt = new Date(ahora.getTime() + SENA_MINUTOS * MIN_MS)
    const turno = await prisma.turno.create({
      data: {
        consultorioId: consultorio.id,
        pacienteId: paciente.id,
        profesionalId,
        especialidadId,
        inicio,
        duracionMinutos: consultorio.duracionTurnoMinutos,
        origen: 'AUTORESERVA',
        // "Solo sesiones de consulta": no arma ni consume packs de sesiones.
        esSesionConsulta: consultorio.reservasSoloConsulta,
        modalidad,
        notas: datos.nota ? `Nota del paciente: ${datos.nota}` : null,
        reservaCodigo: codigo,
        ...(senaMonto ? { senaEstado: 'PENDIENTE' as const, senaMonto, senaVenceAt } : {}),
      },
      include: { profesional: true, especialidad: true },
    })

    // Con seña: el cobro se crea en la cuenta de Mercado Pago del consultorio.
    // Si Mercado Pago falla, la reserva se descarta (no quedó confirmada).
    let pago: { url: string; monto: number; venceAt: string } | null = null
    if (senaMonto) {
      try {
        const token = await tokenConsultorio(consultorio.id)
        if (!token) throw new Error('cuenta de Mercado Pago sin token vigente')
        const preferencia = await crearPreferencia({
          token,
          turnoId: turno.id,
          consultorioId: consultorio.id,
          consultorioNombre: consultorio.nombre,
          slug: consultorio.slug,
          codigo,
          monto: senaMonto,
          venceAt: senaVenceAt,
          email: datos.email,
        })
        pago = { url: preferencia.url, monto: senaMonto, venceAt: senaVenceAt.toISOString() }
      } catch (err) {
        await prisma.turno.delete({ where: { id: turno.id } })
        console.error('[reservas] no se pudo crear el cobro de la seña', { consultorioId: consultorio.id, message: err instanceof Error ? err.message : String(err) })
        return res.status(502).json({ error: 'No pudimos iniciar el pago de la seña. Probá de nuevo en unos minutos.' })
      }
    }
    await renumerarSesionesPaciente(consultorio.id, paciente.id)

    res.status(201).json({
      inicio: turno.inicio.toISOString(),
      fecha,
      hora: slot.hora,
      duracionMinutos: turno.duracionMinutos,
      profesional: nombreProfesional(turno.profesional),
      especialidad: turno.especialidad.nombre,
      modalidad: modalidad ?? consultorio.modalidadAtencion,
      codigo,
      pago,
    })
  } catch (err) {
    console.error('[reservas] failed to create reserva', { consultorioId: consultorio.id, errorCode: err instanceof Error ? err.name : 'unknown', message: err instanceof Error ? err.message : String(err) })
    res.status(500).json({ error: 'No pudimos registrar la reserva. Probá de nuevo en unos minutos.' })
  }
})

// Estado de una reserva por su código (al volver de Mercado Pago). Si trae
// payment_id y la seña sigue pendiente, se verifica el pago con Mercado Pago
// (por si el aviso del webhook todavía no llegó).
router.get('/:slug/reserva/:codigo', async (req, res) => {
  const consultorio = await consultorioPublico(req.params.slug)
  if (!consultorio) return res.status(404).json({ error: 'Esta página de reservas no está disponible.' })
  const buscar = () => prisma.turno.findFirst({
    where: { consultorioId: consultorio.id, reservaCodigo: req.params.codigo, eliminadoAt: null },
    include: { profesional: true, especialidad: true },
  })
  let turno = await buscar()
  if (!turno) return res.status(404).json({ error: 'No encontramos esa reserva.' })

  const paymentId = String(req.query.payment_id ?? '')
  if (turno.senaEstado === 'PENDIENTE' && /^\d+$/.test(paymentId)) {
    try {
      await procesarPago(consultorio.id, paymentId)
      turno = (await buscar()) ?? turno
    } catch (err) {
      console.error('[reservas] no se pudo verificar el pago', { consultorioId: consultorio.id, message: err instanceof Error ? err.message : String(err) })
    }
  }
  const vencida = turno.senaEstado === 'VENCIDA' || (turno.senaEstado === 'PENDIENTE' && !!turno.senaVenceAt && turno.senaVenceAt < new Date())
  res.json({
    estado: turno.estado === 'CANCELADO' && turno.senaEstado !== 'VENCIDA' ? 'CANCELADA' : vencida ? 'VENCIDA' : turno.senaEstado === 'PENDIENTE' ? 'PENDIENTE_PAGO' : 'CONFIRMADA',
    fecha: fechaLocal(turno.inicio, consultorio.zonaHoraria),
    hora: new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: consultorio.zonaHoraria }).format(turno.inicio),
    duracionMinutos: turno.duracionMinutos,
    profesional: nombreProfesional(turno.profesional),
    especialidad: turno.especialidad.nombre,
    modalidad: turno.modalidad ?? consultorio.modalidadAtencion,
    senaMonto: turno.senaMonto,
    senaEstado: turno.senaEstado,
  })
})

export default router
