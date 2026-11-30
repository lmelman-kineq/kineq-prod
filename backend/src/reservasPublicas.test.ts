import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import app from './app'
import prisma from './prisma'
import { validarDatosReserva } from './reservasPublicasRoutes'
import { fechaLocal, sumarDias, diaSemana } from './disponibilidad'

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const BA = 'America/Argentina/Buenos_Aires'

describe('validarDatosReserva', () => {
  const ok = { nombre: ' Ana  Pérez ', documento: '30.123.456', telefono: '+54 9 11 2251-9513', email: 'Ana@Mail.com', nota: '' }
  it('normaliza los datos válidos', () => {
    expect(validarDatosReserva(ok)).toEqual({ nombre: 'Ana Pérez', documento: '30123456', telefono: '+5491122519513', email: 'ana@mail.com', nota: null })
  })
  it('rechaza nombre, DNI, teléfono, email y nota inválidos', () => {
    expect(validarDatosReserva({ ...ok, nombre: 'A' })).toMatch(/nombre/)
    expect(validarDatosReserva({ ...ok, documento: 'abc' })).toMatch(/DNI/)
    expect(validarDatosReserva({ ...ok, telefono: '123' })).toMatch(/teléfono/)
    expect(validarDatosReserva({ ...ok, email: 'no-es-mail' })).toMatch(/email/)
    expect(validarDatosReserva({ ...ok, nota: 'x'.repeat(501) })).toMatch(/nota/)
  })
})

describe('reservas públicas', () => {
  let consultorioId: number
  let otroConsultorioId: number
  let especialidadId: number
  let profAId: number
  let profBId: number
  const slug = `pub-${RUN_ID}`
  // Próximo lunes (en hora del consultorio), lejos de "hoy" para no depender de la hora del test.
  const hoy = fechaLocal(new Date(), BA)
  let lunes = sumarDias(hoy, 7)
  while (diaSemana(lunes) !== 1) lunes = sumarDias(lunes, 1)
  const sabado = sumarDias(lunes, 5)
  const nueveUtc = new Date(`${lunes}T12:00:00.000Z`) // 09:00 en Buenos Aires
  const diezUtc = new Date(`${lunes}T13:00:00.000Z`)

  const datos = { nombre: 'Paciente Nuevo', documento: '40111222', telefono: '1122334455', email: 'nuevo@test.local' }
  const disponibilidad = (query: string) => request(app).get(`/public/reservas/${slug}/disponibilidad?${query}`)

  beforeAll(async () => {
    consultorioId = (await prisma.consultorio.create({ data: { nombre: `Kine Público ${RUN_ID}`, slug, reservasOnlineActivas: true, duracionTurnoMinutos: 60, anticipacionReservaMinutos: 0 } })).id
    otroConsultorioId = (await prisma.consultorio.create({ data: { nombre: `Kine Privado ${RUN_ID}`, slug: `priv-${RUN_ID}` } })).id
    especialidadId = (await prisma.especialidad.create({ data: { consultorioId, nombre: `Kinesio ${RUN_ID}`, color: '#602DE6' } })).id
    profAId = (await prisma.profesional.create({ data: { consultorioId, nombre: 'Ana', apellido: 'Kine' } })).id
    profBId = (await prisma.profesional.create({ data: { consultorioId, nombre: 'Beto', apellido: 'Kine' } })).id
    const profNoAcepta = await prisma.profesional.create({ data: { consultorioId, nombre: 'Ciro', apellido: 'Kine', aceptaReservasOnline: false } })
    for (const profesionalId of [profAId, profBId, profNoAcepta.id]) {
      await prisma.profesionalEspecialidad.create({ data: { consultorioId, profesionalId, especialidadId } })
    }
    // Consultorio: lunes 9 a 12. Beto: horario propio, solo lunes 9 a 10.
    await prisma.disponibilidadHoraria.createMany({
      data: [
        { consultorioId, profesionalId: null, diaSemana: 1, desde: '09:00', hasta: '12:00' },
        { consultorioId, profesionalId: profBId, diaSemana: 1, desde: '09:00', hasta: '10:00' },
      ],
    })
  })

  afterAll(async () => {
    const ids = [consultorioId, otroConsultorioId]
    await prisma.turno.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.paciente.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.disponibilidadHoraria.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.fechaBloqueada.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.profesionalEspecialidad.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.profesional.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.especialidad.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.consultorio.deleteMany({ where: { id: { in: ids } } })
  })

  it('sin reservas activas: 404 y sin datos', async () => {
    const res = await request(app).get(`/public/reservas/priv-${RUN_ID}`)
    expect(res.status).toBe(404)
    expect(res.body).not.toHaveProperty('consultorio')
  })

  it('info pública: solo profesionales que aceptan reservas, sin datos de pacientes', async () => {
    const res = await request(app).get(`/public/reservas/${slug}`)
    expect(res.status).toBe(200)
    expect(res.body.profesionales.map((p: { nombre: string }) => p.nombre).sort()).toEqual(['Ana Kine', 'Beto Kine'])
    expect(res.body.especialidades).toEqual([{ id: especialidadId, nombre: `Kinesio ${RUN_ID}`, color: '#602DE6' }])
    // Profesionales: solo lo necesario para elegir. Nunca datos de pacientes.
    for (const p of res.body.profesionales) expect(Object.keys(p).sort()).toEqual(['especialidadIds', 'id', 'nombre'])
    expect(JSON.stringify(res.body)).not.toMatch(/documento|matricula|pacientes?"/)
  })

  it('disponibilidad: une profesionales por hora, respeta horario propio y fines de semana', async () => {
    const res = await disponibilidad(`especialidadId=${especialidadId}&desde=${lunes}&hasta=${sabado}`)
    const delLunes = res.body.dias[lunes]
    expect(delLunes.map((s: { hora: string }) => s.hora)).toEqual(['09:00', '10:00', '11:00'])
    expect(delLunes[0].profesionalIds.sort()).toEqual([profAId, profBId].sort())
    expect(delLunes[1].profesionalIds).toEqual([profAId])
    expect(res.body.dias[sabado]).toEqual([])

    const soloBeto = await disponibilidad(`especialidadId=${especialidadId}&profesionalId=${profBId}&desde=${lunes}&hasta=${lunes}`)
    expect(soloBeto.body.dias[lunes].map((s: { hora: string }) => s.hora)).toEqual(['09:00'])
  })

  it('fecha bloqueada: ese día no ofrece horarios ni acepta reservas', async () => {
    const martes = sumarDias(lunes, 1)
    await prisma.disponibilidadHoraria.create({ data: { consultorioId, profesionalId: null, diaSemana: 2, desde: '09:00', hasta: '10:00' } })
    const bloqueo = await prisma.fechaBloqueada.create({ data: { consultorioId, desde: martes, hasta: martes, motivo: 'Feriado' } })
    try {
      const res = await disponibilidad(`especialidadId=${especialidadId}&desde=${lunes}&hasta=${martes}`)
      expect(res.body.dias[martes]).toEqual([])
      expect(res.body.dias[lunes].length).toBeGreaterThan(0)
      const reserva = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '40999000', especialidadId, inicio: new Date(`${martes}T12:00:00.000Z`).toISOString() })
      expect(reserva.status).toBe(409)
    } finally {
      await prisma.fechaBloqueada.delete({ where: { id: bloqueo.id } })
      await prisma.disponibilidadHoraria.deleteMany({ where: { consultorioId, diaSemana: 2 } })
    }
  })

  it('reserva: crea paciente y turno AUTORESERVA; el horario queda ocupado para ese profesional', async () => {
    const res = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, especialidadId, profesionalId: profBId, inicio: nueveUtc.toISOString(), nota: 'Dolor de rodilla' })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ fecha: lunes, hora: '09:00', profesional: 'Beto Kine' })

    const turno = await prisma.turno.findFirstOrThrow({ where: { consultorioId, inicio: nueveUtc }, include: { paciente: true } })
    expect(turno).toMatchObject({ origen: 'AUTORESERVA', profesionalId: profBId, duracionMinutos: 60, notas: 'Nota del paciente: Dolor de rodilla' })
    expect(turno.paciente).toMatchObject({ documento: '40111222', email: 'nuevo@test.local' })

    const despues = await disponibilidad(`especialidadId=${especialidadId}&desde=${lunes}&hasta=${lunes}`)
    expect(despues.body.dias[lunes][0].profesionalIds).toEqual([profAId])
  })

  it('el mismo horario ya tomado con ese profesional: 409; "cualquiera" asigna al libre', async () => {
    const tomado = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '40111333', especialidadId, profesionalId: profBId, inicio: nueveUtc.toISOString() })
    expect(tomado.status).toBe(409)

    const cualquiera = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '40111333', especialidadId, inicio: nueveUtc.toISOString() })
    expect(cualquiera.status).toBe(201)
    expect(cualquiera.body.profesional).toBe('Ana Kine')
  })

  it('DNI existente: usa esa ficha sin modificarla; paciente archivado: 409', async () => {
    const existente = await prisma.paciente.create({ data: { consultorioId, nombre: 'Real', apellido: 'Paciente', documento: '20999888', telefono: '1100000000', email: 'real@test.local' } })
    const res = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '20.999.888', nombre: 'Otro Nombre', email: 'otro@test.local', especialidadId, inicio: diezUtc.toISOString() })
    expect(res.status).toBe(201)
    const despues = await prisma.paciente.findUniqueOrThrow({ where: { id: existente.id } })
    expect(despues).toMatchObject({ nombre: 'Real', apellido: 'Paciente', telefono: '1100000000', email: 'real@test.local' })
    expect(await prisma.turno.count({ where: { pacienteId: existente.id, origen: 'AUTORESERVA' } })).toBe(1)

    await prisma.paciente.create({ data: { consultorioId, nombre: 'Archivado', apellido: '', documento: '20777666', activo: false } })
    const archivado = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '20777666', especialidadId, inicio: new Date(`${lunes}T14:00:00.000Z`).toISOString() })
    expect(archivado.status).toBe(409)
  })

  it('"solo sesiones de consulta": la autoreserva entra como sesión de consulta', async () => {
    await prisma.consultorio.update({ where: { id: consultorioId }, data: { reservasSoloConsulta: true } })
    try {
      const info = await request(app).get(`/public/reservas/${slug}`)
      expect(info.body.consultorio.soloConsulta).toBe(true)
      const res = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '40555666', especialidadId, inicio: new Date(`${lunes}T14:00:00.000Z`).toISOString() })
      expect(res.status).toBe(201)
      const turno = await prisma.turno.findFirstOrThrow({ where: { consultorioId, inicio: new Date(`${lunes}T14:00:00.000Z`) } })
      expect(turno).toMatchObject({ esSesionConsulta: true, numeroSesion: null, origen: 'AUTORESERVA' })
    } finally {
      await prisma.consultorio.update({ where: { id: consultorioId }, data: { reservasSoloConsulta: false } })
    }
  })

  it('horario inventado, fuera de franja o pasado: 409; datos inválidos: 400', async () => {
    const fuera = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, especialidadId, inicio: new Date(`${lunes}T20:00:00.000Z`).toISOString() })
    expect(fuera.status).toBe(409)
    const pasado = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, especialidadId, inicio: new Date('2020-01-06T12:00:00.000Z').toISOString() })
    expect(pasado.status).toBe(409)
    const invalido = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, email: 'x', especialidadId, inicio: nueveUtc.toISOString() })
    expect(invalido.status).toBe(400)
  })
})
