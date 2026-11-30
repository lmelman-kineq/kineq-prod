import { Router } from 'express'
import prisma from './prisma'
import { RolUsuario } from './generated/prisma/client'
import { requireRole } from './auth'

// Franjas semanales de disponibilidad para la reserva online (Configuración →
// Reservas online). profesionalId null = horario base del consultorio; un
// profesional con franjas propias usa solo esas. Ver disponibilidad.ts.

const router = Router()

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

export type FranjaInput = { diaSemana: number; desde: string; hasta: string }

// Pura: null si las franjas son válidas, si no el mensaje de error.
export function validarFranjas(franjas: unknown): string | null {
  if (!Array.isArray(franjas)) return 'franjas debe ser una lista'
  if (franjas.length > 70) return 'demasiadas franjas'
  for (const f of franjas as FranjaInput[]) {
    if (!f || !Number.isInteger(f.diaSemana) || f.diaSemana < 0 || f.diaSemana > 6) return 'día de la semana inválido'
    if (typeof f.desde !== 'string' || typeof f.hasta !== 'string' || !HHMM.test(f.desde) || !HHMM.test(f.hasta)) return 'horario inválido (HH:MM)'
    if (f.desde >= f.hasta) return `el horario ${f.desde}–${f.hasta} termina antes de empezar`
  }
  const porDia = new Map<number, FranjaInput[]>()
  for (const f of franjas as FranjaInput[]) porDia.set(f.diaSemana, [...(porDia.get(f.diaSemana) ?? []), f])
  for (const lista of porDia.values()) {
    const orden = [...lista].sort((a, b) => a.desde.localeCompare(b.desde))
    for (let i = 1; i < orden.length; i++) {
      if (orden[i].desde < orden[i - 1].hasta) return `los horarios ${orden[i - 1].desde}–${orden[i - 1].hasta} y ${orden[i].desde}–${orden[i].hasta} se superponen`
    }
  }
  return null
}

router.get('/', async (req, res) => {
  const consultorioId = req.usuario!.consultorioId
  const franjas = await prisma.disponibilidadHoraria.findMany({
    where: { consultorioId },
    select: { profesionalId: true, diaSemana: true, desde: true, hasta: true },
    orderBy: [{ diaSemana: 'asc' }, { desde: 'asc' }],
  })
  res.json(franjas)
})

// Reemplaza todas las franjas de un dueño (consultorio o un profesional).
// Lista vacía para un profesional = vuelve a usar el horario del consultorio.
router.put('/', requireRole(RolUsuario.ADMINISTRADOR), async (req, res) => {
  const consultorioId = req.usuario!.consultorioId
  const profesionalId = req.body.profesionalId == null ? null : Number(req.body.profesionalId)
  const error = validarFranjas(req.body.franjas)
  if (error) return res.status(400).json({ error })

  if (profesionalId !== null) {
    const profesional = await prisma.profesional.findFirst({ where: { id: profesionalId, consultorioId }, select: { id: true } })
    if (!profesional) return res.status(404).json({ error: 'profesional not found in consultorio' })
  }

  const franjas = req.body.franjas as FranjaInput[]
  try {
    await prisma.$transaction([
      prisma.disponibilidadHoraria.deleteMany({ where: { consultorioId, profesionalId } }),
      prisma.disponibilidadHoraria.createMany({
        data: franjas.map((f) => ({ consultorioId, profesionalId, diaSemana: f.diaSemana, desde: f.desde, hasta: f.hasta })),
      }),
    ])
    res.json({ ok: true })
  } catch (err) {
    console.error('failed to save disponibilidad', err)
    res.status(500).json({ error: 'failed to save disponibilidad' })
  }
})

// Fechas bloqueadas (feriados, vacaciones, cierres): ese día no se ofrecen
// turnos online. Rango de fechas de calendario, ambos extremos incluidos.
const FECHA = /^\d{4}-\d{2}-\d{2}$/

router.get('/bloqueos', async (req, res) => {
  const bloqueos = await prisma.fechaBloqueada.findMany({
    where: { consultorioId: req.usuario!.consultorioId },
    select: { id: true, desde: true, hasta: true, motivo: true },
    orderBy: { desde: 'asc' },
  })
  res.json(bloqueos)
})

router.post('/bloqueos', requireRole(RolUsuario.ADMINISTRADOR), async (req, res) => {
  const desde = String(req.body.desde ?? '')
  const hasta = String(req.body.hasta || desde)
  const motivo = String(req.body.motivo ?? '').trim().slice(0, 120) || null
  if (!FECHA.test(desde) || !FECHA.test(hasta) || Number.isNaN(Date.parse(desde)) || Number.isNaN(Date.parse(hasta))) {
    return res.status(400).json({ error: 'Elegí una fecha válida.' })
  }
  if (hasta < desde) return res.status(400).json({ error: 'La fecha "hasta" no puede ser anterior a "desde".' })
  const bloqueo = await prisma.fechaBloqueada.create({
    data: { consultorioId: req.usuario!.consultorioId, desde, hasta, motivo },
    select: { id: true, desde: true, hasta: true, motivo: true },
  })
  res.status(201).json(bloqueo)
})

router.delete('/bloqueos/:id', requireRole(RolUsuario.ADMINISTRADOR), async (req, res) => {
  const { count } = await prisma.fechaBloqueada.deleteMany({ where: { id: Number(req.params.id), consultorioId: req.usuario!.consultorioId } })
  if (count === 0) return res.status(404).json({ error: 'bloqueo not found' })
  res.status(204).end()
})

export default router
