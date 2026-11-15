import { describe, it, expect } from 'vitest'
import { textColorOn } from './specialtyColors'

describe('textColorOn', () => {
  it('texto oscuro sobre colores claros', () => {
    expect(textColorOn('#fde047')).toBe('#1f2937')
    expect(textColorOn('#FFFFFF')).toBe('#1f2937')
  })
  it('mantiene el texto blanco del CSS sobre colores oscuros y tokens', () => {
    expect(textColorOn('#5b21b6')).toBeUndefined()
    expect(textColorOn('#d97706')).toBeUndefined()
    expect(textColorOn('var(--appointment-purple)')).toBeUndefined()
  })
})
