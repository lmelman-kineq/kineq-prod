import type { TurnosPageItem } from './TurnosPage'
import { statusClass } from '../utils/turnoStatus'

// Vista "Lista" del calendario de Home: los turnos del día agrupados por
// horario (hora a la izquierda, pacientes de ese horario apilados), pensada
// para recorrer el día de un vistazo, sobre todo desde el celular.

type DayListViewProps = {
  turnos: TurnosPageItem[]
  selectedTurnoId: number
  specialtyColor: (turno: TurnosPageItem) => string
  onSelectTurno: (turno: TurnosPageItem, x: number, y: number) => void
  onContextMenuTurno: (turno: TurnosPageItem, x: number, y: number) => void
}

function sessionLabel(turno: TurnosPageItem): string | null {
  if (turno.esSesionConsulta) return 'Consulta'
  if (turno.sessionNumber) return `Sesión ${turno.sessionNumber}`
  return null
}

export default function DayListView({ turnos, selectedTurnoId, specialtyColor, onSelectTurno, onContextMenuTurno }: DayListViewProps) {
  if (turnos.length === 0) {
    return (
      <div className="turnos-table-message day-list-empty">
        <strong>Sin turnos para este día.</strong>
      </div>
    )
  }

  const groups = new Map<string, TurnosPageItem[]>()
  for (const turno of turnos) groups.set(turno.time, [...(groups.get(turno.time) ?? []), turno])
  const activos = turnos.filter((t) => t.status !== 'Cancelado' && t.status !== 'Reprogramado').length

  return (
    <div className="day-list">
      <p className="day-list-summary">
        {activos === 1 ? '1 turno' : `${activos} turnos`}
        {activos !== turnos.length ? ` · ${turnos.length - activos} cancelados o reprogramados` : ''}
      </p>
      <div className="day-list-card">
        {[...groups.entries()].map(([time, items]) => (
          <section key={time} className="day-list-group">
            <span className="day-list-time">{time}</span>
            <div className="day-list-items">
              {(() => {
                // Línea gris del horario (como la referencia): especialidad y
                // profesional del primer turno; una fila que difiere muestra
                // la suya debajo del nombre.
                const metaDe = (t: TurnosPageItem) => [t.specialtyName, t.professionalDisplayCompact].filter(Boolean).join(' · ')
                const metaGrupo = metaDe(items[0])
                return (
                  <>
                    {metaGrupo ? (
                      <p className="day-list-meta">
                        <span className="day-list-dot" style={{ backgroundColor: specialtyColor(items[0]) }} aria-hidden="true" />
                        {metaGrupo}
                      </p>
                    ) : null}
                    {items.map((turno) => {
                      const session = sessionLabel(turno)
                      const meta = metaDe(turno)
                      return (
                        <button
                          key={turno.id}
                          type="button"
                          className={`day-list-item turno-card--estado-${statusClass(turno.status)} ${turno.id === selectedTurnoId ? 'selected' : ''}`}
                          onClick={(event) => onSelectTurno(turno, event.clientX, event.clientY)}
                          onContextMenu={(event) => {
                            event.preventDefault()
                            onContextMenuTurno(turno, event.clientX, event.clientY)
                          }}
                        >
                          <span className="day-list-main">
                            <strong>{turno.patientDisplay}</strong>
                            {meta && meta !== metaGrupo ? <small>{meta}</small> : null}
                          </span>
                          <span className="day-list-side">
                            {turno.status !== 'Asignado' ? (
                              <>
                                <span className={`turnos-status-pill turnos-status-pill--${statusClass(turno.status)}`}>{turno.status}</span>
                                <span className={`day-list-status-dot turno-card-status-dot--${statusClass(turno.status)}`} title={turno.status} aria-label={turno.status} />
                              </>
                            ) : null}
                            {session ? (
                              <span className={`day-list-session ${turno.sessionNumber === 1 && !turno.esSesionConsulta ? 'day-list-session--first' : ''}`}>{session}</span>
                            ) : null}
                          </span>
                        </button>
                      )
                    })}
                  </>
                )
              })()}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
