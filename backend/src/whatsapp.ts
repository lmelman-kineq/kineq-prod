import type { TipoNotificacionWhatsapp } from './generated/prisma/enums'

// Integración con WhatsApp Cloud API (Meta), sin intermediarios. Este archivo
// no toca la base: configuración, normalización de teléfonos, armado de
// plantillas y la llamada HTTP a Graph API. El ciclo de vida (qué se envía y
// cuándo) vive en whatsappNotificaciones.ts. Todo apagado por defecto y
// fail-closed: con configuración incompleta no se envía nada.
// Ver docs/architecture.md, "Notificaciones de turnos por WhatsApp".

export type PlantillaConfig = { name: string; language: string }

export type WhatsappConfig = {
  enabled: boolean
  automationEnabled: boolean
  // Exigir Paciente.whatsappOptInAt para enviar. Default true (fail-closed);
  // solo se apaga con WHATSAPP_REQUIRE_OPT_IN=false (decisión del consultorio).
  requireOptIn: boolean
  // Modo prueba (default): solo se envía a WHATSAPP_ALLOWED_RECIPIENTS.
  testMode: boolean
  allowedRecipients: string[]
  accessToken: string
  phoneNumberId: string
  graphApiVersion: string
  defaultCountryCode: string | null
  templates: Record<TipoNotificacionWhatsapp, PlantillaConfig>
  timeoutMs: number
  toleranciaMinutos: number
  // Marca de activación del procesador: nunca se avisan reservas ni
  // cancelaciones anteriores. Obligatoria para la automatización.
  eventosDesde: Date | null
  // Hora local del consultorio [desde, hasta) en la que no se envía nada.
  silencio: { desde: number; hasta: number }
  // Problemas que impiden enviar. Vacío = se puede enviar (si enabled).
  errores: string[]
}

// Nombres definitivos en Meta (es_AR). Se pisan por env sin tocar la lógica,
// ej. al pasar a versiones Utility.
const TEMPLATES_DEFAULT: Record<TipoNotificacionWhatsapp, PlantillaConfig> = {
  RESERVA: { name: 'kineq_turno_reservado_utility', language: 'es_AR' },
  RECORDATORIO_24H: { name: 'kineq_recordatorio_24h_es', language: 'es_AR' },
  RECORDATORIO_2H: { name: 'kineq_recordatorio_2h_es', language: 'es_AR' },
  CANCELACION: { name: 'kineq_turno_cancelado_es', language: 'es_AR' },
}

function intEnv(value: string | undefined, fallback: number): number {
  const n = Number(value)
  return value && Number.isInteger(n) && n > 0 ? n : fallback
}

export function loadWhatsappConfig(env: NodeJS.ProcessEnv = process.env): WhatsappConfig {
  const errores: string[] = []
  const templates = {} as Record<TipoNotificacionWhatsapp, PlantillaConfig>
  for (const tipo of Object.keys(TEMPLATES_DEFAULT) as TipoNotificacionWhatsapp[]) {
    templates[tipo] = {
      name: env[`WHATSAPP_TEMPLATE_${tipo}`]?.trim() || TEMPLATES_DEFAULT[tipo].name,
      language: env[`WHATSAPP_TEMPLATE_${tipo}_LANG`]?.trim() || TEMPLATES_DEFAULT[tipo].language,
    }
  }

  const allowedRecipients = (env.WHATSAPP_ALLOWED_RECIPIENTS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => normalizarTelefonoWhatsapp(s, null))
  if (allowedRecipients.some((r) => r === null)) errores.push('WHATSAPP_ALLOWED_RECIPIENTS tiene un número inválido')

  const config: WhatsappConfig = {
    enabled: env.WHATSAPP_ENABLED === 'true',
    automationEnabled: env.WHATSAPP_AUTOMATION_ENABLED === 'true',
    requireOptIn: env.WHATSAPP_REQUIRE_OPT_IN !== 'false',
    // Cualquier valor que no sea exactamente "false" deja el modo prueba activo.
    testMode: env.WHATSAPP_TEST_MODE !== 'false',
    allowedRecipients: allowedRecipients.filter((r): r is string => r !== null),
    accessToken: env.WHATSAPP_ACCESS_TOKEN?.trim() || '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '',
    graphApiVersion: env.WHATSAPP_GRAPH_API_VERSION?.trim() || '',
    defaultCountryCode: env.WHATSAPP_DEFAULT_COUNTRY_CODE?.trim() || null,
    templates,
    timeoutMs: intEnv(env.WHATSAPP_TIMEOUT_MS, 10_000),
    toleranciaMinutos: intEnv(env.WHATSAPP_TOLERANCIA_MINUTOS, 30),
    eventosDesde: env.WHATSAPP_EVENTOS_DESDE ? new Date(env.WHATSAPP_EVENTOS_DESDE) : null,
    silencio: { desde: 22, hasta: 8 },
    errores,
  }

  const silencio = (env.WHATSAPP_QUIET_HOURS || '22-8').match(/^(\d{1,2})-(\d{1,2})$/)
  if (silencio && Number(silencio[1]) < 24 && Number(silencio[2]) < 24) {
    config.silencio = { desde: Number(silencio[1]), hasta: Number(silencio[2]) }
  } else {
    errores.push('WHATSAPP_QUIET_HOURS inválido (formato "22-8")')
  }

  if (config.eventosDesde && Number.isNaN(config.eventosDesde.getTime())) errores.push('WHATSAPP_EVENTOS_DESDE inválido (ISO, ej. 2026-11-01T00:00:00Z)')
  if (!config.accessToken) errores.push('falta WHATSAPP_ACCESS_TOKEN')
  if (!/^\d+$/.test(config.phoneNumberId)) errores.push('falta o es inválido WHATSAPP_PHONE_NUMBER_ID')
  if (!/^v\d+\.\d+$/.test(config.graphApiVersion)) errores.push('falta o es inválido WHATSAPP_GRAPH_API_VERSION (ej. v23.0)')
  if (config.defaultCountryCode && !/^[1-9]\d{0,2}$/.test(config.defaultCountryCode)) errores.push('WHATSAPP_DEFAULT_COUNTRY_CODE inválido')
  if (config.testMode && config.allowedRecipients.length === 0) errores.push('modo prueba sin WHATSAPP_ALLOWED_RECIPIENTS')
  return config
}

export function puedeEnviar(config: WhatsappConfig): boolean {
  return config.enabled && config.errores.length === 0
}

// Devuelve el número en formato WhatsApp (dígitos con código de país, sin +)
// o null si no se puede interpretar sin adivinar. Sin + ni 00: con
// WHATSAPP_DEFAULT_COUNTRY_CODE, todo lo que no empiece con ese código se toma
// como número local; sin él, solo se aceptan 11+ dígitos (ya con código de
// país). Para Argentina (54) se
// exige la forma móvil 549 + área + número (10 dígitos); un "15" local es
// ambiguo sin tabla de áreas y se rechaza.
export function normalizarTelefonoWhatsapp(raw: string | null | undefined, defaultCountryCode: string | null): string | null {
  if (!raw) return null
  const compact = raw.trim().replace(/[\s\-().]/g, '')
  let digits: string
  if (compact.startsWith('+')) digits = compact.slice(1)
  else if (compact.startsWith('00')) digits = compact.slice(2)
  else if (defaultCountryCode) digits = compact.startsWith(defaultCountryCode) && compact.length >= 11 ? compact : defaultCountryCode + compact.replace(/^0/, '')
  else if (compact.length >= 11) digits = compact
  else return null
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null

  if (digits.startsWith('54')) {
    const resto = digits.slice(2)
    if (resto.length === 10) return `549${resto}`
    if (resto.length === 11 && resto.startsWith('9')) return digits
    return null
  }
  return digits
}

export function enmascararTelefono(tel: string): string {
  return tel.length <= 6 ? '***' : `${tel.slice(0, 3)}${'*'.repeat(tel.length - 6)}${tel.slice(-3)}`
}

export function destinatarioPermitido(config: WhatsappConfig, to: string): boolean {
  return !config.testMode || config.allowedRecipients.includes(to)
}

export type DatosTurnoMensaje = {
  pacienteNombre: string
  profesionalNombre: string
  consultorioNombre: string
  inicio: Date
  zonaHoraria: string
}

export function formatearFecha(inicio: Date, zonaHoraria: string): string {
  return new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: zonaHoraria })
    .format(inicio)
    .replace(',', '')
}

export function formatearHora(inicio: Date, zonaHoraria: string): string {
  return new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zonaHoraria }).format(inicio)
}

export function horaLocal(instante: Date, zonaHoraria: string): number {
  return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: zonaHoraria }).format(instante))
}

export function enHorarioSilencio(config: WhatsappConfig, instante: Date, zonaHoraria: string): boolean {
  const h = horaLocal(instante, zonaHoraria)
  const { desde, hasta } = config.silencio
  if (desde === hasta) return false
  return desde < hasta ? h >= desde && h < hasta : h >= desde || h < hasta
}

// Primer instante >= `instante` fuera del horario de silencio. Lo que vence
// durante el silencio se envía al terminar, nunca se descarta por eso. Avanza
// de a 15 min alineados a UTC: todos los husos horarios tienen offsets
// múltiplos de 15 min, así que el borde de una hora local cae siempre ahí.
export function finDelSilencio(config: WhatsappConfig, instante: Date, zonaHoraria: string): Date {
  const Q = 15 * 60 * 1000
  let t = instante
  while (enHorarioSilencio(config, t, zonaHoraria)) t = new Date(Math.floor(t.getTime() / Q) * Q + Q)
  return t
}

// Meta rechaza parámetros vacíos o con saltos de línea/tabs.
function limpiarParametro(texto: string): string {
  return texto.replace(/\s+/g, ' ').trim() || '-'
}

// Orden de {{n}} por plantilla — tiene que coincidir con el cuerpo aprobado en
// WhatsApp Manager. Nunca datos clínicos ni obra social.
export function parametrosPlantilla(tipo: TipoNotificacionWhatsapp, d: DatosTurnoMensaje): string[] {
  const fecha = formatearFecha(d.inicio, d.zonaHoraria)
  const hora = formatearHora(d.inicio, d.zonaHoraria)
  const params = {
    RESERVA: [d.pacienteNombre, fecha, hora, d.profesionalNombre, d.consultorioNombre],
    RECORDATORIO_24H: [d.pacienteNombre, fecha, hora, d.profesionalNombre, d.consultorioNombre],
    RECORDATORIO_2H: [d.pacienteNombre, hora, d.profesionalNombre, d.consultorioNombre],
    CANCELACION: [d.pacienteNombre, fecha, hora, d.consultorioNombre],
  }[tipo]
  return params.map(limpiarParametro)
}

// Sin `category`: Meta ya conoce la categoría de cada plantilla aprobada.
export function payloadPlantilla(to: string, plantilla: PlantillaConfig, parametros: string[]) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template: {
      name: plantilla.name,
      language: { code: plantilla.language },
      components: [{ type: 'body', parameters: parametros.map((text) => ({ type: 'text', text })) }],
    },
  }
}

// `aceptado` = Meta devolvió un wamid. No es entrega ni lectura.
// `reintentable`: es seguro volver a intentar (Meta no procesó el pedido).
// `incierto`: no se sabe si Meta lo aceptó — nunca reintentar a ciegas.
// `auth`: token/permisos — no tiene sentido seguir con el lote.
export type ResultadoEnvio =
  | { tipo: 'aceptado'; wamid: string }
  | { tipo: 'reintentable' | 'permanente' | 'incierto' | 'auth'; error: string }

// Códigos de Meta temporales (rate limits, servicio no disponible). El resto
// de los 4xx (plantilla inexistente/no aprobada, parámetros, número sin
// WhatsApp, límite de marketing 131049...) son permanentes para ese mensaje.
const CODIGOS_TEMPORALES = new Set([1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131056, 133004])
const ERRORES_RED_SIN_ENVIO = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'])

export async function enviarPlantilla(
  config: WhatsappConfig,
  payload: ReturnType<typeof payloadPlantilla>,
  fetchImpl: typeof fetch = fetch,
): Promise<ResultadoEnvio> {
  const redactar = (s: string) => (config.accessToken ? s.split(config.accessToken).join('[redacted]') : s).slice(0, 300)
  const url = `https://graph.facebook.com/${config.graphApiVersion}/${config.phoneNumberId}/messages`

  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(config.timeoutMs),
    })
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code
    if (code && ERRORES_RED_SIN_ENVIO.has(code)) return { tipo: 'reintentable', error: `red: ${code}` }
    const nombre = err instanceof Error ? err.name : 'unknown'
    return { tipo: 'incierto', error: redactar(`sin respuesta de Meta (${nombre}${code ? ` ${code}` : ''})`) }
  }

  const body = (await res.json().catch(() => null)) as any
  if (res.ok) {
    const wamid = body?.messages?.[0]?.id
    return typeof wamid === 'string' ? { tipo: 'aceptado', wamid } : { tipo: 'incierto', error: `respuesta ${res.status} sin wamid` }
  }

  const metaCode = Number(body?.error?.code)
  const error = redactar(`meta ${res.status} code=${body?.error?.code ?? '?'}${body?.error?.error_subcode ? `/${body.error.error_subcode}` : ''}: ${body?.error?.message ?? 'sin detalle'}`)
  if (res.status === 401 || metaCode === 190 || metaCode === 10 || metaCode === 200) return { tipo: 'auth', error }
  // Un 5xx sin cuerpo de error de Meta (ej. 504 de un proxy) no garantiza
  // que el mensaje no se haya procesado.
  if (res.status >= 500 && !body?.error) return { tipo: 'incierto', error }
  if (res.status === 429 || res.status >= 500 || CODIGOS_TEMPORALES.has(metaCode)) return { tipo: 'reintentable', error }
  return { tipo: 'permanente', error }
}
