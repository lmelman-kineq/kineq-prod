import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// Cifrado simétrico para secretos guardados en la base (tokens de Mercado
// Pago). AES-256-GCM con KINEQ_SECRET_KEY: 32 bytes en base64
// (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`).
// Sin clave válida, falla: nunca se guarda un secreto en claro.

function clave(): Buffer {
  const raw = process.env.KINEQ_SECRET_KEY
  const buf = raw ? Buffer.from(raw, 'base64') : Buffer.alloc(0)
  if (buf.length !== 32) throw new Error('KINEQ_SECRET_KEY falta o no tiene 32 bytes en base64')
  return buf
}

export function cifradoConfigurado(): boolean {
  try {
    clave()
    return true
  } catch {
    return false
  }
}

export function cifrar(texto: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', clave(), iv)
  const datos = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), datos.toString('base64')].join(':')
}

export function descifrar(valor: string): string {
  const [version, iv, tag, datos] = valor.split(':')
  if (version !== 'v1' || !iv || !tag || !datos) throw new Error('secreto cifrado inválido')
  const decipher = createDecipheriv('aes-256-gcm', clave(), Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(datos, 'base64')), decipher.final()]).toString('utf8')
}
