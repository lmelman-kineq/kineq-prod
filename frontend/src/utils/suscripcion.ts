import type { SuscripcionEstado } from '../services/api'

// Frase corta del estado de la cuenta (aviso superior y Configuración → Plan).
export function textoEstado(s: SuscripcionEstado) {
  if (s.bloqueada) return s.estado === 'SUSPENDIDA' ? 'Tu suscripción está suspendida.' : 'Tu período de prueba terminó.'
  if (s.estado === 'PRUEBA') return `Prueba gratuita: ${s.diasPrueba === 1 ? 'queda 1 día' : `quedan ${s.diasPrueba} días`}.`
  if (s.estado === 'ACTIVA' && s.plan) return `Plan ${s.planes.find((p) => p.id === s.plan)?.nombre ?? s.plan} activo.`
  return 'Tu cuenta está activa.'
}
