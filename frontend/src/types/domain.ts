export type EstadoTurno =
  | 'ASIGNADO'
  | 'EN_ESPERA'
  | 'ATENDIENDO'
  | 'FINALIZADO'
  | 'AUSENTE'
  | 'CANCELADO'
  | 'REPROGRAMADO'

export type RolUsuario = 'ADMINISTRADOR' | 'PROFESIONAL' | 'RECEPCION' | 'SUPERVISOR'

export interface Usuario {
  id: number
  nombre: string
  apellido: string
  email: string
  rol: RolUsuario
  consultorioId: number
  profesionalId: number | null
  activo?: boolean
  createdAt?: string
  profesional?: { id: number; nombre: string; apellido: string } | null
  // Ruta propia que sirve la foto (nunca la URL de Vercel Blob) — null si
  // todavía no cargó ninguna. Ver services/api.ts uploadUsuarioFoto().
  fotoUrl?: string | null
}

export interface Consultorio {
  id: number
  nombre: string
  slug: string
  email?: string | null
  telefono?: string | null
  direccion?: string | null
  ciudad?: string | null
  provincia?: string | null
  zonaHoraria: string
  diasCortePack: number
  duracionTurnoMinutos: number
  intervaloTurnoMinutos: number
  anticipacionReservaMinutos: number
  ventanaReservaDias: number
  modalidadAtencion: ModalidadAtencion
  reservasOnlineActivas: boolean
  reservasSoloConsulta: boolean
  senaActiva: boolean
  senaMonto: number | null
  activo: boolean
  createdAt: string
  updatedAt: string
}

export type ModalidadAtencion = 'PRESENCIAL' | 'VIRTUAL' | 'COMBINADA'

/** Franja semanal de reserva online. profesionalId null = horario del consultorio. */
export interface FranjaDisponibilidad {
  profesionalId: number | null
  diaSemana: number // 0 = domingo … 6 = sábado
  desde: string // 'HH:MM'
  hasta: string
}

/** Fecha o rango sin reservas online (feriados, vacaciones). Fechas 'YYYY-MM-DD', ambos extremos incluidos. */
export interface FechaBloqueada {
  id: number
  desde: string
  hasta: string
  motivo: string | null
}

export interface ObraSocial {
  id: number
  consultorioId: number | null
  esSistema: boolean
  oculta?: boolean
  nombre: string
  activo: boolean
  createdAt?: string
  updatedAt?: string
  _count?: { pacientes: number; turnos: number }
}

export interface Paciente {
  id: number
  consultorioId: number
  nombre: string
  apellido: string
  documento?: string | null
  fechaNacimiento?: string | null
  email?: string | null
  telefono?: string | null
  direccion?: string | null
  obraSocialId?: number | null
  numeroAfiliado?: string | null
  observaciones?: string | null
  activo: boolean
  obraSocial?: ObraSocial | null
  createdAt?: string
  updatedAt?: string
  // Ruta propia que sirve la foto (nunca la URL de Vercel Blob) — null si
  // todavía no cargó ninguna. Ver services/api.ts uploadPacienteFoto().
  fotoUrl?: string | null
}

export interface Especialidad {
  id: number
  consultorioId: number | null
  esSistema: boolean
  oculta?: boolean
  nombre: string
  color: string
  activo: boolean
  createdAt?: string
  updatedAt?: string
  _count?: { profesionales: number; turnos: number }
}

export interface Profesional {
  id: number
  consultorioId: number
  nombre: string
  apellido: string
  titulo?: string | null
  matricula?: string | null
  email?: string | null
  telefono?: string | null
  activo: boolean
  deletedAt?: string | null
  aceptaReservasOnline?: boolean
  especialidades?: Array<{
    profesionalId: number
    especialidadId: number
    especialidad?: Especialidad
  }>
  usuario?: { id: number; nombre: string; apellido: string; email: string; activo: boolean } | null
  createdAt?: string
  updatedAt?: string
  _count?: { turnos: number; evoluciones: number }
}

export interface Turno {
  id: number
  consultorioId: number
  pacienteId: number
  profesionalId: number
  especialidadId: number
  obraSocialId?: number | null
  inicio: string
  duracionMinutos: number
  numeroSesion?: number | null
  esSesionConsulta?: boolean
  /** Marca manual "Comienzo de módulo": reinicia la numeración de sesiones desde este turno. */
  inicioModulo?: boolean
  monto?: number | null
  notas?: string | null
  estado: EstadoTurno
  /** Justificación al pasar a REPROGRAMADO (null en cualquier otro estado). */
  motivoReprogramacion?: string | null
  /** Seña de reserva online por Mercado Pago (null si no se cobró seña). */
  senaEstado?: 'PENDIENTE' | 'PAGADA' | 'VENCIDA' | null
  senaMonto?: number | null
  inicioAtencion?: string | null
  finAtencion?: string | null
  canceladoAt?: string | null
  grupoId?: number | null
  serieId?: number | null
  ordenEnSerie?: number | null
  paciente: Paciente
  profesional: Profesional
  especialidad: Especialidad
  obraSocial?: ObraSocial | null
  grupo?: GrupoEvolucion | null
  serie?: SerieTurno | null
  createdAt?: string
  updatedAt?: string
}

// SEMANAL usa frecuenciaSemanas (cada cuántas semanas); MENSUAL_ORDINAL
// repite todos los meses en el mismo N-ésimo día de semana que la fecha
// inicial (ej. "el tercer viernes de cada mes", ver utils/recurrence.ts);
// PERSONALIZADO usa intervaloPersonalizado + unidadPersonalizada (+
// diasSemanaPersonalizado si la unidad es SEMANA) — ver "Personalizado..."
// en docs/modules/appointments.md.
export type PatronRecurrenciaSerie = 'SEMANAL' | 'MENSUAL_ORDINAL' | 'PERSONALIZADO'

// Pack finito de turnos generados de una sola vez (turnos recurrentes) — ver
// SerieTurno en backend/prisma/schema.prisma. cantidadSesiones es un
// snapshot fijo (no se recalcula si se elimina una ocurrencia individual),
// nunca el numeroSesion clínico de cada Turno.
export interface SerieTurno {
  id: number
  consultorioId: number
  patron: PatronRecurrenciaSerie
  // Solo tiene valor para patron 'SEMANAL' — null para los demás patrones.
  frecuenciaSemanas: number | null
  // Metadata de "Personalizado..." — solo tienen valor para patron
  // 'PERSONALIZADO' (diasSemanaPersonalizado solo además si unidad es
  // 'SEMANA'). Puramente informativa: las fechas ya están fijas en cada
  // Turno, esto solo permite reconstruir un resumen legible y propagarse al
  // partir la serie.
  intervaloPersonalizado?: number | null
  unidadPersonalizada?: 'DIA' | 'SEMANA' | 'MES' | 'ANIO' | null
  diasSemanaPersonalizado?: number[] | null
  cantidadSesiones: number
  createdAt: string
}

export interface GrupoEvolucion {
  id: number
  consultorioId: number
  pacienteId: number
  nombre: string
  color: string
  // Sesiones totales previstas para este diagnóstico — opcional; con ella,
  // los turnos asociados muestran/calculan "Sesión X de Y" (ver
  // TurnoFormFields en FormFields.tsx). Sin ella, un grupo se comporta
  // exactamente igual que antes.
  cantidadSesionesPlanificadas?: number | null
  createdAt: string
  updatedAt: string
}

// Plantilla reutilizable de contenido para Evoluciones (V1) — de consultorio,
// nunca de un paciente/profesional en particular.
export interface PlantillaEvolucion {
  id: number
  consultorioId: number
  nombre: string
  contenido: string
  contenidoHtml?: string | null
  createdAt: string
  updatedAt: string
}

export interface EvolucionImagen {
  id: number
  evolucionId: number
  // Ruta propia del backend que sirve el contenido (nunca la URL de Vercel
  // Blob, que es privada) — ver services/api.ts uploadEvolucionImagenes().
  url: string
  nombreOriginal: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export interface Evolucion {
  id: number
  consultorioId: number
  pacienteId: number
  profesionalId: number
  turnoId?: number | null
  grupoId?: number | null
  contenido: string
  /** Formato básico (negrita/cursiva/subrayado) ya sanitizado — null en evoluciones sin formato aplicado (incluidas todas las anteriores a esta función). */
  contenidoHtml?: string | null
  createdAt: string
  updatedAt: string
  paciente?: Paciente
  profesional?: Profesional
  /** Solo lo que el backend incluye del turno: si fue una sesión de consulta. */
  turno?: Pick<Turno, 'esSesionConsulta' | 'numeroSesion'> | null
  grupo?: GrupoEvolucion | null
  imagenes?: EvolucionImagen[]
}

export type EstadoFichaInicial = 'BORRADOR' | 'COMPLETA'
export type EstadoDatoClinico = 'SI' | 'NO' | 'NO_INFORMA'

export type CategoriaCatalogoClinico =
  | 'ANTECEDENTE_PERSONAL'
  | 'ANTECEDENTE_FAMILIAR'
  | 'PROCEDIMIENTO_QUIRURGICO'
  | 'ALERGIA'

export interface CatalogoClinicoItem {
  id: number
  categoria: CategoriaCatalogoClinico
  codigo: string
  nombre: string
  descripcion?: string | null
  activo: boolean
  esSistema: boolean
  consultorioId?: number | null
  orden: number
}

export interface FichaAntecedente {
  id: number
  consultorioId: number
  fichaInicialId: number
  catalogoItemId: number
  estado: 'SI' | 'NO'
  detalle?: string | null
  fechaAproximada?: string | null
  edadAproximada?: number | null
  parentesco?: string | null
  esAlertaClinica: boolean
  activo: boolean
  createdAt: string
  updatedAt: string
  catalogoItem: CatalogoClinicoItem
}

export type GravedadAlergia = 'LEVE' | 'MODERADA' | 'GRAVE'

export interface FichaAlergia {
  id: number
  consultorioId: number
  fichaInicialId: number
  catalogoItemId?: number | null
  nombreLibre?: string | null
  reaccion?: string | null
  gravedad?: GravedadAlergia | null
  observaciones?: string | null
  activa: boolean
  createdAt: string
  updatedAt: string
  catalogoItem?: CatalogoClinicoItem | null
}

export interface FichaMedicacion {
  id: number
  consultorioId: number
  fichaInicialId: number
  nombre: string
  dosis?: string | null
  unidad?: string | null
  frecuencia?: string | null
  via?: string | null
  motivo?: string | null
  observaciones?: string | null
  esAlertaClinica: boolean
  activa: boolean
  createdAt: string
  updatedAt: string
}

export interface EstudioArchivo {
  id: number
  estudioId: number
  // Ruta propia del backend que sirve el contenido (nunca la URL de Vercel
  // Blob, que es privada) — ver services/api.ts uploadEstudioArchivos().
  url: string
  nombreOriginal: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export interface FichaEstudioComplementario {
  id: number
  consultorioId: number
  fichaInicialId: number
  tipo: string
  fecha?: string | null
  resumen?: string | null
  observaciones?: string | null
  activo: boolean
  createdAt: string
  updatedAt: string
  // Un estudio puede tener varios archivos (PDF o imagen) adjuntos — ver
  // "Estudios: múltiples archivos" en docs/modules/clinical-history.md.
  archivos: EstudioArchivo[]
}

export type SeccionFicha = 'MOTIVO' | 'ANTECEDENTES' | 'SEGURIDAD' | 'HABITOS' | 'DOLOR_FUNCION' | 'ESTUDIOS'
export type EstadoRevisionSeccion = 'PENDIENTE' | 'EN_PROGRESO' | 'REVISADA'

export interface FichaSeccionEstado {
  id: number
  consultorioId: number
  fichaInicialId: number
  seccion: SeccionFicha
  estado: EstadoRevisionSeccion
  updatedAt: string
}

// Alerta manual sobre un campo de texto libre de la Ficha Inicial (Motivo,
// Traumatismos, Tratamientos previos, Dolor y función, etc). La whitelist de
// campos elegibles (clave, sección, label) vive en utils/eligibleAlertFields.ts,
// espejo chico y deliberado del mismo whitelist del backend.
export interface FichaAlertaCampo {
  id: number
  consultorioId: number
  fichaInicialId: number
  campo: string
  createdAt: string
  // Contenido real del campo de origen al momento de renderizar — computado
  // en utils/clinicalAlerts.ts a partir de la FichaInicial, no persistido acá,
  // así que siempre refleja el valor actual del campo (ver ClinicalAlertsDetail.tsx).
  valor?: string | null
}

export interface FichaInicial {
  id: number
  consultorioId: number
  pacienteId: number
  profesionalResponsableId?: number | null
  motivoConsulta?: string | null
  fechaInicioProblema?: string | null
  diagnosticoDerivacion?: string | null
  objetivoPaciente?: string | null
  antecedentesPersonales?: string | null
  antecedentesFamiliares?: string | null
  cirugias?: string | null
  traumatismosAccidentes?: string | null
  tratamientosPrevios?: string | null
  alergiasEstado?: EstadoDatoClinico | null
  medicacionEstado?: EstadoDatoClinico | null
  enfermedadesActuales?: string | null
  actividadFisica?: string | null
  deportes?: string | null
  ocupacion?: string | null
  limitacionesFuncionales?: string | null
  estudiosComplementarios?: string | null
  dolorSintomas?: string | null
  hallazgosIniciales?: string | null
  observacionesClinicas?: string | null
  tabaquismoEstado?: EstadoDatoClinico | null
  aniosFumador?: number | null
  cigarrillosDiarios?: number | null
  alcoholEstado?: EstadoDatoClinico | null
  sedentarismoEstado?: EstadoDatoClinico | null
  ejercicioMinutosDia?: number | null
  menarcaEstado?: EstadoDatoClinico | null
  edadMenarca?: number | null
  menopausiaEstado?: EstadoDatoClinico | null
  edadMenopausia?: number | null
  gestas?: number | null
  partos?: number | null
  abortos?: number | null
  observacionesGineco?: string | null
  estado: EstadoFichaInicial
  createdAt: string
  updatedAt: string
  profesionalResponsable?: Profesional | null
  antecedentes?: FichaAntecedente[]
  alergias?: FichaAlergia[]
  medicaciones?: FichaMedicacion[]
  estudios?: FichaEstudioComplementario[]
  seccionesEstado?: FichaSeccionEstado[]
  alertasCampo?: FichaAlertaCampo[]
}

export type PacienteInput = Partial<
  Pick<
    Paciente,
    | 'nombre'
    | 'apellido'
    | 'documento'
    | 'fechaNacimiento'
    | 'direccion'
    | 'email'
    | 'telefono'
    | 'obraSocialId'
    | 'numeroAfiliado'
    | 'observaciones'
    | 'activo'
  >
>

export type FichaInicialInput = Partial<
  Omit<
    FichaInicial,
    | 'id'
    | 'consultorioId'
    | 'pacienteId'
    | 'createdAt'
    | 'updatedAt'
    | 'profesionalResponsable'
    | 'profesionalResponsableId'
    | 'antecedentes'
    | 'alergias'
    | 'medicaciones'
    | 'estudios'
    | 'seccionesEstado'
  >
>

export type FichaAntecedenteInput = {
  catalogoItemId: number
  estado: 'SI' | 'NO'
  detalle?: string
  fechaAproximada?: string
  edadAproximada?: number
  parentesco?: string
  esAlertaClinica?: boolean
}

export type FichaAlergiaInput = {
  catalogoItemId?: number
  nombreLibre?: string
  reaccion?: string
  gravedad?: GravedadAlergia
  observaciones?: string
}

export type FichaMedicacionInput = {
  nombre: string
  dosis?: string
  unidad?: string
  frecuencia?: string
  via?: string
  motivo?: string
  observaciones?: string
  esAlertaClinica?: boolean
}

export type FichaEstudioInput = {
  tipo: string
  fecha?: string
  resumen?: string
  observaciones?: string
}

export interface TurnoFilters {
  from?: string
  to?: string
  pacienteId?: number
  profesionalId?: number
  especialidadId?: number
  obraSocialId?: number
  estado?: EstadoTurno
}

export interface CreateTurnoInput {
  pacienteId: number
  profesionalId: number
  especialidadId: number
  obraSocialId?: number | null
  date: string
  time: string
  duracionMinutos: number
  esSesionConsulta?: boolean
  inicioModulo?: boolean
  monto?: number | null
  grupoId?: number | null
  notas?: string
  estado?: EstadoTurno
  motivoReprogramacion?: string | null
}

export type UpdateTurnoInput = Partial<CreateTurnoInput>

// Alta de una serie recurrente: `fechasInicio` ya viene calculada por el
// cliente (misma responsabilidad de conversión fecha/hora → UTC según la
// zona horaria del consultorio que usa createTurno/patchTurno vía toInicio,
// nunca el backend). Un pack siempre tiene entre 2 y 60 ocurrencias.
export interface CreateSerieTurnoInput {
  pacienteId: number
  profesionalId: number
  especialidadId: number
  obraSocialId?: number | null
  duracionMinutos: number
  // Default 'SEMANAL' si se omite (compatibilidad con el contrato anterior).
  patron?: PatronRecurrenciaSerie
  // Requerido solo si patron es 'SEMANAL' (u omitido).
  frecuenciaSemanas?: number
  // Requeridos solo si patron es 'PERSONALIZADO' (diasSemanaPersonalizado
  // además solo si unidadPersonalizada es 'SEMANA').
  intervaloPersonalizado?: number
  unidadPersonalizada?: 'DIA' | 'SEMANA' | 'MES' | 'ANIO'
  diasSemanaPersonalizado?: number[]
  fechasInicio: string[]
  esSesionConsulta?: boolean
  inicioModulo?: boolean
  monto?: number | null
  grupoId?: number | null
  notas?: string
  confirmarSuperposicion?: boolean
}

export interface SerieOverlapWarning {
  index?: number
  turnoId?: number
  inicio: string
}

// "Editar/eliminar este turno y los siguientes": `ocurrencias` mapea cada
// turno afectado (el ancla + todos los posteriores en su serie) a su nuevo
// `inicio` — ya calculado en el cliente igual que en la creación. El resto
// de los campos se aplican por igual a todas las ocurrencias seleccionadas.
export interface UpdateSerieTurnoInput {
  ocurrencias: { turnoId: number; inicio: string }[]
  profesionalId?: number
  especialidadId?: number
  obraSocialId?: number | null
  duracionMinutos?: number
  notas?: string
  monto?: number | null
  grupoId?: number | null
  esSesionConsulta?: boolean
  inicioModulo?: boolean
  confirmarSuperposicion?: boolean
}

export interface UsuarioInput {
  nombre: string
  apellido: string
  email: string
  password: string
  rol: RolUsuario
  profesionalId?: number | null
}

export type UsuarioUpdateInput = Partial<Pick<UsuarioInput, 'nombre' | 'apellido' | 'rol' | 'profesionalId'>> & {
  activo?: boolean
}

export type ConsultorioInput = Partial<Pick<Consultorio,
  | 'nombre' | 'email' | 'telefono' | 'direccion' | 'ciudad' | 'provincia' | 'zonaHoraria' | 'diasCortePack'
  | 'duracionTurnoMinutos' | 'intervaloTurnoMinutos' | 'anticipacionReservaMinutos' | 'ventanaReservaDias' | 'modalidadAtencion' | 'reservasOnlineActivas' | 'reservasSoloConsulta'
  | 'senaActiva' | 'senaMonto'
>>

export type ProfesionalInput = Partial<Pick<Profesional, 'nombre' | 'apellido' | 'titulo' | 'matricula' | 'email' | 'telefono' | 'activo' | 'aceptaReservasOnline'>> & {
  especialidadIds?: number[]
  usuarioId?: number | null
}

export type EspecialidadInput = Partial<Pick<Especialidad, 'nombre' | 'color' | 'activo'>>

export type ObraSocialInput = Partial<Pick<ObraSocial, 'nombre' | 'activo'>>

export type GrupoEvolucionInput = { nombre: string; color: string; cantidadSesionesPlanificadas?: number | null }

export type PlantillaEvolucionInput = { nombre: string; contenido: string; contenidoHtml?: string | null }

// --- Estadísticas ---

export interface EstadisticasFiltros {
  desde: string
  hasta: string
  profesionalId?: number
  especialidadId?: number
}

export interface EstadisticasResumen {
  periodo: { desde: string; hasta: string; granularidad: 'dia' | 'semana' | 'mes' }
  kpis: {
    turnos: number
    sesionesRealizadas: number
    pacientesAtendidos: number
    ausentismo: { porcentaje: number | null; cantidad: number; denominador: number }
    cancelaciones: { porcentaje: number | null; cantidad: number }
    pacientesNuevos: number
    evolucionesRegistradas: number
    promedioSesionesPorPaciente: number | null
  }
  serieTemporal: Array<{ fecha: string; turnos: number; finalizados: number }>
  estados: Array<{ estado: EstadoTurno; cantidad: number }>
  porProfesional: Array<{ profesionalId: number; nombre: string; apellido: string; finalizados: number }>
  porEspecialidad: Array<{ especialidadId: number; nombre: string; color: string; finalizados: number }>
  resumenProfesionales: Array<{
    profesionalId: number
    nombre: string
    apellido: string
    turnos: number
    finalizados: number
    ausentes: number
    cancelados: number
    pacientesUnicos: number
  }>
}
