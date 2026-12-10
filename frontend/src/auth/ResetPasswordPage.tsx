import { useState, type FormEvent } from 'react'
import './LoginPage.css'
import { ApiError, resetPassword } from '../services/api'
import KineqIsologotipo from '../assets/branding/KineqIsologotipo'
import { EyeIcon, EyeOffIcon, ErrorIcon } from './AuthIcons'

const MIN_PASSWORD_LENGTH = 8

type ResetPasswordPageProps = {
  token: string
  onDone: () => void
}

/** Destino del link de "Olvidé mi contraseña" (app.kineqpro.com/?reset=TOKEN). */
export default function ResetPasswordPage({ token, onDone }: ResetPasswordPageProps) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`)
    if (password !== confirmPassword) return setError('Las contraseñas no coinciden.')
    setSubmitting(true)
    try {
      await resetPassword(token, password, confirmPassword)
      setDone(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo conectar con el servidor.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <KineqIsologotipo className="login-logo-kineq" />
        </div>

        {done ? (
          <>
            <div className="login-header">
              <h1>Contraseña actualizada</h1>
            </div>
            <p className="login-forgot-text">Ya podés iniciar sesión con tu nueva contraseña.</p>
            <button type="button" className="login-submit" onClick={onDone}>
              Iniciar sesión
            </button>
          </>
        ) : (
          <>
            <div className="login-header">
              <h1>Elegí una nueva contraseña</h1>
              <p className="login-subtitle">Mínimo {MIN_PASSWORD_LENGTH} caracteres.</p>
            </div>
            <form className="login-form" onSubmit={handleSubmit} noValidate>
              {error ? (
                <p className="login-error" role="alert">
                  <ErrorIcon />
                  {error}
                </p>
              ) : null}
              <div className="login-field">
                <label htmlFor="reset-password">Nueva contraseña</label>
                <div className="login-password-wrap">
                  <input
                    id="reset-password"
                    className="login-input"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={submitting}
                  />
                  <button
                    type="button"
                    className="login-toggle-visibility"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                </div>
              </div>
              <div className="login-field">
                <label htmlFor="reset-confirm">Repetir contraseña</label>
                <input
                  id="reset-confirm"
                  className="login-input"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  disabled={submitting}
                />
              </div>
              <button type="submit" className="login-submit" disabled={submitting}>
                {submitting ? <span className="login-spinner" aria-hidden="true" /> : null}
                {submitting ? 'Guardando…' : 'Guardar contraseña'}
              </button>
            </form>
            <p className="login-footer">
              <button type="button" onClick={onDone}>
                Volver a iniciar sesión
              </button>
            </p>
          </>
        )}
      </div>
    </div>
  )
}
