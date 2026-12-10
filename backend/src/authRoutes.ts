import { createHash, randomBytes } from 'node:crypto'
import { Router } from 'express'
import prisma from './prisma'
import { RolUsuario } from './generated/prisma/client'
import {
  MIN_PASSWORD_LENGTH,
  clearSessionCookie,
  hashPassword,
  normalizeEmail,
  requireAuth,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
} from './auth'
import { APP_URL, enviarCorreo, plantillaCorreo } from './email'

const router = Router()

function toPublicUsuario(usuario: {
  id: number
  nombre: string
  apellido: string
  email: string
  rol: RolUsuario
  consultorioId: number
  profesionalId: number | null
  fotoPathname?: string | null
}) {
  return {
    id: usuario.id,
    nombre: usuario.nombre,
    apellido: usuario.apellido,
    email: usuario.email,
    rol: usuario.rol,
    consultorioId: usuario.consultorioId,
    profesionalId: usuario.profesionalId,
    fotoUrl: usuario.fotoPathname ? '/api/usuarios/me/foto/contenido' : null,
  }
}

// Crea un nuevo consultorio junto con su primer administrador.
// No acepta rol, consultorioId existente ni vínculo con un profesional:
// el registro público solo sirve para dar de alta un espacio de trabajo nuevo.
router.post('/register', async (req, res) => {
  const { nombreConsultorio, nombre, apellido, email, password, confirmPassword } = req.body

  // apellido no es requerido: el frontend manda el nombre completo en un solo
  // campo (`nombre`), mismo criterio que Paciente/Profesional/Usuario.
  if (!nombreConsultorio || !nombre || !email || !password) {
    return res.status(400).json({ error: 'Faltan campos requeridos' })
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'Las contraseñas no coinciden' })
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres` })
  }

  const normalizedEmail = normalizeEmail(String(email))
  const slug = `consultorio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  try {
    const passwordHash = await hashPassword(password)

    const usuario = await prisma.$transaction(async (tx) => {
      const consultorio = await tx.consultorio.create({
        // Registro público: arranca la prueba gratuita (ver suscripcion.ts).
        data: { nombre: nombreConsultorio, slug, estadoCuenta: 'GRATIS' },
      })

      return tx.usuario.create({
        data: {
          consultorioId: consultorio.id,
          nombre,
          apellido: apellido || '',
          email: normalizedEmail,
          passwordHash,
          rol: RolUsuario.ADMINISTRADOR,
        },
      })
    })

    const token = signSessionToken(usuario.id)
    setSessionCookie(res, token)
    res.status(201).json(toPublicUsuario(usuario))
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'P2002') {
      return res.status(409).json({ error: 'Ya existe una cuenta con ese email' })
    }
    res.status(500).json({ error: 'No se pudo completar el registro' })
  }
})

router.post('/login', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) {
    return res.status(400).json({ error: 'Email y contraseña son requeridos' })
  }

  const normalizedEmail = normalizeEmail(String(email))

  // Mensaje genérico en todos los casos de fallo para no revelar
  // si el email existe, si la contraseña es incorrecta, o si el
  // usuario está inactivo.
  const invalidCredentials = () => res.status(401).json({ error: 'Email o contraseña incorrectos' })

  try {
    const usuario = await prisma.usuario.findUnique({ where: { email: normalizedEmail } })
    if (!usuario || !usuario.activo) return invalidCredentials()

    const valid = await verifyPassword(password, usuario.passwordHash)
    if (!valid) return invalidCredentials()

    const token = signSessionToken(usuario.id)
    setSessionCookie(res, token)
    res.json(toPublicUsuario(usuario))
  } catch (err) {
    console.error('failed to login', err)
    res.status(500).json({ error: 'No se pudo iniciar sesión. Volvé a intentar.' })
  }
})

// ---- Olvidé mi contraseña ----------------------------------------------
const RESET_VIGENCIA_MS = 60 * 60 * 1000
const RESET_MAX_POR_HORA = 3
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

// Respuesta idéntica exista o no el email (no revela qué cuentas existen).
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body ?? {}
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Ingresá tu email' })
  }
  try {
    const usuario = await prisma.usuario.findUnique({ where: { email: normalizeEmail(email) } })
    if (usuario?.activo) {
      const recientes = await prisma.passwordResetToken.count({
        where: { usuarioId: usuario.id, createdAt: { gt: new Date(Date.now() - RESET_VIGENCIA_MS) } },
      })
      if (recientes < RESET_MAX_POR_HORA) {
        const token = randomBytes(32).toString('base64url')
        // Un link nuevo invalida los anteriores sin usar.
        await prisma.passwordResetToken.updateMany({ where: { usuarioId: usuario.id, usedAt: null }, data: { usedAt: new Date() } })
        await prisma.passwordResetToken.create({
          data: { usuarioId: usuario.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_VIGENCIA_MS) },
        })
        const url = `${APP_URL}/?reset=${token}`
        await enviarCorreo({
          to: usuario.email,
          subject: 'Restablecé tu contraseña de Kineq',
          html: plantillaCorreo({
            titulo: 'Restablecé tu contraseña',
            parrafos: [`Hola ${usuario.nombre}, recibimos un pedido para cambiar la contraseña de tu cuenta de Kineq.`, 'Tocá el botón para elegir una nueva. El link vence en 1 hora y sirve una sola vez.'],
            boton: { texto: 'Elegir nueva contraseña', url },
            pie: 'Si no fuiste vos, ignorá este correo: tu contraseña no cambia.',
          }),
          text: `Hola ${usuario.nombre}, para elegir una nueva contraseña de Kineq entrá a: ${url}\nEl link vence en 1 hora. Si no fuiste vos, ignorá este correo.`,
        })
      }
    }
    res.json({ ok: true })
  } catch (err) {
    console.error('failed forgot-password', err)
    res.status(500).json({ error: 'No se pudo procesar el pedido. Volvé a intentar.' })
  }
})

router.post('/reset-password', async (req, res) => {
  const { token, password, confirmPassword } = req.body ?? {}
  if (!token || typeof token !== 'string') return res.status(400).json({ error: 'El link no es válido' })
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ error: `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres` })
  }
  if (password !== confirmPassword) return res.status(400).json({ error: 'Las contraseñas no coinciden' })

  try {
    const registro = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { usuario: true } })
    if (!registro || registro.usedAt || registro.expiresAt < new Date() || !registro.usuario.activo) {
      return res.status(400).json({ error: 'El link venció o ya se usó. Pedí uno nuevo.' })
    }
    // Marcar usado de forma atómica: si dos requests llegan a la vez, solo una gana.
    const marcado = await prisma.passwordResetToken.updateMany({ where: { id: registro.id, usedAt: null }, data: { usedAt: new Date() } })
    if (marcado.count === 0) return res.status(400).json({ error: 'El link venció o ya se usó. Pedí uno nuevo.' })

    await prisma.usuario.update({ where: { id: registro.usuarioId }, data: { passwordHash: await hashPassword(password) } })
    res.status(204).end()
  } catch (err) {
    console.error('failed reset-password', err)
    res.status(500).json({ error: 'No se pudo cambiar la contraseña. Volvé a intentar.' })
  }
})

router.post('/logout', (_req, res) => {
  clearSessionCookie(res)
  res.status(204).end()
})

router.get('/me', requireAuth, (req, res) => {
  res.json(toPublicUsuario(req.usuario!))
})

export default router
