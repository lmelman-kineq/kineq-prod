export const SPECIALTY_COLOR_TOKENS = [
  'var(--appointment-purple)',
  'var(--appointment-teal)',
  'var(--appointment-red)',
  'var(--appointment-amber)',
  'var(--appointment-sky)',
  'var(--appointment-pink)',
]

// Texto oscuro sobre colores claros elegidos a mano (los 6 tokens son
// oscuros y siguen con el texto blanco del CSS). Solo evalúa hex #rrggbb;
// para cualquier otro valor devuelve undefined (se mantiene el CSS).
export function textColorOn(background: string): string | undefined {
  const match = /^#([0-9a-f]{6})$/i.exec(background)
  if (!match) return undefined
  const n = parseInt(match[1], 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  // Luminancia percibida (YIQ), umbral estándar 150 sobre 255.
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#1f2937' : undefined
}

export function getSpecialtyColor(index: number) {
  return SPECIALTY_COLOR_TOKENS[index % SPECIALTY_COLOR_TOKENS.length]
}
