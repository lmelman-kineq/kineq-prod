import type { Turno } from '../types/domain'
import { formatDateOnly, formatTimeOnly } from '../utils/dateFormat'
import { professionalName } from '../utils/professional'
import { mapEstadoToStatus, statusClass } from '../utils/turnoStatus'

type TurnoViewModalProps = {
  turno: Turno
  onClose: () => void
  /** Sin permiso de edición, no se muestra el lápiz. */
  onEdit?: (turno: Turno) => void
}

const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

const SENA_LABEL: Record<string, string> = { PENDIENTE: 'Pendiente de pago', PAGADA: 'Pagada', VENCIDA: 'Vencida' }

// Solo lectura: tocar un turno en Paciente → Turnos abre esto (antes iba
// directo a "Editar turno"). El lápiz es el camino a la edición — mismo
// criterio que PatientViewModal.
export default function TurnoViewModal({ turno, onClose, onEdit }: TurnoViewModalProps) {
  const status = mapEstadoToStatus(turno.estado)
  const fin = new Date(new Date(turno.inicio).getTime() + turno.duracionMinutos * 60_000).toISOString()
  const sesion = turno.esSesionConsulta ? 'Consulta' : turno.numeroSesion ? `Sesión ${turno.numeroSesion}` : '—'

  const campos: Array<[string, React.ReactNode]> = [
    ['Fecha', formatDateOnly(turno.inicio)],
    ['Horario', `${formatTimeOnly(turno.inicio)} – ${formatTimeOnly(fin)} (${turno.duracionMinutos} min)`],
    ['Profesional', professionalName(turno.profesional)],
    ['Especialidad', (
      <span className="turnos-specialty-cell">
        <span className="turnos-specialty-dot" style={{ backgroundColor: turno.especialidad?.color }} />
        {turno.especialidad?.nombre ?? '—'}
      </span>
    )],
    ['Sesión', sesion],
    ['Estado', <span className={`turnos-status-pill turnos-status-pill--${statusClass(status)}`}>{status}</span>],
  ]
  if (turno.motivoReprogramacion) campos.push(['Justificación', turno.motivoReprogramacion])
  if (turno.monto != null) campos.push(['Monto', pesos(turno.monto)])
  if (turno.senaEstado) campos.push(['Seña', `${SENA_LABEL[turno.senaEstado] ?? turno.senaEstado}${turno.senaMonto ? ` · ${pesos(turno.senaMonto)}` : ''}`])
  if (turno.obraSocial) campos.push(['Obra social', turno.obraSocial.nombre])
  if (turno.notas) campos.push(['Notas', turno.notas])

  return (
    <div className="modal-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-header-title">
            <span className="modal-header-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /><path d="M4 10h16M8 3v4M16 3v4" /></svg>
            </span>
            <div>
              <h3>Turno</h3>
              <p>{formatDateOnly(turno.inicio)} · {formatTimeOnly(turno.inicio)}</p>
            </div>
          </div>
          <div className="modal-header-actions">
            {onEdit ? (
              <button type="button" className="modal-icon-button" aria-label="Editar turno" title="Editar turno" onClick={() => onEdit(turno)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
            ) : null}
            <button type="button" className="close-button" aria-label="Cerrar" onClick={onClose}>&times;</button>
          </div>
        </div>

        <div className="modal-body">
          <div className="details-body patient-view-body">
            {campos.map(([label, value]) => (
              <div key={label} className={`patient-view-field${label === 'Notas' || label === 'Justificación' ? ' patient-view-field--observaciones' : ''}`}>
                <p className="details-label">{label}</p>
                <p>{value}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  )
}
