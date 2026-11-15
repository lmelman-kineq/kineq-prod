import { describe, it, expect } from 'vitest'
import { especialidadAjustada, especialidadesPermitidas } from './turnoEspecialidades'

const PSICO = { id: 1, name: 'Psicología' }
const PSICOPED = { id: 2, name: 'Psicopedagogía' }
const KINE = { id: 3, name: 'Kinesiología' }
const TODAS = [PSICO, PSICOPED, KINE]

describe('especialidadesPermitidas', () => {
  it('profesional con una especialidad: solo esa', () => {
    expect(especialidadesPermitidas(TODAS, [1], true)).toEqual([PSICO])
  })

  it('profesional con varias: solo esas', () => {
    expect(especialidadesPermitidas(TODAS, [1, 2], true)).toEqual([PSICO, PSICOPED])
    expect(especialidadesPermitidas(TODAS, [1, 2], false)).toEqual([PSICO, PSICOPED])
  })

  it('sin especialidades asignadas: ninguna para rol Profesional, todas para administración', () => {
    expect(especialidadesPermitidas(TODAS, [], true)).toEqual([])
    expect(especialidadesPermitidas(TODAS, undefined, false)).toEqual(TODAS)
  })

  it('ignora asignaciones a especialidades que ya no están en el catálogo visible', () => {
    expect(especialidadesPermitidas(TODAS, [99], true)).toEqual([])
  })

  it('conserva visible la especialidad actual aunque ya no esté asignada', () => {
    expect(especialidadesPermitidas(TODAS, [1], true, 3)).toEqual([PSICO, KINE])
    expect(especialidadesPermitidas(TODAS, [1], true, 1)).toEqual([PSICO])
  })
})

describe('especialidadAjustada', () => {
  it('mantiene la actual si sigue permitida', () => {
    expect(especialidadAjustada([PSICO, PSICOPED], 2)).toBe(2)
  })
  it('preselecciona la única permitida', () => {
    expect(especialidadAjustada([PSICO], 3)).toBe(1)
  })
  it('con varias y la actual no permitida, obliga a elegir', () => {
    expect(especialidadAjustada([PSICO, PSICOPED], 3)).toBe(0)
    expect(especialidadAjustada([], 3)).toBe(0)
  })
})
