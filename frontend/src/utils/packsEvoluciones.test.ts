import { describe, expect, it } from 'vitest'
import type { Evolucion } from '../types/domain'
import { inicioPackIds } from './packsEvoluciones'

function ev(id: number, fecha: string, grupoId: number | null): Evolucion {
  return { id, consultorioId: 1, pacienteId: 1, profesionalId: 1, grupoId, contenido: '', createdAt: `${fecha}T12:00:00Z`, updatedAt: `${fecha}T12:00:00Z` }
}

describe('inicioPackIds', () => {
  it('marca la primera del paciente y la primera tras un hueco largo; el diagnóstico no abre pack', () => {
    const evoluciones = [
      ev(1, '2026-01-10', 1),
      ev(2, '2026-01-17', 1),
      ev(3, '2026-01-20', 2), // otro diagnóstico: ya no abre pack
      ev(4, '2026-07-01', 1), // vuelve 5 meses después: pack nuevo
      ev(5, '2026-07-08', 1),
      ev(6, '2026-07-09', null),
    ]
    expect([...inicioPackIds(evoluciones, 60)].sort()).toEqual([1, 4])
  })

  it('una sesión de consulta no abre pack: la siguiente sesión real sí', () => {
    const consulta = { ...ev(1, '2026-09-02', 1), turno: { esSesionConsulta: true, numeroSesion: null } }
    const evoluciones = [consulta, ev(2, '2026-09-23', 1), ev(3, '2026-09-30', 1)]
    expect([...inicioPackIds(evoluciones, 60)]).toEqual([2])
  })

  it('con turno manda la numeración del turno (incluida la marca manual de módulo), no la fecha', () => {
    const evoluciones = [
      { ...ev(1, '2026-03-01', 1), turno: { esSesionConsulta: false, numeroSesion: 1 } },
      { ...ev(2, '2026-03-08', 1), turno: { esSesionConsulta: false, numeroSesion: 2 } },
      // mismo diagnóstico, sin hueco, pero el turno fue marcado "Comienzo de módulo"
      { ...ev(3, '2026-03-15', 1), turno: { esSesionConsulta: false, numeroSesion: 1 } },
    ]
    expect([...inicioPackIds(evoluciones, 60)].sort()).toEqual([1, 3])
  })

  it('no depende del orden de entrada (la tabla viene más reciente primero)', () => {
    const evoluciones = [ev(2, '2026-01-17', 1), ev(1, '2026-01-10', 1)]
    expect([...inicioPackIds(evoluciones, 60)]).toEqual([1])
  })
})
