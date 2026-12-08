import { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import * as api from '../services/api'
import type { Consultorio, FechaBloqueada, FranjaDisponibilidad, ModalidadAtencion, Profesional } from '../types/domain'
import ConfigSectionHeader from './ConfigSectionHeader'
import KineqLoader from './KineqLoader'
import PlanPagoAviso from './PlanPagoAviso'
import { professionalName } from '../utils/professional'

// Configuración → Reservas online: agenda (duración, intervalo, anticipación,
// modalidad), horario semanal del consultorio, horario propio opcional por
// profesional y activación del link público /reservar/:slug.

type Franja = Omit<FranjaDisponibilidad, 'profesionalId'>

type AgendaForm = {
  reservasOnlineActivas: boolean
  duracionTurnoMinutos: string
  intervaloTurnoMinutos: string
  anticipacionReservaMinutos: number
  ventanaReservaDias: number
  modalidadAtencion: ModalidadAtencion
  reservasSoloConsulta: boolean
  senaActiva: boolean
  senaMonto: string
}

// Lunes primero, como se lee una agenda.
const DIAS: { dia: number; nombre: string }[] = [
  { dia: 1, nombre: 'Lunes' },
  { dia: 2, nombre: 'Martes' },
  { dia: 3, nombre: 'Miércoles' },
  { dia: 4, nombre: 'Jueves' },
  { dia: 5, nombre: 'Viernes' },
  { dia: 6, nombre: 'Sábado' },
  { dia: 0, nombre: 'Domingo' },
]

const ANTICIPACION_OPCIONES = [
  { valor: 0, texto: 'Sin mínimo' },
  { valor: 60, texto: '1 hora' },
  { valor: 120, texto: '2 horas' },
  { valor: 240, texto: '4 horas' },
  { valor: 720, texto: '12 horas' },
  { valor: 1440, texto: '24 horas' },
  { valor: 2880, texto: '48 horas' },
]
const VENTANA_OPCIONES = [7, 14, 30, 60, 90, 180]

const MODALIDADES: { valor: ModalidadAtencion; texto: string; detalle: string }[] = [
  { valor: 'PRESENCIAL', texto: 'Presencial', detalle: 'En el consultorio' },
  { valor: 'VIRTUAL', texto: 'Virtual', detalle: 'Por videollamada' },
  { valor: 'COMBINADA', texto: 'Combinada', detalle: 'El paciente elige' },
]

function formDesde(c: Consultorio): AgendaForm {
  return {
    reservasOnlineActivas: c.reservasOnlineActivas,
    duracionTurnoMinutos: String(c.duracionTurnoMinutos),
    intervaloTurnoMinutos: String(c.intervaloTurnoMinutos),
    anticipacionReservaMinutos: c.anticipacionReservaMinutos,
    ventanaReservaDias: c.ventanaReservaDias,
    modalidadAtencion: c.modalidadAtencion,
    reservasSoloConsulta: c.reservasSoloConsulta,
    senaActiva: c.senaActiva,
    senaMonto: c.senaMonto ? String(c.senaMonto) : '',
  }
}

function soloFranjas(lista: FranjaDisponibilidad[], profesionalId: number | null): Franja[] {
  return lista.filter((f) => f.profesionalId === profesionalId).map(({ diaSemana, desde, hasta }) => ({ diaSemana, desde, hasta }))
}

function sumarMinutos(hhmm: string, minutos: number): string {
  const [h, m] = hhmm.split(':').map(Number)
  const total = h * 60 + m + minutos
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

function Interruptor({ activo, onChange, etiqueta, disabled }: { activo: boolean; onChange: (v: boolean) => void; etiqueta: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      className={`kq-switch${activo ? ' kq-switch--on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!activo)}
    >
      <span className="kq-switch-thumb" />
    </button>
  )
}

// Editor semanal: un interruptor por día y una o más franjas por día activo.
function HorarioSemanal({ franjas, onChange }: { franjas: Franja[]; onChange: (f: Franja[]) => void }) {
  const delDia = (dia: number) => franjas.filter((f) => f.diaSemana === dia).sort((a, b) => a.desde.localeCompare(b.desde))
  const reemplazarDia = (dia: number, nuevas: Franja[]) => onChange([...franjas.filter((f) => f.diaSemana !== dia), ...nuevas])
  // Al activar un día se copia el horario del primer día activo (o 9 a 17).
  const plantilla = (): Franja[] => {
    const primerDia = DIAS.find(({ dia }) => delDia(dia).length > 0)
    return primerDia ? delDia(primerDia.dia) : [{ diaSemana: 0, desde: '09:00', hasta: '17:00' }]
  }

  return (
    <div className="kq-week">
      {DIAS.map(({ dia, nombre }) => {
        const lista = delDia(dia)
        const activo = lista.length > 0
        return (
          <div key={dia} className={`kq-week-row${activo ? ' kq-week-row--on' : ''}`}>
            <Interruptor
              activo={activo}
              etiqueta={`${nombre}: ${activo ? 'disponible' : 'no disponible'}`}
              onChange={(on) => reemplazarDia(dia, on ? plantilla().map((f) => ({ ...f, diaSemana: dia })) : [])}
            />
            <span className="kq-week-day">{nombre}</span>
            <div className="kq-week-ranges">
              {activo ? (
                <>
                  {lista.map((franja, i) => (
                    <span key={i} className="kq-range">
                      <input
                        type="time"
                        aria-label={`${nombre}, desde`}
                        value={franja.desde}
                        onChange={(e) => reemplazarDia(dia, lista.map((f, j) => (j === i ? { ...f, desde: e.target.value } : f)))}
                      />
                      <span aria-hidden="true">–</span>
                      <input
                        type="time"
                        aria-label={`${nombre}, hasta`}
                        value={franja.hasta}
                        onChange={(e) => reemplazarDia(dia, lista.map((f, j) => (j === i ? { ...f, hasta: e.target.value } : f)))}
                      />
                      {lista.length > 1 ? (
                        <button type="button" className="kq-range-remove" aria-label={`Quitar franja ${franja.desde}–${franja.hasta}`} onClick={() => reemplazarDia(dia, lista.filter((_, j) => j !== i))}>
                          &times;
                        </button>
                      ) : null}
                    </span>
                  ))}
                  <button
                    type="button"
                    className="kq-range-add"
                    onClick={() => {
                      const ultima = lista[lista.length - 1]
                      const desde = sumarMinutos(ultima.hasta, 60)
                      reemplazarDia(dia, [...lista, { diaSemana: dia, desde, hasta: sumarMinutos(desde, 180) }])
                    }}
                  >
                    + Franja
                  </button>
                </>
              ) : (
                <span className="kq-week-off">No disponible</span>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

type Seccion = 'general' | 'turnos' | 'disponibilidad' | 'bloqueos' | 'senas'

const SECCIONES: { key: Seccion; texto: string; detalle: string }[] = [
  { key: 'general', texto: 'General', detalle: 'Link, QR y modalidad' },
  { key: 'turnos', texto: 'Turnos', detalle: 'Duración y anticipación' },
  { key: 'disponibilidad', texto: 'Disponibilidad', detalle: 'Días, horarios y profesionales' },
  { key: 'bloqueos', texto: 'Fechas bloqueadas', detalle: 'Feriados y vacaciones' },
  { key: 'senas', texto: 'Cobro de señas 👑', detalle: 'Mercado Pago' },
]

function fechaCorta(fecha: string) {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Intl.DateTimeFormat('es-AR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)))
}

// QR del link público: descargar como PNG o imprimir un cartel para el consultorio.
function QrReserva({ link, nombre, slug }: { link: string; nombre: string; slug: string }) {
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => {
    QRCode.toDataURL(link, { width: 640, margin: 1, color: { dark: '#2e1065', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null))
  }, [link])

  const imprimir = () => {
    if (!qr) return
    const ventana = window.open('', '_blank', 'width=600,height=800')
    if (!ventana) return
    ventana.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Reservá tu turno · ${nombre.replace(/</g, '&lt;')}</title>
      <style>body{font-family:system-ui,sans-serif;text-align:center;padding:48px;color:#1f1b3a}h1{font-size:40px;margin:0 0 8px}p{font-size:20px;color:#555}img{width:340px;margin:28px 0}</style>
      </head><body><h1>¡Reservá tu turno!</h1><p>${nombre.replace(/</g, '&lt;')}</p><img src="${qr}" alt="QR"><p>Escaneá el código con la cámara de tu celular</p>
      <script>window.onload=function(){window.print()}</script></body></html>`)
    ventana.document.close()
  }

  if (!qr) return null
  return (
    <div className="kq-qr">
      <img src={qr} alt={`Código QR para reservar en ${nombre}`} />
      <div>
        <strong>Código QR</strong>
        <p>Imprimilo para la recepción o compartilo en redes: al escanearlo se abre tu página de reservas.</p>
        <div className="kq-qr-actions">
          <a className="secondary-button" href={qr} download={`reservas-${slug}.png`}>Descargar</a>
          <button type="button" className="secondary-button" onClick={imprimir}>Imprimir</button>
        </div>
      </div>
    </div>
  )
}

// Feriados, vacaciones o cierres: esos días la página no ofrece horarios.
function FechasBloqueadas({ hoy }: { hoy: string }) {
  const [bloqueos, setBloqueos] = useState<FechaBloqueada[] | null>(null)
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [motivo, setMotivo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.getFechasBloqueadas()
      .then(setBloqueos)
      .catch((e) => { setBloqueos([]); setError(getErrorMessage(e, 'No se pudieron cargar las fechas bloqueadas.')) })
  }, [])

  const agregar = async () => {
    setGuardando(true)
    setError(null)
    try {
      const nuevo = await api.crearFechaBloqueada({ desde, hasta: hasta || desde, motivo: motivo.trim() || undefined })
      setBloqueos((lista) => [...(lista ?? []), nuevo].sort((a, b) => a.desde.localeCompare(b.desde)))
      setDesde('')
      setHasta('')
      setMotivo('')
    } catch (e) {
      setError(getErrorMessage(e, 'No se pudo bloquear la fecha.'))
    } finally {
      setGuardando(false)
    }
  }

  const quitar = async (id: number) => {
    const previo = bloqueos
    setBloqueos((lista) => (lista ?? []).filter((b) => b.id !== id))
    try {
      await api.borrarFechaBloqueada(id)
    } catch (e) {
      setBloqueos(previo)
      setError(getErrorMessage(e, 'No se pudo quitar el bloqueo.'))
    }
  }

  const futuros = (bloqueos ?? []).filter((b) => b.hasta >= hoy)

  return (
    <>
      <div className="kq-block-form">
        <label className="ficha-field">
          <span>Desde</span>
          <input type="date" min={hoy} value={desde} onChange={(e) => { setDesde(e.target.value); if (hasta && e.target.value > hasta) setHasta('') }} />
        </label>
        <label className="ficha-field">
          <span>Hasta <small>(opcional)</small></span>
          <input type="date" min={desde || hoy} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
        <label className="ficha-field">
          <span>Motivo <small>(opcional)</small></span>
          <input type="text" maxLength={120} placeholder="Ej.: Feriado, vacaciones" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        </label>
        <button type="button" className="primary-button" disabled={!desde || guardando} onClick={() => { void agregar() }}>
          {guardando ? 'Bloqueando...' : 'Bloquear fecha'}
        </button>
      </div>
      {error ? <p className="evolution-form-error">{error}</p> : null}
      {bloqueos === null ? null : futuros.length === 0 ? (
        <div className="kq-empty">
          <strong>No hay fechas bloqueadas</strong>
          <span>Agregá los días en los que no querés recibir reservas.</span>
        </div>
      ) : (
        <ul className="kq-block-list">
          {futuros.map((b) => (
            <li key={b.id}>
              <div>
                <strong>{b.desde === b.hasta ? fechaCorta(b.desde) : `${fechaCorta(b.desde)} → ${fechaCorta(b.hasta)}`}</strong>
                {b.motivo ? <span>{b.motivo}</span> : null}
              </div>
              <button type="button" className="ghost-button" aria-label="Quitar bloqueo" onClick={() => { void quitar(b.id) }}>Quitar</button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// Vuelta del OAuth de Mercado Pago: /?mp=conectado | /?mp=error.
const RESULTADO_MP = new URLSearchParams(window.location.search).get('mp')

function formatoPesos(monto: number) {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(monto)
}

export default function ConfiguracionReservas({ onVerPlanes }: { onVerPlanes?: () => void } = {}) {
  // El cobro de señas es función 👑: sin plan pago se muestra el aviso y el
  // interruptor queda deshabilitado (el backend igual lo rechaza con 402).
  const [planPago, setPlanPago] = useState(true)
  useEffect(() => {
    api.getSuscripcion().then((s) => setPlanPago(s.pago)).catch(() => undefined)
  }, [])
  const [seccion, setSeccion] = useState<Seccion>(RESULTADO_MP ? 'senas' : 'general')
  const [mp, setMp] = useState<api.MercadoPagoEstado | null>(null)
  const [mpCargando, setMpCargando] = useState(false)
  const [mpAviso] = useState(RESULTADO_MP)

  useEffect(() => {
    api.getMercadoPago().then(setMp).catch(() => setMp({ disponible: false, conectada: false, cuenta: null }))
    // Limpia ?mp= de la URL para que un F5 no repita el aviso.
    if (RESULTADO_MP) window.history.replaceState(null, '', window.location.pathname)
  }, [])
  const [consultorio, setConsultorio] = useState<Consultorio | null>(null)
  const [form, setForm] = useState<AgendaForm | null>(null)
  const [franjasGuardadas, setFranjasGuardadas] = useState<FranjaDisponibilidad[]>([])
  const [franjasConsultorio, setFranjasConsultorio] = useState<Franja[]>([])
  const [profesionales, setProfesionales] = useState<Profesional[]>([])
  const [editandoProfesional, setEditandoProfesional] = useState<number | null>(null)
  const [franjasProfesional, setFranjasProfesional] = useState<Franja[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)

  useEffect(() => {
    let cancelled = false
    Promise.all([api.getConsultorio(), api.getDisponibilidad(), api.getProfesionales()])
      .then(([c, franjas, profs]) => {
        if (cancelled) return
        setConsultorio(c)
        setForm(formDesde(c))
        setFranjasGuardadas(franjas)
        setFranjasConsultorio(soloFranjas(franjas, null))
        setProfesionales(profs.filter((p) => p.activo && !p.deletedAt))
      })
      .catch((e) => { if (!cancelled) setError(getErrorMessage(e, 'No se pudo cargar la configuración de reservas.')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const link = consultorio ? `${window.location.origin}/reservar/${consultorio.slug}` : ''
  const dirty = useMemo(() => {
    if (!consultorio || !form) return false
    const franjasOrden = (l: Franja[]) => JSON.stringify([...l].sort((a, b) => a.diaSemana - b.diaSemana || a.desde.localeCompare(b.desde)))
    return JSON.stringify(form) !== JSON.stringify(formDesde(consultorio)) || franjasOrden(franjasConsultorio) !== franjasOrden(soloFranjas(franjasGuardadas, null))
  }, [consultorio, form, franjasConsultorio, franjasGuardadas])

  if (loading) return <div className="tab-content-loading"><KineqLoader size="medium" label="Cargando reservas online" /></div>
  if (!consultorio || !form) return <p className="evolution-form-error">{error ?? 'No se pudo cargar.'}</p>

  const duracion = Number(form.duracionTurnoMinutos)
  const intervalo = Number(form.intervaloTurnoMinutos)
  const numerosValidos = Number.isInteger(duracion) && duracion >= 5 && duracion <= 480 && Number.isInteger(intervalo) && intervalo >= 0 && intervalo <= 240
  const update = (patch: Partial<AgendaForm>) => { setForm((f) => (f ? { ...f, ...patch } : f)); setAviso(null) }

  const guardar = async () => {
    setSaving(true)
    setError(null)
    try {
      const actualizado = await api.patchConsultorio({
        ...form,
        duracionTurnoMinutos: duracion,
        intervaloTurnoMinutos: intervalo,
        senaMonto: form.senaMonto.trim() ? Number(form.senaMonto) : null,
      })
      await api.putDisponibilidad(null, franjasConsultorio)
      api.setConsultorioDuracionTurno(actualizado.duracionTurnoMinutos)
      setConsultorio(actualizado)
      setForm(formDesde(actualizado))
      setFranjasGuardadas((prev) => [...prev.filter((f) => f.profesionalId !== null), ...franjasConsultorio.map((f) => ({ ...f, profesionalId: null }))])
      setAviso('Guardado')
    } catch (e) {
      setError(getErrorMessage(e, 'No se pudo guardar.'))
    } finally {
      setSaving(false)
    }
  }

  const copiarLink = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopiado(true)
      window.setTimeout(() => setCopiado(false), 1800)
    } catch {
      setError('No se pudo copiar. Seleccioná el link y copialo a mano.')
    }
  }

  const abrirHorarioProfesional = (p: Profesional) => {
    const propias = soloFranjas(franjasGuardadas, p.id)
    setFranjasProfesional(propias.length ? propias : franjasConsultorio)
    setEditandoProfesional(editandoProfesional === p.id ? null : p.id)
  }

  const guardarProfesional = async (profesionalId: number, franjas: Franja[]) => {
    setError(null)
    try {
      await api.putDisponibilidad(profesionalId, franjas)
      setFranjasGuardadas((prev) => [...prev.filter((f) => f.profesionalId !== profesionalId), ...franjas.map((f) => ({ ...f, profesionalId }))])
      setEditandoProfesional(null)
    } catch (e) {
      setError(getErrorMessage(e, 'No se pudo guardar el horario del profesional.'))
    }
  }

  const toggleAcepta = async (p: Profesional, acepta: boolean) => {
    setProfesionales((lista) => lista.map((x) => (x.id === p.id ? { ...x, aceptaReservasOnline: acepta } : x)))
    try {
      await api.patchProfesional(p.id, { aceptaReservasOnline: acepta })
    } catch (e) {
      setProfesionales((lista) => lista.map((x) => (x.id === p.id ? { ...x, aceptaReservasOnline: !acepta } : x)))
      setError(getErrorMessage(e, 'No se pudo actualizar el profesional.'))
    }
  }

  const sinHorario = franjasConsultorio.length === 0
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: consultorio.zonaHoraria }).format(new Date())

  const barraGuardar = (
    <div className="config-form-actions kq-save-bar">
      {dirty ? <span className="ficha-saving-hint">Cambios sin guardar</span> : aviso ? <span className="ficha-saving-hint kq-saved">✓ {aviso}</span> : null}
      <button type="button" className="primary-button" disabled={saving || !dirty || !numerosValidos} onClick={() => { void guardar() }}>
        {saving ? 'Guardando...' : 'Guardar cambios'}
      </button>
    </div>
  )

  return (
    <div className="kq-reservas">
      <ConfigSectionHeader title="Reservas online" description="Un link para que tus pacientes reserven turnos solos, según tu disponibilidad." />

      <div className="kq-layout">
        <nav className="kq-subnav" aria-label="Secciones de reservas online">
          {SECCIONES.map((sec) => (
            <button
              key={sec.key}
              type="button"
              className={`kq-subnav-item${seccion === sec.key ? ' kq-subnav-item--on' : ''}`}
              aria-current={seccion === sec.key ? 'page' : undefined}
              onClick={() => setSeccion(sec.key)}
            >
              <strong>{sec.texto}</strong>
              <span>{sec.detalle}</span>
            </button>
          ))}
        </nav>

        <div key={seccion} className="kq-pane">
          {seccion === 'general' ? (
            <>
              <section className={`kq-link-card${form.reservasOnlineActivas ? ' kq-link-card--on' : ''}`}>
                <div className="kq-link-card-head">
                  <div>
                    <strong>Página de reservas</strong>
                    <p>{form.reservasOnlineActivas ? 'Activa: tus pacientes pueden reservar desde el link.' : 'Desactivada: el link no muestra el calendario.'}</p>
                  </div>
                  <Interruptor activo={form.reservasOnlineActivas} etiqueta="Activar reservas online" onChange={(v) => update({ reservasOnlineActivas: v })} />
                </div>
                <div className="kq-link-row">
                  <code className="kq-link-url">{link}</code>
                  <button type="button" className={`secondary-button kq-copy${copiado ? ' kq-copy--done' : ''}`} onClick={() => { void copiarLink() }}>
                    {copiado ? '✓ Copiado' : 'Copiar link'}
                  </button>
                </div>
                {form.reservasOnlineActivas && sinHorario ? (
                  <p className="kq-warning">Cargá al menos un día en Disponibilidad para que aparezcan horarios.</p>
                ) : null}
              </section>

              <QrReserva link={link} nombre={consultorio.nombre} slug={consultorio.slug} />

              <h3 className="kq-subtitle">Modalidad</h3>
              <div className="kq-segmented" role="radiogroup" aria-label="Modalidad de atención">
                {MODALIDADES.map((m) => (
                  <button
                    key={m.valor}
                    type="button"
                    role="radio"
                    aria-checked={form.modalidadAtencion === m.valor}
                    className={`kq-segment${form.modalidadAtencion === m.valor ? ' kq-segment--on' : ''}`}
                    onClick={() => update({ modalidadAtencion: m.valor })}
                  >
                    <strong>{m.texto}</strong>
                    <span>{m.detalle}</span>
                  </button>
                ))}
              </div>

              <div className="kq-option-row">
                <div>
                  <strong>Solo sesiones de consulta</strong>
                  <p>Lo que reserve un paciente entra como sesión de consulta: no arma ni consume packs de sesiones. Los packs los sigue armando el profesional desde Kineq.</p>
                </div>
                <Interruptor activo={form.reservasSoloConsulta} etiqueta="Solo sesiones de consulta" onChange={(v) => update({ reservasSoloConsulta: v })} />
              </div>
              {barraGuardar}
            </>
          ) : null}

          {seccion === 'turnos' ? (
            <>
              <h3 className="kq-subtitle">Duración de los turnos</h3>
              <div className="ficha-form-grid">
                <label className="ficha-field">
                  <span>Duración de cada turno</span>
                  <span className="kq-suffix-input">
                    <input type="number" min={5} max={480} step={5} value={form.duracionTurnoMinutos} onChange={(e) => update({ duracionTurnoMinutos: e.target.value })} />
                    <span>min</span>
                  </span>
                  <small className="ficha-saving-hint">También es la duración que se propone al crear un turno en Kineq.</small>
                </label>
                <label className="ficha-field">
                  <span>Intervalo entre turnos</span>
                  <span className="kq-suffix-input">
                    <input type="number" min={0} max={240} step={5} value={form.intervaloTurnoMinutos} onChange={(e) => update({ intervaloTurnoMinutos: e.target.value })} />
                    <span>min</span>
                  </span>
                  <small className="ficha-saving-hint">Tiempo libre entre un turno y el siguiente. 0 si no hay pausa.</small>
                </label>
                {numerosValidos ? (
                  <p className="kq-example ficha-field--wide">
                    Si un turno empieza a las <b>14:00</b>, termina a las <b>{sumarMinutos('14:00', duracion)}</b> y el próximo horario disponible es <b>{sumarMinutos('14:00', duracion + intervalo)}</b>.
                  </p>
                ) : null}
              </div>

              <h3 className="kq-subtitle">Anticipación</h3>
              <div className="ficha-form-grid">
                <label className="ficha-field">
                  <span>Anticipación mínima para reservar</span>
                  <select value={form.anticipacionReservaMinutos} onChange={(e) => update({ anticipacionReservaMinutos: Number(e.target.value) })}>
                    {ANTICIPACION_OPCIONES.map((o) => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
                  </select>
                  <small className="ficha-saving-hint">Evita reservas de último momento.</small>
                </label>
                <label className="ficha-field">
                  <span>Hasta cuándo se puede reservar</span>
                  <select value={form.ventanaReservaDias} onChange={(e) => update({ ventanaReservaDias: Number(e.target.value) })}>
                    {VENTANA_OPCIONES.map((d) => <option key={d} value={d}>Próximos {d} días</option>)}
                  </select>
                  <small className="ficha-saving-hint">Qué tan lejos en el calendario se muestran horarios.</small>
                </label>
              </div>
              {barraGuardar}
            </>
          ) : null}

          {seccion === 'disponibilidad' ? (
            <>
              <h3 className="kq-subtitle">Días y horarios del consultorio</h3>
              <p className="ficha-saving-hint">Los días y horarios en los que se pueden reservar turnos. Podés cargar más de una franja por día (ej. 9 a 13 y 15 a 19).</p>
              <HorarioSemanal franjas={franjasConsultorio} onChange={(f) => { setFranjasConsultorio(f); setAviso(null) }} />
              {barraGuardar}

              <h3 className="kq-subtitle">Profesionales</h3>
              <p className="ficha-saving-hint">Quién aparece en la página de reservas. Cada profesional usa el horario del consultorio, salvo que le cargues uno propio.</p>
              <div className="kq-prof-list">
                {profesionales.length === 0 ? (
                  <p className="kq-example">Todavía no hay profesionales activos. Cargalos en la pestaña Profesionales.</p>
                ) : null}
                {profesionales.map((p) => {
                  const propio = franjasGuardadas.some((f) => f.profesionalId === p.id)
                  const abierto = editandoProfesional === p.id
                  const acepta = p.aceptaReservasOnline !== false
                  return (
                    <div key={p.id} className={`kq-prof${abierto ? ' kq-prof--open' : ''}`}>
                      <div className="kq-prof-head">
                        <Interruptor activo={acepta} etiqueta={`${professionalName(p)} acepta reservas online`} onChange={(v) => { void toggleAcepta(p, v) }} />
                        <div className="kq-prof-name">
                          <strong>{professionalName(p)}</strong>
                          <span>{!acepta ? 'No aparece en la página' : propio ? 'Horario propio' : 'Horario del consultorio'}</span>
                        </div>
                        {acepta ? (
                          <button type="button" className="ghost-button" onClick={() => abrirHorarioProfesional(p)}>
                            {abierto ? 'Cerrar' : propio ? 'Editar horario' : 'Horario propio'}
                          </button>
                        ) : null}
                      </div>
                      {abierto ? (
                        <div className="kq-prof-body">
                          <HorarioSemanal franjas={franjasProfesional} onChange={setFranjasProfesional} />
                          <div className="config-form-actions">
                            {propio ? (
                              <button type="button" className="ghost-button" onClick={() => { void guardarProfesional(p.id, []) }}>
                                Usar horario del consultorio
                              </button>
                            ) : null}
                            <button type="button" className="primary-button" onClick={() => { void guardarProfesional(p.id, franjasProfesional) }}>
                              Guardar horario
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            </>
          ) : null}

          {seccion === 'bloqueos' ? (
            <>
              <h3 className="kq-subtitle">Fechas bloqueadas</h3>
              <p className="ficha-saving-hint">Días en los que no se aceptan reservas online: feriados, vacaciones o cierres. Los turnos ya agendados no se modifican.</p>
              <FechasBloqueadas hoy={hoy} />
            </>
          ) : null}

          {seccion === 'senas' ? (
            <>
              {!planPago ? (
                <PlanPagoAviso
                  titulo="Cobro de señas con Mercado Pago"
                  texto="Tus pacientes pagan una seña al reservar online y el turno queda confirmado. Disponible en los planes pagos; las reservas online siguen siendo gratis."
                  onVerPlanes={onVerPlanes}
                />
              ) : null}
              {mpAviso === 'conectado' ? <p className="kq-notice kq-notice--ok">✓ Tu cuenta de Mercado Pago quedó conectada.</p> : null}
              {mpAviso === 'error' ? <p className="kq-notice kq-notice--error">No se pudo conectar Mercado Pago. Probá de nuevo.</p> : null}

              <section className={`kq-mp-card${mp?.conectada ? ' kq-mp-card--on' : ''}`}>
                <span className="kq-mp-logo" aria-hidden="true">MP</span>
                <div className="kq-mp-info">
                  <strong>Mercado Pago</strong>
                  {mp === null ? (
                    <p>Cargando…</p>
                  ) : mp.conectada ? (
                    <p>Conectada{mp.cuenta && !mp.cuenta.liveMode ? ' (modo prueba)' : ''}. Las señas se acreditan directo en tu cuenta.</p>
                  ) : mp.disponible ? (
                    <p>Conectá la cuenta donde querés recibir las señas. Kineq nunca ve tu contraseña.</p>
                  ) : (
                    <p>La conexión con Mercado Pago todavía no está habilitada en Kineq.</p>
                  )}
                </div>
                {mp?.conectada ? (
                  <button
                    type="button"
                    className="ghost-button"
                    disabled={mpCargando}
                    onClick={() => {
                      setMpCargando(true)
                      api.desconectarMercadoPago()
                        .then(() => {
                          setMp({ ...mp, conectada: false, cuenta: null })
                          update({ senaActiva: false })
                          setConsultorio((c) => (c ? { ...c, senaActiva: false } : c))
                        })
                        .catch((e) => setError(getErrorMessage(e, 'No se pudo desconectar.')))
                        .finally(() => setMpCargando(false))
                    }}
                  >
                    Desconectar
                  </button>
                ) : mp?.disponible ? (
                  <button
                    type="button"
                    className="primary-button kq-mp-connect"
                    disabled={mpCargando}
                    onClick={() => {
                      setMpCargando(true)
                      api.conectarMercadoPago()
                        .then(({ url }) => { window.location.href = url })
                        .catch((e) => { setError(getErrorMessage(e, 'No se pudo iniciar la conexión.')); setMpCargando(false) })
                    }}
                  >
                    {mpCargando ? 'Abriendo…' : 'Conectar con Mercado Pago'}
                  </button>
                ) : null}
              </section>

              <h3 className="kq-subtitle">Seña</h3>
              <div className="ficha-form-grid">
                <label className="ficha-field">
                  <span>Monto de la seña</span>
                  <span className="kq-suffix-input kq-prefix-input">
                    <span>$</span>
                    <input type="number" min={1} step={100} placeholder="Ej.: 5000" value={form.senaMonto} onChange={(e) => update({ senaMonto: e.target.value })} />
                  </span>
                  <small className="ficha-saving-hint">El mismo monto para cualquier turno reservado online.</small>
                </label>
              </div>
              <div className={`kq-option-row${mp?.conectada && planPago ? '' : ' kq-option-row--disabled'}`}>
                <div>
                  <strong>Cobrar seña al reservar</strong>
                  <p>
                    El paciente paga la seña por Mercado Pago para confirmar el turno. El horario queda reservado 15 minutos esperando el pago; si no paga, se libera solo.
                    Si un paciente cancela, la devolución la hacés vos desde Mercado Pago.
                  </p>
                </div>
                <Interruptor
                  activo={form.senaActiva}
                  etiqueta="Cobrar seña al reservar"
                  disabled={!mp?.conectada || !planPago}
                  onChange={(v) => update({ senaActiva: v })}
                />
              </div>
              {form.senaActiva && Number(form.senaMonto) > 0 ? (
                <p className="kq-example">Tus pacientes van a pagar <b>{formatoPesos(Number(form.senaMonto))}</b> de seña al reservar online.</p>
              ) : null}
              {barraGuardar}
            </>
          ) : null}

          {seccion !== 'bloqueos' && error ? <p className="evolution-form-error">{error}</p> : null}
        </div>
      </div>
    </div>
  )
}
