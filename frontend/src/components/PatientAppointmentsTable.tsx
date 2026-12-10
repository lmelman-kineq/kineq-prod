import type { Turno } from '../types/domain'
import { formatDateOnly, formatTimeOnly } from '../utils/dateFormat'
import { professionalName, professionalNameCompact } from '../utils/professional'
import { mapEstadoToStatus, statusClass } from '../utils/turnoStatus'

type PatientAppointmentsTableProps = {
  turnos: Turno[]
  /** Tocar la fila: ver el turno (solo lectura). */
  onViewTurno?: (turno: Turno) => void
  /** Lápiz de la fila: editar directo. Sin permiso, no se muestra. */
  onEditTurno?: (turno: Turno) => void
}

function formatMonto(monto: number | null | undefined): string {
  if (monto == null) return '—'
  return `$${monto.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export default function PatientAppointmentsTable({ turnos, onViewTurno, onEditTurno }: PatientAppointmentsTableProps) {
  if (turnos.length === 0) {
    return (
      <div className="turnos-table-message">
        <strong>Sin turnos registrados.</strong>
        <span>Los turnos del paciente van a aparecer acá.</span>
      </div>
    )
  }

  const sorted = [...turnos].sort((a, b) => new Date(b.inicio).getTime() - new Date(a.inicio).getTime())

  return (
    <div className="turnos-table-scroll">
      <table className="turnos-table patient-turnos-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Profesional</th>
            <th>Especialidad</th>
            <th>Sesión</th>
            <th>Monto</th>
            <th>Estado</th>
            {onEditTurno ? <th aria-label="Acciones" /> : null}
          </tr>
        </thead>
        <tbody>
          {sorted.map((turno) => (
            <tr
              key={turno.id}
              tabIndex={onViewTurno ? 0 : undefined}
              onClick={() => onViewTurno?.(turno)}
              onKeyDown={(event) => {
                if (onViewTurno && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  onViewTurno(turno)
                }
              }}
            >
              <td>
                <strong>{formatDateOnly(turno.inicio)}</strong>
                <small>{formatTimeOnly(turno.inicio)}</small>
              </td>
              <td data-label="Profesional" className="patient-turnos-cell-truncate" title={professionalName(turno.profesional)}>
                {professionalNameCompact(turno.profesional)}
              </td>
              <td data-label="Especialidad" className="patient-turnos-cell-truncate" title={turno.especialidad?.nombre ?? '—'}>
                <span className="turnos-specialty-cell">
                  <span className="turnos-specialty-dot" style={{ backgroundColor: turno.especialidad?.color }} />
                  {turno.especialidad?.nombre ?? '—'}
                </span>
              </td>
              <td data-label="Sesión">{turno.numeroSesion ?? '—'}</td>
              <td data-label="Monto" className={turno.monto == null ? 'patient-turnos-cell--empty' : undefined}>{formatMonto(turno.monto)}</td>
              <td data-label="Estado">
                <span className={`turnos-status-pill turnos-status-pill--${statusClass(mapEstadoToStatus(turno.estado))}`}>
                  {mapEstadoToStatus(turno.estado)}
                </span>
              </td>
              {onEditTurno ? (
                <td className="turnos-actions-cell patient-turnos-edit-cell">
                  <button
                    type="button"
                    className="icon-button patient-turnos-edit-button"
                    aria-label="Editar turno"
                    title="Editar turno"
                    onClick={(event) => { event.stopPropagation(); onEditTurno(turno) }}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
