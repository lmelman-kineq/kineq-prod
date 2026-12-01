import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { createHmac, randomBytes } from 'node:crypto'
import request from 'supertest'

// Clave de cifrado de prueba (nunca la real) antes de cargar los módulos.
process.env.KINEQ_SECRET_KEY = randomBytes(32).toString('base64')
process.env.MP_CLIENT_ID = 'test-client'
process.env.MP_CLIENT_SECRET = 'test-secret'
process.env.MP_REDIRECT_URI = 'https://api.test/mercadopago/callback'

import app from './app'
import prisma from './prisma'
import { hashPassword } from './auth'
import { RolUsuario } from './generated/prisma/client'
import { cifrar, descifrar } from './cifrado'
import { firmaWebhookValida, procesarPago, vencerSenas } from './mercadoPago'
import { diaSemana, fechaLocal, sumarDias } from './disponibilidad'

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const BA = 'America/Argentina/Buenos_Aires'
const PASSWORD = 'Password123'

// Mercado Pago simulado: responde según la URL pedida.
function mockMercadoPago(pagos: Record<string, object>) {
  const llamadas: { url: string; body?: unknown }[] = []
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (!url.startsWith('https://api.mercadopago.com')) return real(input, init)
    llamadas.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/checkout/preferences')) return json(201, { id: 'pref-123', init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-123' })
    const pago = /\/v1\/payments\/(\d+)$/.exec(url)?.[1]
    if (pago && pagos[pago]) return json(200, pagos[pago])
    return json(404, { message: 'not found' })
  })
  return llamadas
}

describe('cifrado y firma', () => {
  it('cifra y descifra; el cifrado no contiene el texto', () => {
    const c = cifrar('APP_USR-token-secreto')
    expect(c).not.toContain('token-secreto')
    expect(descifrar(c)).toBe('APP_USR-token-secreto')
    expect(cifrar('x')).not.toBe(cifrar('x')) // IV aleatorio
  })

  it('valida la firma x-signature del webhook (formato del SDK oficial)', () => {
    const secret = 'whsec'
    const v1 = createHmac('sha256', secret).update('id:123;request-id:abc;ts:1700000000;').digest('hex')
    expect(firmaWebhookValida({ signature: `ts=1700000000,v1=${v1}`, requestId: 'abc', dataId: '123', secret })).toBe(true)
    expect(firmaWebhookValida({ signature: `ts=1700000000,v1=${v1}`, requestId: 'abc', dataId: '999', secret })).toBe(false)
    expect(firmaWebhookValida({ signature: undefined, dataId: '123', secret })).toBe(false)
  })
})

describe('señas con Mercado Pago', () => {
  let consultorioId: number
  let otroConsultorioId: number
  let especialidadId: number
  let profesionalId: number
  let adminCookie = ''
  const slug = `sena-${RUN_ID}`
  const hoy = fechaLocal(new Date(), BA)
  let lunes = sumarDias(hoy, 7)
  while (diaSemana(lunes) !== 1) lunes = sumarDias(lunes, 1)
  const nueve = new Date(`${lunes}T12:00:00.000Z`)
  const datos = { nombre: 'Paciente Seña', documento: '41222333', telefono: '1133334444', email: 'sena@test.local' }

  beforeAll(async () => {
    consultorioId = (await prisma.consultorio.create({ data: { nombre: `Kine Seña ${RUN_ID}`, slug, reservasOnlineActivas: true, anticipacionReservaMinutos: 0 } })).id
    otroConsultorioId = (await prisma.consultorio.create({ data: { nombre: `Otro ${RUN_ID}`, slug: `otro-sena-${RUN_ID}` } })).id
    especialidadId = (await prisma.especialidad.create({ data: { consultorioId, nombre: `Kine ${RUN_ID}`, color: '#602DE6' } })).id
    profesionalId = (await prisma.profesional.create({ data: { consultorioId, nombre: 'Ana', apellido: 'Seña' } })).id
    await prisma.profesionalEspecialidad.create({ data: { consultorioId, profesionalId, especialidadId } })
    await prisma.disponibilidadHoraria.create({ data: { consultorioId, profesionalId: null, diaSemana: 1, desde: '09:00', hasta: '11:00' } })
    const email = `sena-admin-${RUN_ID}@test.local`
    await prisma.usuario.create({ data: { consultorioId, nombre: 'Admin', apellido: '', email, passwordHash: await hashPassword(PASSWORD), rol: RolUsuario.ADMINISTRADOR } })
    adminCookie = String((await request(app).post('/auth/login').send({ email, password: PASSWORD })).headers['set-cookie']?.[0] ?? '').split(';')[0]
  })

  afterEach(() => vi.restoreAllMocks())

  afterAll(async () => {
    const ids = [consultorioId, otroConsultorioId]
    await prisma.turno.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.paciente.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.usuario.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.mercadoPagoCuenta.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.disponibilidadHoraria.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.profesionalEspecialidad.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.profesional.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.especialidad.deleteMany({ where: { consultorioId: { in: ids } } })
    await prisma.consultorio.deleteMany({ where: { id: { in: ids } } })
  })

  it('no se puede activar la seña sin cuenta de Mercado Pago ni sin monto', async () => {
    const sinCuenta = await request(app).patch('/api/consultorio').set('Cookie', adminCookie).send({ senaActiva: true, senaMonto: 5000 })
    expect(sinCuenta.status).toBe(400)
    await prisma.mercadoPagoCuenta.create({
      data: { consultorioId, mpUserId: '999', accessTokenEnc: cifrar('APP_USR-consultorio'), expiraAt: new Date(Date.now() + 100 * 24 * 3600 * 1000) },
    })
    expect((await request(app).patch('/api/consultorio').set('Cookie', adminCookie).send({ senaActiva: true })).status).toBe(400)
    expect((await request(app).patch('/api/consultorio').set('Cookie', adminCookie).send({ senaMonto: 0 })).status).toBe(400)
    const ok = await request(app).patch('/api/consultorio').set('Cookie', adminCookie).send({ senaActiva: true, senaMonto: 5000 })
    expect(ok.status).toBe(200)
    const estado = await request(app).get('/api/mercadopago').set('Cookie', adminCookie)
    expect(estado.body).toMatchObject({ conectada: true })
    expect(JSON.stringify(estado.body)).not.toContain('APP_USR') // el token nunca sale
  })

  it('reserva con seña: retiene el horario, crea el cobro y se confirma al verificar el pago', async () => {
    const llamadas = mockMercadoPago({ '555': { id: 555, status: 'approved', currency_id: 'ARS', transaction_amount: 5000, external_reference: 'PENDIENTE' } })
    const info = await request(app).get(`/public/reservas/${slug}`)
    expect(info.body.consultorio.senaMonto).toBe(5000)

    const res = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, especialidadId, inicio: nueve.toISOString() })
    expect(res.status).toBe(201)
    expect(res.body.pago).toMatchObject({ monto: 5000, url: expect.stringContaining('mercadopago') })
    const turno = await prisma.turno.findFirstOrThrow({ where: { consultorioId, inicio: nueve } })
    expect(turno).toMatchObject({ senaEstado: 'PENDIENTE', senaMonto: 5000, origen: 'AUTORESERVA' })

    const preferencia = llamadas.find((l) => l.url.endsWith('/checkout/preferences'))!.body as Record<string, any>
    expect(preferencia.external_reference).toBe(`turno:${turno.id}`)
    expect(preferencia.items[0]).toMatchObject({ unit_price: 5000, currency_id: 'ARS', quantity: 1 })

    // El horario quedó retenido para otros pacientes.
    const disp = await request(app).get(`/public/reservas/${slug}/disponibilidad?especialidadId=${especialidadId}&desde=${lunes}&hasta=${lunes}`)
    expect(disp.body.dias[lunes].map((s: { hora: string }) => s.hora)).toEqual(['10:00'])

    // Vuelve de Mercado Pago con payment_id: se verifica contra la API.
    vi.restoreAllMocks()
    mockMercadoPago({ '555': { id: 555, status: 'approved', currency_id: 'ARS', transaction_amount: 5000, external_reference: `turno:${turno.id}` } })
    const estado = await request(app).get(`/public/reservas/${slug}/reserva/${res.body.codigo}?payment_id=555`)
    expect(estado.body).toMatchObject({ estado: 'CONFIRMADA', senaEstado: 'PAGADA' })
    expect((await prisma.turno.findUniqueOrThrow({ where: { id: turno.id } })).mpPaymentId).toBe('555')
  })

  it('procesarPago: rechaza monto menor, otra moneda, otro consultorio y pagos no aprobados; es idempotente', async () => {
    const paciente = await prisma.paciente.create({ data: { consultorioId, nombre: 'P', apellido: '' } })
    const turno = await prisma.turno.create({
      data: { consultorioId, pacienteId: paciente.id, profesionalId, especialidadId, inicio: new Date(`${lunes}T14:00:00.000Z`), origen: 'AUTORESERVA', senaEstado: 'PENDIENTE', senaMonto: 5000, senaVenceAt: new Date(Date.now() + 10 * 60_000) },
    })
    const ref = `turno:${turno.id}`
    mockMercadoPago({
      '1': { id: 1, status: 'approved', currency_id: 'ARS', transaction_amount: 100, external_reference: ref },
      '2': { id: 2, status: 'approved', currency_id: 'USD', transaction_amount: 5000, external_reference: ref },
      '3': { id: 3, status: 'pending', currency_id: 'ARS', transaction_amount: 5000, external_reference: ref },
      '4': { id: 4, status: 'approved', currency_id: 'ARS', transaction_amount: 5000, external_reference: ref },
    })
    expect(await procesarPago(consultorioId, '1')).toBe('no_corresponde')
    expect(await procesarPago(consultorioId, '2')).toBe('no_corresponde')
    expect(await procesarPago(consultorioId, '3')).toBe('sin_cambios')
    expect(await procesarPago(otroConsultorioId, '4')).toBe('no_corresponde') // sin cuenta / turno ajeno
    expect((await prisma.turno.findUniqueOrThrow({ where: { id: turno.id } })).senaEstado).toBe('PENDIENTE')
    expect(await procesarPago(consultorioId, '4')).toBe('pagada')
    expect(await procesarPago(consultorioId, '4')).toBe('sin_cambios')
  })

  it('seña no pagada a tiempo: el horario se libera y el turno queda cancelado (VENCIDA)', async () => {
    const paciente = await prisma.paciente.create({ data: { consultorioId, nombre: 'Q', apellido: '' } })
    const diez = new Date(`${lunes}T13:00:00.000Z`)
    const turno = await prisma.turno.create({
      data: { consultorioId, pacienteId: paciente.id, profesionalId, especialidadId, inicio: diez, origen: 'AUTORESERVA', senaEstado: 'PENDIENTE', senaMonto: 5000, senaVenceAt: new Date(Date.now() - 60_000) },
    })
    // Libre aunque el cron todavía no corrió.
    const disp = await request(app).get(`/public/reservas/${slug}/disponibilidad?especialidadId=${especialidadId}&desde=${lunes}&hasta=${lunes}`)
    expect(disp.body.dias[lunes].map((s: { hora: string }) => s.hora)).toContain('10:00')

    expect(await vencerSenas()).toBeGreaterThanOrEqual(1)
    expect(await prisma.turno.findUniqueOrThrow({ where: { id: turno.id } })).toMatchObject({ estado: 'CANCELADO', senaEstado: 'VENCIDA' })
  })

  it('webhook: con secreto configurado exige firma válida; procesa solo pagos', async () => {
    process.env.MP_WEBHOOK_SECRET = 'whsec-test'
    try {
      const sinFirma = await request(app).post(`/public/mercadopago/webhook?consultorio=${consultorioId}&data.id=4&type=payment`).send({})
      expect(sinFirma.status).toBe(401)
      const ts = '1700000000'
      const v1 = createHmac('sha256', 'whsec-test').update(`id:4;request-id:req-1;ts:${ts};`).digest('hex')
      mockMercadoPago({})
      const otroTipo = await request(app).post(`/public/mercadopago/webhook?consultorio=${consultorioId}&data.id=4&type=merchant_order`)
        .set('x-signature', `ts=${ts},v1=${v1}`).set('x-request-id', 'req-1').send({})
      expect(otroTipo.status).toBe(200)
    } finally {
      delete process.env.MP_WEBHOOK_SECRET
    }
  })

  it('si Mercado Pago falla al crear el cobro, la reserva se descarta (502) y el horario sigue libre', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 500 }))
    const res = await request(app).post(`/public/reservas/${slug}`).send({ ...datos, documento: '41999888', especialidadId, inicio: new Date(`${lunes}T13:00:00.000Z`).toISOString() })
    expect(res.status).toBe(502)
    expect(await prisma.turno.count({ where: { consultorioId, inicio: new Date(`${lunes}T13:00:00.000Z`), estado: 'ASIGNADO' } })).toBe(0)
  })

  it('desconectar Mercado Pago apaga la seña', async () => {
    expect((await request(app).delete('/api/mercadopago').set('Cookie', adminCookie)).status).toBe(204)
    expect(await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })).toMatchObject({ senaActiva: false })
  })
})
