import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import request from 'supertest'

process.env.MP_ACCESS_TOKEN = 'TEST-kineq-token'

import app from './app'
import prisma from './prisma'
import { limiteProfesionales, sincronizarSuscripcion, tienePlanPago } from './suscripcion'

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
  it('plan pago: cortesía, activa o prueba legado vigente', () => {
    expect(tienePlanPago({ estadoCuenta: 'CORTESIA', plan: null, pruebaHasta: null }, ahora)).toBe(true)
    expect(tienePlanPago({ estadoCuenta: 'ACTIVA', plan: 'ESENCIAL', pruebaHasta: null }, ahora)).toBe(true)
    expect(tienePlanPago({ estadoCuenta: 'PRUEBA', plan: null, pruebaHasta: new Date(ahora.getTime() + DIA) }, ahora)).toBe(true)
    expect(tienePlanPago({ estadoCuenta: 'PRUEBA', plan: null, pruebaHasta: new Date(ahora.getTime() - 1) }, ahora)).toBe(false)
    expect(tienePlanPago({ estadoCuenta: 'SUSPENDIDA', plan: 'ESENCIAL', pruebaHasta: null }, ahora)).toBe(false)
    expect(tienePlanPago({ estadoCuenta: 'GRATIS', plan: null, pruebaHasta: null }, ahora)).toBe(false)
  })
  it('límite de profesionales: 1 en Gratis, el del plan si está activo', () => {
    expect(limiteProfesionales({ estadoCuenta: 'GRATIS', plan: null, pruebaHasta: null }, ahora)).toBe(1)
    expect(limiteProfesionales({ estadoCuenta: 'PRUEBA', plan: null, pruebaHasta: new Date(ahora.getTime() + DIA) }, ahora)).toBeNull()
    expect(limiteProfesionales({ estadoCuenta: 'CORTESIA', plan: 'ESENCIAL', pruebaHasta: null }, ahora)).toBeNull()
    expect(limiteProfesionales({ estadoCuenta: 'ACTIVA', plan: 'ESENCIAL', pruebaHasta: null }, ahora)).toBe(3)
    expect(limiteProfesionales({ estadoCuenta: 'ACTIVA', plan: 'INSTITUCIONAL', pruebaHasta: null }, ahora)).toBeNull()
  })
})

describe('registro gratis y suscripción', () => {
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

  it('el registro crea una cuenta Gratis, sin vencimiento', async () => {
    const c = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })
    expect(c).toMatchObject({ estadoCuenta: 'GRATIS', pruebaHasta: null })
    const res = await request(app).get('/api/suscripcion').set('Cookie', cookie)
    expect(res.body).toMatchObject({ estado: 'GRATIS', pago: false, disponible: true })
  })

  it('Gratis: escribe normal, 1 profesional, sin estadísticas ni seña', async () => {
    expect((await request(app).post('/api/profesionales').set('Cookie', cookie).send({ nombre: 'Único' })).status).toBe(201)
    const segundo = await request(app).post('/api/profesionales').set('Cookie', cookie).send({ nombre: 'Segundo' })
    expect(segundo.status).toBe(409)
    expect(segundo.body.code).toBe('LIMITE_PLAN')
    const stats = await request(app).get('/api/estadisticas/resumen').set('Cookie', cookie)
    expect(stats.status).toBe(402)
    expect(stats.body.code).toBe('PLAN_REQUERIDO')
    const sena = await request(app).patch('/api/consultorio').set('Cookie', cookie).send({ senaActiva: true, senaMonto: 5000 })
    expect(sena.status).toBe(402)
    await prisma.profesional.deleteMany({ where: { consultorioId } })
  })

  it('suscribirse devuelve el link de Mercado Pago', async () => {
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
    expect((await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })).estadoCuenta).toBe('GRATIS')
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

  it('suscripción cancelada: vuelve al plan Gratis', async () => {
    mockPreapprovals({ 'pre-ok': { status: 'cancelled', external_reference: `kineq:${consultorioId}:ESENCIAL`, auto_recurring: { transaction_amount: 49900, currency_id: 'ARS' } } })
    expect(await sincronizarSuscripcion('pre-ok')).toBe('suspendida')
    const c = await prisma.consultorio.findUniqueOrThrow({ where: { id: consultorioId } })
    expect(c).toMatchObject({ estadoCuenta: 'GRATIS', mpPreapprovalId: null })
  })
})
