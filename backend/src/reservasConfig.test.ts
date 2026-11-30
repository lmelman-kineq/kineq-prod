import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import app from './app'
import prisma from './prisma'
import { hashPassword } from './auth'
import { RolUsuario } from './generated/prisma/client'
import { validarFranjas } from './disponibilidadRoutes'

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const PASSWORD = 'Password123'

describe('validarFranjas', () => {
  it('acepta franjas válidas, varias por día', () => {
    expect(validarFranjas([{ diaSemana: 1, desde: '09:00', hasta: '13:00' }, { diaSemana: 1, desde: '14:00', hasta: '18:00' }])).toBeNull()
    expect(validarFranjas([])).toBeNull()
  })
  it('rechaza formato, día, orden y superposición', () => {
    expect(validarFranjas('x')).toMatch(/lista/)
    expect(validarFranjas([{ diaSemana: 7, desde: '09:00', hasta: '10:00' }])).toMatch(/día/)
    expect(validarFranjas([{ diaSemana: 1, desde: '9:00', hasta: '10:00' }])).toMatch(/HH:MM/)
    expect(validarFranjas([{ diaSemana: 1, desde: '10:00', hasta: '09:00' }])).toMatch(/antes de empezar/)
    expect(validarFranjas([{ diaSemana: 1, desde: '09:00', hasta: '12:00' }, { diaSemana: 1, desde: '11:00', hasta: '13:00' }])).toMatch(/superponen/)
    // Contiguas no se superponen.
    expect(validarFranjas([{ diaSemana: 1, desde: '09:00', hasta: '12:00' }, { diaSemana: 1, desde: '12:00', hasta: '13:00' }])).toBeNull()
  })
})

describe('configuración de reservas online', () => {
  let consultorioId: number
  let otroConsultorioId: number
  let profesionalId: number
  let profesionalAjenoId: number
  const cookies: Record<string, string> = {}

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD)
    consultorioId = (await prisma.consultorio.create({ data: { nombre: `Reservas ${RUN_ID}`, slug: `reservas-${RUN_ID}` } })).id
    otroConsultorioId = (await prisma.consultorio.create({ data: { nombre: `Reservas otro ${RUN_ID}`, slug: `reservas-otro-${RUN_ID}` } })).id
    profesionalId = (await prisma.profesional.create({ data: { consultorioId, nombre: 'Ana', apellido: 'Kine' } })).id
    profesionalAjenoId = (await prisma.profesional.create({ data: { consultorioId: otroConsultorioId, nombre: 'Otro', apellido: 'Kine' } })).id
    const usuarios = [
      { key: 'admin', rol: RolUsuario.ADMINISTRADOR, consultorioId },
      { key: 'recepcion', rol: RolUsuario.RECEPCION, consultorioId },
      { key: 'adminOtro', rol: RolUsuario.ADMINISTRADOR, consultorioId: otroConsultorioId },
    ]
    for (const u of usuarios) {
      const email = `reservas-${u.key}-${RUN_ID}@test.local`
      await prisma.usuario.create({ data: { consultorioId: u.consultorioId, nombre: u.key, apellido: '', email, passwordHash, rol: u.rol } })
      const res = await request(app).post('/auth/login').send({ email, password: PASSWORD })
      cookies[u.key] = String(res.headers['set-cookie']?.[0] ?? '').split(';')[0]
    }
  })

  afterAll(async () => {
    const ids = [consultorioId, otroConsultorioId]
    await prisma.disponibilidadHoraria.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.fechaBloqueada.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.usuario.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.profesional.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.consultorio.deleteMany({ where: { id: { in: ids } } })
  })

  it('el consultorio arranca con reservas apagadas y defaults de agenda', async () => {
    const res = await request(app).get('/api/consultorio').set('Cookie', cookies.admin)
    expect(res.body).toMatchObject({ reservasOnlineActivas: false, duracionTurnoMinutos: 60, intervaloTurnoMinutos: 0, modalidadAtencion: 'PRESENCIAL' })
  })

  it('administrador guarda duración, intervalo, modalidad y activación; valida rangos', async () => {
    const ok = await request(app).patch('/api/consultorio').set('Cookie', cookies.admin)
      .send({ duracionTurnoMinutos: 45, intervaloTurnoMinutos: 15, modalidadAtencion: 'COMBINADA', reservasOnlineActivas: true, anticipacionReservaMinutos: 60, ventanaReservaDias: 60 })
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ duracionTurnoMinutos: 45, intervaloTurnoMinutos: 15, modalidadAtencion: 'COMBINADA', reservasOnlineActivas: true })

    for (const body of [{ duracionTurnoMinutos: 0 }, { intervaloTurnoMinutos: -5 }, { modalidadAtencion: 'HIBRIDA' }, { reservasOnlineActivas: 'si' }, { ventanaReservaDias: 400 }]) {
      expect((await request(app).patch('/api/consultorio').set('Cookie', cookies.admin).send(body)).status).toBe(400)
    }
    expect((await request(app).patch('/api/consultorio').set('Cookie', cookies.recepcion).send({ duracionTurnoMinutos: 30 })).status).toBe(403)
  })

  it('franjas del consultorio y de un profesional; reemplazo completo; solo administrador', async () => {
    const put = (cookie: string, body: object) => request(app).put('/api/disponibilidad').set('Cookie', cookie).send(body)
    expect((await put(cookies.admin, { profesionalId: null, franjas: [{ diaSemana: 1, desde: '09:00', hasta: '17:00' }, { diaSemana: 2, desde: '09:00', hasta: '17:00' }] })).status).toBe(200)
    expect((await put(cookies.admin, { profesionalId, franjas: [{ diaSemana: 4, desde: '14:00', hasta: '18:00' }] })).status).toBe(200)
    expect((await put(cookies.admin, { profesionalId: null, franjas: [{ diaSemana: 1, desde: '10:00', hasta: '12:00' }] })).status).toBe(200)

    const lista = await request(app).get('/api/disponibilidad').set('Cookie', cookies.recepcion)
    expect(lista.body).toEqual([
      { profesionalId: null, diaSemana: 1, desde: '10:00', hasta: '12:00' },
      { profesionalId, diaSemana: 4, desde: '14:00', hasta: '18:00' },
    ])

    expect((await put(cookies.recepcion, { profesionalId: null, franjas: [] })).status).toBe(403)
    expect((await put(cookies.admin, { profesionalId: null, franjas: [{ diaSemana: 1, desde: '12:00', hasta: '10:00' }] })).status).toBe(400)
  })

  it('aislamiento: no se cargan franjas para un profesional de otro consultorio ni se ven las ajenas', async () => {
    const res = await request(app).put('/api/disponibilidad').set('Cookie', cookies.admin).send({ profesionalId: profesionalAjenoId, franjas: [] })
    expect(res.status).toBe(404)
    const ajenas = await request(app).get('/api/disponibilidad').set('Cookie', cookies.adminOtro)
    expect(ajenas.body).toEqual([])
  })

  it('fechas bloqueadas: alta de día y rango, validación, aislamiento y baja', async () => {
    const post = (cookie: string, body: object) => request(app).post('/api/disponibilidad/bloqueos').set('Cookie', cookie).send(body)
    const dia = await post(cookies.admin, { desde: '2026-12-25', motivo: 'Navidad' })
    expect(dia.status).toBe(201)
    expect(dia.body).toMatchObject({ desde: '2026-12-25', hasta: '2026-12-25', motivo: 'Navidad' })
    const rango = await post(cookies.admin, { desde: '2027-01-10', hasta: '2027-01-20', motivo: 'Vacaciones' })
    expect(rango.status).toBe(201)

    expect((await post(cookies.admin, { desde: '2027-01-20', hasta: '2027-01-10' })).status).toBe(400)
    expect((await post(cookies.admin, { desde: 'mañana' })).status).toBe(400)
    expect((await post(cookies.recepcion, { desde: '2027-02-01' })).status).toBe(403)

    const lista = await request(app).get('/api/disponibilidad/bloqueos').set('Cookie', cookies.recepcion)
    expect(lista.body.map((b: { desde: string }) => b.desde)).toEqual(['2026-12-25', '2027-01-10'])
    expect((await request(app).get('/api/disponibilidad/bloqueos').set('Cookie', cookies.adminOtro)).body).toEqual([])
    expect((await request(app).delete(`/api/disponibilidad/bloqueos/${dia.body.id}`).set('Cookie', cookies.adminOtro)).status).toBe(404)

    expect((await request(app).delete(`/api/disponibilidad/bloqueos/${dia.body.id}`).set('Cookie', cookies.admin)).status).toBe(204)
    await prisma.fechaBloqueada.deleteMany({ where: { consultorioId } })
  })

  it('profesional: acepta reservas online por defecto y se puede excluir', async () => {
    const res = await request(app).patch(`/api/profesionales/${profesionalId}`).set('Cookie', cookies.admin).send({ aceptaReservasOnline: false })
    expect(res.status).toBe(200)
    expect(res.body.aceptaReservasOnline).toBe(false)
    expect((await request(app).patch(`/api/profesionales/${profesionalId}`).set('Cookie', cookies.admin).send({ aceptaReservasOnline: 'no' })).status).toBe(400)
  })
})
