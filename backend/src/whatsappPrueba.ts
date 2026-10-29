import 'dotenv/config'
import type { TipoNotificacionWhatsapp } from './generated/prisma/enums'
import { enmascararTelefono, enviarPlantilla, loadWhatsappConfig, normalizarTelefonoWhatsapp, parametrosPlantilla, payloadPlantilla, puedeEnviar } from './whatsapp'

// Envío manual de una plantilla con datos de ejemplo, sin tocar la base.
//   npm run whatsapp:prueba -- RESERVA              → dry-run: muestra el payload, no llama a Meta
//   npm run whatsapp:prueba -- RESERVA --enviar     → envío real (requiere WHATSAPP_ENABLED=true)
//   --to 549...  destino; default: el primero de WHATSAPP_ALLOWED_RECIPIENTS.
// El destino SIEMPRE tiene que estar en la allowlist, aun con WHATSAPP_TEST_MODE=false.

const TIPOS: TipoNotificacionWhatsapp[] = ['RESERVA', 'RECORDATORIO_24H', 'RECORDATORIO_2H', 'CANCELACION']

async function main() {
  const args = process.argv.slice(2)
  const tipo = args[0]?.toUpperCase() as TipoNotificacionWhatsapp
  if (!TIPOS.includes(tipo)) throw new Error(`Uso: npm run whatsapp:prueba -- <${TIPOS.join('|')}> [--to 549...] [--enviar]`)
  const enviar = args.includes('--enviar')
  const toArg = args.includes('--to') ? args[args.indexOf('--to') + 1] : undefined

  const config = loadWhatsappConfig()
  const to = toArg ? normalizarTelefonoWhatsapp(toArg, config.defaultCountryCode) : config.allowedRecipients[0]
  if (!to) throw new Error('Destino inválido o WHATSAPP_ALLOWED_RECIPIENTS vacío')
  if (!config.allowedRecipients.includes(to)) throw new Error(`${enmascararTelefono(to)} no está en WHATSAPP_ALLOWED_RECIPIENTS`)

  const inicio = new Date(Date.now() + 24 * 60 * 60 * 1000)
  inicio.setUTCMinutes(0, 0, 0)
  const parametros = parametrosPlantilla(tipo, {
    pacienteNombre: 'Prueba',
    profesionalNombre: 'Profesional de Prueba',
    consultorioNombre: 'Consultorio de Prueba',
    inicio,
    zonaHoraria: 'America/Argentina/Buenos_Aires',
  })
  const payload = payloadPlantilla(to, config.templates[tipo], parametros)
  console.log(JSON.stringify({ ...payload, to: enmascararTelefono(to) }, null, 2))

  if (!enviar) {
    console.log(`\nDry-run. Config: ${config.errores.length ? config.errores.join('; ') : 'completa'}. Agregá --enviar para mandarlo.`)
    return
  }
  if (!puedeEnviar(config)) throw new Error(`No se envía: ${config.enabled ? config.errores.join('; ') : 'WHATSAPP_ENABLED no es true'}`)
  const resultado = await enviarPlantilla(config, payload)
  // "aceptado" = Meta devolvió un wamid; no confirma entrega (no hay webhook de estados).
  console.log(resultado)
  if (resultado.tipo !== 'aceptado') process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
