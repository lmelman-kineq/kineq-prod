import { useEffect, useMemo, useState } from 'react'
import * as api from '../services/api'
import type { EstadoReserva, ReservaCreada, ReservaPublicaInfo, SlotReserva } from '../services/api'
import '../App.css'
import './ReservaPublica.css'

// Página pública de reservas (/reservar/:slug). Sin login: el paciente elige
// especialidad, profesional (o "cualquiera"), día y hora, deja sus datos y
// confirma. El turno entra directo a la agenda del consultorio.

type Paso = 1 | 2 | 3 | 4
type Datos = { nombre: string; documento: string; telefono: string; email: string; nota: string }

const PASOS: { n: Paso; texto: string }[] = [
  { n: 1, texto: 'Turno' },
  { n: 2, texto: 'Día y hora' },
  { n: 3, texto: 'Tus datos' },
  { n: 4, texto: 'Confirmar' },
]
const DIAS_CORTOS = ['LU', 'MA', 'MI', 'JU', 'VI', 'SA', 'DO']
const RECORDAR_KEY = 'kineq-reserva-datos'
const TEMA_KEY = 'kineq-reserva-tema'
const DATOS_VACIOS: Datos = { nombre: '', documento: '', telefono: '', email: '', nota: '' }

function leerDatosGuardados(): Datos {
  try {
    const raw = localStorage.getItem(RECORDAR_KEY)
    return raw ? { ...DATOS_VACIOS, ...JSON.parse(raw), nota: '' } : DATOS_VACIOS
  } catch {
    return DATOS_VACIOS
  }
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function sumarDias(fecha: string, dias: number) {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
}

function fechaLarga(fecha: string, conAnio = false) {
  const [y, m, d] = fecha.split('-').map(Number)
  const texto = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', ...(conAnio ? { year: 'numeric' } : {}), timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m - 1, d)))
    .replace(',', '')
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}

function nombreMes(anio: number, mes: number) {
  const texto = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(anio, mes, 1)))
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}

// Celdas del mes, lunes primero; null = relleno antes del día 1.
function celdasDelMes(anio: number, mes: number): (string | null)[] {
  const primero = new Date(Date.UTC(anio, mes, 1)).getUTCDay()
  const offset = (primero + 6) % 7
  const dias = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate()
  return [...Array(offset).fill(null), ...Array.from({ length: dias }, (_, i) => `${anio}-${pad(mes + 1)}-${pad(i + 1)}`)]
}

function iniciales(nombre: string) {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase()
}

function pesos(monto: number) {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(monto)
}

// Vuelta de Mercado Pago: /reservar/:slug?reserva=<codigo>&payment_id=...
const PARAMS = new URLSearchParams(window.location.search)
const CODIGO_RETORNO = PARAMS.get('reserva')
const PAGO_RETORNO = PARAMS.get('payment_id') ?? PARAMS.get('collection_id')

function errorDe(e: unknown, fallback: string) {
  return e instanceof Error && e.message.trim() ? e.message : fallback
}

export default function ReservaPublica({ slug }: { slug: string }) {
  const [info, setInfo] = useState<ReservaPublicaInfo | null>(null)
  const [cargando, setCargando] = useState(true)
  const [noDisponible, setNoDisponible] = useState<string | null>(null)
  const [paso, setPaso] = useState<Paso>(1)
  const [especialidadId, setEspecialidadId] = useState<number | null>(null)
  const [profesionalId, setProfesionalId] = useState<number | null>(null) // null = cualquiera
  const [mes, setMes] = useState<{ anio: number; mes: number } | null>(null)
  const [horarios, setHorarios] = useState<{ clave: string; dias: Record<string, SlotReserva[]> }>({ clave: '', dias: {} })
  const [fechaElegida, setFecha] = useState<string | null>(null)
  const [slot, setSlot] = useState<SlotReserva | null>(null)
  const [modalidad, setModalidad] = useState<'PRESENCIAL' | 'VIRTUAL'>('PRESENCIAL')
  const [datos, setDatos] = useState<Datos>(leerDatosGuardados)
  const [recordar, setRecordar] = useState(() => leerDatosGuardados().nombre !== '')
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reserva, setReserva] = useState<ReservaCreada | null>(null)
  const [recarga, setRecarga] = useState(0)
  const [retorno, setRetorno] = useState<EstadoReserva | null>(null)

  // Claro por defecto (como Turnito); el paciente puede pasar a oscuro y se
  // recuerda en ese dispositivo. Independiente del tema de la app interna.
  const [tema, setTema] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(TEMA_KEY) === 'dark' ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  })
  useEffect(() => {
    document.documentElement.dataset.theme = tema
    try {
      localStorage.setItem(TEMA_KEY, tema)
    } catch {
      // Sin localStorage: el tema dura lo que dura la pestaña.
    }
  }, [tema])
  const botonTema = (
    <button
      type="button"
      className="rp-theme"
      aria-label={tema === 'dark' ? 'Pasar a modo claro' : 'Pasar a modo oscuro'}
      title={tema === 'dark' ? 'Modo claro' : 'Modo oscuro'}
      onClick={() => setTema(tema === 'dark' ? 'light' : 'dark')}
    >
      {tema === 'dark' ? (
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></svg>
      )}
    </button>
  )

  useEffect(() => {
    api.getReservaPublica(slug)
      .then((r) => {
        setInfo(r)
        document.title = `${r.consultorio.nombre} · Reservar turno`
        const [y, m] = r.consultorio.hoy.split('-').map(Number)
        setMes({ anio: y, mes: m - 1 })
        if (r.especialidades.length === 1) setEspecialidadId(r.especialidades[0].id)
      })
      .catch((e) => setNoDisponible(errorDe(e, 'Esta página de reservas no está disponible.')))
      .finally(() => setCargando(false))
  }, [slug])

  // Al volver de pagar: consultar el estado; si el pago todavía no se acreditó,
  // reintentar unos segundos (el aviso de Mercado Pago puede demorar).
  useEffect(() => {
    if (!CODIGO_RETORNO) return
    let cancelado = false
    let intentos = 0
    const consultar = () => {
      api.getEstadoReserva(slug, CODIGO_RETORNO, PAGO_RETORNO)
        .then((r) => {
          if (cancelado) return
          setRetorno(r)
          if (r.estado === 'PENDIENTE_PAGO' && PAGO_RETORNO && ++intentos < 10) setTimeout(consultar, 3000)
        })
        .catch(() => undefined)
    }
    consultar()
    window.history.replaceState(null, '', window.location.pathname)
    return () => { cancelado = true }
  }, [slug])

  const profesionalesDeEspecialidad = useMemo(
    () => (info && especialidadId ? info.profesionales.filter((p) => p.especialidadIds.includes(especialidadId)) : []),
    [info, especialidadId],
  )

  // Horarios del mes visible para la especialidad/profesional elegidos.
  const claveHorarios = mes && especialidadId ? `${especialidadId}|${profesionalId ?? ''}|${mes.anio}-${mes.mes}|${recarga}` : ''
  useEffect(() => {
    if (!info || !especialidadId || !mes || paso < 2) return
    let cancelado = false
    const desde = `${mes.anio}-${pad(mes.mes + 1)}-01`
    const hasta = new Date(Date.UTC(mes.anio, mes.mes + 1, 0)).toISOString().slice(0, 10) // último día del mes
    const clave = claveHorarios
    api.getDisponibilidadPublica(slug, { especialidadId, profesionalId: profesionalId ?? undefined, desde, hasta })
      .then((r) => { if (!cancelado) setHorarios({ clave, dias: r.dias }) })
      .catch((e) => {
        if (cancelado) return
        setHorarios({ clave, dias: {} })
        setError(errorDe(e, 'No pudimos cargar los horarios.'))
      })
    return () => { cancelado = true }
  }, [slug, info, especialidadId, profesionalId, mes, paso, claveHorarios])

  const cargandoDias = horarios.clave !== claveHorarios
  const dias = cargandoDias ? {} : horarios.dias
  // Día visible: el elegido si tiene horarios; si no, el primero con horarios.
  const fecha = fechaElegida && dias[fechaElegida]?.length ? fechaElegida : (Object.keys(dias).sort().find((d) => dias[d].length > 0) ?? null)

  if (cargando) {
    return (
      <div className="rp-page rp-center">
        <div className="rp-spinner" aria-hidden="true" />
        <p className="rp-muted">Cargando calendario…</p>
      </div>
    )
  }
  if (noDisponible || !info || !mes) {
    return (
      <div className="rp-page rp-center">
        <div className="rp-card rp-empty">
          <h1>Reservas no disponibles</h1>
          <p className="rp-muted">{noDisponible ?? 'Esta página de reservas no está disponible.'} Si querés un turno, comunicate directamente con el consultorio.</p>
        </div>
        <Firma />
      </div>
    )
  }

  const c = info.consultorio
  const especialidad = info.especialidades.find((e) => e.id === especialidadId) ?? null
  const profesionalElegido = info.profesionales.find((p) => p.id === profesionalId) ?? null
  const limite = sumarDias(c.hoy, c.ventanaReservaDias)
  const [hoyY, hoyM] = c.hoy.split('-').map(Number)
  const puedeRetroceder = mes.anio * 12 + mes.mes > hoyY * 12 + (hoyM - 1)
  const [limY, limM] = limite.split('-').map(Number)
  const puedeAvanzar = mes.anio * 12 + mes.mes < limY * 12 + (limM - 1)
  const combinada = c.modalidadAtencion === 'COMBINADA'
  const modalidadFinal = combinada ? modalidad : c.modalidadAtencion

  const datosValidos = datos.nombre.trim().length >= 3 && /^\d{6,12}$/.test(datos.documento.replace(/[.\s-]/g, '')) && /^\+?\d{8,15}$/.test(datos.telefono.replace(/[^\d+]/g, '')) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(datos.email.trim())
  const puedeContinuar = (paso === 1 && !!especialidadId) || (paso === 2 && !!slot) || (paso === 3 && datosValidos) || paso === 4

  const cambiarMes = (delta: number) => {
    setMes((actual) => {
      if (!actual) return actual
      const total = actual.anio * 12 + actual.mes + delta
      return { anio: Math.floor(total / 12), mes: total % 12 }
    })
    setFecha(null)
    setSlot(null)
  }

  const confirmar = async () => {
    if (!especialidadId || !slot) return
    setEnviando(true)
    setError(null)
    try {
      const creada = await api.crearReservaPublica(slug, {
        especialidadId,
        profesionalId: profesionalId ?? undefined,
        inicio: slot.inicio,
        modalidad: combinada ? modalidad : undefined,
        nombre: datos.nombre,
        documento: datos.documento,
        telefono: datos.telefono,
        email: datos.email,
        nota: datos.nota || undefined,
      })
      try {
        if (recordar) localStorage.setItem(RECORDAR_KEY, JSON.stringify({ ...datos, nota: '' }))
        else localStorage.removeItem(RECORDAR_KEY)
      } catch {
        // Sin localStorage (modo privado): no recordar, nada más.
      }
      // Con seña: ir a pagar a Mercado Pago (vuelve a esta página con ?reserva=).
      if (creada.pago) {
        window.location.href = creada.pago.url
        return
      }
      setReserva(creada)
    } catch (e) {
      const mensaje = errorDe(e, 'No pudimos registrar la reserva.')
      setError(mensaje)
      // Horario tomado por otra persona: volver al calendario con horarios al día.
      if (e instanceof api.ApiError && e.status === 409 && /horario/.test(mensaje)) {
        setSlot(null)
        setPaso(2)
        setRecarga((n) => n + 1)
      }
    } finally {
      setEnviando(false)
    }
  }

  const avanzar = () => {
    setError(null)
    if (paso === 4) void confirmar()
    else setPaso((p) => (p + 1) as Paso)
  }

  const resumen = (
    <aside className="rp-card rp-summary">
      <h2>Tu reserva</h2>
      <dl>
        <div><dt>Especialidad</dt><dd>{especialidad?.nombre ?? '—'}</dd></div>
        <div><dt>Profesional</dt><dd>{profesionalElegido?.nombre ?? (especialidad ? 'Cualquiera disponible' : '—')}</dd></div>
        <div><dt>Día y horario</dt><dd>{fecha && slot ? `${fechaLarga(fecha)} · ${slot.hora} hs` : '—'}</dd></div>
        <div><dt>Duración</dt><dd>{c.duracionTurnoMinutos} min</dd></div>
      </dl>
      <button type="button" className="primary-button rp-next" disabled={!puedeContinuar || enviando} onClick={avanzar}>
        {paso === 4 ? (enviando ? 'Confirmando…' : c.senaMonto ? `Pagar seña de ${pesos(c.senaMonto)}` : 'Confirmar reserva') : 'Continuar'}
      </button>
      {paso === 4 && !enviando ? <p className="rp-pending">Todavía no confirmaste la reserva</p> : null}
    </aside>
  )

  return (
    <div className="rp-page">
      <header className="rp-card rp-header">
        <span className="rp-logo" aria-hidden="true">{iniciales(c.nombre)}</span>
        <div>
          <h1>{c.nombre}</h1>
          <p className="rp-muted">
            {[c.direccion, c.ciudad].filter(Boolean).join(', ') || 'Reservá tu turno online'}
            {c.modalidadAtencion !== 'PRESENCIAL' ? <span className="rp-chip">{c.modalidadAtencion === 'VIRTUAL' ? 'Atención virtual' : 'Presencial o virtual'}</span> : null}
          </p>
        </div>
        {botonTema}
      </header>

      {retorno ? (
        <section className="rp-card rp-success">
          {retorno.estado === 'CONFIRMADA' ? (
            <>
              <div className="rp-check" aria-hidden="true">
                <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg>
              </div>
              <h2>¡Listo, tu turno está reservado!</h2>
              <p className="rp-muted">
                {retorno.senaMonto ? `Recibimos tu seña de ${pesos(retorno.senaMonto)}. ` : ''}Si necesitás cambiarlo, comunicate con el consultorio{c.telefono ? ` al ${c.telefono}` : ''}.
              </p>
            </>
          ) : retorno.estado === 'PENDIENTE_PAGO' ? (
            <>
              <h2>Estamos esperando la confirmación del pago</h2>
              <p className="rp-muted">
                Si ya pagaste, en unos instantes se confirma solo. Si no completaste el pago, el horario se libera a los {c.senaMinutos} minutos.
              </p>
            </>
          ) : (
            <>
              <h2>{retorno.estado === 'VENCIDA' ? 'La reserva venció' : 'La reserva fue cancelada'}</h2>
              <p className="rp-muted">
                {retorno.estado === 'VENCIDA' ? 'No recibimos el pago de la seña a tiempo y el horario se liberó. ' : ''}Podés reservar un nuevo turno.
              </p>
            </>
          )}
          <div className="rp-success-box">
            <strong>{fechaLarga(retorno.fecha, true)} · {retorno.hora} hs</strong>
            <span>{retorno.especialidad} con {retorno.profesional}</span>
          </div>
          {retorno.estado !== 'CONFIRMADA' && retorno.estado !== 'PENDIENTE_PAGO' ? (
            <button type="button" className="secondary-button" onClick={() => { setRetorno(null); setPaso(1); setSlot(null); setRecarga((n) => n + 1) }}>
              Reservar otro turno
            </button>
          ) : null}
        </section>
      ) : reserva ? (
        <section className="rp-card rp-success">
          <div className="rp-check" aria-hidden="true">
            <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" /><path d="M15 27l7 7 15-16" /></svg>
          </div>
          <h2>¡Listo, tu turno está reservado!</h2>
          <p className="rp-muted">Te esperamos. Si necesitás cambiarlo, comunicate con el consultorio{c.telefono ? ` al ${c.telefono}` : ''}.</p>
          <div className="rp-success-box">
            <strong>{fechaLarga(reserva.fecha, true)} · {reserva.hora} hs</strong>
            <span>{reserva.especialidad} con {reserva.profesional}</span>
            <span>{reserva.modalidad === 'VIRTUAL' ? 'Virtual' : `Presencial${c.direccion ? ` · ${c.direccion}` : ''}`}</span>
          </div>
          <button
            type="button"
            className="secondary-button"
            onClick={() => { setReserva(null); setPaso(1); setSlot(null); setRecarga((n) => n + 1) }}
          >
            Reservar otro turno
          </button>
        </section>
      ) : (
        <div className="rp-layout">
          <main className="rp-card rp-main">
            <ol className="rp-steps" aria-label="Pasos de la reserva">
              {PASOS.map((p) => (
                <li key={p.n} className={`rp-step${paso === p.n ? ' rp-step--on' : ''}${paso > p.n ? ' rp-step--done' : ''}`}>
                  <button type="button" disabled={p.n >= paso} onClick={() => setPaso(p.n)}>
                    <span className="rp-step-dot">{paso > p.n ? '✓' : p.n}</span>
                    <span className="rp-step-text">{p.texto}</span>
                  </button>
                </li>
              ))}
            </ol>

            <div key={paso} className="rp-panel">
              {paso === 1 ? (
                <>
                  <h2>¿Qué turno necesitás?</h2>
                  {c.soloConsulta ? <p className="rp-note">Online se reservan turnos de consulta. Si ya estás en tratamiento, tus próximas sesiones las coordina tu profesional.</p> : null}
                  {info.especialidades.length === 0 ? <p className="rp-muted">Por ahora no hay turnos disponibles para reservar online.</p> : null}
                  <div className="rp-options">
                    {info.especialidades.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        className={`rp-option${especialidadId === e.id ? ' rp-option--on' : ''}`}
                        onClick={() => { setEspecialidadId(e.id); setProfesionalId(null); setSlot(null) }}
                      >
                        <span className="rp-dot" style={{ backgroundColor: e.color }} />
                        {e.nombre}
                      </button>
                    ))}
                  </div>
                  {especialidad && profesionalesDeEspecialidad.length > 1 ? (
                    <div className="rp-reveal">
                      <h3>¿Con quién?</h3>
                      <div className="rp-chips">
                        <button type="button" className={`rp-pill${profesionalId === null ? ' rp-pill--on' : ''}`} onClick={() => { setProfesionalId(null); setSlot(null) }}>
                          Cualquiera disponible
                        </button>
                        {profesionalesDeEspecialidad.map((p) => (
                          <button key={p.id} type="button" className={`rp-pill${profesionalId === p.id ? ' rp-pill--on' : ''}`} onClick={() => { setProfesionalId(p.id); setSlot(null) }}>
                            {p.nombre}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}

              {paso === 2 ? (
                <>
                  <h2>Elegí día y hora</h2>
                  <div className="rp-calendar-layout">
                    <div className="rp-calendar">
                      <div className="rp-calendar-head">
                        <strong>{nombreMes(mes.anio, mes.mes)}</strong>
                        <div>
                          <button type="button" className="rp-nav" aria-label="Mes anterior" disabled={!puedeRetroceder} onClick={() => cambiarMes(-1)}>‹</button>
                          <button type="button" className="rp-nav" aria-label="Mes siguiente" disabled={!puedeAvanzar} onClick={() => cambiarMes(1)}>›</button>
                        </div>
                      </div>
                      <div className={`rp-grid${cargandoDias ? ' rp-grid--loading' : ''}`}>
                        {DIAS_CORTOS.map((d) => <span key={d} className="rp-grid-label">{d}</span>)}
                        {celdasDelMes(mes.anio, mes.mes).map((d, i) => {
                          if (!d) return <span key={`x${i}`} />
                          const disponibles = dias[d]?.length ?? 0
                          return (
                            <button
                              key={d}
                              type="button"
                              className={`rp-day${fecha === d ? ' rp-day--on' : ''}${disponibles ? ' rp-day--available' : ''}`}
                              disabled={!disponibles}
                              aria-label={`${fechaLarga(d)}${disponibles ? `, ${disponibles} horarios` : ', sin horarios'}`}
                              onClick={() => { setFecha(d); setSlot(null) }}
                            >
                              {Number(d.slice(8))}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                    <div className="rp-times">
                      {fecha ? (
                        <>
                          <p className="rp-times-title">{fechaLarga(fecha)}</p>
                          <div key={fecha} className="rp-times-grid">
                            {(dias[fecha] ?? []).map((s) => (
                              <button key={s.inicio} type="button" className={`rp-time${slot?.inicio === s.inicio ? ' rp-time--on' : ''}`} onClick={() => setSlot(s)}>
                                {s.hora}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="rp-muted">{cargandoDias ? 'Buscando horarios…' : 'No hay horarios disponibles este mes. Probá con el mes siguiente.'}</p>
                      )}
                    </div>
                  </div>
                </>
              ) : null}

              {paso === 3 ? (
                <>
                  <h2>Tus datos</h2>
                  <div className="rp-form">
                    <label>
                      Nombre y apellido
                      <input autoComplete="name" value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} />
                    </label>
                    <label>
                      DNI
                      <input inputMode="numeric" value={datos.documento} onChange={(e) => setDatos({ ...datos, documento: e.target.value })} placeholder="Sin puntos" />
                    </label>
                    <label>
                      WhatsApp
                      <input type="tel" autoComplete="tel" value={datos.telefono} onChange={(e) => setDatos({ ...datos, telefono: e.target.value })} placeholder="Ej.: 11 2345-6789" />
                    </label>
                    <label>
                      Email
                      <input type="email" autoComplete="email" value={datos.email} onChange={(e) => setDatos({ ...datos, email: e.target.value })} />
                    </label>
                    {combinada ? (
                      <div className="rp-wide">
                        <span className="rp-label">Modalidad</span>
                        <div className="rp-chips">
                          {(['PRESENCIAL', 'VIRTUAL'] as const).map((m) => (
                            <button key={m} type="button" className={`rp-pill${modalidad === m ? ' rp-pill--on' : ''}`} onClick={() => setModalidad(m)}>
                              {m === 'PRESENCIAL' ? 'Presencial' : 'Virtual'}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    <label className="rp-wide">
                      Nota <span className="rp-optional">Opcional</span>
                      <textarea rows={3} maxLength={500} value={datos.nota} onChange={(e) => setDatos({ ...datos, nota: e.target.value })} placeholder="Algo que el profesional deba saber antes del turno" />
                    </label>
                    <label className="rp-remember rp-wide">
                      <span>Recordar mis datos en este dispositivo</span>
                      <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} />
                    </label>
                  </div>
                </>
              ) : null}

              {paso === 4 && fecha && slot ? (
                <>
                  <h2>Confirmá tu reserva</h2>
                  <dl className="rp-confirm">
                    <div><dt>Día y horario</dt><dd>{fechaLarga(fecha, true)} · {slot.hora} hs</dd></div>
                    <div><dt>Especialidad</dt><dd>{especialidad?.nombre}</dd></div>
                    <div><dt>Profesional</dt><dd>{profesionalElegido?.nombre ?? 'Cualquiera disponible'}</dd></div>
                    <div><dt>Duración</dt><dd>{c.duracionTurnoMinutos} min</dd></div>
                    <div><dt>Modalidad</dt><dd>{modalidadFinal === 'VIRTUAL' ? 'Virtual' : `Presencial${c.direccion ? ` · ${c.direccion}` : ''}`}</dd></div>
                    <div><dt>Nombre</dt><dd>{datos.nombre}</dd></div>
                    <div><dt>DNI</dt><dd>{datos.documento}</dd></div>
                    <div><dt>WhatsApp</dt><dd>{datos.telefono}</dd></div>
                    <div><dt>Email</dt><dd>{datos.email}</dd></div>
                    {datos.nota ? <div><dt>Nota</dt><dd>{datos.nota}</dd></div> : null}
                  </dl>
                  {c.senaMonto ? (
                    <p className="rp-note">
                      Para confirmar el turno se cobra una seña de <b>{pesos(c.senaMonto)}</b> con Mercado Pago. El horario queda reservado {c.senaMinutos} minutos mientras pagás.
                    </p>
                  ) : null}
                </>
              ) : null}

              {error ? <p className="rp-error" role="alert">{error}</p> : null}
            </div>
          </main>
          {resumen}
        </div>
      )}
      <Firma />
    </div>
  )
}

function Firma() {
  return (
    <p className="rp-firma">
      Reservas con <a href="https://kineqpro.com" target="_blank" rel="noreferrer">Kineq</a>
    </p>
  )
}
