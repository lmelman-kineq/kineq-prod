import { describe, it, expect, vi } from 'vitest'
import {
  destinatarioPermitido,
  enHorarioSilencio,
  enmascararTelefono,
  enviarPlantilla,
  finDelSilencio,
  formatearFecha,
  formatearHora,
  loadWhatsappConfig,
  normalizarTelefonoWhatsapp,
  parametrosPlantilla,
  payloadPlantilla,
  puedeEnviar,
} from './whatsapp'

const TOKEN = 'EAAG-token-super-secreto-123'
const ENV_OK = {
  WHATSAPP_ENABLED: 'true',
  WHATSAPP_ACCESS_TOKEN: TOKEN,
  WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  WHATSAPP_GRAPH_API_VERSION: 'v23.0',
  WHATSAPP_ALLOWED_RECIPIENTS: '5491122519513',
}

const datos = {
  pacienteNombre: 'Ana',
  profesionalNombre: 'Juan Pérez',
  consultorioNombre: 'Kine Centro',
  inicio: new Date('2026-11-03T17:30:00.000Z'),
  zonaHoraria: 'America/Argentina/Buenos_Aires',
}

function respuesta(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

describe('configuración WhatsApp', () => {
  it('apagado por defecto y fail-closed sin credenciales', () => {
    const config = loadWhatsappConfig({})
    expect(config.enabled).toBe(false)
    expect(config.automationEnabled).toBe(false)
    expect(config.testMode).toBe(true)
    expect(config.requireOptIn).toBe(true)
    expect(loadWhatsappConfig({ WHATSAPP_REQUIRE_OPT_IN: 'no' }).requireOptIn).toBe(true)
    expect(loadWhatsappConfig({ WHATSAPP_REQUIRE_OPT_IN: 'false' }).requireOptIn).toBe(false)
    expect(puedeEnviar(config)).toBe(false)

    const habilitadoSinCredenciales = loadWhatsappConfig({ WHATSAPP_ENABLED: 'true' })
    expect(puedeEnviar(habilitadoSinCredenciales)).toBe(false)
    expect(habilitadoSinCredenciales.errores).toEqual(
      expect.arrayContaining(['falta WHATSAPP_ACCESS_TOKEN', 'modo prueba sin WHATSAPP_ALLOWED_RECIPIENTS']),
    )
  })

  it('completa → puede enviar; flags solo con "true" exacto; modo prueba solo se apaga con "false"', () => {
    expect(puedeEnviar(loadWhatsappConfig(ENV_OK))).toBe(true)
    expect(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_ENABLED: '1' }).enabled).toBe(false)
    expect(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_TEST_MODE: 'no' }).testMode).toBe(true)
    expect(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_TEST_MODE: 'false' }).testMode).toBe(false)
  })

  it('rechaza versión de Graph API, phone number id, allowlist y horario de silencio inválidos', () => {
    expect(puedeEnviar(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_GRAPH_API_VERSION: '23' }))).toBe(false)
    expect(puedeEnviar(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_PHONE_NUMBER_ID: 'abc' }))).toBe(false)
    expect(puedeEnviar(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_ALLOWED_RECIPIENTS: '123' }))).toBe(false)
    expect(puedeEnviar(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_QUIET_HOURS: 'noche' }))).toBe(false)
    expect(puedeEnviar(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_EVENTOS_DESDE: 'ayer' }))).toBe(false)
    expect(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_EVENTOS_DESDE: '2026-11-01T00:00:00Z' }).eventosDesde).toEqual(new Date('2026-11-01T00:00:00Z'))
  })
})

describe('plantillas', () => {
  it('nombres e idioma definitivos por defecto, configurables por env', () => {
    const { templates } = loadWhatsappConfig({})
    expect(templates).toEqual({
      RESERVA: { name: 'kineq_turno_reservado_utility', language: 'es_AR' },
      RECORDATORIO_24H: { name: 'kineq_recordatorio_24h_es', language: 'es_AR' },
      RECORDATORIO_2H: { name: 'kineq_recordatorio_2h_es', language: 'es_AR' },
      CANCELACION: { name: 'kineq_turno_cancelado_es', language: 'es_AR' },
    })
    const override = loadWhatsappConfig({ WHATSAPP_TEMPLATE_RECORDATORIO_2H: 'kineq_r2_utility', WHATSAPP_TEMPLATE_RECORDATORIO_2H_LANG: 'es' })
    expect(override.templates.RECORDATORIO_2H).toEqual({ name: 'kineq_r2_utility', language: 'es' })
    expect(override.templates.RESERVA.name).toBe('kineq_turno_reservado_utility')
  })

  it('orden de parámetros de cada plantilla', () => {
    expect(parametrosPlantilla('RESERVA', datos)).toEqual(['Ana', 'martes 3 de noviembre', '14:30', 'Juan Pérez', 'Kine Centro'])
    expect(parametrosPlantilla('RECORDATORIO_24H', datos)).toEqual(['Ana', 'martes 3 de noviembre', '14:30', 'Juan Pérez', 'Kine Centro'])
    expect(parametrosPlantilla('RECORDATORIO_2H', datos)).toEqual(['Ana', '14:30', 'Juan Pérez', 'Kine Centro'])
    expect(parametrosPlantilla('CANCELACION', datos)).toEqual(['Ana', 'martes 3 de noviembre', '14:30', 'Kine Centro'])
  })

  it('limpia saltos de línea y nunca manda parámetros vacíos', () => {
    expect(parametrosPlantilla('RECORDATORIO_2H', { ...datos, pacienteNombre: '  Ana\n\tMaría ', consultorioNombre: ' ' })).toEqual(['Ana María', '14:30', 'Juan Pérez', '-'])
  })

  it('payload oficial type=template, sin category', () => {
    const payload = payloadPlantilla('5491122519513', { name: 'kineq_turno_reservado', language: 'es_AR' }, ['a', 'b'])
    expect(payload).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '5491122519513',
      type: 'template',
      template: {
        name: 'kineq_turno_reservado',
        language: { code: 'es_AR' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }],
      },
    })
    expect(JSON.stringify(payload)).not.toContain('category')
  })
})

describe('fecha y hora en la zona del consultorio', () => {
  it('convierte el instante UTC persistido a la hora local, incluso cruzando la medianoche UTC', () => {
    // 01:30 UTC del 4/11 = 22:30 del 3/11 en Buenos Aires.
    const inicio = new Date('2026-11-04T01:30:00.000Z')
    expect(formatearFecha(inicio, 'America/Argentina/Buenos_Aires')).toBe('martes 3 de noviembre')
    expect(formatearHora(inicio, 'America/Argentina/Buenos_Aires')).toBe('22:30')
    expect(formatearFecha(inicio, 'UTC')).toBe('miércoles 4 de noviembre')
    expect(formatearHora(inicio, 'Europe/Madrid')).toBe('02:30')
  })

  it('horario de silencio en hora local del consultorio (cruza medianoche)', () => {
    const config = loadWhatsappConfig({})
    const ba = 'America/Argentina/Buenos_Aires'
    expect(enHorarioSilencio(config, new Date('2026-11-04T01:30:00.000Z'), ba)).toBe(true) // 22:30
    expect(enHorarioSilencio(config, new Date('2026-11-04T10:59:00.000Z'), ba)).toBe(true) // 07:59
    expect(enHorarioSilencio(config, new Date('2026-11-04T11:00:00.000Z'), ba)).toBe(false) // 08:00
    expect(enHorarioSilencio(config, new Date('2026-11-03T15:00:00.000Z'), ba)).toBe(false) // 12:00
  })

  it('fin del silencio: 08:00 local; fuera de silencio, el mismo instante', () => {
    const config = loadWhatsappConfig({})
    const ba = 'America/Argentina/Buenos_Aires'
    expect(finDelSilencio(config, new Date('2026-11-04T01:30:00.000Z'), ba)).toEqual(new Date('2026-11-04T11:00:00.000Z'))
    expect(finDelSilencio(config, new Date('2026-11-04T10:59:59.000Z'), ba)).toEqual(new Date('2026-11-04T11:00:00.000Z'))
    expect(finDelSilencio(config, new Date('2026-11-03T15:07:00.000Z'), ba)).toEqual(new Date('2026-11-03T15:07:00.000Z'))
    // Huso con media hora (India, UTC+5:30): 08:00 local = 02:30 UTC.
    expect(finDelSilencio(config, new Date('2026-11-03T20:00:00.000Z'), 'Asia/Kolkata')).toEqual(new Date('2026-11-04T02:30:00.000Z'))
  })
})

describe('teléfonos', () => {
  it('normaliza formatos argentinos a 549 + área + número', () => {
    for (const raw of ['5491122519513', '+54 9 11 2251-9513', '+54 11 2251 9513', '0054 9 11 2251 9513']) {
      expect(normalizarTelefonoWhatsapp(raw, null)).toBe('5491122519513')
    }
    expect(normalizarTelefonoWhatsapp('11 2251-9513', '54')).toBe('5491122519513')
    expect(normalizarTelefonoWhatsapp('011 2251-9513', '54')).toBe('5491122519513')
    expect(normalizarTelefonoWhatsapp('(0351) 555-1234', '54')).toBe('5493515551234')
  })

  it('rechaza lo ambiguo o inválido en vez de adivinar', () => {
    expect(normalizarTelefonoWhatsapp('11 2251-9513', null)).toBeNull() // sin código de país
    expect(normalizarTelefonoWhatsapp('11 15 2251-9513', '54')).toBeNull() // "15" local
    expect(normalizarTelefonoWhatsapp('011 15 2251-9513', '54')).toBeNull()
    expect(normalizarTelefonoWhatsapp('abc', '54')).toBeNull()
    expect(normalizarTelefonoWhatsapp('', '54')).toBeNull()
    expect(normalizarTelefonoWhatsapp(null, '54')).toBeNull()
    expect(normalizarTelefonoWhatsapp('+54 9 11 2251', null)).toBeNull()
  })

  it('no asume Argentina: acepta otros países en formato internacional', () => {
    expect(normalizarTelefonoWhatsapp('+598 94 123 456', '54')).toBe('59894123456')
    expect(normalizarTelefonoWhatsapp('+34 612 34 56 78', null)).toBe('34612345678')
  })

  it('enmascara para logs', () => {
    expect(enmascararTelefono('5491122519513')).toBe('549*******513')
  })

  it('allowlist en modo prueba bloquea cualquier otro destino', () => {
    const prueba = loadWhatsappConfig(ENV_OK)
    expect(destinatarioPermitido(prueba, '5491122519513')).toBe(true)
    expect(destinatarioPermitido(prueba, '5491100000000')).toBe(false)
    expect(destinatarioPermitido(loadWhatsappConfig({ ...ENV_OK, WHATSAPP_TEST_MODE: 'false' }), '5491100000000')).toBe(true)
  })
})

describe('cliente Meta (mock)', () => {
  const config = loadWhatsappConfig(ENV_OK)
  const payload = payloadPlantilla('5491122519513', config.templates.RESERVA, ['a'])

  it('wamid → aceptado (no entregado); URL y header correctos', async () => {
    const fetchMock = respuesta(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.ABC', message_status: 'accepted' }] })
    await expect(enviarPlantilla(config, payload, fetchMock)).resolves.toEqual({ tipo: 'aceptado', wamid: 'wamid.ABC' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://graph.facebook.com/v23.0/1234567890/messages')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('200 sin wamid → incierto', async () => {
    await expect(enviarPlantilla(config, payload, respuesta(200, {}))).resolves.toMatchObject({ tipo: 'incierto' })
  })

  it('timeout → incierto (nunca reintentar a ciegas)', async () => {
    const fetchMock = vi.fn(async () => {
      throw new DOMException('timeout', 'TimeoutError')
    })
    await expect(enviarPlantilla(config, payload, fetchMock)).resolves.toMatchObject({ tipo: 'incierto' })
  })

  it('DNS/conexión rechazada → reintentable (el pedido no salió)', async () => {
    const fetchMock = vi.fn(async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    })
    await expect(enviarPlantilla(config, payload, fetchMock)).resolves.toMatchObject({ tipo: 'reintentable' })
  })

  it('clasifica errores de Meta', async () => {
    const caso = (status: number, code?: number) => enviarPlantilla(config, payload, respuesta(status, code ? { error: { code, message: 'x' } } : {}))
    await expect(caso(429, 130429)).resolves.toMatchObject({ tipo: 'reintentable' })
    await expect(caso(503, 133004)).resolves.toMatchObject({ tipo: 'reintentable' })
    await expect(caso(504)).resolves.toMatchObject({ tipo: 'incierto' })
    await expect(caso(400, 132001)).resolves.toMatchObject({ tipo: 'permanente' }) // plantilla inexistente / no aprobada
    await expect(caso(400, 131049)).resolves.toMatchObject({ tipo: 'permanente' }) // límite de marketing
    await expect(caso(401, 190)).resolves.toMatchObject({ tipo: 'auth' })
  })

  it('nunca expone el token en el error, aunque Meta lo devuelva', async () => {
    const r = await enviarPlantilla(config, payload, respuesta(400, { error: { code: 100, message: `Invalid token ${TOKEN}` } }))
    expect(r.tipo).toBe('permanente')
    expect(JSON.stringify(r)).not.toContain(TOKEN)
  })
})
