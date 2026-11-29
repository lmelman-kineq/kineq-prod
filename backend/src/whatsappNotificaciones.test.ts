import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'
import app from './app'
import prisma from './prisma'
import { motivoDescarte, procesarNotificacionesWhatsapp } from './whatsappNotificaciones'

// Integración contra la base local, con Meta mockeado (fetchImpl). El reloj
// se inyecta (`now`) en 2030 para que ningún dato real de desarrollo caiga en
// las ventanas — y ningún paciente existente tiene whatsappOptInAt.

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const TOKEN = 'EAAG-token-de-test-no-real'
const PERMITIDO = '5491122519513'
const ENV = {
  WHATSAPP_ENABLED: 'true',
  WHATSAPP_AUTOMATION_ENABLED: 'true',
  WHATSAPP_ACCESS_TOKEN: TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_GRAPH_API_VERSION: 'v23.0',
  WHATSAPP_ALLOWED_RECIPIENTS: PERMITIDO,
  WHATSAPP_DEFAULT_COUNTRY_CODE: '54',
  // Activación del procesador: 1 día antes de NOW.
  WHATSAPP_EVENTOS_DESDE: '2030-03-11T15:00:00.000Z',
}
const H = 60 * 60 * 1000
const M = 60 * 1000
// 12:00 en Buenos Aires.
const NOW = new Date('2030-03-12T15:00:00.000Z')
const at = (ms: number) => new Date(NOW.getTime() + ms)

type Llamada = { to: string; template: string; params: string[] }

function metaMock(responder: (body: any) => { status: number; body: unknown } | Error = () => ({ status: 200, body: { messages: [{ id: `wamid.${Math.random()}` }] } })) {
  const llamadas: Llamada[] = []
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    llamadas.push({ to: body.to, template: body.template.name, params: body.template.components[0].parameters.map((p: any) => p.text) })
    const r = responder(body)
    if (r instanceof Error) throw r
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }) as unknown as typeof fetch
  return { fetchImpl, llamadas }
}

describe('notificaciones WhatsApp — procesador', () => {
  let consultorioA: number
  let consultorioB: number
  let especialidadA: number
  let especialidadB: number
  let profA: number
  let profB: number
  const pac: Record<string, number> = {}

  const turno = (data: { pacienteId: number; inicio: Date; createdAt?: Date } & Record<string, unknown>, consultorio: 'A' | 'B' = 'A') =>
    prisma.turno.create({
      data: {
        consultorioId: consultorio === 'A' ? consultorioA : consultorioB,
        profesionalId: consultorio === 'A' ? profA : profB,
        especialidadId: consultorio === 'A' ? especialidadA : especialidadB,
        createdAt: at(-10 * 24 * H),
        ...data,
      },
    })

  const notifs = (turnoId: number) => prisma.notificacionWhatsapp.findMany({ where: { turnoId }, orderBy: { id: 'asc' } })

  beforeAll(async () => {
    const a = await prisma.consultorio.create({ data: { nombre: `Kine Norte ${RUN_ID}`, slug: `wa-a-${RUN_ID}` } })
    const b = await prisma.consultorio.create({ data: { nombre: `Kine Sur ${RUN_ID}`, slug: `wa-b-${RUN_ID}`, zonaHoraria: 'America/Montevideo' } })
    consultorioA = a.id
    consultorioB = b.id
    especialidadA = (await prisma.especialidad.create({ data: { consultorioId: a.id, nombre: `Kine ${RUN_ID}`, color: 'x' } })).id
    especialidadB = (await prisma.especialidad.create({ data: { consultorioId: b.id, nombre: `Kine ${RUN_ID}`, color: 'x' } })).id
    profA = (await prisma.profesional.create({ data: { consultorioId: a.id, nombre: 'Juan', apellido: 'Pérez' } })).id
    profB = (await prisma.profesional.create({ data: { consultorioId: b.id, nombre: 'Laura', apellido: 'Gómez' } })).id

    const optIn = at(-30 * 24 * H)
    const paciente = (consultorioId: number, nombre: string, telefono: string | null, whatsappOptInAt: Date | null) =>
      prisma.paciente.create({ data: { consultorioId, nombre, apellido: 'Test', telefono, whatsappOptInAt } })
    pac.ok = (await paciente(a.id, 'Ana', '+54 9 11 2251-9513', optIn)).id
    pac.sinConsentimiento = (await paciente(a.id, 'Beto', PERMITIDO, null)).id
    pac.telInvalido = (await paciente(a.id, 'Caro', '15 2251', optIn)).id
    pac.otroNumero = (await paciente(a.id, 'Dani', '+54 9 11 4000-0000', optIn)).id
    pac.b = (await paciente(b.id, 'Eva', PERMITIDO, optIn)).id
  })

  beforeEach(async () => {
    await prisma.notificacionWhatsapp.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
    await prisma.turno.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
  })

  afterAll(async () => {
    await prisma.turno.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
    await prisma.serieTurno.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
    await prisma.paciente.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
    await prisma.profesional.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
    await prisma.especialidad.deleteMany({ where: { consultorioId: { in: [consultorioA, consultorioB] } } })
    await prisma.consultorio.deleteMany({ where: { id: { in: [consultorioA, consultorioB] } } })
  })

  it('deshabilitado por defecto, sin automatización o con config incompleta: no llama a Meta', async () => {
    await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const { fetchImpl } = metaMock()
    expect((await procesarNotificacionesWhatsapp({ now: NOW, env: {}, fetchImpl })).estado).toBe('deshabilitado')
    expect((await procesarNotificacionesWhatsapp({ now: NOW, env: { ...ENV, WHATSAPP_AUTOMATION_ENABLED: 'false' }, fetchImpl })).estado).toBe('deshabilitado')
    expect((await procesarNotificacionesWhatsapp({ now: NOW, env: { ...ENV, WHATSAPP_ACCESS_TOKEN: '' }, fetchImpl })).estado).toBe('configuracion_incompleta')
    expect((await procesarNotificacionesWhatsapp({ now: NOW, env: { ...ENV, WHATSAPP_EVENTOS_DESDE: '' }, fetchImpl })).estado).toBe('configuracion_incompleta')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('cancelación y recordatorios 24 h / 2 h con la plantilla y parámetros correctos; un turno recién creado no recibe aviso de reserva', async () => {
    const recienCreado = await turno({ pacienteId: pac.ok, inicio: at(3 * 24 * H), createdAt: at(-1 * H) })
    const r24 = await turno({ pacienteId: pac.ok, inicio: at(24 * H - 10 * M) })
    const r2 = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const cancelado = await turno({ pacienteId: pac.ok, inicio: at(2 * 24 * H), estado: 'CANCELADO', canceladoAt: at(-30 * M) })

    const { fetchImpl, llamadas } = metaMock()
    const resumen = await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(resumen).toMatchObject({ estado: 'ok', aceptadas: 3 })
    expect(llamadas.map((l) => l.template).sort()).toEqual(['kineq_recordatorio_24h_es', 'kineq_recordatorio_2h_es', 'kineq_turno_cancelado_es'])
    expect(llamadas.every((l) => l.to === PERMITIDO)).toBe(true)
    const consultorio = `Kine Norte ${RUN_ID}`
    expect(llamadas.find((l) => l.template === 'kineq_recordatorio_2h_es')!.params).toEqual(['Ana', '13:55', 'Juan Pérez', consultorio])
    expect(llamadas.find((l) => l.template === 'kineq_turno_cancelado_es')!.params).toEqual(['Ana', 'jueves 14 de marzo', '12:00', consultorio])

    expect(await notifs(recienCreado.id)).toHaveLength(0)
    for (const t of [r24, r2, cancelado]) {
      const [n] = await notifs(t.id)
      expect(n).toMatchObject({ estado: 'ACEPTADA', consultorioId: consultorioA, intentos: 1 })
      expect(n.wamid).toMatch(/^wamid\./)
    }
  })

  it('idempotente: otra ejecución (o dos concurrentes) no reenvía', async () => {
    const t1 = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const t2 = await turno({ pacienteId: pac.ok, inicio: at(24 * H - 5 * M) })
    const { fetchImpl, llamadas } = metaMock()
    await Promise.all([
      procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl }),
      procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl }),
      procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl }),
    ])
    await procesarNotificacionesWhatsapp({ now: at(10 * M), env: ENV, fetchImpl })
    expect(llamadas).toHaveLength(2)
    expect(await notifs(t1.id)).toHaveLength(1)
    expect(await notifs(t2.id)).toHaveLength(1)
  })

  it('varios turnos del mismo paciente el mismo día: un aviso por turno', async () => {
    await turno({ pacienteId: pac.ok, inicio: at(24 * H - 5 * M) })
    await turno({ pacienteId: pac.ok, inicio: at(24 * H - 20 * M) })
    const { fetchImpl, llamadas } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(llamadas).toHaveLength(2)
  })

  it('estados no elegibles, eliminados, pasados y fuera de ventana: nada', async () => {
    for (const estado of ['EN_ESPERA', 'ATENDIENDO', 'FINALIZADO', 'AUSENTE', 'REPROGRAMADO'] as const) {
      await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M), estado })
    }
    await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M), eliminadoAt: at(-H) })
    await turno({ pacienteId: pac.ok, inicio: at(-H), createdAt: at(-2 * H) }) // pasado
    await turno({ pacienteId: pac.ok, inicio: at(24 * H - 2 * H) }) // ventana de 24 h ya vencida: no retroactivo
    await turno({ pacienteId: pac.ok, inicio: at(30 * H) }) // todavía no toca
    await turno({ pacienteId: pac.ok, inicio: at(24 * H), estado: 'CANCELADO', canceladoAt: at(-3 * 24 * H) }) // cancelación vieja
    const { fetchImpl } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('turno creado con menos de 24 h: no manda el de 24 h (ni aviso de reserva)', async () => {
    const t = await turno({ pacienteId: pac.ok, inicio: at(24 * H - 10 * M), createdAt: at(-5 * M) })
    const { fetchImpl } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await notifs(t.id)).toEqual([
      expect.objectContaining({ tipo: 'RECORDATORIO_24H', estado: 'DESCARTADA', ultimoError: 'reservado con menos anticipación que el recordatorio' }),
    ])
  })

  it('autoreserva desde la página pública: sí manda el aviso de reserva, una sola vez', async () => {
    const t = await turno({ pacienteId: pac.ok, inicio: at(3 * 24 * H), createdAt: at(-H), origen: 'AUTORESERVA' })
    const { fetchImpl, llamadas } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    await procesarNotificacionesWhatsapp({ now: at(10 * M), env: ENV, fetchImpl })
    expect(llamadas.map((l) => l.template)).toEqual(['kineq_turno_reservado_utility'])
    expect((await notifs(t.id))[0]).toMatchObject({ tipo: 'RESERVA', estado: 'ACEPTADA' })
  })

  it('serie creada desde Kineq: ningún aviso de reserva, solo recordatorios a su hora', async () => {
    const serie = await prisma.serieTurno.create({ data: { consultorioId: consultorioA, cantidadSesiones: 3, frecuenciaSemanas: 1 } })
    for (let i = 1; i <= 3; i++) {
      await turno({ pacienteId: pac.ok, inicio: at(i * 10 * 24 * H), createdAt: at(-H), serieId: serie.id, ordenEnSerie: i })
    }
    const { fetchImpl, llamadas } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(llamadas).toHaveLength(0)
    await procesarNotificacionesWhatsapp({ now: at(9 * 24 * H + 5 * M), env: ENV, fetchImpl }) // 24 h antes de la 1ra
    expect(llamadas.map((l) => l.template)).toEqual(['kineq_recordatorio_24h_es'])
  })

  it('cancelaciones: se conservan aunque el cron no haya corrido en horas; nunca anteriores a WHATSAPP_EVENTOS_DESDE', async () => {
    const cancelTarde = await turno({ pacienteId: pac.ok, inicio: at(4 * 24 * H), estado: 'CANCELADO', canceladoAt: at(-20 * H) })
    const cancelPrevia = await turno({ pacienteId: pac.ok, inicio: at(6 * 24 * H), estado: 'CANCELADO', canceladoAt: at(-2 * 24 * H) })
    const { fetchImpl, llamadas } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(llamadas.map((l) => l.template)).toEqual(['kineq_turno_cancelado_es'])
    expect(await notifs(cancelTarde.id)).toHaveLength(1)
    expect(await notifs(cancelPrevia.id)).toHaveLength(0)
  })

  it('reprogramación: el recordatorio sigue al horario nuevo; una edición irrelevante no manda nada', async () => {
    const t = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const { fetchImpl, llamadas } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(llamadas.map((l) => l.template)).toEqual(['kineq_recordatorio_2h_es'])

    await prisma.turno.update({ where: { id: t.id }, data: { notas: 'traer estudios' } })
    const nuevoInicio = at(5 * 24 * H)
    await prisma.turno.update({ where: { id: t.id }, data: { inicio: nuevoInicio } })
    await procesarNotificacionesWhatsapp({ now: at(10 * M), env: ENV, fetchImpl })
    expect(llamadas).toHaveLength(1) // ni reserva ni recordatorio del horario viejo

    const due24 = new Date(nuevoInicio.getTime() - 24 * H + 5 * M)
    await procesarNotificacionesWhatsapp({ now: due24, env: ENV, fetchImpl })
    expect(llamadas).toHaveLength(2)
    expect(llamadas[1].template).toBe('kineq_recordatorio_24h_es')
    const filas = await notifs(t.id)
    expect(filas.find((n) => n.tipo === 'RECORDATORIO_24H')!.turnoInicio).toEqual(nuevoInicio)
  })

  it('consentimiento faltante, teléfono inválido y destino fuera de la allowlist', async () => {
    const sinConsentimiento = await turno({ pacienteId: pac.sinConsentimiento, inicio: at(2 * H - 5 * M) })
    const invalido = await turno({ pacienteId: pac.telInvalido, inicio: at(2 * H - 5 * M) })
    const otro = await turno({ pacienteId: pac.otroNumero, inicio: at(2 * H - 5 * M) })
    const { fetchImpl } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await notifs(sinConsentimiento.id)).toHaveLength(0)
    expect(await notifs(invalido.id)).toEqual([expect.objectContaining({ estado: 'DESCARTADA', ultimoError: 'teléfono inválido o ambiguo' })])
    expect(await notifs(otro.id)).toEqual([expect.objectContaining({ estado: 'DESCARTADA', ultimoError: 'destinatario fuera de la allowlist (modo prueba)' })])
  })

  it('cancelación anterior al consentimiento no se envía (sin ráfaga retroactiva)', async () => {
    await prisma.paciente.update({ where: { id: pac.ok }, data: { whatsappOptInAt: at(-10 * M) } })
    try {
      const t = await turno({ pacienteId: pac.ok, inicio: at(3 * 24 * H), estado: 'CANCELADO', canceladoAt: at(-H) })
      const { fetchImpl } = metaMock()
      await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(await notifs(t.id)).toEqual([expect.objectContaining({ estado: 'DESCARTADA', ultimoError: 'cancelación anterior al consentimiento' })])
    } finally {
      await prisma.paciente.update({ where: { id: pac.ok }, data: { whatsappOptInAt: at(-30 * 24 * H) } })
    }
  })

  it('aislamiento por consultorio: cada aviso usa los datos y la zona horaria de su consultorio', async () => {
    const tA = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const tB = await turno({ pacienteId: pac.b, inicio: at(2 * H - 5 * M) }, 'B')
    const { fetchImpl, llamadas } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(llamadas.map((l) => l.params).sort()).toEqual([
      ['Ana', '13:55', 'Juan Pérez', `Kine Norte ${RUN_ID}`],
      ['Eva', '13:55', 'Laura Gómez', `Kine Sur ${RUN_ID}`], // Montevideo también es UTC-3
    ].sort())
    expect((await notifs(tA.id))[0].consultorioId).toBe(consultorioA)
    expect((await notifs(tB.id))[0].consultorioId).toBe(consultorioB)
  })

  it('horario de silencio: no se envía nada a las 23:30 locales', async () => {
    const noche = new Date('2030-03-13T02:30:00.000Z')
    await turno({ pacienteId: pac.ok, inicio: new Date(noche.getTime() + 2 * H - 5 * M) })
    const { fetchImpl } = metaMock()
    await procesarNotificacionesWhatsapp({ now: noche, env: ENV, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('lo que vence durante el silencio sale al terminar (8:00 local), si el turno no empezó', async () => {
    const h = (local: string) => new Date(`${local}-03:00`)
    const t930 = await turno({ pacienteId: pac.ok, inicio: h('2030-03-13T09:30:00') }) // 2 h vence 07:30
    const t730Jueves = await turno({ pacienteId: pac.ok, inicio: h('2030-03-14T07:30:00') }) // 24 h vence 07:30 del miércoles
    const t800 = await turno({ pacienteId: pac.ok, inicio: h('2030-03-13T08:00:00') }) // ya empezó a las 08:05
    const { fetchImpl, llamadas } = metaMock()

    await procesarNotificacionesWhatsapp({ now: h('2030-03-13T07:45:00'), env: ENV, fetchImpl }) // todavía silencio
    expect(llamadas).toHaveLength(0)
    await procesarNotificacionesWhatsapp({ now: h('2030-03-13T08:05:00'), env: ENV, fetchImpl })
    expect(llamadas.map((l) => l.template).sort()).toEqual(['kineq_recordatorio_24h_es', 'kineq_recordatorio_2h_es'])
    expect((await notifs(t930.id))[0].tipo).toBe('RECORDATORIO_2H')
    expect((await notifs(t730Jueves.id))[0].tipo).toBe('RECORDATORIO_24H')
    expect(await notifs(t800.id)).toHaveLength(0)

    // Pasada la tolerancia desde que venció (08:00, fuera de silencio), ya no.
    const t1000 = await turno({ pacienteId: pac.ok, inicio: h('2030-03-13T10:00:00') })
    await procesarNotificacionesWhatsapp({ now: h('2030-03-13T08:45:00'), env: ENV, fetchImpl })
    expect(await notifs(t1000.id)).toHaveLength(0)
  })

  it('error temporal → reintento con backoff; timeout → INCIERTA sin reintento automático', async () => {
    const temporal = await turno({ pacienteId: pac.ok, inicio: at(24 * H - 5 * M) })
    const ambiguo = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const fallando = metaMock((body) =>
      body.template.name === 'kineq_recordatorio_24h_es'
        ? { status: 503, body: { error: { code: 133004, message: 'Server temporarily unavailable' } } }
        : new DOMException('timeout', 'TimeoutError'),
    )
    const r1 = await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl: fallando.fetchImpl })
    expect(r1).toMatchObject({ reintentos: 1, inciertas: 1 })
    const [pendiente] = await notifs(temporal.id)
    expect(pendiente).toMatchObject({ estado: 'PENDIENTE', intentos: 1, proximoIntentoAt: at(5 * M) })

    const ok = metaMock()
    await procesarNotificacionesWhatsapp({ now: at(2 * M), env: ENV, fetchImpl: ok.fetchImpl }) // backoff no vencido
    expect(ok.llamadas).toHaveLength(0)
    await procesarNotificacionesWhatsapp({ now: at(6 * M), env: ENV, fetchImpl: ok.fetchImpl })
    expect(ok.llamadas).toHaveLength(1)
    expect((await notifs(temporal.id))[0]).toMatchObject({ estado: 'ACEPTADA', intentos: 2 })
    expect((await notifs(ambiguo.id))[0]).toMatchObject({ estado: 'INCIERTA', intentos: 1 })
  })

  it('reintentos agotados → FALLIDA; error de token → FALLIDA y corta el lote', async () => {
    const t = await turno({ pacienteId: pac.ok, inicio: at(24 * H - 5 * M) })
    const caido = metaMock(() => ({ status: 503, body: { error: { code: 133004, message: 'down' } } }))
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl: caido.fetchImpl })
    await procesarNotificacionesWhatsapp({ now: at(6 * M), env: ENV, fetchImpl: caido.fetchImpl })
    await procesarNotificacionesWhatsapp({ now: at(17 * M), env: ENV, fetchImpl: caido.fetchImpl })
    expect((await notifs(t.id))[0]).toMatchObject({ estado: 'FALLIDA', intentos: 3 })

    await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    await turno({ pacienteId: pac.ok, inicio: at(2 * H - 10 * M) })
    const sinAuth = metaMock(() => ({ status: 401, body: { error: { code: 190, message: 'expired' } } }))
    const r = await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl: sinAuth.fetchImpl })
    expect(r).toMatchObject({ estado: 'abortado_auth', fallidas: 1 })
    expect(sinAuth.llamadas).toHaveLength(1)
  })

  it('envío interrumpido (ENVIANDO colgado) → INCIERTA, nunca se reenvía solo', async () => {
    const t = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    await prisma.notificacionWhatsapp.create({
      data: { consultorioId: consultorioA, turnoId: t.id, tipo: 'RECORDATORIO_2H', turnoInicio: t.inicio, estado: 'ENVIANDO', intentos: 1, reclamadaAt: at(-20 * M) },
    })
    const { fetchImpl } = metaMock()
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect((await notifs(t.id))[0]).toMatchObject({ estado: 'INCIERTA', ultimoError: 'ejecución interrumpida durante el envío' })
  })

  it('borrado físico del turno (ej. DELETE de paciente) arrastra sus notificaciones', async () => {
    const t = await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl: metaMock().fetchImpl })
    expect(await notifs(t.id)).toHaveLength(1)
    await prisma.turno.delete({ where: { id: t.id } })
    expect(await notifs(t.id)).toHaveLength(0)
  })

  it('nunca loguea el token ni el teléfono completo', async () => {
    await turno({ pacienteId: pac.ok, inicio: at(2 * H - 5 * M) })
    const logs: string[] = []
    const spies = (['info', 'warn', 'error', 'log'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...args) => void logs.push(JSON.stringify(args))))
    try {
      const eco = metaMock(() => ({ status: 400, body: { error: { code: 100, message: `bad token ${TOKEN}` } } }))
      await procesarNotificacionesWhatsapp({ now: NOW, env: ENV, fetchImpl: eco.fetchImpl })
      await procesarNotificacionesWhatsapp({ now: NOW, env: { ...ENV, WHATSAPP_PHONE_NUMBER_ID: '' }, fetchImpl: eco.fetchImpl })
    } finally {
      spies.forEach((s) => s.mockRestore())
    }
    const todo = logs.join('\n') + JSON.stringify(await prisma.notificacionWhatsapp.findMany({ where: { consultorioId: consultorioA } }))
    expect(logs.length).toBeGreaterThan(0)
    expect(todo).not.toContain(TOKEN)
    expect(todo).not.toContain(PERMITIDO)
  })
})

describe('motivoDescarte (revalidación justo antes de enviar)', () => {
  const inicio = new Date(NOW.getTime() + 2 * H)
  const base: any = {
    inicio,
    estado: 'ASIGNADO',
    eliminadoAt: null,
    createdAt: new Date(NOW.getTime() - 10 * 24 * H),
    canceladoAt: null,
    consultorio: { activo: true },
    paciente: { activo: true, whatsappOptInAt: new Date(NOW.getTime() - 30 * 24 * H) },
  }
  it('elegible', () => expect(motivoDescarte('RECORDATORIO_2H', inicio, base, NOW)).toBeNull())
  it('turno reprogramado entre el claim y el envío', () => expect(motivoDescarte('RECORDATORIO_2H', new Date(inicio.getTime() - M), base, NOW)).toBe('turno reprogramado'))
  it('eliminado', () => expect(motivoDescarte('RECORDATORIO_2H', inicio, { ...base, eliminadoAt: NOW }, NOW)).toBe('turno inexistente o eliminado'))
  it('cancelado antes de enviar un recordatorio', () => expect(motivoDescarte('RECORDATORIO_2H', inicio, { ...base, estado: 'CANCELADO' }, NOW)).toBe('estado CANCELADO no elegible'))
  it('cancelación reabierta a ASIGNADO', () => expect(motivoDescarte('CANCELACION', inicio, base, NOW)).toBe('estado ASIGNADO no elegible'))
  it('paciente archivado', () => expect(motivoDescarte('RESERVA', inicio, { ...base, paciente: { ...base.paciente, activo: false } }, NOW)).toBe('paciente inactivo'))
  it('consentimiento revocado', () => expect(motivoDescarte('RESERVA', inicio, { ...base, paciente: { activo: true, whatsappOptInAt: null } }, NOW)).toBe('paciente sin consentimiento de WhatsApp'))
  it('sin consentimiento pero con WHATSAPP_REQUIRE_OPT_IN=false: se envía', () => {
    const sinOptIn = { ...base, paciente: { activo: true, whatsappOptInAt: null } }
    expect(motivoDescarte('RECORDATORIO_2H', inicio, sinOptIn, NOW, false)).toBeNull()
    expect(motivoDescarte('CANCELACION', inicio, { ...sinOptIn, estado: 'CANCELADO', canceladoAt: NOW }, NOW, false)).toBeNull()
    // Los demás chequeos siguen igual.
    expect(motivoDescarte('RECORDATORIO_2H', inicio, { ...sinOptIn, estado: 'CANCELADO' }, NOW, false)).toBe('estado CANCELADO no elegible')
  })
})

describe('GET /cron/whatsapp', () => {
  const SECRET = 'cron-secret-de-test-0123456789'
  beforeAll(() => {
    process.env.CRON_SECRET = SECRET
  })
  afterAll(() => {
    delete process.env.CRON_SECRET
  })

  it('exige Authorization: Bearer CRON_SECRET (el User-Agent no alcanza)', async () => {
    expect((await request(app).get('/cron/whatsapp')).status).toBe(401)
    expect((await request(app).get('/cron/whatsapp').set('User-Agent', 'vercel-cron/1.0')).status).toBe(401)
    expect((await request(app).get('/cron/whatsapp').set('Authorization', 'Bearer otro')).status).toBe(401)
  })

  it('con el secreto correcto responde el resumen; sin flags no envía nada', async () => {
    const res = await request(app).get('/cron/whatsapp').set('Authorization', `Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ estado: 'deshabilitado', aceptadas: 0 })
  })

  it('sin CRON_SECRET configurado siempre 401', async () => {
    delete process.env.CRON_SECRET
    expect((await request(app).get('/cron/whatsapp').set('Authorization', 'Bearer undefined')).status).toBe(401)
    process.env.CRON_SECRET = SECRET
  })
})
