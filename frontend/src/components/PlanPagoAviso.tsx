// Aviso de función 👑 (solo planes pagos) en lugar de la función, con acceso
// directo a Configuración → Plan.
export default function PlanPagoAviso({ titulo, texto, onVerPlanes }: { titulo: string; texto: string; onVerPlanes?: () => void }) {
  return (
    <section className="kq-plan-lock">
      <span className="kq-plan-lock-badge">👑 Planes pagos</span>
      <strong>{titulo}</strong>
      <p>{texto}</p>
      {onVerPlanes ? (
        <button type="button" className="primary-button" onClick={onVerPlanes}>Ver planes</button>
      ) : (
        <p className="kq-muted">Pedile a un administrador del consultorio que elija un plan.</p>
      )}
    </section>
  )
}
