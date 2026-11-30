import { useEffect, useMemo, useState } from 'react'
import * as api from '../services/api'
import type { Consultorio, FranjaDisponibilidad, ModalidadAtencion, Profesional } from '../types/domain'
import ConfigSectionHeader from './ConfigSectionHeader'
import KineqLoader from './KineqLoader'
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

export default function ConfiguracionReservas() {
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
      const actualizado = await api.patchConsultorio({ ...form, duracionTurnoMinutos: duracion, intervaloTurnoMinutos: intervalo })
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

  return (
    <div className="kq-reservas">
      <ConfigSectionHeader title="Reservas online" description="Un link para que tus pacientes reserven turnos solos, según tu disponibilidad." />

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
          <p className="kq-warning">Cargá al menos un día de disponibilidad para que aparezcan horarios.</p>
        ) : null}
      </section>

      <h3 className="kq-subtitle">Consultas</h3>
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
        <label className="ficha-field">
          <span>Anticipación mínima para reservar</span>
          <select value={form.anticipacionReservaMinutos} onChange={(e) => update({ anticipacionReservaMinutos: Number(e.target.value) })}>
            {ANTICIPACION_OPCIONES.map((o) => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
          </select>
        </label>
        <label className="ficha-field">
          <span>Hasta cuándo se puede reservar</span>
          <select value={form.ventanaReservaDias} onChange={(e) => update({ ventanaReservaDias: Number(e.target.value) })}>
            {VENTANA_OPCIONES.map((d) => <option key={d} value={d}>Próximos {d} días</option>)}
          </select>
        </label>
      </div>

      <div className="kq-option-row">
        <div>
          <strong>Solo sesiones de consulta</strong>
          <p>Lo que reserve un paciente entra como sesión de consulta: no arma ni consume packs de sesiones. Los packs los sigue armando el profesional desde Kineq.</p>
        </div>
        <Interruptor activo={form.reservasSoloConsulta} etiqueta="Solo sesiones de consulta" onChange={(v) => update({ reservasSoloConsulta: v })} />
      </div>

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

      <h3 className="kq-subtitle">Días y horarios del consultorio</h3>
      <p className="ficha-saving-hint">Los días y horarios en los que se pueden reservar turnos. Podés cargar más de una franja por día (ej. 9 a 13 y 15 a 19).</p>
      <HorarioSemanal franjas={franjasConsultorio} onChange={(f) => { setFranjasConsultorio(f); setAviso(null) }} />

      {error ? <p className="evolution-form-error">{error}</p> : null}
      <div className="config-form-actions">
        {dirty ? <span className="ficha-saving-hint">Cambios sin guardar</span> : aviso ? <span className="ficha-saving-hint kq-saved">✓ {aviso}</span> : null}
        <button type="button" className="primary-button" disabled={saving || !dirty || !numerosValidos} onClick={() => { void guardar() }}>
          {saving ? 'Guardando...' : 'Guardar cambios'}
        </button>
      </div>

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
    </div>
  )
}
