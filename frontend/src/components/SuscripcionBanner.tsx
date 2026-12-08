import { useEffect, useState } from 'react'
import * as api from '../services/api'
import type { SuscripcionEstado } from '../services/api'
import { textoEstado } from '../utils/suscripcion'

// Aviso arriba de la app: últimos 15 días de una prueba legado de los planes
// pagos (al terminar, la cuenta sigue en el plan Gratis). Se refresca cuando
// el backend responde 402 (ver api.ts).
export default function SuscripcionBanner({ onElegirPlan, version }: { onElegirPlan: () => void; version: number }) {
  const [estado, setEstado] = useState<SuscripcionEstado | null>(null)
  const [recarga, setRecarga] = useState(0)

  useEffect(() => {
    const refrescar = () => setRecarga((n) => n + 1)
    window.addEventListener(api.EVENTO_SUSCRIPCION, refrescar)
    return () => window.removeEventListener(api.EVENTO_SUSCRIPCION, refrescar)
  }, [])

  useEffect(() => {
    api.getSuscripcion().then(setEstado).catch(() => setEstado(null))
  }, [recarga, version])

  if (!estado) return null
  const mostrar = estado.pago && estado.estado === 'PRUEBA' && (estado.diasPrueba ?? 0) <= 15
  if (!mostrar) return null

  return (
    <div className="kq-sub-banner" role="status">
      <span>
        <strong>{textoEstado(estado)}</strong>{' '}
        Después seguís gratis; elegí un plan para mantener las funciones 👑.
      </span>
      <button type="button" className="primary-button" onClick={onElegirPlan}>Elegir plan</button>
    </div>
  )
}
