// Especialidades que se ofrecen en el formulario de Turno según el
// profesional elegido. Profesional sin especialidades asignadas:
//   - rol PROFESIONAL → ninguna (el backend también lo rechaza);
//   - Administración/Recepción/Supervisor → todas, para que un profesional
//     sin configurar no bloquee la agenda (el backend no restringe estos roles).
// `actualId` se conserva siempre visible (ej. un turno viejo con una
// especialidad que el profesional ya no tiene), para no mostrar un campo vacío.
export function especialidadesPermitidas<T extends { id: number }>(
  todas: T[],
  asignadasIds: number[] | undefined,
  esRolProfesional: boolean,
  actualId?: number,
): T[] {
  const asignadas = todas.filter((e) => asignadasIds?.includes(e.id))
  const base = asignadas.length > 0 || esRolProfesional ? asignadas : todas
  const actual = todas.find((e) => e.id === actualId)
  return actual && !base.includes(actual) ? [...base, actual] : base
}

// Especialidad a dejar elegida al cambiar de profesional: la actual si sigue
// permitida, la única si hay una sola, o ninguna (0) para obligar a elegir.
export function especialidadAjustada(permitidas: { id: number }[], actualId: number): number {
  if (permitidas.some((e) => e.id === actualId)) return actualId
  return permitidas.length === 1 ? permitidas[0].id : 0
}
