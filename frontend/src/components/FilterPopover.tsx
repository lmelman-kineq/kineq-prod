import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'

type FilterPopoverProps<T> = {
  /** Filtros aplicados: el borrador arranca con estos valores al abrir. */
  value: T
  /** Valores de "Limpiar". */
  empty: T
  onApply: (next: T) => void
  onClose: () => void
  /** Clase de layout del panel de cada pantalla (filters-panel, turnos-filter-panel). */
  className: string
  children: (draft: T, setDraft: Dispatch<SetStateAction<T>>) => ReactNode
}

// Panel de filtros con confirmación, compartido por Inicio, Turnos y
// Pacientes. Se monta solo mientras está abierto. Los cambios quedan en un
// borrador hasta "Aplicar"; tocar afuera o Escape cierran sin aplicar. El
// fondo (.popover-backdrop) absorbe el toque de afuera: antes el panel se
// cerraba en el `mousedown` y el `click` del mismo toque llegaba a lo que
// hubiera debajo (en Inicio, abría "Nuevo turno").
export default function FilterPopover<T>({ value, empty, onApply, onClose, className, children }: FilterPopoverProps<T>) {
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return (
    <>
      <div className="popover-backdrop filters-backdrop" aria-hidden="true" onClick={onClose} />
      <div className={`${className} filters-panel--confirm`}>
        {children(draft, setDraft)}
        <div className="filters-panel-actions">
          <button type="button" className="secondary-button" onClick={() => setDraft(empty)}>
            Limpiar
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              onApply(draft)
              onClose()
            }}
          >
            Aplicar
          </button>
        </div>
      </div>
    </>
  )
}
