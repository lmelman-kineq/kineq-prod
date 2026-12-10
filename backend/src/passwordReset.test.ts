import { describe, it, expect, afterAll, afterEach, vi } from 'vitest'
import request from 'supertest'

process.env.RESEND_API_KEY = 're_test_kineq'

import app from './app'
import prisma from './prisma'

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const EMAIL = `reset-${RUN_ID}@test.kineq`

// Resend simulado: guarda los correos "enviados".
function mockResend() {
  const enviados: { to: string; text: string }[] = []
  const real = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith('https://api.resend.com')) return real(input, init)
    enviados.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ id: 'email-test' }), { status: 200 })
  })
  return enviados
}
const tokenDe = (text: string) => /\?reset=([\w-]+)/.exec(text)![1]

afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  const u = await prisma.usuario.findUnique({ where: { email: EMAIL } })
  if (u) {
    await prisma.usuario.delete({ where: { id: u.id } })
    await prisma.consultorio.delete({ where: { id: u.consultorioId } })
  }
})

describe('olvidé mi contraseña', () => {
  it('flujo completo: pedido, link de un solo uso y login con la nueva', async () => {
    await request(app).post('/auth/register').send({ nombreConsultorio: `Reset ${RUN_ID}`, nombre: 'Ana', email: EMAIL, password: 'vieja-1234', confirmPassword: 'vieja-1234' }).expect(201)

    const enviados = mockResend()
    await request(app).post('/auth/forgot-password').send({ email: EMAIL.toUpperCase() }).expect(200)
    expect(enviados).toHaveLength(1)
    expect(enviados[0].to).toBe(EMAIL)
    const token = tokenDe(enviados[0].text)

    await request(app).post('/auth/reset-password').send({ token, password: 'corta', confirmPassword: 'corta' }).expect(400)
    await request(app).post('/auth/reset-password').send({ token, password: 'nueva-1234', confirmPassword: 'nueva-1234' }).expect(204)
    // Un solo uso.
    await request(app).post('/auth/reset-password').send({ token, password: 'otra-12345', confirmPassword: 'otra-12345' }).expect(400)

    await request(app).post('/auth/login').send({ email: EMAIL, password: 'vieja-1234' }).expect(401)
    await request(app).post('/auth/login').send({ email: EMAIL, password: 'nueva-1234' }).expect(200)
  })

  it('email inexistente: misma respuesta y no manda nada', async () => {
    const enviados = mockResend()
    const res = await request(app).post('/auth/forgot-password').send({ email: `nadie-${RUN_ID}@test.kineq` }).expect(200)
    expect(res.body).toEqual({ ok: true })
    expect(enviados).toHaveLength(0)
  })

  it('un link nuevo invalida el anterior, y hay tope por hora', async () => {
    const enviados = mockResend()
    for (let i = 0; i < 4; i++) await request(app).post('/auth/forgot-password').send({ email: EMAIL }).expect(200)
    // 1 del primer test + 2 acá = 3 por hora; los siguientes no se mandan.
    expect(enviados).toHaveLength(2)
    await request(app).post('/auth/reset-password').send({ token: tokenDe(enviados[0].text), password: 'nueva-5678', confirmPassword: 'nueva-5678' }).expect(400)
    await request(app).post('/auth/reset-password').send({ token: tokenDe(enviados[1].text), password: 'nueva-5678', confirmPassword: 'nueva-5678' }).expect(204)
  })

  it('link vencido', async () => {
    const u = await prisma.usuario.findUniqueOrThrow({ where: { email: EMAIL } })
    const { createHash } = await import('node:crypto')
    await prisma.passwordResetToken.create({ data: { usuarioId: u.id, tokenHash: createHash('sha256').update('vencido').digest('hex'), expiresAt: new Date(Date.now() - 1000) } })
    await request(app).post('/auth/reset-password').send({ token: 'vencido', password: 'nueva-0000', confirmPassword: 'nueva-0000' }).expect(400)
  })
})
