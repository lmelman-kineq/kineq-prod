import { Fragment, useState, type CSSProperties, type SVGProps } from 'react'
import type { Evolucion, GrupoEvolucion } from '../types/domain'
import { formatDateTime } from '../utils/dateFormat'
import { professionalName, professionalNameCompact } from '../utils/professional'
import { sanitizeRichTextHtml } from '../utils/richTextSanitize'
import { esEvolucionDeConsulta } from '../utils/packsEvoluciones'
import { useIsMobile } from '../hooks/useIsMobile'
import RichTextEditor from './RichTextEditor'
import EvolucionContent from './EvolucionContent'
import EvolucionImages from './EvolucionImages'
import DiagnosticoSelect from './DiagnosticoSelect'

export function GrupoChip({ grupo }: { grupo: GrupoEvolucion | null | undefined }) {
  if (!grupo) return <span className="grupo-evolucion-chip grupo-evolucion-chip--none">Sin diagnóstico</span>
  return (
    <span className="grupo-evolucion-chip" title={grupo.nombre}>
      <span className="grupo-evolucion-dot" style={{ backgroundColor: grupo.color }} aria-hidden="true" />
      <span className="grupo-evolucion-chip-nombre">{grupo.nombre}</span>
    </span>
  )
}

export function EditIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  )
}

export function TrashIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path d="M4 7h16" />
      <path d="M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" />
      <path d="M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13" />
    </svg>
  )
}

type EvolutionTableProps = {
  evoluciones: Evolucion[]
  /** Evoluciones que abren un pack de sesiones (ver utils/packsEvoluciones.ts). */
  inicioPackIds?: Set<number>
  canEdit: (evolucion: Evolucion) => boolean
  editingId: number | null
  editingText: string
  editingHtml?: string
  onStartEdit: (evolucion: Evolucion) => void
  onCancelEdit: () => void
  onChangeEditingText: (text: string) => void
  onChangeEditingHtml?: (html: string, plainText: string) => void
  onSaveEdit: () => void
  onDelete: (evolucion: Evolucion) => void
  saving: boolean
  error: string | null
  emptyTitle?: string
  emptyHint?: string
  grupos?: GrupoEvolucion[]
  editingGrupoId?: number | null
  onChangeEditingGrupoId?: (id: number | null) => void
  onCreateGrupo?: (nombre: string) => Promise<GrupoEvolucion>
  onAddImages?: (evolucion: Evolucion, files: File[]) => void
  onRemoveImage?: (evolucion: Evolucion, imagenId: number) => void
  imagesUploading?: boolean
  imagesError?: string | null
}

export default function EvolutionTable({
  evoluciones,
  inicioPackIds,
  canEdit,
  editingId,
  editingText,
  editingHtml = '',
  onStartEdit,
  onCancelEdit,
  onChangeEditingText,
  onChangeEditingHtml,
  onSaveEdit,
  onDelete,
  saving,
  error,
  emptyTitle = 'Sin evoluciones registradas.',
  emptyHint = 'Las notas clínicas del paciente van a aparecer acá.',
  grupos = [],
  editingGrupoId = null,
  onChangeEditingGrupoId,
  onCreateGrupo,
  onAddImages,
  onRemoveImage,
  imagesUploading,
  imagesError,
}: EvolutionTableProps) {
  const [expandedId, setExpandedId] = useState<number | null>(null)
  // Popover de "Resumen" al hover — mismo mecanismo que el tooltip del
  // sidebar (position:fixed + getBoundingClientRect, ver App.tsx), acá con
  // contenido rico en vez de una sola línea: escapa de cualquier overflow
  // del contenedor de tabla y no reordena el layout.
  //
  // Nunca en mobile: pensado para el caso "hover sobre resumen truncado" de
  // desktop — en mobile el resumen ya no trunca (se muestra completo, ver
  // @media 820px) y no existe un "mouseleave" real en touch (un tap dispara
  // foco/hover sintéticos sin su salida correspondiente), así que quedaba
  // "colgado" abierto y duplicaba el contenido del acordeón que se expande
  // con el mismo tap — bug real reportado, no solo cosmético.
  const isMobile = useIsMobile()
  const [resumenPopover, setResumenPopover] = useState<{ evolucion: Evolucion; top: number; left: number } | null>(null)
  const showResumenPopover = (evolucion: Evolucion) => (event: { currentTarget: HTMLElement }) => {
    if (isMobile) return
    const rect = event.currentTarget.getBoundingClientRect()
    setResumenPopover({ evolucion, top: rect.bottom + 8, left: rect.left })
  }
  const hideResumenPopover = () => setResumenPopover(null)

  if (evoluciones.length === 0) {
    return (
      <div className="turnos-table-message">
        <strong>{emptyTitle}</strong>
        <span>{emptyHint}</span>
      </div>
    )
  }

  const toggleExpand = (id: number) => {
    const collapsing = expandedId === id
    setExpandedId(collapsing ? null : id)
    // Cancela edición en curso tanto al cambiar de fila como al colapsar la
    // propia fila que se estaba editando — nunca deja `editingId` colgado
    // apuntando a una fila que ya no está expandida.
    if (editingId !== null && (editingId !== id || collapsing)) onCancelEdit()
  }

  const startEdit = (evolucion: Evolucion) => {
    setExpandedId(evolucion.id)
    onStartEdit(evolucion)
  }

  // Click en la fila SIEMPRE expande a solo lectura, sin importar permisos
  // de edición — editar es una acción explícita, solo vía el lápiz. (Antes
  // entraba directo a edición si el usuario podía editar; se invirtió a
  // pedido: un click accidental en la fila ya no abre el formulario.)
  const handleRowClick = (evolucion: Evolucion) => toggleExpand(evolucion.id)

  return (
    <div className="turnos-table-scroll">
      <table className="turnos-table evolution-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Profesional</th>
            <th>Diagnóstico</th>
            <th>Resumen</th>
            <th aria-label="Acciones" />
          </tr>
        </thead>
        <tbody>
          {evoluciones.map((evolucion) => {
            const isExpanded = expandedId === evolucion.id
            const isEditing = editingId === evolucion.id
            const wasEdited = new Date(evolucion.updatedAt).getTime() !== new Date(evolucion.createdAt).getTime()
            const showExpandedRow = isExpanded
            const isPackStart = inicioPackIds?.has(evolucion.id) ?? false
            const isConsulta = esEvolucionDeConsulta(evolucion)

            return (
              <Fragment key={evolucion.id}>
                <tr
                  className={`evolution-row ${isPackStart ? 'evolution-row--pack-start' : ''} ${isConsulta ? 'evolution-row--consulta' : ''}`}
                  // Color del diagnóstico: borde izquierdo de cada fila y
                  // tinte de la fila que abre un pack (ver App.css).
                  style={evolucion.grupo && !isConsulta ? ({ '--grupo-color': evolucion.grupo.color } as CSSProperties) : undefined}
                  tabIndex={0}
                  onClick={() => handleRowClick(evolucion)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      handleRowClick(evolucion)
                    }
                  }}
                  onMouseEnter={showResumenPopover(evolucion)}
                  onMouseLeave={hideResumenPopover}
                  onFocus={showResumenPopover(evolucion)}
                  onBlur={hideResumenPopover}
                >
                  <td>
                    {formatDateTime(evolucion.createdAt)}
                    {wasEdited ? <span className="evolution-edited-tag"> · editada</span> : null}
                    {isPackStart ? <span className="evolution-pack-start-tag" title="Comienzo de módulo">Comienzo de módulo</span> : null}
                    {isConsulta ? <span className="evolution-pack-start-tag evolution-consulta-tag" title="Sesión de consulta">Sesión de consulta</span> : null}
                  </td>
                  <td data-label="Profesional" title={professionalName(evolucion.profesional)}>{professionalNameCompact(evolucion.profesional)}</td>
                  <td data-label="Diagnóstico"><GrupoChip grupo={evolucion.grupo} /></td>
                  <td className="evolution-resumen-cell" data-label="Resumen">
                    <span>{evolucion.contenido}</span>
                  </td>
                  {/* El flex va en un div interno, no en el <td>: un <td> con
                      display:flex deja de ser celda de tabla — no toma el alto
                      ni el fondo de la fila (se veía desfasado en laptop cuando
                      la fila crece por la etiqueta de módulo). */}
                  <td className="turnos-actions-cell">
                    <div className="config-row-actions evolution-row-actions">
                    {canEdit(evolucion) ? (
                      <button
                        type="button"
                        className="config-icon-button"
                        aria-label="Editar evolución"
                        title="Editar evolución"
                        onClick={(event) => {
                          event.stopPropagation()
                          startEdit(evolucion)
                        }}
                      >
                        <EditIcon />
                      </button>
                    ) : null}
                    {canEdit(evolucion) ? (
                      <button
                        type="button"
                        className="config-icon-button config-icon-button--danger"
                        aria-label="Eliminar evolución"
                        title="Eliminar evolución"
                        onClick={(event) => {
                          event.stopPropagation()
                          onDelete(evolucion)
                        }}
                      >
                        <TrashIcon />
                      </button>
                    ) : null}
                    </div>
                  </td>
                </tr>

                {showExpandedRow ? (
                  <tr className="evolution-expanded-row">
                    <td colSpan={5}>
                      <div className="evolution-expanded-content">
                        {isEditing ? (
                          <div className="evolution-edit-form">
                            <div className="evolution-form-fields-row">
                              {onChangeEditingGrupoId && onCreateGrupo ? (
                                <DiagnosticoSelect
                                  grupos={grupos}
                                  value={editingGrupoId ?? ''}
                                  onChange={(id) => onChangeEditingGrupoId(id === '' ? null : id)}
                                  onCreate={onCreateGrupo}
                                />
                              ) : null}
                              <EvolucionImages
                                items={(evolucion.imagenes ?? []).map((img) => ({ key: String(img.id), url: img.url, name: img.nombreOriginal }))}
                                onAdd={onAddImages ? (files) => onAddImages(evolucion, files) : undefined}
                                onRemove={onRemoveImage ? (key) => onRemoveImage(evolucion, Number(key)) : undefined}
                                disabled={imagesUploading}
                                error={imagesError}
                              />
                            </div>
                            {onChangeEditingHtml ? (
                              <RichTextEditor
                                html={editingHtml}
                                onChange={(html, plainText) => {
                                  onChangeEditingHtml(html, plainText)
                                  onChangeEditingText(plainText)
                                }}
                              />
                            ) : (
                              <textarea rows={4} value={editingText} onChange={(event) => onChangeEditingText(event.target.value)} />
                            )}
                            {error ? <p className="evolution-form-error">{error}</p> : null}
                            <div className="evolution-edit-actions">
                              <button type="button" className="secondary-button" onClick={onCancelEdit}>
                                Cancelar
                              </button>
                              <button
                                type="button"
                                className="primary-button"
                                disabled={!editingText.trim() || saving}
                                onClick={onSaveEdit}
                              >
                                {saving ? 'Guardando...' : (
                                  <>
                                    <span className="label-full">Guardar cambios</span>
                                    <span className="label-compact">Guardar</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        ) : isMobile ? (
                          // Colapsada, la card mobile ahora solo muestra
                          // Fecha + un adelanto de 2 líneas del Resumen (ver
                          // @media 820px) — Profesional y Diagnóstico se
                          // ocultaron de ahí, así que acá sí hace falta
                          // mostrar Profesional (Diagnóstico ya lo cubre
                          // EvolucionContent con showDiagnostico, default).
                          <>
                            <div className="evolution-item-diagnostico">
                              <span className="details-label">Profesional</span>
                              <span>{professionalName(evolucion.profesional)}</span>
                            </div>
                            <EvolucionContent evolucion={evolucion} />
                          </>
                        ) : (
                          <EvolucionContent evolucion={evolucion} />
                        )}
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            )
          })}
        </tbody>
      </table>

      {resumenPopover ? (
        <div className="evolution-resumen-popover" style={{ top: resumenPopover.top, left: resumenPopover.left }}>
          {resumenPopover.evolucion.contenidoHtml ? (
            <div
              className="evolution-rich-content"
              dangerouslySetInnerHTML={{ __html: sanitizeRichTextHtml(resumenPopover.evolucion.contenidoHtml) }}
            />
          ) : (
            <p>{resumenPopover.evolucion.contenido}</p>
          )}
        </div>
      ) : null}
    </div>
  )
}
