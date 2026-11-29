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

export default router
