import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import request from 'supertest'

process.env.MP_ACCESS_TOKEN = 'TEST-kineq-token'

import app from './app'
import prisma from './prisma'
import { cuentaBloqueada, limiteProfesionales, sincronizarSuscripcion } from './suscripcion'

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const DIA = 86_400_000

// Mercado Pago simulado: preapprovals por id.
function mockPreapprovals(preapprovals: Record<string, object>) {
  const llamadas: { url: string; method: string; body?: unknown }[] = []
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (!url.startsWith('https://api.mercadopago.com')) return real(input, init)
    const method = init?.method ?? 'GET'
    llamadas.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    if (url.endsWith('/preapproval') && method === 'POST') return json(201, { id: 'pre-nuevo', init_point: 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-nuevo' })
    const id = /\/preapproval\/([\w-]+)$/.exec(url)?.[1]
    if (id && method === 'PUT') return json(200, { id, status: 'cancelled' })
    if (id && preapprovals[id]) return json(200, preapprovals[id])
    return json(404, { message: 'not found' })
  })
  return llamadas
}

describe('reglas de la cuenta', () => {
  const ahora = new Date('2027-01-01T12:00:00Z')
  it('bloquea solo prueba vencida o suspendida', () => {
    expect(cuentaBloqueada({ estadoCuenta: 'CORTESIA', plan: null, pruebaHasta: null }, ahora)).toBe(false)
    expect(cuentaBloqueada({ estadoCuenta: 'ACTIVA', plan: 'ESENCIAL', pruebaHasta: null }, ahora)).toBe(false)
    expect(cuentaBloqueada({ estadoCuenta: 'PRUEBA', plan: null, pruebaHasta: new Date(ahora.getTime() + DIA) }, ahora)).toBe(false)
    expect(cuentaBloqueada({ estadoCuenta: 'PRUEBA', plan: null, pruebaHasta: new Date(ahora.getTime() - 1) }, ahora)).toBe(true)
    expect(cuentaBloqueada({ estadoCuenta: 'SUSPENDIDA', plan: 'ESENCIAL', pruebaHasta: null }, ahora)).toBe(true)
  })
  it('límite de profesionales solo con plan pago activo', () => {
    expect(limiteProfesionales({ estadoCuenta: 'PRUEBA', plan: null, pruebaHasta: ahora })).toBeNull()
    expect(limiteProfesionales({ estadoCuenta: 'CORTESIA', plan: 'ESENCIAL', pruebaHasta: null })).toBeNull()
    expect(limiteProfesionales({ estadoCuenta: 'ACTIVA', plan: 'ESENCIAL', pruebaHasta: null })).toBe(3)
    expect(limiteProfesionales({ estadoCuenta: 'ACTIVA', plan: 'INSTITUCIONAL', pruebaHasta: null })).toBeNull()
  })
})

describe('registro, prueba y suscripción', () => {
  const email = `susc-${RUN_ID}@test.local`
  let cookie = ''
  let consultorioId = 0

  beforeAll(async () => {
    const res = await request(app).post('/auth/register').send({
      nombreConsultorio: `Kine Susc ${RUN_ID}`, nombre: 'Ana Prueba', email, password: 'Password123', confirmPassword: 'Password123',
    })
    expect(res.status).toBe(201)
    cookie = String(res.headers['set-cookie']?.[0] ?? '').split(';')[0]
    consultorioId = res.body.consultorioId
  })

  afterEach(() => vi.restoreAllMocks())

  afterAll(async () => {
    await prisma.profesional.deleteMany({ where: { consultorioId } })
    await prisma.usuario.deleteMany({ where: { consultorioId } })
    await prisma.consultorio.deleteMany({ where: { id: consultorioId } })
  })

  it('el registro arranca una prueba de 3 meses', async () => {
    const c = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })
    expect(c.estadoCuenta).toBe('PRUEBA')
    const dias = (c.pruebaHasta!.getTime() - Date.now()) / DIA
    expect(dias).toBeGreaterThan(88)
    expect(dias).toBeLessThan(93)
    const res = await request(app).get('/api/suscripcion').set('Cookie', cookie)
    expect(res.body).toMatchObject({ estado: 'PRUEBA', bloqueada: false, disponible: true })
  })

  it('prueba vencida: solo lectura (402 al escribir, lectura ok)', async () => {
    await prisma.consultorio.update({ where: { id: consultorioId }, data: { pruebaHasta: new Date(Date.now() - DIA) } })
    const alta = await request(app).post('/api/profesionales').set('Cookie', cookie).send({ nombre: 'Bloqueado' })
    expect(alta.status).toBe(402)
    expect(alta.body.code).toBe('SUSCRIPCION_REQUERIDA')
    expect((await request(app).get('/api/profesionales').set('Cookie', cookie)).status).toBe(200)
    expect((await request(app).get('/api/suscripcion').set('Cookie', cookie)).body.bloqueada).toBe(true)
  })

  it('suscribirse devuelve el link de Mercado Pago (permitido aun bloqueado)', async () => {
    const llamadas = mockPreapprovals({})
    const res = await request(app).post('/api/suscripcion').set('Cookie', cookie).send({ plan: 'ESENCIAL' })
    expect(res.status).toBe(200)
    expect(res.body.url).toContain('mercadopago')
    const body = llamadas[0].body as { external_reference: string; auto_recurring: { transaction_amount: number; currency_id: string } }
    expect(body.external_reference).toBe(`kineq:${consultorioId}:ESENCIAL`)
    expect(body.auto_recurring).toMatchObject({ transaction_amount: 49900, currency_id: 'ARS' })
    expect((await request(app).post('/api/suscripcion').set('Cookie', cookie).send({ plan: 'INSTITUCIONAL' })).status).toBe(400)
  })

  it('no activa con monto menor al plan ni de otro consultorio', async () => {
    mockPreapprovals({
      barata: { status: 'authorized', external_reference: `kineq:${consultorioId}:CONSULTORIO`, auto_recurring: { transaction_amount: 49900, currency_id: 'ARS' } },
      ajena: { status: 'authorized', external_reference: `kineq:${consultorioId + 999999}:ESENCIAL`, auto_recurring: { transaction_amount: 49900, currency_id: 'ARS' } },
    })
    expect(await sincronizarSuscripcion('barata')).toBe('no_corresponde')
    expect(await sincronizarSuscripcion('ajena', consultorioId)).toBe('no_corresponde')
    expect((await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })).estadoCuenta).toBe('PRUEBA')
  })

  it('webhook de suscripción autorizada desbloquea y aplica el límite del plan', async () => {
    mockPreapprovals({ 'pre-ok': { status: 'authorized', external_reference: `kineq:${consultorioId}:ESENCIAL`, auto_recurring: { transaction_amount: 49900, currency_id: 'ARS' } } })
    const wh = await request(app).post('/public/mercadopago/webhook').send({ type: 'subscription_preapproval', data: { id: 'pre-ok' } })
    expect(wh.status).toBe(200)
    const c = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })
    expect(c).toMatchObject({ estadoCuenta: 'ACTIVA', plan: 'ESENCIAL', mpPreapprovalId: 'pre-ok' })

    for (const n of [1, 2, 3]) expect((await request(app).post('/api/profesionales').set('Cookie', cookie).send({ nombre: `Prof ${n}` })).status).toBe(201)
    const cuarto = await request(app).post('/api/profesionales').set('Cookie', cookie).send({ nombre: 'Prof 4' })
    expect(cuarto.status).toBe(409)
    expect(cuarto.body.code).toBe('LIMITE_PLAN')
  })

  it('suscripción cancelada después de la prueba: suspendida', async () => {
    mockPreapprovals({ 'pre-ok': { status: 'cancelled', external_reference: `kineq:${consultorioId}:ESENCIAL`, auto_recurring: { transaction_amount: 49900, currency_id: 'ARS' } } })
    expect(await sincronizarSuscripcion('pre-ok')).toBe('suspendida')
    const c = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })
    expect(c).toMatchObject({ estadoCuenta: 'SUSPENDIDA', mpPreapprovalId: null })
  })
})
