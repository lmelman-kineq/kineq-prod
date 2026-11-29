// Cálculo de horarios disponibles para la reserva online (página pública por
// consultorio). Funciones puras, sin base: la ruta junta franjas, turnos
// ocupados y configuración, y esto decide qué horarios se ofrecen.
//
// Todo horario de agenda se expresa como "hora de pared" del consultorio
// (Consultorio.zonaHoraria) y se convierte a instantes UTC acá, nunca con la
// zona del servidor. Mismo truco que frontend/src/utils/timezone.ts
// (zonedTimeToUtcIso), para que agenda interna y página pública coincidan.

export type Franja = { desde: string; hasta: string } // 'HH:MM', hasta exclusivo
export type Intervalo = { inicio: Date; fin: Date }
export type Slot = { hora: string; inicio: Date }

const MIN_MS = 60 * 1000

function minutosDelDia(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

function hhmm(minutos: number): string {
  return `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`
}

function horaDePared(instante: Date, zonaHoraria: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zonaHoraria, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(instante)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'))
}

/** Fecha 'YYYY-MM-DD' + 'HH:MM' de pared en `zonaHoraria` → instante UTC. */
export function horaLocalAUtc(fecha: string, hora: string, zonaHoraria: string): Date {
  const [y, mo, d] = fecha.split('-').map(Number)
  const [h, mi] = hora.split(':').map(Number)
  const ingenuo = Date.UTC(y, mo - 1, d, h, mi)
  // Corrige por el offset de la zona en ese momento (dos pasadas cubren DST).
  let utc = ingenuo - (horaDePared(new Date(ingenuo), zonaHoraria) - ingenuo)
  utc = ingenuo - (horaDePared(new Date(utc), zonaHoraria) - utc)
  return new Date(utc)
}

/** 0 = domingo … 6 = sábado, de una fecha de calendario 'YYYY-MM-DD'. */
export function diaSemana(fecha: string): number {
  const [y, mo, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay()
}

/**
 * Horarios ofrecibles de un profesional en una fecha. Un horario arranca cada
 * `duracionMin + intervaloMin` desde el inicio de cada franja, tiene que
 * terminar dentro de la franja, no pisar ningún turno ocupado y respetar la
 * anticipación mínima respecto de `ahora`.
 */
export function slotsDelDia(opts: {
  fecha: string
  zonaHoraria: string
  franjas: Franja[]
  duracionMin: number
  intervaloMin: number
  ocupados: Intervalo[]
  ahora: Date
  anticipacionMin: number
}): Slot[] {
  const { fecha, zonaHoraria, franjas, duracionMin, intervaloMin, ocupados, ahora, anticipacionMin } = opts
  const paso = duracionMin + intervaloMin
  if (duracionMin <= 0 || paso <= 0) return []
  const minimo = ahora.getTime() + anticipacionMin * MIN_MS
  const slots: Slot[] = []

  for (const franja of [...franjas].sort((a, b) => a.desde.localeCompare(b.desde))) {
    const fin = minutosDelDia(franja.hasta)
    for (let m = minutosDelDia(franja.desde); m + duracionMin <= fin; m += paso) {
      const hora = hhmm(m)
      const inicio = horaLocalAUtc(fecha, hora, zonaHoraria)
      const finSlot = inicio.getTime() + duracionMin * MIN_MS
      if (inicio.getTime() < minimo) continue
      if (ocupados.some((o) => inicio.getTime() < o.fin.getTime() && finSlot > o.inicio.getTime())) continue
      if (!slots.some((s) => s.hora === hora)) slots.push({ hora, inicio })
    }
  }
  return slots
}

/** Fecha de calendario 'YYYY-MM-DD' de un instante, en `zonaHoraria`. */
export function fechaLocal(instante: Date, zonaHoraria: string): string {
  return new Date(horaDePared(instante, zonaHoraria)).toISOString().slice(0, 10)
}

/** 'YYYY-MM-DD' + n días (aritmética de calendario, sin zona horaria). */
export function sumarDias(fecha: string, dias: number): string {
  const [y, mo, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, mo - 1, d + dias)).toISOString().slice(0, 10)
}
