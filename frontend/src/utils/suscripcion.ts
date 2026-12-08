import type { SuscripcionEstado } from '../services/api'

// Frase corta del estado de la cuenta (aviso superior y Configuración → Plan).
export function textoEstado(s: SuscripcionEstado) {
  if (!s.pago) return 'Estás en el plan Kineq Gratis.'
  if (s.estado === 'PRUEBA') return `Prueba de los planes pagos: ${s.diasPrueba === 1 ? 'queda 1 día' : `quedan ${s.diasPrueba} días`}.`
  if (s.estado === 'ACTIVA' && s.plan) return `Plan ${s.planes.find((p) => p.id === s.plan)?.nombre ?? s.plan} activo.`
  return 'Tenés todas las funciones de Kineq.'
}
