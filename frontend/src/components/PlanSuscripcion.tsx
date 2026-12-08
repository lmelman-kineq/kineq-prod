import { useEffect, useState } from 'react'
import * as api from '../services/api'
import type { SuscripcionEstado } from '../services/api'
import { textoEstado } from '../utils/suscripcion'
import { useAuth } from '../auth/AuthContext'

// Configuración → Plan: estado de la cuenta (Gratis / prueba legado / plan vigente)
// y suscripción con débito automático de Mercado Pago.

// Vuelta de Mercado Pago: /?suscripcion=volver&preapproval_id=...
const PARAMS = new URLSearchParams(window.location.search)
const VUELTA = PARAMS.get('suscripcion') === 'volver'
const PREAPPROVAL_ID = PARAMS.get('preapproval_id')

const pesos = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)
const fecha = (iso: string) => new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))

const DESTACADOS: Record<string, string[]> = {
  ESENCIAL: ['Hasta 3 profesionales', 'Agenda, pacientes e historia clínica', 'Evoluciones, estudios y estadísticas'],
  CONSULTORIO: ['Hasta 10 profesionales', 'Recepción, roles y permisos', 'Recordatorios por WhatsApp', 'Soporte prioritario'],
  INSTITUCIONAL: ['Más de 10 profesionales', 'Onboarding y migración de datos', 'Integraciones y múltiples sedes'],
}


export default function PlanSuscripcion({ onCambio }: { onCambio?: () => void }) {
  const { user } = useAuth()
  const esAdmin = user?.rol === 'ADMINISTRADOR'
  const [estado, setEstado] = useState<SuscripcionEstado | null>(null)
  const [email, setEmail] = useState(user?.email ?? '')
  const [enviando, setEnviando] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso] = useState(VUELTA)

  useEffect(() => {
    api.getSuscripcion(PREAPPROVAL_ID)
      .then((s) => { setEstado(s); if (PREAPPROVAL_ID) onCambio?.() })
      .catch(() => setError('No pudimos cargar el estado de tu plan.'))
    if (VUELTA) window.history.replaceState(null, '', window.location.pathname)
  }, [onCambio])

  const suscribir = (plan: string) => {
    setError(null)
    setEnviando(plan)
    api.crearSuscripcion(plan, email.trim())
      .then(({ url }) => { window.location.href = url })
      .catch((e) => { setError(e instanceof Error ? e.message : 'No pudimos iniciar la suscripción.'); setEnviando(null) })
  }

  if (!estado) return <p className="kq-muted">{error ?? 'Cargando…'}</p>

  return (
    <div className="kq-plan">
      {aviso && estado.estado === 'ACTIVA' ? <p className="kq-notice kq-notice--ok">✓ ¡Listo! Tu suscripción quedó activa.</p> : null}
      {aviso && estado.estado !== 'ACTIVA' ? (
        <p className="kq-notice">Estamos esperando la confirmación de Mercado Pago. Puede tardar unos minutos; actualizá esta página en un rato.</p>
      ) : null}

      <section className="kq-plan-status">
        <strong>{textoEstado(estado)}</strong>
        <p>
          {!estado.pago
            ? 'Agenda, pacientes, historia clínica, evoluciones y reservas online para 1 profesional, sin vencimiento. Con un plan pago sumás más profesionales, estadísticas, cobro de señas, recordatorios por WhatsApp y más (las funciones 👑).'
            : estado.estado === 'PRUEBA' && estado.pruebaHasta
              ? `Tenés todas las funciones hasta el ${fecha(estado.pruebaHasta)}; después seguís en el plan Gratis. Si te suscribís antes, el primer débito es recién cuando termina la prueba.`
              : estado.estado === 'ACTIVA'
                ? 'El cobro es mensual, con débito automático por Mercado Pago. Podés cancelarlo cuando quieras desde tu cuenta de Mercado Pago.'
                : 'Si querés cambiar de plan, escribinos.'}
        </p>
      </section>

      {!esAdmin ? (
        <p className="kq-muted">Solo un administrador del consultorio puede elegir o cambiar el plan.</p>
      ) : !estado.disponible ? (
        <p className="kq-muted">El pago de planes todavía no está habilitado. Escribinos para activar tu plan.</p>
      ) : (
        <>
          <label className="ficha-field kq-plan-email">
            <span>Email de tu cuenta de Mercado Pago</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <small className="ficha-saving-hint">Usá el mismo email con el que entrás a Mercado Pago; ahí vas a cargar la tarjeta.</small>
          </label>
          <div className="kq-plan-grid">
            {estado.planes.map((p) => {
              const actual = estado.estado === 'ACTIVA' && estado.plan === p.id
              const excede = p.maxProfesionales !== null && estado.profesionalesActivos > p.maxProfesionales
              return (
                <article key={p.id} className={`kq-plan-card${p.id === 'CONSULTORIO' ? ' kq-plan-card--star' : ''}`}>
                  <h3>{p.nombre}</h3>
                  <p className="kq-plan-price">{p.precio ? <>{pesos(p.precio)} <span>/mes</span></> : 'A consultar'}</p>
                  <ul>{(DESTACADOS[p.id] ?? []).map((d) => <li key={d}>{d}</li>)}</ul>
                  {p.precio === null ? (
                    <a className="ghost-button" href="https://wa.me/5491138928641?text=Hola!%20Quiero%20consultar%20por%20el%20plan%20Institucional%20de%20Kineq." target="_blank" rel="noreferrer">Hablemos</a>
                  ) : (
                    <button
                      type="button"
                      className={actual ? 'ghost-button' : 'primary-button'}
                      disabled={actual || excede || enviando !== null}
                      title={excede ? `Tenés ${estado.profesionalesActivos} profesionales activos` : undefined}
                      onClick={() => suscribir(p.id)}
                    >
                      {actual ? 'Tu plan actual' : enviando === p.id ? 'Abriendo Mercado Pago…' : excede ? `Hasta ${p.maxProfesionales} profesionales` : 'Suscribirme'}
                    </button>
                  )}
                </article>
              )
            })}
          </div>
        </>
      )}
      {error ? <p className="evolution-form-error">{error}</p> : null}
    </div>
  )
}
