import type { EstadoTurno } from './generated/prisma/enums'
import prisma from './prisma'

// Numeración automática de sesiones por "pack" de tratamiento.
//
// Una sola numeración consecutiva por paciente (el diagnóstico no
// interviene desde 2026-12-02). Vuelve a 1 solo en dos casos: un comienzo de
// pack automático (más de `Consultorio.diasCortePack` días sin turnos que
// cuenten) o un turno marcado a mano como "Comienzo de módulo"
// (`Turno.inicioModulo`); los siguientes siguen numerando desde ahí.
//
// `numeroSesion` es siempre derivado: se recalcula para todo el paciente
// cada vez que algo que lo afecta cambia (crear/editar/reprogramar/
// cancelar/eliminar turnos, cambiar de diagnóstico, cambiar el corte). No
// consumen número — y quedan en null — los turnos CANCELADO/REPROGRAMADO y
// las sesiones de consulta. AUSENTE sí consume (sesión perdida del plan).

const ESTADOS_SIN_NUMERO: EstadoTurno[] = ['CANCELADO', 'REPROGRAMADO']
const MS_POR_DIA = 24 * 60 * 60 * 1000

export type TurnoParaNumerar = {
  id: number
  grupoId: number | null
  inicio: Date
  estado: EstadoTurno
  esSesionConsulta: boolean
  inicioModulo?: boolean
}

// Actualización (2026-12-02): el diagnóstico ya NO separa la numeración. Es
// una sola cuenta consecutiva por paciente, que vuelve a 1 solo en un
// "Comienzo de módulo" (marca manual) o un comienzo de pack (más de
// `diasCortePack` días sin sesiones). `grupoId` se conserva en el tipo por
// compatibilidad con quien lo pasa, pero no interviene.
export function calcularNumerosSesion(turnos: TurnoParaNumerar[], diasCortePack: number): Map<number, number | null> {
  const ordenados = [...turnos].sort((a, b) => a.inicio.getTime() - b.inicio.getTime() || a.id - b.id)
  let previo: { numero: number; ultimoInicio: number } | null = null
  const resultado = new Map<number, number | null>()

  for (const turno of ordenados) {
    if (turno.esSesionConsulta || ESTADOS_SIN_NUMERO.includes(turno.estado)) {
      resultado.set(turno.id, null)
      continue
    }
    const inicio = turno.inicio.getTime()
    const nuevoPack: boolean = !previo || turno.inicioModulo === true || inicio - previo.ultimoInicio > diasCortePack * MS_POR_DIA
    const numero: number = nuevoPack || !previo ? 1 : previo.numero + 1
    previo = { numero, ultimoInicio: inicio }
    resultado.set(turno.id, numero)
  }

  return resultado
}

// ponytail: recalcula todos los turnos del paciente en cada cambio — son
// decenas por paciente; si algún día son miles, acotar al grupo afectado.
export async function renumerarSesionesPaciente(consultorioId: number, pacienteId: number): Promise<void> {
  const [consultorio, turnos] = await Promise.all([
    prisma.consultorio.findUnique({ where: { id: consultorioId }, select: { diasCortePack: true } }),
    prisma.turno.findMany({
      where: { consultorioId, pacienteId, eliminadoAt: null },
      select: { id: true, grupoId: true, inicio: true, estado: true, esSesionConsulta: true, inicioModulo: true, numeroSesion: true },
    }),
  ])
  if (!consultorio) return

  const numeros = calcularNumerosSesion(turnos, consultorio.diasCortePack)
  const cambios = turnos.filter((turno) => (numeros.get(turno.id) ?? null) !== turno.numeroSesion)
  if (cambios.length === 0) return

  await prisma.$transaction(
    cambios.map((turno) => prisma.turno.update({ where: { id: turno.id }, data: { numeroSesion: numeros.get(turno.id) ?? null } })),
  )
}

export async function renumerarSesionesConsultorio(consultorioId: number): Promise<void> {
  const pacientes = await prisma.turno.findMany({ where: { consultorioId, eliminadoAt: null }, select: { pacienteId: true }, distinct: ['pacienteId'] })
  for (const { pacienteId } of pacientes) await renumerarSesionesPaciente(consultorioId, pacienteId)
}
