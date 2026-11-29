import { describe, it, expect } from 'vitest'
import { diaSemana, fechaLocal, horaLocalAUtc, slotsDelDia, sumarDias } from './disponibilidad'

const BA = 'America/Argentina/Buenos_Aires'
const base = {
  fecha: '2026-12-01', // martes
  zonaHoraria: BA,
  franjas: [{ desde: '09:00', hasta: '12:00' }],
  duracionMin: 30,
  intervaloMin: 0,
  ocupados: [],
  ahora: new Date('2026-11-28T12:00:00Z'),
  anticipacionMin: 0,
}
const horas = (s: { hora: string }[]) => s.map((x) => x.hora)

describe('horaLocalAUtc / diaSemana', () => {
  it('convierte la hora de pared del consultorio a UTC (Buenos Aires = UTC-3)', () => {
    expect(horaLocalAUtc('2026-12-01', '09:30', BA)).toEqual(new Date('2026-12-01T12:30:00Z'))
    expect(horaLocalAUtc('2026-12-01', '22:30', BA)).toEqual(new Date('2026-12-02T01:30:00Z'))
    expect(horaLocalAUtc('2026-12-01', '09:00', 'UTC')).toEqual(new Date('2026-12-01T09:00:00Z'))
  })
  it('respeta horario de verano (Madrid: UTC+1 en invierno, UTC+2 en verano)', () => {
    expect(horaLocalAUtc('2026-01-15', '10:00', 'Europe/Madrid')).toEqual(new Date('2026-01-15T09:00:00Z'))
    expect(horaLocalAUtc('2026-07-15', '10:00', 'Europe/Madrid')).toEqual(new Date('2026-07-15T08:00:00Z'))
  })
  it('fecha local de un instante y suma de días', () => {
    expect(fechaLocal(new Date('2026-12-02T01:30:00Z'), BA)).toBe('2026-12-01') // 22:30 del 1/12 en BA
    expect(fechaLocal(new Date('2026-12-02T01:30:00Z'), 'UTC')).toBe('2026-12-02')
    expect(sumarDias('2026-12-30', 3)).toBe('2027-01-02')
  })
  it('día de la semana de la fecha de calendario', () => {
    expect(diaSemana('2026-12-01')).toBe(2)
    expect(diaSemana('2026-12-06')).toBe(0)
  })
})

describe('slotsDelDia', () => {
  it('horarios cada duración + intervalo, terminando dentro de la franja', () => {
    expect(horas(slotsDelDia(base))).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'])
    expect(horas(slotsDelDia({ ...base, duracionMin: 45, intervaloMin: 15 }))).toEqual(['09:00', '10:00', '11:00'])
    expect(horas(slotsDelDia({ ...base, duracionMin: 50 }))).toEqual(['09:00', '09:50', '10:40'])
  })

  it('varias franjas (mañana y tarde) y sin duplicados', () => {
    const franjas = [{ desde: '14:00', hasta: '15:00' }, { desde: '09:00', hasta: '10:00' }, { desde: '09:00', hasta: '10:00' }]
    expect(horas(slotsDelDia({ ...base, franjas }))).toEqual(['09:00', '09:30', '14:00', '14:30'])
  })

  it('saca los horarios que pisan un turno ocupado (intervalos semiabiertos)', () => {
    const ocupados = [{ inicio: new Date('2026-12-01T13:00:00Z'), fin: new Date('2026-12-01T13:45:00Z') }] // 10:00–10:45 local
    expect(horas(slotsDelDia({ ...base, ocupados }))).toEqual(['09:00', '09:30', '11:00', '11:30'])
  })

  it('respeta la anticipación mínima y no ofrece horarios pasados', () => {
    const ahora = new Date('2026-12-01T13:10:00Z') // 10:10 local
    expect(horas(slotsDelDia({ ...base, ahora }))).toEqual(['10:30', '11:00', '11:30'])
    expect(horas(slotsDelDia({ ...base, ahora, anticipacionMin: 60 }))).toEqual(['11:30'])
  })

  it('devuelve el instante UTC de cada horario', () => {
    expect(slotsDelDia(base)[0].inicio).toEqual(new Date('2026-12-01T12:00:00Z'))
  })

  it('sin franjas o duración inválida: nada', () => {
    expect(slotsDelDia({ ...base, franjas: [] })).toEqual([])
    expect(slotsDelDia({ ...base, duracionMin: 0 })).toEqual([])
  })
})
