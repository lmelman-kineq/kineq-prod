# HANDOVER

Notas de traspaso entre sesiones de trabajo sobre Kineq. Complementa (no
reemplaza) `docs/modules/*.md` — acá va lo que cambió recientemente y por
qué, no la especificación completa de cada módulo.

---

## Sesión 2026-11-15: especialidades por Profesional, ownership, paciente precargado

- Ver `docs/modules/appointments.md` ("Especialidades por Profesional, ownership y paciente precargado") y `docs/architecture.md` ("Vercel Cron").
- Archivos: `backend/src/app.ts` (`especialidadNoAsignadaAlProfesional`, ownership de series), `backend/src/app.test.ts` (bloque nuevo al final de "series de turnos"), `frontend/src/App.tsx`, `frontend/src/components/PatientDetailPage.tsx`, `frontend/src/utils/turnoEspecialidades.ts` (+ test).
- **Pendiente**: correr la suite de backend contra una base local. `backend/.env` apuntaba a Aiven (producción) al empezar esta sesión: no correr `npm test` ni `npm run dev` así.
- En Windows, correr vitest desde `D:\...` (mayúscula): desde `d:\...` todos los tests fallan con "Cannot read properties of undefined (reading 'config')".

## Sesión: ajustes generales (auth, calendario, permisos, Configuración)

Iteración incremental sobre 18 puntos: onboarding, loading, indicador de
estado del calendario, superposición de turnos, contador "Atendiendo",
permisos de turnos por rol, Configuración solo-Administrador, interacción de
tablas (Usuarios/Profesionales/Especialidades/Obras sociales), bajas
seguras, especialidades truncadas en el modal de Profesional, cierre de
modales al hacer click fuera, espaciado del modal de Alertas clínicas, y
autocomplete de antecedentes/alergias al enfocar el input.

Ningún cambio de esta sesión requirió una migración de Prisma — los
`onDelete` existentes en `schema.prisma` (`Turno`/`Evolucion` → `Profesional`
sin cascade, `Usuario.profesionalId` → `SET NULL`) ya eran los correctos
para las eliminaciones seguras implementadas.

### Login / Creá tu consultorio

`RegisterPage.tsx` pasó a reusar los mismos estilos que `LoginPage.tsx`
(`frontend/src/auth/LoginPage.css`, ahora compartido — se borró
`AuthPages.css`), con un botón de flecha explícito ("Volver a iniciar
sesión") que navega a Login sin depender de `history.back()`. Los íconos
de ojo/error/flecha se movieron a `frontend/src/auth/AuthIcons.tsx` para no
duplicarlos entre las dos pantallas. En desktop, Nombre/Apellido y
Contraseña/Confirmar contraseña van en una fila de dos columnas
(`.login-form-row`, colapsa a una columna en el mismo breakpoint de 480px
que ya tenía Login).

### Loading inicial

`frontend/src/components/useBootPhase.ts`: `MIN_VISIBLE_MS` pasó de
**1400ms a 1900ms** (+500ms pedidos). `FADE_OUT_MS` (400ms) no cambió. Sigue
respetando `prefers-reduced-motion` y desmontándose por completo (no
`display:none`).

### Calendario: superposición de turnos e indicador de estado

Turnos superpuestos (de distintos profesionales) ya no se dibujan
completamente tapados entre sí. Nueva utilidad pura y testeada,
`frontend/src/utils/turnoLayout.ts` (`layoutTurnos`): agrupa turnos por
colisión usando intervalos semiabiertos `[inicio, fin)`, asigna columnas por
coloreo de intervalos greedy (reutiliza columnas liberadas) y cada turno de
un grupo ocupa `1/N` del ancho disponible, con `N` la concurrencia máxima
del grupo. No replica visualmente Google Calendar (sin "ensanchado"
dinámico de columnas que se liberan) — ver tests en
`turnoLayout.test.ts` para los casos cubiertos (mismo horario, solapamiento
parcial, grupo encadenado, reutilización de columna, turnos consecutivos).
Aplicado en `App.tsx` sobre el `.turno-card` del día (`left`/`width`
calculados en vez del `left:16px;right:16px` fijo de antes).

El indicador circular de estado (`.turno-card-status-dot`) se movió un poco
más adentro (`top`/`right: 10px`, antes `8px`) y tiene una variante más
compacta para turnos que comparten columna (`.turno-card--narrow`) además
de la ya existente para turnos cortos (`.short-turno`).

### Contador "Atendiendo"

`TurnosPage.tsx`: ahora cuenta **todos** los turnos en `ATENDIENDO` del
consultorio, sin filtrar por fecha (antes solo contaba los de "hoy", según
el reloj del navegador) — a diferencia de "En espera" y "Turnos restantes",
que sí siguen acotados al día. Texto visible: "Atenciones actualmente
abiertas". No se agregó ningún cierre/limpieza automática de turnos viejos
en `ATENDIENDO` — es intencional, ver `docs/modules/dashboard.md`.

### Permisos de turnos por rol

- `PROFESIONAL` solo puede crear turnos para sí mismo: el campo Profesional
  no se muestra en el formulario (`FormFields.tsx`, prop
  `hideProfessionalField`) y el backend (`POST /api/turnos`,
  `backend/src/app.ts`) ignora cualquier `profesionalId` del body, tomando
  siempre el profesional vinculado a la sesión. Sin vínculo activo → `403`.
- Al editar (`PATCH /api/turnos/:id`), `profesionalId` queda fuera de los
  campos editables para `PROFESIONAL` (antes se validaba el profesional
  *original* del turno pero no el nuevo valor del mismo PATCH — un
  profesional podía, en teoría, reasignar su propio turno a otro).
- `RECEPCION`, `SUPERVISOR` y `ADMINISTRADOR` no cambiaron: gestionan
  cualquier turno del consultorio sin restricción.
- En la UI, el lápiz de "Editar turno" se deshabilita (con tooltip) cuando
  un `PROFESIONAL` abre un turno ajeno; la lectura sigue permitida.

Ver detalle y discrepancias corregidas en `docs/modules/appointments.md` y
`docs/modules/users-and-roles.md`.

### Configuración exclusiva de Administrador

Ya estaba correctamente implementado en el backend antes de esta sesión
(`requireRole(ADMINISTRADOR)` en todos los `POST`/`PATCH` de usuarios,
profesionales, especialidades, obras sociales y consultorio) — no hubo que
tocar permisos ahí, solo se agregaron los `DELETE` nuevos con el mismo gate.

### Tablas de Configuración: click en fila, Desactivar/Eliminar

Patrón unificado en las 4 tablas
(`ConfiguracionUsuarios/Profesionales/Especialidades/ObrasSociales.tsx`):
click en cualquier parte de la fila abre el mismo modal que el lápiz
(`tabIndex`, `onKeyDown` para Enter/Espacio, foco visible vía el `.turnos-table
tbody tr` ya existente). `ConfigRowActions.tsx` ahora tiene dos variantes:

- `variant="toggle"` (default, usada solo por **Usuarios**): power icon,
  ahora dice **"Desactivar"/"Activar"** (antes "Inactivar").
- `variant="delete"` (Profesionales, Especialidades, Obras sociales): ícono
  de tacho, acción "Eliminar", con lógica de baja segura server-side (ver
  abajo). Cuando el borrado físico está bloqueado por historial, el diálogo
  de confirmación ofrece desactivar en su lugar en vez de solo informar.

Todas las confirmaciones usan el `confirmDialog` custom ya existente en
`App.tsx` — nunca `confirm()`/`alert()` nativos.

### Eliminación segura (Profesionales, Especialidades, Obras sociales)

Nuevos endpoints `DELETE /api/profesionales/:id`,
`DELETE /api/especialidades/:id`, `DELETE /api/obras-sociales/:id`
(`ADMINISTRADOR` únicamente, aislados por consultorio). Cada uno cuenta las
relaciones bloqueantes *antes* de intentar el borrado (mismo patrón que ya
usaban los `_count` de Especialidades/Obras sociales en el listado):

- **Profesional**: bloquean turnos y evoluciones asociadas (más
  fichas/estudios donde figura como responsable). Si no hay nada, se borra
  físicamente; el `Usuario` vinculado (si existe) se desvincula solo vía
  `ON DELETE SET NULL`, nunca se borra la cuenta.
- **Especialidad**: bloquean `ProfesionalEspecialidad` y turnos.
- **Obra social**: bloquean pacientes y turnos.

En los tres casos, si hay historial, el endpoint responde `409` con un
mensaje explicando que se conserva — nunca cascada destructiva, nunca se
tocó `schema.prisma`.

### Especialidades legibles en Editar Profesional

`ProfesionalFormModal.tsx` / `App.css` (`.config-checkbox-list`,
`.config-checkbox-item`): se sacó el `text-overflow: ellipsis` que cortaba
nombres largos de especialidad. Ahora hace wrap normal en una grilla
responsive (`minmax(200px, 1fr)`), con scroll vertical interno si hace
falta y sin scroll horizontal.

### Cierre de modales al hacer click fuera

Nuevo hook `frontend/src/hooks/useModalDismiss.ts`, usado por los 4 modales
de Configuración (`UsuarioFormModal`, `ProfesionalFormModal`,
`EspecialidadFormModal`, `ObraSocialFormModal`): click en el backdrop cierra,
click dentro de la tarjeta no, Escape cierra, y si hay cambios sin guardar
se pide confirmación custom antes de descartar (comparando el form actual
contra su snapshot inicial). No hace nada mientras se está guardando
(`saving`), para no cortar un submit en curso.

### Alertas clínicas: espaciado

`ClinicalAlertsDetail.tsx` / `App.css`: el bloque informativo/lista de
alertas quedó envuelto en `.clinical-alerts-body` (con margen inferior), y
`.clinical-summary-link` ("Ir a ficha inicial →", compartido con
`ClinicalSummaryPanel.tsx`) ganó `margin-top: 16px` para separarse del
bloque de arriba.

### Autocomplete de antecedentes y alergias

Nuevo hook compartido `frontend/src/hooks/useClinicalCatalogSearch.ts`,
usado por `ClinicalAntecedentesSection.tsx` y `FichaAllergyList.tsx`: al
enfocar un input vacío, muestra los primeros 5 ítems del catálogo de la
categoría actual (cargado una sola vez por categoría, no en cada focus);
al escribir, filtra con el mismo endpoint (`GET /api/catalogo-clinico`) con
debounce de 250ms sin cambios. Soporta flechas + Enter para navegar/elegir,
Escape para cerrar, y cierre al hacer click fuera (truco estándar de
combobox: `onMouseDown` con `preventDefault()` en las opciones para que el
`blur` del input no dispare antes que el `click`).

---

## Sesión: catálogos globales, aislamiento, historial, UX clínica, orden de pacientes, timezone y fechas editables

Segunda iteración incremental grande. Una migración de Prisma:
`20260806154210_catalogo_global_custom_y_profesional_deleted_at` — aditiva
(columnas nullable/nuevas, dos tablas nuevas de "ocultamiento", un
`deletedAt` nuevo), sin backfill destructivo ni pérdida de datos. Los
`onDelete` explícitos que ya traía `CatalogoClinicoItem.consultorio`
(`Cascade`) se replicaron igual en `Especialidad.consultorio` y
`ObraSocial.consultorio`, mismo motivo (evitar que las filas custom de un
consultorio borrado "floten" a `consultorioId: null` y se vuelvan globales).

### Catálogo global/custom para Especialidades y Obras sociales

Mismo patrón que ya existía para `CatalogoClinicoItem`: `consultorioId`
nullable + `esSistema: Boolean`. Filas globales (`esSistema: true,
consultorioId: null`) administradas por Kineq, compartidas por todos los
consultorios; filas custom (`esSistema: false`) como antes. `GET
/api/especialidades`/`/api/obras-sociales` devuelven la unión de globales no
ocultas + custom propias. Ningún consultorio puede `PATCH`/`DELETE` una fila
global (`403`, "Este elemento es predeterminado de Kineq y no puede
editarse. Podés ocultarlo para tu consultorio.") — solo puede **ocultarla**
para sí (`POST`/`DELETE /api/especialidades/:id/ocultar` y equivalente para
obras sociales, tablas nuevas `ConsultorioEspecialidadOculta`/
`ConsultorioObraSocialOculta`). En la UI (`ConfiguracionEspecialidades.tsx`/
`ConfiguracionObrasSociales.tsx`), las filas globales muestran badge
"Predeterminada", lápiz deshabilitado, tacho pasa a decir "Ocultar" (no
destructivo); un checkbox "Mostrar ocultas" permite verlas y restaurarlas.
Las filas custom no cambiaron (mismo `DELETE` seguro con historial de la
sesión anterior). Seed idempotente nuevo, `backend/src/seedCatalogosGlobales.ts`
(mismo patrón manual `findFirst`+`create`/`update` que
`seedCatalogoClinico.ts`, porque Prisma no permite `upsert` con
`consultorioId: null` en la clave): 5 especialidades (Kinesiología general,
Rehabilitación deportiva, Terapia manual, Osteopatía, Reeducación postural)
y 5 obras sociales (OSDE, Swiss Medical, Galeno, Medifé, Sancor Salud). Los
datos existentes de cada consultorio **no** se convirtieron en globales —
siguen siendo custom de su consultorio, tal como se pidió.

### Eliminación lógica de pacientes: cascada a turnos futuros

`PATCH /api/pacientes/:id`: al detectar `activo: true → false` real, en la
misma transacción cancela (`CANCELADO`, con `canceladoAt` y nota) los turnos
**futuros** no terminales del paciente — nunca los borra, nunca toca turnos
pasados o ya terminales. Mientras el paciente esté inactivo, se bloquea
(`404`) la creación de turnos nuevos y de contenido clínico nuevo
(evoluciones, ficha inicial y sus sub-recursos) para ese paciente — la
lectura de su historial sigue sin restricciones. Reactivar levanta ambos
bloqueos sin acción adicional. No se agregó `deletedAt` a `Paciente` — se
reusó `activo`, ya alcanzaba.

### Profesional: Inactivo vs. Eliminado

Antes, un solo booleano `activo` conflaba "inactivo pero administrable" con
"archivado fuera de listados". Ahora son dos estados: `activo: false` sigue
siendo "Inactivo" (administrable, visible con `?estado=todos`); nuevo
`Profesional.deletedAt` es "Eliminado" (`POST`/`DELETE
/api/profesionales/:id/archivar`, siempre implica `activo:false` también,
nunca aparece en `GET /api/profesionales` ni con `?estado=todos` — no hay
pantalla de auditoría de eliminados en esta iteración). El tacho de
`ConfiguracionProfesionales.tsx` para un profesional con historial ahora
llama a "archivar" en vez de solo ofrecer "Desactivar" (que sigue
disponible desde el checkbox del formulario de edición). `requireProfesionalVinculado`
(`backend/src/auth.ts`) pasó a `async` y ahora también verifica que el
profesional vinculado siga activo y sin `deletedAt` antes de permitir
autoría clínica — cambio centralizado que protege automáticamente las ~19
rutas de escritura clínica que ya lo usaban. En las vistas históricas
(turnos, calendario, evoluciones, ficha inicial) el nombre del profesional
nunca desaparece ni se reemplaza — el helper compartido
`frontend/src/utils/professional.ts` (`professionalName`) le agrega el
sufijo `(Inactivo)` o `(Eliminado)`.

### UX suelta: Atendiendo, calendario, autocomplete, ficha inicial, evoluciones, avatar

- Contador "Atendiendo": el cálculo global (sin filtro de fecha) de la
  sesión anterior **no se tocó** — solo se revirtió el texto de "Atenciones
  actualmente abiertas"/"Pacientes en sesión, de cualquier día" al título
  corto original: "Atendiendo"/"Pacientes en sesión".
- Calendario: gap visual de 3px entre turnos contiguos (altura renderizada
  `Math.max(duracionMinutos - 3, 12)`px, nunca se toca `top`/la hora real).
- Autocomplete de antecedentes/alergias (`useClinicalCatalogSearch.ts`): al
  enfocar vacío ahora muestra **todo** el catálogo de la categoría (antes
  limitaba a 5) — el contenedor ya tenía `max-height`+scroll, sin cambios
  de CSS.
- Card "Ficha inicial" del resumen del paciente ahora es clickeable
  (reusa la afordancia que ya tenía la card de Alertas clínicas).
- Detalle expandido de una evolución (`.evolution-expanded-content`): se
  agregó `margin: 10px 0` para más respiración visual.
- Avatar de paciente: mismo patrón placeholder-only que ya existía para la
  foto del usuario logueado (`.avatar-wrapper`/`.avatar-edit-button`/
  `.avatar-edit-popover`), aplicado en `PatientProfileHeader.tsx` — mensaje
  "Foto del paciente / La carga de imágenes estará disponible próximamente.",
  sin carga real.

### Orden de la lista de Pacientes

`PatientsPage.tsx` ganó un botón "Ordenar" (mismo patrón visual y de
interacción — panel de radios, cierre por click afuera/Escape — que el ya
existente en `TurnosPage.tsx`, clases CSS reusadas tal cual). Opciones: Más
recientes (`createdAt DESC`, desempate `id DESC` — default), Alfabético A–Z
y Z–A (`localeCompare` locale `es`, `sensitivity: 'base'`, desempate `id`).
Todo en cliente, sobre la lista ya cargada (mismo criterio que
búsqueda/filtros existentes — `GET /api/pacientes` no tiene paginación).

### Zona horaria del consultorio

`ConfiguracionGeneral.tsx`: la lista hardcodeada de 4 zonas argentinas se
reemplazó por una lista curada de ~18 zonas representativas por franja UTC
(Buenos Aires primero/default, más Los Angeles, New York, Santiago, São
Paulo, London, Paris, Moscow, Dubai, India, Bangkok, Shanghai, Tokyo,
Sydney, Auckland, Kiritimati, UTC — `frontend/src/utils/timezone.ts`,
`TIMEZONE_OPTIONS`). El offset mostrado (`getTimezoneOffsetLabel`) se
calcula en el momento vía `Intl.DateTimeFormat` con `timeZoneName:
'shortOffset'` — nunca hardcodeado, respeta horario de verano. **Hallazgo
importante**: `Intl.supportedValuesOf('timeZone')` NO incluye
`America/Argentina/Buenos_Aires` (ICU la trata como alias de
`America/Buenos_Aires` y la excluye de la lista "canónica"), aunque
`Intl.DateTimeFormat` la acepta y resuelve perfectamente — usar esa función
para validar hubiera rechazado el propio default del sistema. La validación
(frontend `isValidTimeZone` y backend `PATCH /api/consultorio`) usa en
cambio `new Intl.DateTimeFormat('en', { timeZone: zona })` dentro de un
`try/catch`, que sí resuelve alias correctamente.

### Fechas tipeables en toda la app

Nuevo componente compartido `frontend/src/components/DateInput.tsx`: input
de texto `dd/mm/aaaa` (parseo/validación en `frontend/src/utils/dateFormat.ts`,
`parseDisplayDate`/`formatDisplayDate` — detecta fechas imposibles
reconstruyendo la fecha y comparando componentes, mismo truco estándar) +
botón de calendario que dispara un `<input type="date">` nativo oculto
(`showPicker()`) para seguir eligiendo visualmente; ambos caminos
sincronizados. Reemplazó los 7 usos de `<input type="date">` crudo que
había en la app (paciente, turno, filtros de Turnos, estudios, ficha
inicial, antecedentes). El contrato con el backend no cambió — sigue
mandando `YYYY-MM-DD` para fechas sin hora. De paso se corrigió un bug
preexistente no documentado: `formatDateOnly` leía componentes en hora
local y `toDateInputValue` en UTC — inconsistencia que podía mostrar la
fecha de nacimiento un día antes en husos detrás de UTC (como Argentina);
se corrigió `calculateAge` para leer la fecha de nacimiento con getters UTC
(coherente con cómo la guarda el backend).

**Turnos ahora respetan la zona horaria del consultorio, no la del
navegador**: nuevo `frontend/src/utils/timezone.ts` (`zonedTimeToUtcIso`/
`utcIsoToZonedParts`, truco estándar sin librería de timezones vía
`Intl.DateTimeFormat.formatToParts`) reemplaza el cálculo en hora-local-del-
navegador que tenía `toInicio` (`frontend/src/services/api.ts`) — y,
simétricamente, las funciones que mapean turnos de la API a la UI (`App.tsx`
`mapApiTurnoToUi`, `TurnosPage.tsx` `mapApiTurno`) también leen con la zona
del consultorio, para que editar un turno ya guardado siga mostrando la
hora que se eligió originalmente. `App.tsx` carga la zona horaria una vez al
iniciar sesión (`api.getConsultorio()` → `api.setConsultorioTimeZone`); hasta
entonces se usa el default `America/Argentina/Buenos_Aires`. No se tocó
`normalizeDateBoundary` (los filtros `from`/`to` de la tabla de Turnos
siguen en hora local del navegador — solo acota un filtro, no cambia la
hora mostrada de ningún turno).

---

## Qué no se tocó (límites intencionales de esta sesión)

- Disponibilidad avanzada, licencias/vacaciones, multi-sede, invitaciones,
  permisos granulares configurables, portal de pacientes, reserva pública,
  auditoría clínica avanzada.
- Rediseño completo del calendario o copia visual de Google Calendar — solo
  el layout de columnas mínimo necesario para no tapar turnos.
- Eliminación de historial clínico o limpieza automática de turnos viejos
  en `ATENDIENDO`.
- El botón "Eliminar turno" del modal de detalle de turno (`App.tsx`) no se
  tocó — no forma parte del pedido de esta sesión; no hay
  `DELETE /api/turnos/:id` en el backend, así que ese botón hace un
  cancelado, no un borrado real (comportamiento previo a esta sesión).
- Panel central de administración de Kineq para editar defaults globales,
  carga real de imágenes/archivos, auditoría clínica avanzada, borrado
  físico de evoluciones/pacientes/profesionales con historial, facturación
  de obras sociales, autorizaciones, topes de sesiones, multi-sede, portal
  de pacientes — todo explícitamente fuera de alcance de la sesión de
  catálogos globales.
- No se agregó una pantalla de auditoría/restauración para profesionales
  archivados (`deletedAt`) — la restauración (`DELETE
  /api/profesionales/:id/archivar`) existe a nivel API pero no tiene UI en
  esta iteración, a propósito (mismo criterio que "no implementar auditoría
  clínica avanzada").
- Editar/eliminar una evolución **ya existente** de un paciente archivado no
  se bloqueó (solo se bloqueó la *creación* de contenido clínico nuevo) —
  esas rutas no hacen lookup de paciente hoy, y agregarlo era una pieza de
  plomería nueva no pedida explícitamente; se interpretó "no permitir
  nuevas escrituras" en sentido estricto (alta, no corrección de lo ya
  cargado).
- El campo de fecha del formulario "Nuevo/Editar turno" (`FormFields.tsx`)
  al ver un turno con un profesional inactivo/eliminado sigue mostrando el
  selector de profesional vacío (el dropdown de profesionales solo lista
  activos) — comportamiento preexistente, no empeorado por esta sesión; el
  sufijo `(Inactivo)`/`(Eliminado)` sí se ve correctamente en las vistas de
  solo lectura (tabla de turnos, calendario, evoluciones).

## Pendiente conocido (no bloqueante)

- Ninguna migración de Prisma pendiente para lo implementado en la primera
  sesión. La segunda sesión sí agregó una migración
  (`20260806154210_catalogo_global_custom_y_profesional_deleted_at`),
  aditiva y ya aplicada — sin backfill destructivo.
- `normalizeDateBoundary` (filtros `from`/`to` de la tabla de Turnos) sigue
  calculando en hora local del navegador, no en la zona del consultorio —
  solo afecta el límite de un filtro (podría incluir/excluir un turno cerca
  de la medianoche en zonas muy distintas a la del navegador), no la hora
  mostrada de ningún turno individual.

---

## Sesión: Estadísticas v1, alertas manuales extendidas, grupos de evolución

Migración nueva: `20260814204620_add_ficha_alerta_campo_y_grupo_evolucion`
— aditiva (dos tablas nuevas, `Evolucion.grupoId` nullable), sin backfill.
Detalle completo en `docs/modules/statistics.md` (nuevo) y las secciones
de alertas/grupos en `docs/modules/clinical-history.md` — acá el resumen.

### Estadísticas

Página nueva (`EstadisticasPage.tsx`) + módulo backend aislado
(`estadisticasRoutes.ts`/`estadisticasService.ts`, montado en `app.ts` con
una sola línea, sin tocar el resto del archivo). Reutiliza
`requireRole`/`requireAuth`/el mismo criterio de scoping de `PROFESIONAL`
que ya usa `POST /api/turnos`. Un solo endpoint,
`GET /api/estadisticas/resumen`, agregaciones vía `groupBy`/`distinct` de
Prisma — nunca se bajan turnos crudos al frontend, salvo el `select`
mínimo (`inicio`, `estado`) usado server-side para construir la serie
temporal. Se agregó **recharts** como única dependencia nueva del proyecto
(no había ninguna librería de gráficos instalada) — se descartó SVG a mano
por ser más código propio que mantener que una dependencia chica y
estándar, dado que hacían falta 4 tipos de gráfico con tooltip y
responsive. Sin migraciones ni índices nuevos para esta parte — solo lee
tablas existentes, los índices de `Turno` ya alcanzaban.

### Alertas clínicas manuales, extendidas a más campos

Antes, "marcar como alerta" solo existía como booleano (`esAlertaClinica`)
en `FichaAntecedente`/`FichaMedicacion` — filas de catálogo. Los campos de
texto libre de `FichaInicial` (Motivo, Diagnóstico de derivación,
Traumatismos, Tratamientos previos, Enfermedades actuales, Dolor y
síntomas, Limitaciones funcionales, Hallazgos iniciales, Observaciones
clínicas, Estudios complementarios) no tenían equivalente. Tabla nueva
`FichaAlertaCampo` (la existencia de la fila **es** la alerta, sin columna
`activa`) + `PUT`/`DELETE
/api/pacientes/:pacienteId/ficha-inicial/alertas-campo/:campo`, mismo
criterio de autoría estricta (`requireProfesionalVinculado`) que el resto
de escritura clínica. **No se tocó** el modelo/booleanos existentes de
Antecedentes/Medicación/Alergias — no hubo migración de datos hacia un
modelo unificado. `ClinicalAlertsDetail.tsx` ganó un cuarto grupo ("Otras
alertas").

### Grupos de evolución

`GrupoEvolucion` nuevo (`nombre`+`color`, misma paleta curada que ya usa
`Especialidad.color`) + `Evolucion.grupoId` nullable. Puramente
visual/organizativo — explícitamente no es `Tratamiento` (sin diagnóstico,
plan de sesiones, ni estado). "Eliminar" un grupo
(`DELETE /api/grupos-evolucion/:id`) solo marca `archivedAt` — nunca borra
evoluciones; un grupo archivado no se puede volver a asignar pero las
evoluciones que ya lo tenían conservan la referencia. UI: botón "+ Nuevo
grupo" + modal (`GrupoEvolucionModal.tsx`, mismo patrón
`.modal-overlay`/`useModalDismiss` que el resto de Kineq), selector de
grupo al crear/editar evolución, chip de color en `EvolutionTable.tsx`, y
toggle "Ver por fecha | Ver por grupo" — el agrupado pasa por una función
pura nueva y testeada (`frontend/src/utils/groupEvolucionesByGrupo.ts`),
sin endpoint nuevo (ya se tienen todas las evoluciones del paciente
cargadas).

### Ajustes puntuales de UI (pedidos en el mismo lote)

- **Creá tu consultorio**: el CSS de `.login-input` era idéntico al de
  Login (no era ahí el problema) — la causa real era `.login-card` fijo en
  440px combinado con las filas de 2 columnas del registro
  (`.login-form-row`), que dejaban cada input en ~170px. Fix: modificador
  `.login-card--wide` (520px) aplicado solo en `RegisterPage.tsx`.
- **Avatar**: el offset del lápiz pasó de `bottom:-4px;right:-4px`
  (magic number calibrado para un tamaño puntual) a
  `bottom:0;right:0;transform:translate(35%,35%)` (proporcional al propio
  tamaño del badge).
- **Orden de tabs**: Ficha inicial ahora va antes que Evoluciones
  (`PatientDetailPage.tsx`, tabs y `activeTab` default).
- **Antecedentes en 2 columnas** en desktop
  (`.antecedentes-section .antecedentes-list`, scoped para no afectar el
  modal de Alertas clínicas ni el drawer de catálogo, que reusan la misma
  clase `.antecedentes-list`), 1 columna ≤820px (mismo breakpoint que ya
  usa el resto de la app).

### Tests

Backend: `estadisticas.test.ts` nuevo (6 tests: fórmulas de KPIs,
aislamiento por consultorio, scoping de `PROFESIONAL` aunque pida otro
`profesionalId` por query, período vacío sin NaN) + 11 tests nuevos
agregados al harness compartido de `app.test.ts` (grupos de evolución y
alertas manuales — duplicados, colores inválidos, cross-paciente,
cross-consultorio, archivar preserva historial, whitelist de campos, sin
vínculo). Suite completa: 132 tests (antes ~119). Frontend:
`groupEvolucionesByGrupo.test.ts` y `statsPeriods.test.ts` nuevos,
`clinicalAlerts.test.ts` extendido. Suite completa: 77 tests (antes 63).
`tsc -b`, `vite build` y `npm run lint` (backend y frontend) sin errores
nuevos — el único lint error existente (`AuthContext.tsx`,
`react-refresh/only-export-components`) es preexistente, no se tocó ese
archivo.

### Verificación manual

Se instaló Playwright + Chromium en el scratchpad de la sesión (no como
dependencia del proyecto) para levantar ambos dev servers y recorrer el
flujo real: registro de consultorio nuevo, seed de turnos con distintos
`estado` vía fetch autenticado del propio browser, KPIs de Estadísticas
verificados contra el cálculo esperado a mano, cambio de preset de período
y de granularidad del gráfico, creación/archivado de un grupo, toggle "Ver
por grupo", marcado/desmarcado de una alerta manual de campo (confirmado
en el resumen y en el detalle de Alertas clínicas), contraste en modo
oscuro. Ver "Known gaps" en `docs/tasks.md` para un bug preexistente
encontrado durante esta verificación (no relacionado a este trabajo, no
arreglado).

### Qué no se tocó

Migración de las alertas existentes (`esAlertaClinica`) a un modelo
unificado, severidad/vencimiento/acknowledgement en alertas, entidad
`Tratamiento`/diagnóstico codificado/plan de sesiones/alta clínica,
ocupación real por profesional (sin fuente confiable de disponibilidad
horaria), export PDF/Excel, envío programado de reportes, comparación
entre consultorios, IA/predicciones sobre estadísticas, reglas
automáticas de alertas clínicas.

---

## Sesión: bugs de alertas/autosave, navegación a origen, grupos, formato rico

Ronda de corrección sobre la sesión anterior — encontrada con un
click-through real del formulario (la verificación manual de la sesión
anterior nunca llegó a tipear en un campo de texto real antes de guardar,
por un selector frágil que apuntaba a otro input; por eso estos bugs
pasaron desapercibidos hasta ahora). Una migración nueva, aditiva:
`20260814233921_add_evolucion_contenido_html` (una columna nullable, sin
backfill). Dos dependencias nuevas: `dompurify` (frontend) y
`sanitize-html` (backend), ambas para la sanitización del formato rico —
no había ningún sanitizador ya instalado para reusar.

### Dos bugs reales detrás de "Failed to save ficha inicial" / pérdida de contenido

No eran el mismo bug:

1. **Carrera real**: `useFichaInicial.ts`'s `refresh()` (se llama después de
   cualquier mutación de la ficha, incluida marcar una alerta manual)
   pisaba `form` con la respuesta del servidor sin mirar si había una
   edición de texto sin guardar en danza (autoguardado con debounce de
   900ms). Si el usuario tipeaba y, antes de que ese autoguardado
   terminara, marcaba una alerta, el `refresh()` disparado por esa alerta
   traía de vuelta el valor viejo del campo y lo pisaba. Fix: nuevo
   `pendingRef` (ref, no el state `pending` — un handler async puede
   resolver después de que el usuario siguió tipeando, y un closure sobre
   el state del render en que arrancó ya estaría desactualizado);
   `refresh()` ahora solo toca `form` si no hay nada pendiente.
2. **No era una carrera, pasaba siempre**: `buildFichaPayload(form)` manda
   el form completo en cada autoguardado — incluidos los 7 campos que
   mapean a un enum de Prisma (`alergiasEstado`, `medicacionEstado`,
   `tabaquismoEstado`, `alcoholEstado`, `sedentarismoEstado`,
   `menarcaEstado`, `menopausiaEstado`), que arrancan en `''` hasta que se
   tocan. Prisma rechaza `''` para un enum nullable con un 500 real —
   pasaba apenas se guardaba el primer dato de cualquier ficha nueva, sin
   necesidad de ninguna concurrencia. Fix en dos capas: el frontend manda
   `null` en vez de `''` para esos 7 campos (la corrección de raíz); el
   backend también normaliza `'' → null` para los mismos campos en el
   `PATCH` (frontera de la API, nunca confiar solo en que el cliente lo
   haga bien).

Además se blindó `upsertFichaInicial` (compartida por el `PATCH` principal
y por `getOrCreateFichaInicial`, que corre en cada alta de
antecedente/alergia/medicación/estudio/alerta-de-campo) contra el caso que
sí es genuinamente concurrente: dos escrituras casi simultáneas sobre una
ficha que todavía no existe pueden chocar contra el unique de `pacienteId`
(`P2002`) al competir por crearla — ahora se reintenta como `update` puro
en vez de devolver 500.

### Resumen clínico y Alertas clínicas: misma fuente de verdad

`ClinicalSummaryPanel.tsx` (el panel lateral "Resumen clínico") tenía su
propio cálculo de alertas (`hasAlergia` + "algún antecedente positivo" —
esto último ni siquiera era correcto por sí solo, un antecedente positivo
sin marcar como alerta no debería contar como alerta según la propia regla
documentada de "nunca diagnóstico automático") que podía divergir de
`computeAlertasClinicas()`, la función real que ya usaban la card de
resumen y su popup. Ahora los tres usan la misma función.

### Navegar de una alerta a su campo de origen

Cada item del popup de Alertas clínicas (`ClinicalAlertsDetail.tsx`) es
ahora un botón real con su propia metadata de origen
(`utils/clinicalNavTarget.ts`: `outerTab`, `section`, `categoria` para
antecedentes, `elementId`), armada a partir de IDs reales — nunca
comparando texto. Al clickear: cierra el popup, cambia a la tab/sección/
categoría correcta, hace scroll al campo/fila y lo resalta ~1.6s
(`.clinical-nav-highlight`, vía `utils/scrollAndHighlight.ts`).

### Grupos de evolución: gestión completa

Antes solo se podía crear un grupo y asignarlo al cargar/editar una
evolución — no había forma de editar un grupo que todavía no tuviera
ninguna evolución (la única edición pasaba por el header de su sección en
"Ver por grupo", que solo aparece si ya tiene ≥1 evolución) ni un filtro.
Se agregó un modal "Gestionar grupos" (`GestionarGruposModal.tsx`, lista
todos los grupos activos del paciente con acción Editar, sin depender de
que tengan evoluciones) y un `<select>` de filtro ("Todos los grupos" /
"Sin grupo" / cada grupo) que acota ambas vistas sin tocar "Última
evolución" del resumen ni el badge de la tab (siguen mostrando el total
real, no el filtrado).

### Formato básico (negrita/cursiva/subrayado) en Evoluciones

`Evolucion.contenidoHtml` nuevo (nullable, `@db.Text` — `contenido` ya
venía de un `VARCHAR(191)` que se queda corto para una nota clínica real,
y el HTML solo empeora eso), se llena solo cuando se usa la toolbar nueva
(`RichTextEditor.tsx`: `contentEditable` + `document.execCommand`, sin
dependencia de RTE completa para 3 botones). `null` en todas las
evoluciones anteriores, que se siguen mostrando como texto plano sin
cambios (`EvolucionContent.tsx` solo renderiza HTML cuando `contenidoHtml`
no es `null`). Sanitizado en las dos capas, nunca solo en el frontend:
DOMPurify en el editor (`utils/richTextSanitize.ts`), `sanitize-html` de
nuevo en el backend (`sanitizeRichText.ts`) antes de persistir — misma
allowlist (`b,strong,i,em,u,p,br`, sin atributos) en ambos lados.
`contenido` (texto plano) se deriva del HTML ya sanitizado en el backend
cuando hay formato, para que las dos columnas nunca queden
desincronizadas.

### También corregido

- **Lápiz del avatar del paciente**: seguía mal ubicado porque reusaba
  `.avatar-edit-button`, calibrado en la sesión anterior para el avatar
  "esquina redondeada" del sidebar (`.avatar`, `border-radius: 18px`) — el
  avatar del paciente es un círculo real (`.patient-avatar`,
  `border-radius: 999px`), cuyo borde visible cerca de la esquina queda
  bastante más adentro que el de un cuadrado. Modificador nuevo
  `.avatar-edit-button--circle` con un inset mayor, calibrado para la
  geometría de un círculo.
- **Catálogo completo de Antecedentes ("Ver todos") en 2 columnas** en
  desktop (`.catalogo-drawer-list`, modal ensanchado a 880px), mismo
  criterio que ya tenía la lista de antecedentes ya agregados — colapsa a
  1 columna ≤820px.

### Tests

Backend: `sanitizeRichText.test.ts` nuevo (10 tests), 3 tests nuevos en
`app.test.ts` (regresión de escritura concurrente sobre ficha nueva,
regresión de enum vacío, 6 tests de integración de formato rico —
crear/editar/HTML malicioso/compatibilidad con evoluciones viejas/editar
grupo sin tocar formato/HTML que sanitiza a vacío rechaza). Suite
completa: 150 tests (antes 132). Frontend:
`eligibleAlertFields.test.ts` nuevo. Suite completa: 81 tests (antes 77).
`sanitizeRichTextHtml`/`scrollToAndHighlight` **no** tienen test unitario
propio — ambos necesitan un DOM real (DOMPurify no funciona en Node puro
sin `window`, y no hay jsdom/happy-dom instalado) — mismo gap ya conocido
de infraestructura de tests de componente, cubierto en cambio por la
verificación manual con Playwright.

### Verificación manual

Mismo setup de Playwright en el scratchpad de la sesión anterior,
reproduciendo el repro exacto del usuario para cada bug: tipear en Motivo
y clickear la alerta inmediatamente después (sin esperar el debounce) —
el texto sobrevive y la ficha llega a "Parcialmente completa" en vez de
romperse; click-through completo de la navegación por alerta (captura
confirma el campo correcto resaltado); el modal "Gestionar grupos" nuevo;
negrita/cursiva tipeadas en vivo con Ctrl+B/Ctrl+I, verificadas tanto
mientras se edita como en la vista guardada de solo lectura.

### Qué no se tocó

El bug preexistente del "Ver detalle" duplicado en las cards de resumen
(hay dos links "Ver detalle" en la página — Ficha inicial y Alertas
clínicas — un selector de texto genérico agarra el primero) no es un bug
real de producto, es solo una particularidad de cómo Playwright resuelve
selectores de texto ambiguos; no se tocó nada del componente por esto. El
warning preexistente de key duplicada en el calendario de Inicio (ver
sesión anterior) tampoco se tocó — sigue sin estar relacionado a este
trabajo.

---

## Sesión: pulido de UI — filtro de Evoluciones, simplificación de grupos, alertas con contenido real, colores de Especialidad

Ronda incremental, sin rediseño. Seis cambios independientes:

1. **Filtro de Evoluciones**: reemplazado el `<select>` sin estilo por el
   mismo patrón `.filter-button` + panel desplegable que ya usan
   Turnos/Pacientes (radio buttons de selección única dentro de
   `.filters-panel`).
2. **Grupos: un solo punto de entrada**. "Ver grupos"
   (`GestionarGruposModal.tsx`) reemplaza al viejo "Gestionar grupos"
   (que solo aparecía si ya había ≥1 grupo) y queda siempre visible; se
   sacó el botón suelto "+ Nuevo grupo" del toolbar — ahora solo existe
   dentro del modal. Editar usa lápiz, eliminar usa tachito
   (`EditIcon`/`TrashIcon`, exportados desde `EvolutionTable.tsx` para
   reusarlos). Tanto el tachito de la lista como el del modal de edición
   llaman a la misma función `deleteGrupo()` en `PatientDetailPage.tsx`
   — misma confirmación, mismo llamado al backend, ninguna lógica
   duplicada.
3. **"Archivar" → eliminar de verdad**. `DELETE
   /api/grupos-evolucion/:id` ahora hace `prisma.grupoEvolucion.delete()`
   en vez de marcar `archivedAt`. Las evoluciones nunca se borran: la FK
   `Evolucion.grupoId` ya tenía `onDelete: SetNull`, así que quedan
   automáticamente "Sin grupo" con todo su contenido intacto. Se sacó la
   columna `archivedAt` (ya sin uso) en la migración
   `20260815004433_remove_grupo_evolucion_archived_at`. También se sacó
   la leyenda "no reemplaza un diagnóstico" del modal y el placeholder
   del nombre pasó a `Ej. Lumbalgia`.
4. **Alertas manuales muestran el contenido real** del campo de origen
   (`computeAlertasClinicas()` lo lee de la `FichaInicial` vigente en
   cada cómputo, nunca una copia vieja — si el profesional edita el campo
   después, el preview se actualiza solo), truncado a ~3 líneas si es
   largo. El texto genérico queda solo como fallback si el campo está
   vacío.
5. **Selector de Especialidad con color**: el combobox custom de
   `TurnoFormFields` ahora muestra un punto de color
   (`.turnos-specialty-dot`, la misma clase que ya usaba la tabla de
   Turnos/Configuración) junto a cada opción y junto al valor
   seleccionado. La asignación automática de color al crear una
   especialidad rápida desde Turnos ya existía de una ronda anterior —
   se verificó, no se duplicó.
6. Más margen entre "Ver por fecha | Ver por grupo" y la tabla de
   evoluciones.

### Migración: drift preexistente encontrado

Al correr la migración que saca `archivedAt`, Prisma detectó una
inconsistencia previa entre el historial de `_prisma_migrations` y la
base real (un `GrupoEvolucion_consultorioId_fkey` y FKs de
`FichaAlertaCampo` que el historial no reflejaba correctamente) — la
migración generada automáticamente quedó incompleta y falló a mitad de
camino. Se recuperó a mano: se corrigió la base al estado real esperado
(re-agregando la FK que había quedado sin recrear), se corrigió el
`migration.sql` para que coincida con lo que realmente hizo falta, y se
marcó con `prisma migrate resolve --applied`. `prisma migrate status` y
un `migrate dev` posterior confirman que no queda drift.

### Tests

Backend: se reescribió el test "archivar un grupo..." como "eliminar un
grupo... quedan sin grupo" (verifica `grupoId` en `null` y que reasignar
a un grupo ya eliminado da 404 en vez de 409). Suite completa: sigue en
150. Frontend: sigue en 81 (no se agregó infraestructura de test de
componentes, mismo criterio que rondas anteriores). `tsc --noEmit` y
`npm run build` limpios en ambos paquetes; el único error de lint
(`AuthContext.tsx`) es el mismo preexistente y no tocado de rondas
anteriores.

### Verificación manual

Con Playwright: el botón de filtro dice "Filtro" (ya no es un select),
no queda ningún "+ Nuevo grupo" fuera del modal, un solo botón "Ver
grupos", sin leyenda ni "Archivar" en los modales de grupo, lápiz y
tachito visibles, placeholder "Ej. Lumbalgia", el diálogo de confirmación
de eliminar muestra exactamente el copy pedido, una evolución con grupo
queda "Sin grupo" (contenido intacto) después de eliminar ese grupo, el
popup de alertas muestra el texto real de `motivoConsulta` en vez del
fallback genérico, y el selector de Especialidad en "Nuevo turno" muestra
un punto de color por opción más uno junto al valor elegido.

---

## Sesión: Antecedentes SI-only, menú contextual en Turnos, Volver, confirmación de Finalizar atención, avatar/logo, pasada mobile

Ronda de diagnóstico-primero, sin rediseño. Seis bugs/gaps puntuales más una
pasada de responsive mobile. Todo verificado en vivo con Playwright, no solo
leído del código.

### Antecedentes: los `NO` ya no aparecen en el listado visible

Causa: `ClinicalAntecedentesSection.tsx` solo filtraba por categoría, nunca
por `estado` — mostraba "Confirmado" y "Descartado" mezclados en la misma
lista. Se separó en `categoriaAntecedentes` (toda la categoría, se lo sigue
pasando entero al catálogo completo para que siga mostrando "No" en vez de
"Sin relevar" en un ítem ya marcado) y `visibleAntecedentes` (filtrado
además a `estado === 'SI'`, usado solo en el listado principal). El Resumen
clínico y el resumen compacto de Ficha Inicial ya filtraban bien — el bug
estaba aislado a este componente. Verificado de punta a punta: marcar HTA
`SI` → aparece; marcar Diabetes `NO` desde el catálogo → no aparece en el
listado, pero sigue mostrando "No" (no "Sin relevar") al reabrir el
catálogo; pasarlo a `SI` → aparece de inmediato.

### Menú contextual (click derecho) en Turnos

`TurnosPage.tsx` ya tenía un botón de tres puntos que abría el mismo
`context-menu`, alimentado por la misma función `getTurnoQuickActions` que
usa el calendario de Inicio — cero divergencia real en la matriz de
acciones. Lo único que faltaba era el disparador de click derecho en sí:
se agregó `onContextMenu` a cada `<tr>` (mismo cálculo de posición
clameada al viewport que ya usaba el calendario), reutilizando el mismo
estado/ref/efecto de cierre (click afuera + Escape) que ya tenía el botón
de tres puntos. Ese botón se mantiene como equivalente táctil.

### "Volver" desde Atención ya no vuelve siempre a Inicio

`closeAttentionScreen()` tenía `'home'` hardcodeado. `closePatientDetail()`
(Pacientes → detalle → Volver) ya estaba bien porque Pacientes es hoy el
único punto de entrada real a `paciente-detalle` (confirmado: un solo
caller de `openPatientDetail` en todo el frontend). Se agregó
`attentionReturnPage`, guardado con el `activePage` real al momento de
entrar a Atención desde `iniciarAtencion`/`continuarAtencion` (compartidas
por Inicio, Turnos y el modal "Editar turno" — un solo cambio cubre los
tres orígenes). Verificado: Turnos → click derecho → Iniciar atención →
Volver → vuelve a Turnos, no a Inicio.

### Confirmación obligatoria para "Finalizar atención"

Tres de los cuatro disparadores (Inicio, Turnos, acciones rápidas de
"Editar turno") comparten un único `onClick` dentro de
`getTurnoQuickActions` que llamaba a `updateTurnoEstado` directo, sin
confirmar — arreglado una sola vez ahí, con un nuevo
`requestFinalizarAtencion()` que abre el modal de confirmación custom de
Kineq (nunca `confirm()`). El cuarto (el botón propio de
`AttentionPage.tsx`) ya confirmaba en dos casos (cambios sin guardar, sin
evolución cargada) pero no en el camino feliz — se agregó la misma
confirmación no-destructiva ahí. Verificados los cuatro; Cancelar deja el
turno en `ATENDIENDO` siempre.

### Avatar: esta vez sí

Las rondas anteriores centraban el badge exactamente sobre el punto de la
esquina redondeada — matemáticamente "correcto", pero un círculo centrado
en la esquina de una caja solo se superpone con un cuarto de su área, así
que se veía "flotando" en vez de superpuesto (confirmado inspeccionando
bounding boxes reales, no solo re-derivando la geometría). Se ancla ahora
al borde plano (`bottom/right: 4%` en el avatar rectangular redondeado del
sidebar, `10%` en el círculo completo del paciente) y se empuja hacia
adentro con un `translate(28%, 28%)` más chico, dejando el centro del
badge *adentro* del avatar. Verificado visualmente (zoom) en ambos
avatares, claro y oscuro.

### Logo de Kineq → Inicio

Las dos versiones (`sidebar-logo` desktop, `mobile-brand` mobile) eran
`<div>`/`<strong>` puramente decorativos. Se les agregó `role="button"`,
`tabIndex`, soporte de teclado (Enter/Space) y `onClick` a `setActivePage('home')`.

### Pasada mobile (breakpoint existente de 820px, sin agregar uno nuevo)

- Antecedentes: nombre largo + 3 íconos ya no arriesgan romper la fila —
  en mobile colapsan a un único "⋮" que abre el mismo `.context-menu`
  reutilizado del resto de la app.
- Toolbar de Evoluciones: nuevo par reusable `.label-full`/`.label-compact`
  para "Por fecha"/"Por grupo" y Filtro icon-only, más `flex-wrap: nowrap`
  para que entre todo en una fila sin scroll horizontal. Las cards de
  Evoluciones y el detalle expandido con rich text ya andaban bien en
  mobile (comparten el CSS de fallback a cards de `.turnos-table` vía la
  clase doble `"turnos-table evolution-table"`) — verificado, sin cambios.
- Pacientes: mismo patrón de label compacto para Filtro/Ordenar
  (icon-only), buscador gana el ancho liberado y ya muestra el
  placeholder completo.
- "Editar turno": mismo nowrap + ancho igual entre botones, más un mapa
  chico de copy compacto (solo mobile) para "En espera"/"Ausente"/"Cancelar".
- Buscadores de Configuración (Usuarios/Profesionales/Especialidades/Obras
  sociales, todos comparten `.patients-search-input`): la causa real era
  `.config-filters-row .patients-search-input { flex: 1 1 220px }`
  combinado con que ese contenedor pasa a `flex-direction: column` en
  mobile — el `220px` de flex-basis, pensado para el eje horizontal, se
  terminaba resolviendo contra el eje vertical y el input quedaba ~220px
  de alto. Un solo fix compartido para las 4 tabs.
- Sidebar "Modo oscuro": se centra solo en el breakpoint del panel mobile
  (1170px) — en desktop se mantiene alineado a la izquierda a propósito.

### Tests

Backend sin cambios (150, nada de backend se tocó esta ronda). Frontend
sin cambios (81) — todo lo de arriba es de componente/CSS, verificado con
navegador real en vez de tests nuevos. `tsc --noEmit` y `npm run build`
limpios en ambos paquetes; el único error de lint sigue siendo el mismo
preexistente de `AuthContext.tsx`.

### Verificación manual

Con Playwright: antecedentes SI/NO + catálogo; click derecho en una fila
real de Turnos con el set de acciones correcto para ASIGNADO; Turnos →
Iniciar atención → Volver → vuelve a Turnos; confirmación de Finalizar
atención en la rama "sin evolución" y en la rama nueva del camino feliz,
Cancelar no cambia nada en ninguna; click en el logo → Inicio; claro y
oscuro en las zonas tocadas; altura de los buscadores de Configuración en
Usuarios y Especialidades a 390px; acciones de "Editar turno" en una sola
fila a 390px.

---

## Sesión: Usuario↔Profesional automático, bug de Especialidades, Paciente mínimo, altas rápidas, Diagnóstico, mobile Evoluciones, favicon

Ronda incremental de 9 puntos independientes. Una migración de Prisma,
`20260817123951_paciente_documento_unico` (aditiva — `Paciente.documento`
pasó de índice simple a `@@unique([consultorioId, documento])`, verificado
sin duplicados previos). `prisma migrate dev` detectó drift de checksum en
migraciones viejas y ofreció un `migrate reset` — se rechazó (nunca resetear
la DB) y se aplicó a mano (`prisma db execute` + `migrate resolve
--applied`); `prisma migrate status` confirma sin drift para la nueva.
Detalle técnico completo en `docs/tasks.md` (nueva sección, mismo nombre que
este título) — acá el resumen ejecutivo.

**Usuario → Profesional automático**: crear un `Usuario` `PROFESIONAL` sin
`profesionalId` explícito crea y vincula un `Profesional` solo (mismo
nombre/apellido/email), atómico (nested write de Prisma en el alta,
`$transaction` en el cambio de rol). El auto-alta en `PATCH
/api/usuarios/:id` solo dispara en la transición real hacia `PROFESIONAL`
dentro del mismo request — no en cualquier PATCH de un usuario que ya era
`PROFESIONAL`, porque eso hubiera revertido solo una desvinculación manual
explícita (se detectó con un test existente que empezó a fallar). Cambiar de
rol **desde** `PROFESIONAL` nunca toca el vínculo existente.
`ProfesionalFormModal.tsx` ahora muestra "Usuario vinculado" también en el
alta (antes solo edición); `POST /api/profesionales` acepta `usuarioId`.

**Bug real corregido — "Esta especialidad no pertenece al consultorio"**:
`POST`/`PATCH /api/profesionales` y `POST`/`PATCH /api/turnos` validaban con
`especialidad.consultorioId === consultorioId`, que excluye a las
especialidades globales/default (`consultorioId: null`) aunque sean
exactamente las que el propio backend ofrece como seleccionables.
Centralizado en `especialidadesInvalidasParaConsultorio()`
(`backend/src/app.ts`), usado por las cuatro rutas. `PATCH /api/turnos/:id`
ni siquiera validaba `especialidadId` al cambiarlo — ahora también.

**Paciente: solo Nombre y Apellido obligatorios**: el schema ya tenía todo
lo demás nullable y el backend ya normalizaba `documento || null` — el gap
real era una validación extra solo en el frontend, en el alta. Se sacó. Se
agregó lo que sí faltaba de verdad: unicidad real de `documento` por
consultorio (antes solo un índice) + `409` legible en vez de `500`.

**Alta rápida de Paciente desde Turno** y **alta rápida de Diagnóstico desde
Nueva evolución**: mismo patrón visual que "+ Nueva Especialidad" ya
existente — botón de ancho completo en el dropdown/selector, mini
formulario inline, selección automática al crear, sin resetear el resto del
formulario. Diagnóstico además asigna color automático (rotación sobre
`SPECIALTY_COLOR_TOKENS`) para no exigir elegir color en el alta rápida.

**"Grupo" de Evoluciones → "Diagnóstico"**: cambio de copy únicamente — el
modelo (`GrupoEvolucion`, `grupoId`) y los nombres internos de componentes
no se tocaron (ya tenía `pacienteId` propio, sin necesidad de migración). La
gestión completa (crear con color a mano, editar, eliminar) sigue igual.

**Evoluciones mobile**: layout en CSS Grid *scoped a `.evolution-table`*
(no toca otras tablas) — fecha+acciones comparten la fila de arriba,
Profesional/Diagnóstico/Resumen se apilan a ancho completo con su etiqueta
arriba. Verificado con Playwright a 390/414/430px. Gap preexistente
encontrado y **no corregido** (fuera de alcance, afecta toda la página, no
solo Evoluciones): `.patient-detail-page` tiene un overflow horizontal de
~30-45px reproducible también en Ficha inicial — ver `docs/tasks.md` →
"Known gaps".

**Favicon**: `frontend/public/favicon.svg` no usaba el branding real de
Kineq (era un mark abstracto sin relación) — reemplazado por el isotipo
real (`Kineq Isologo.svg`, el mismo que `KineqIsologo.tsx` ya usa en
sidebar/boot screen).

### Tests

Backend: 19 tests nuevos en `app.test.ts`. Suite completa: 169 (antes 150).
Frontend: sigue en 81 (mismo criterio de rondas anteriores — sin
infraestructura de test de componentes, verificado con navegador real).
`tsc -b`/`npm run build` limpios en ambos paquetes; el único error de lint
sigue siendo el mismo preexistente de `AuthContext.tsx`.

### Verificación manual

Playwright (Chromium en el scratchpad de la sesión) contra los dos dev
servers reales, con captura de las respuestas de red además de aserciones
de DOM — necesario porque `ClinicalTabs` mantiene **todos** los paneles
montados en el DOM (solo `hidden`), lo que puede hacer que un
`getByText(...).first()` resuelva a un campo homónimo de otra tab oculta y
reporte "no visible" aunque el real esté perfectamente visible; se resolvió
acotando cada selector al `.modal-card`/`#tabpanel-*` correspondiente y
leyendo directamente el body de las respuestas `POST` en los flujos más
finos. Cubierto: alta de Usuario PROFESIONAL → Profesional auto-creado
visible tras recargar; alta de Profesional con Usuario vinculado +
especialidad global sin error; alta de Paciente solo con nombre/apellido;
"+ Agregar paciente" desde Nuevo turno con selección automática; login como
el profesional auto-vinculado y "+ Agregar diagnóstico" desde Nueva
evolución con color automático y contenido intacto; sin copy "Grupo" viejo
en Evoluciones; capturas mobile a 390/414/430px; favicon sirviendo el
isotipo real.

---

## Sesión: Turno↔Especialidad sin restricción, alineación de Turnos, Diagnóstico inline, splash en paralelo

Cinco ajustes independientes, sin migraciones. Detalle completo en
`docs/tasks.md` (misma sección, mismo título) — acá el resumen.

**Turno ya no exige que el Profesional tenga la Especialidad asignada**:
`POST /api/turnos` tenía un chequeo `profesionalEspecialidad.findFirst(...)`
que devolvía 400 `profesional does not have the especialidad`. Eliminado
del todo — `ProfesionalEspecialidad` sigue existiendo para organización/
filtros, nunca vuelve a bloquear la agenda.

**Alineación de acciones en Turnos, causa real encontrada**:
`<td className="turnos-actions-cell config-row-actions">` ponía
`display: flex` directo en el `<td>`, lo que anula `vertical-align: middle`
(el navegador deja de tratarlo como celda de tabla normal y lo ancla arriba
en filas de 2+ líneas). Fix: el flex pasa a un `<div>` interno, el `<td>`
vuelve a ser celda pura. Verificado con una fila real de 2 líneas:
diferencia de centrado 0px.

**Diagnóstico inline de verdad**: nuevo `DiagnosticoSelect.tsx`, réplica
exacta del combobox de Especialidad de Turnos (mismas clases CSS, sin CSS
nueva) — "+ Agregar diagnóstico" pasa a vivir *dentro* del panel
desplegable, se sacó el link suelto que había quedado debajo del selector
en la ronda anterior.

**Splash + carga en paralelo**: `App.tsx` montaba `Dashboard` recién cuando
el splash terminaba (`return` temprano antes de renderizarlo) — ningún
fetch arrancaba hasta que "Preparando Kineq" desaparecía del todo. Ahora,
con sesión resuelta, `Dashboard` se monta de una y el splash se renderiza
como overlay encima (mismo `position: fixed; z-index: 9999`, sin cambios de
diseño/duración) — los fetches corren mientras el splash sigue visible.
Nuevo `Skeleton.tsx` (Turnos/Pacientes/Estadísticas, primera carga
solamente) y `dataCache.ts` (placeholder al volver a una pantalla ya
visitada, siempre revalida, se limpia en logout para no filtrar datos entre
consultorios) — ver `docs/modules/dashboard.md` → "Carga inicial y splash".

### Tests

Backend: 4 tests nuevos. Suite completa: 173 (antes 169). Frontend: sigue
en 81 (mismo criterio de rondas anteriores). `tsc -b`/`npm run
build`/`lint` limpios en ambos paquetes.

### Verificación manual

Playwright contra los dev servers reales: timestamps de red confirmando
fetches de catálogos/turnos arrancando ~300ms después del login mientras el
splash (mínimo 1900ms) sigue visible; turno creado con especialidad que el
profesional no tenía asignada, sin error; fila de 2 líneas con acciones
medidas en 0px de diferencia de centrado; dropdown de Diagnóstico con
"+ Agregar diagnóstico" solo dentro del panel, alta inline preserva
contenido de la evolución y selecciona automáticamente.

---

## Sesión: Editar paciente desde Atención, cierre de "Editar turno", layout invertido, tab inicial de Ficha Inicial

Cuatro ajustes, solo frontend, sin migraciones. Detalle completo en
`docs/tasks.md` (misma sección/título) — acá el resumen.

**Bug real: "Editar turno" quedaba abierto sobre Atención.** Las acciones
rápidas "Iniciar atención"/"Continuar atención" de ese modal navegaban a
`activePage: 'atencion'` pero nunca lo cerraban — es un overlay hermano de
`activePage`, no condicionado por él. Fix de lifecycle real (no
`setTimeout`): ambas funciones llaman a `closeTurnoDetails()`, el mismo
helper que ya usaban la X/"Cancelar" del modal.

**"Editar paciente" ahora también en Atención**, mismo `PatientFormModal.tsx`
y mismos permisos que en el detalle normal — antes solo existía ahí.

**Layout invertido (contenido izquierda, Resumen clínico derecha)**: cambio
puramente CSS (`order` dentro de `.patient-detail-layout`), sin tocar el
JSX de `PatientDetailPage.tsx` ni `AttentionPage.tsx` — por eso queda
estable entre ambas pantallas y las cuatro tabs. En mobile (≤1170px,
breakpoint ya existente) el mismo `order` apila tabs primero, Resumen
después.

**Ficha Inicial realmente vacía abre en "Motivo"** en vez de "Resumen" —
antes era fijo. Se decide una sola vez por paciente (nunca en cada render,
para no interrumpir mientras el profesional navega manualmente).

### Tests

Sin cambios de backend (sigue en 173). Frontend sigue en 81. `tsc -b`/
`npm run build`/`lint` limpios.

### Verificación manual

Playwright: layout con contenido a la izquierda y Resumen a la derecha
confirmado en las 4 tabs; ficha vacía abre en Motivo (`aria-selected=true`),
navegar manualmente no vuelve sola; "Editar turno" → acción rápida
"Iniciar atención" → el modal y su backdrop desaparecen del todo, navega
correctamente a Atención, sin `overflow:hidden` residual nuevo; "Editar
paciente" visible en Atención y abre el mismo modal; "Volver" funciona.

---

## Sesión: bugfix — Evoluciones largas fallaban con 500 en producción

Causa: `Evolucion.contenido` seguía siendo `String` sin `@db.Text`
(`VARCHAR(191)` por default de Prisma en MySQL) — una nota clínica de más
de 191 caracteres hacía fallar el `INSERT` en la base, devuelto como
`POST /api/evoluciones → 500` genérico **sin loguear la excepción real**.
El propio comentario del código ya decía que "191 caracteres se queda
corto para una nota clínica" — ese fix se había aplicado a `contenidoHtml`
(agregado con el formato rico) pero nunca al campo original `contenido`.

**Fix**: `contenido String @db.Text`; migración
`20260817145447_evolucion_contenido_text`
(`ALTER TABLE Evolucion MODIFY contenido TEXT NOT NULL`, no destructiva).
Aplicada al dev DB a mano (`prisma db execute` + `migrate resolve
--applied`, mismo patrón de sesiones anteriores) — **no** aplicada a
Aiven/producción, ver comando abajo. `POST`/`PATCH /api/evoluciones` ahora
loguean la excepción real con `console.error()` y devuelven un mensaje en
español en vez del string técnico en inglés que el frontend mostraba tal
cual.

Sin cambios de frontend esta ronda — el mensaje amigable se corrigió del
lado del servidor únicamente.

### Tests

6 nuevos en `app.test.ts` (corto, largo ~8400 caracteres sin truncar, HTML
largo con formato, con/sin Diagnóstico, edición larga con lectura íntegra).
Suite completa: 179 (antes 173). Frontend sin cambios (81). `tsc`/
`npm run build` limpios en backend.

### Comando para producción (Aiven) — pendiente, correr manualmente

```bash
npx prisma migrate status
npx prisma migrate deploy
```

Con `DATABASE_URL` apuntando a Aiven. Nunca `db push` ni `migrate reset`.

---

## Sesión: Diagnóstico en Evoluciones dentro de Atención, sin depender del estado del turno

Se reportó "con el turno FINALIZADO desaparece Editar paciente y no hay
selector de Diagnóstico". Verificado en vivo antes de tocar nada: "Editar
paciente" **ya funcionaba** en las 4 fases del turno, sin condición sobre
`turno.estado` — no hizo falta cambiarlo. El gap real: `AttentionPage.tsx`
nunca había tenido el selector de Diagnóstico (crear ni editar evolución),
en ningún estado — `EvolutionTable.tsx` ya soportaba las props para esto,
`PatientDetailPage.tsx` las usaba, `AttentionPage.tsx` nunca las pasó.

**Fix**: mismo `DiagnosticoSelect` agregado a `AttentionPage.tsx` (alta y
edición de evolución), dependiendo solo de `turno.patientId`, nunca de
`turno.estado`. "Evolución post-sesión" con turno `FINALIZADO` ya
funcionaba a nivel backend — solo faltaba la UI.

Sin cambios de backend (179 tests, sin tocar). Frontend sigue en 81.

Verificado con Playwright: Editar paciente + selector de Diagnóstico
visibles en ASIGNADO/ATENDIENDO/FINALIZADO; diagnóstico creado inline
durante ATENDIENDO se guarda con la evolución y sigue disponible después de
finalizar (confirma que es por paciente); evolución post-sesión se guarda
sin reabrir ni modificar el estado del turno.

---

## Sesión: Unificar Paciente/Atención, Nombre completo, imágenes en Evoluciones

Ronda de tres partes, pedida como un solo prompt grande.

**1) Pantalla única de Paciente/Atención**: `AttentionPage.tsx` eliminado
por completo. `PatientDetailPage.tsx` es ahora el único componente — recibe
`activeTurno?`/`onUpdateEstado?` opcionales; con turno activo se agrega
(nunca se reemplaza JSX de la pantalla base) una barra de sesión: pill de
estado, timer si `Atendiendo`, "Finalizar atención", vínculo evolución↔turno.
Sin `activeTurno`, comportamiento idéntico a antes. Por construcción, tabs
(Ficha inicial→Evoluciones→Turnos→Estudios), edad, "Editar paciente",
Diagnóstico y layout de Resumen clínico quedan garantizados idénticos en
cualquier contexto — no hay dos implementaciones que puedan divergir.

**2) Nombre completo**: `PatientFormModal.tsx` y el alta rápida desde Turno
piden un único campo "Nombre completo". Decisión de schema: se mantuvo
`Paciente.nombre`/`apellido` sin cambios — el nombre completo se guarda
entero en `nombre`, `apellido` queda `''`. Sin parseo ingenuo (nunca se
intenta separar "primera palabra = nombre" — pierde información en nombres
reales de varias palabras). Un solo helper (`utils/patient.ts`,
`patientFullName()`) arma el nombre para mostrar en toda la app, funciona
igual para pacientes viejos y nuevos; editar un paciente viejo lo migra a
"todo en `nombre`" al guardar, sin backfill masivo. Backend: `POST`/`PATCH
/api/pacientes` ahora solo exigen `nombre`.

**3) Imágenes en Evoluciones**: hasta 5 imágenes por evolución (JPG/PNG/WEBP,
≤10MB c/u) vía **Vercel Blob** (`@vercel/blob`, nunca binarios en MySQL).
Modelo nuevo `EvolucionImagen` (solo la referencia). Endpoint nuevo
(`POST`/`DELETE /api/evoluciones/:evolucionId/imagenes[/:imagenId]`,
`multer` memoryStorage). Como la subida necesita una evolución ya creada, el
alta de una evolución nueva con imágenes primero crea la evolución y recién
después sube lo seleccionado (hasta entonces solo vive en memoria del
navegador — "sacar antes de guardar" es sacarlo de ese array local). UI
compartida `EvolucionImages.tsx` (miniaturas + lightbox), reutilizada en
alta/edición/vista histórica. No existía ninguna infraestructura real de
subida de archivos en el proyecto hasta ahora.

**Producción**: migración nueva y puramente aditiva
(`20260817154449_evolucion_imagenes`), aplicada al dev DB a mano, **no**
aplicada a Aiven — correr manualmente `npx prisma migrate status` y luego
`npx prisma migrate deploy`. Además hace falta configurar
`BLOB_READ_WRITE_TOKEN` (Vercel Blob) en el proyecto de Vercel y, para
desarrollo local, en `backend/.env` — sin ese token la subida de imágenes
falla con un mensaje amigable pero el resto de la app sigue funcionando.

Backend 179→188 tests (+9). Frontend 85→90 (+5). `tsc -b`/`build`/`lint`
limpios en ambos paquetes.

Verificado con Playwright (consultorio nuevo, paciente, profesional
vinculado): form "Nuevo paciente" con "Nombre completo" y sin "Apellido";
nombre de 4 palabras aparece íntegro en listado y header; orden de tabs
correcto; "Editar paciente" visible; botón "+ Imagen" visible en "Nueva
evolución"; imagen seleccionada queda en staging con miniatura antes de
guardar; evolución con imagen adjunta se guarda correctamente (sin token de
Blob local, la subida en sí no se pudo probar de punta a punta — esperado,
no es un bug).

---

## Sesión: Alertas icon-only, Diagnóstico consistente, unificar uploads con Vercel Blob

Ronda de cinco partes.

**1) Alertas icon-only**: `AlertToggleButton.tsx` (un solo componente,
ya reusado en todos los campos) pasó de ícono+texto a solo ícono — círculo
28px, ícono 16px, texto movido a `title`/`aria-label`. Sin cambios de lógica.

**2) Diagnóstico consistente**: el "selector sin estilo" reportado no era
un componente nuevo — el dropdown custom (`DiagnosticoSelect.tsx`) ya
existía y ya se usaba en el alta de evolución; solo la **edición**
(`EvolutionTable.tsx`) tenía un `<select>` nativo aparte, nunca actualizado.
Quedó reemplazado por el mismo componente.

**3) Diagnóstico + Archivos en una fila**: `EvolucionImages.tsx`
rediseñado — el cuadrado suelto "+ Imagen" pasó a ser un botón real "Subir
imágenes" con label "Archivos" a juego con "Diagnóstico"; ambos van en
`.evolution-form-fields-row` (flex con wrap), en alta y edición.

**4) Uploads unificados con Vercel Blob + privacidad corregida**: se
descubrió que `@vercel/blob@2.8.0` sí soporta `access: 'private'` +
`get()` autenticado — la ronda anterior había asumido (mal) que Blob solo
tenía modo público. Corregido: todo pasó a privado, con un endpoint
`.../contenido` por recurso que revalida permisos y sirve el contenido por
streaming — el frontend nunca ve una URL de Blob (`AuthorizedImg.tsx`,
`openAuthorizedFile()`). Infra compartida nueva: `blobStorage.ts` +
`uploadMiddleware.ts`, usada por las 4 superficies:
- Evoluciones (ya existía, ahora privado; `EvolucionImagen.url` se eliminó
  de la base).
- Estudios: `FichaEstudioComplementario` no tenía columnas de archivo — se
  agregaron (un archivo por estudio, PDF/JPG/PNG/WEBP hasta 15MB), subido
  desde la fila del estudio (necesita el estudio ya guardado).
- Foto de Usuario: única ruta de autoedición que existe para `Usuario`,
  siempre "la propia" (`/api/usuarios/me/foto`, nunca acepta un id).
- Foto de Paciente: mismo permiso que el resto de datos administrativos.

**5) Limpieza de placeholders**: "estará disponible próximamente" (foto de
Usuario/Paciente) y "Carga de archivos próximamente" (Estudios) ya no
existen — reemplazados por la funcionalidad real. Nada más se tocó.

**Producción**: migración nueva `20260817160512_archivos_estudio_foto_usuario_paciente`
— agrega columnas en Estudio/Usuario/Paciente y **elimina**
`EvolucionImagen.url` (verificado 0 filas en dev antes de aplicar — nunca
hubo `BLOB_READ_WRITE_TOKEN` configurado en ningún ambiente, así que ninguna
subida pudo haber tenido éxito). Aplicada al dev DB a mano, **no** aplicada
a Aiven — correr `npx prisma migrate status` y `npx prisma migrate deploy`.
`BLOB_READ_WRITE_TOKEN` sigue sin configurar en ningún ambiente, este dev
local incluido.

Backend 188→201 tests (+13, incluyendo un fake `get()` de Blob respaldado
por un `Map` en memoria para verificar contenido de punta a punta sin red
real). Frontend sigue en 90. `tsc -b`/`build`/`lint` limpios en ambos
paquetes.

Verificado con Playwright (dos sesiones): popovers de foto sin
"próximamente" y con botón real; tab Estudios sin "próximamente"; alerta
icon-only con `aria-label`; fila Diagnóstico+Archivos en desktop; Diagnóstico
abre el dropdown custom tanto en alta como en **edición** (ya no el
`<select>` nativo); sin scroll horizontal en 390px. La subida real a Blob no
se pudo probar de punta a punta en el navegador (sin token local) — esperado,
sí verificado de punta a punta en los tests de backend con el mock.

---

## Sesión: Sesiones por Diagnóstico, dropdowns, Home, timezone, título, Blob

Ronda de nueve partes.

**1) "Sesión X de Y"**: `GrupoEvolucion.cantidadSesionesPlanificadas` +
`Turno.grupoId` (nuevos, ambos opcionales/aditivos). Con un Diagnóstico con
sesiones planificadas elegido en el turno, "Nro. de sesión" se autocompleta
(`GET /api/grupos-evolucion/:id/proxima-sesion`) con `count(Turno
FINALIZADO mismo paciente+diagnóstico) + 1` — nunca cuenta
`CANCELADO`/`AUSENTE`, nunca cuenta Evoluciones. Sigue siendo editable a
mano. Solo visible para roles clínicos, no se amplió quién ve Diagnósticos.

**2) "Ver Historia Clínica" en Home**: nuevo ítem siempre presente al final
del menú contextual del turno — exclusivo de Inicio, navega al paciente.

**3-4) Alta rápida de Paciente/Profesional fuera del dropdown**: el
mini-form vivía DENTRO del panel del dropdown — pasó a una sección propia
del formulario de turno. Profesional es nuevo (no existía antes): Nombre
completo, Título, Matrícula, Usuario vinculado opcional.

**5) Dropdowns nunca esconden lo elegido**: bug real — reabrir con algo
seleccionado precargaba el buscador con ese nombre exacto, y el filtro por
texto dejaba ver solo esa opción. Fix: buscador vacío al abrir, elegido
marcado con `✓`. De paso, el layout del formulario de Turno dejó de
depender de `nth-child` (se rompía con las nuevas secciones condicionales)
y pasó a clases explícitas.

**6) Profesional sin reload**: Configuración → Usuarios/Profesionales no
disparaban ningún refresh de los selectores de Turno al crear/editar/
eliminar — agregado `onProfesionalesChanged` → `setReloadKey`.

**7) Timezone del mini calendario**: "hoy" usaba getters locales del
navegador, no la zona del consultorio — de noche podía resaltar el día
siguiente. Nuevo `todayInTimeZone()`.

**8) Título de pestaña**: `frontend/index.html` decía "frontend" (default
de Vite nunca tocado) — ahora "Kineq".

**9) Vercel Blob**: infraestructura ya completa (ronda anterior). Se
verificó que sigue faltando `BLOB_READ_WRITE_TOKEN` real — los dos valores
recibidos (Webhook Public Key, Store ID) **no son un write token** y no se
usaron como reemplazo (confirmado contra los tipos reales del SDK, no
asumido). Sin cambios de código en `blobStorage.ts`.

**Producción**: migración nueva y aditiva,
`20260817163218_turno_grupo_y_sesiones_planificadas` — no aplicada a
Aiven, correr `npx prisma migrate status` y `npx prisma migrate deploy`.
Falta configurar `BLOB_READ_WRITE_TOKEN` en el proyecto `kineq-api` de
Vercel.

Backend 201→210 tests (+9). Frontend 90→93 (+3, timezone con reloj
simulado). `tsc -b`/`build`/`lint` limpios en ambos paquetes.

Verificado con Playwright (varias sesiones): título "Kineq"; mini
calendario resalta un único día; placeholder de Título actualizado; alta
rápida de Paciente/Profesional con campos fuera del dropdown; paciente
recién creado sigue apareciendo (con check) al reabrir; Diagnóstico visible
para rol clínico; "Ver Historia Clínica" navega al paciente correcto.

---

## Sesión: Evoluciones/Ficha Inicial/Estudios/Turnos del paciente, Nombre completo en Profesional/Usuario

Ronda de seis partes más una regla transversal. Una migración nueva,
aditiva: `20260817170811_turno_eliminado_at`.

**1) Diagnóstico/Archivos arriba del editor + chevron transversal**: en
alta y edición de Evolución, la fila Diagnóstico+Archivos pasó a ir antes
del editor (no después) — resuelve por construcción que "Subir imágenes"
quedara pegado a "Cancelar/Guardar cambios". Chevron (`▾`) agregado a los
cuatro combobox custom (Paciente/Profesional/Especialidad/Diagnóstico) con
una sola regla CSS. La vista de solo lectura de una evolución
(`EvolucionContent.tsx`) ahora también muestra Diagnóstico y Archivos.

**2) "Motivo" se fusionó con "Antecedentes"**: dejó de ser subpestaña
propia de Ficha Inicial — sus 6 campos (mismas columnas, sin migración) se
movieron al principio de Antecedentes, que pasa a ser la primera tab de
una ficha vacía. El contador "N de M secciones revisadas" dejó de
hardcodear `5`, ahora deriva de `REVISABLE_SECCIONES` (4). Backend
(`recomputeSeccionesEstado`) sumó la condición de Motivo a la de
Antecedentes con `OR`, dejó de escribir filas `MOTIVO` nuevas (las viejas
quedan de historial). Verificado que el header del paciente
(sesiones/última atención/próximo turno) sigue derivando de `Turno`, no de
este cálculo.

**3) Antecedentes: header de categoría reemplaza a "Ver todos"**: se sacó
el botón separado — el propio botón de cada categoría abre el mismo
`CatalogoCompletoDrawer` al hacer click.

**4) Turnos del paciente — click-to-edit y sin scroll horizontal**: cada
fila de `PatientAppointmentsTable.tsx` abre el mismo modal "Editar turno"
que Inicio/Turnos. Tabla bajó a 5 columnas, `table-layout: fixed`,
truncado+tooltip.

**5) Estudios — "upload diferido"**: se sacó "Guardá el estudio
primero...". El alta ahora tiene su propio selector de archivo; al
guardar, primero se crea el estudio y recién con el `id` real se sube el
archivo — si el upload falla, el estudio queda igual guardado, con error
explicando que se puede reintentar desde la lista.

**6) Turno: eliminación real (baja lógica), en cualquier estado**: nuevo
`Turno.eliminadoAt` + `DELETE /api/turnos/:turnoId` — nunca físico (podía
corromper en silencio estadísticas de meses ya cerrados). El botón
"Eliminar turno" del modal de edición **antes en realidad cancelaba**
(`cancelTurno`) — quedó rewireado al endpoint real. El menú `⋮` de
Inicio/Turnos/modal ahora incluye "Eliminar turno" sin importar el estado
(antes, para `FINALIZADO`/`AUSENTE`/`CANCELADO`, la lista de acciones
salía vacía y el botón `⋮` de `TurnosPage` directamente no se renderizaba).
Mismo filtro por rol que las demás acciones administrativas.

**Regla transversal — Nombre completo, extendida a Profesional y
Usuario**: `ProfesionalFormModal.tsx`, `UsuarioFormModal.tsx` y
`RegisterPage.tsx` (alta pública del primer administrador) dejaron de
pedir Nombre/Apellido por separado — mismo criterio que Paciente. Sin
cambio de schema (`apellido: ''`, sin parseo). `POST /auth/register` dejó
de exigir `apellido`. Nuevos helpers `professionalFullName()`/
`userFullName()` reemplazan concatenaciones sueltas en varios
listados/dropdowns. **Regla de producto permanente**: cualquier
alta/edición nueva que pida el nombre de una persona usa un único campo
"Nombre completo" por default, salvo necesidad explícita en contrario.

**Producción**: migración `20260817170811_turno_eliminado_at`, aditiva,
no aplicada a Aiven — correr `npx prisma migrate status` y
`npx prisma migrate deploy`.

Backend 210→215 tests (+5). Frontend 93→94 (+1). `tsc -b` limpio en
ambos paquetes en cada tanda de cambios; no se corrió `npm run lint` ni
`npm run build` de punta a punta en esta ronda.

**Sin verificación con navegador real en esta ronda** (a diferencia de
rondas anteriores) — no se instaló Playwright ni se probaron los 6
breakpoints pedidos (1920×1080 a 390×844) ni el click-through completo de
ninguno de los seis puntos de arriba. Esto queda como el gap más grande
de la ronda — ver "Known gaps" en `docs/tasks.md`.

---

## Sesión: scroll del editor, menú de Home, sesión de consulta, mini calendario, diagnóstico de uploads, layout del Paciente

Ronda de doce partes sobre la ronda anterior. Una migración nueva y aditiva:
`20260821100057_turno_es_sesion_consulta`.

**1) Scroll del editor de Evolución (bug real)**: `RichTextEditor.tsx`
reasignaba `el.innerHTML` en cada tecla cuando DOMPurify normalizaba algo
(frecuente) — eso le hace perder el cursor al navegador y salta el scroll.
Ya no reescribe el DOM mientras se tipea; pegar contenido externo ahora
siempre entra como texto plano.

**2) Menú de Home**: orden fijo Editar Turno → acciones de estado → Ver
Historia Clínica → Eliminar Turno, sin importar el estado. Se preguntó al
usuario antes de tocar esto, porque la primera lectura del pedido hubiera
significado sacar las acciones rápidas de estado del menú — la respuesta
fue mantenerlas y solo agregar "Editar Turno" fijo al principio.

**3) "Última atención"**: ya calculaba bien (solo `FINALIZADO`) — verificado,
no era un bug. Extraído a función pura testeada.

**4) Catálogo de Antecedentes**: nueva fila "+ Agregar antecedente" al
final del catálogo completo, mismo endpoint que ya usaba el buscador rápido.

**5) Numeración automática de sesiones (bug real)**: el backend siempre
calculó bien el número automático; el frontend solo lo pedía si el
diagnóstico tenía `cantidadSesionesPlanificadas` — para cualquier otro, el
default `1` se mandaba como valor explícito y ganaba para siempre.
Corregido: el auto-fetch dispara para cualquier diagnóstico. Nuevo
`Turno.esSesionConsulta` + checkbox "Sesión de consulta": nunca tiene
`numeroSesion`, no cuenta para las demás sesiones del mismo diagnóstico.

**6) Mini calendario de Home (bug real, no un parche superficial)**: el
"hoy" resaltado ya se calculaba en la zona del consultorio, pero la grilla
de días se armaba con `new Date()` de hora del navegador — dos marcos
horarios distintos en la misma comparación. Nuevo `todayDateInTimeZone()`
ancla ambos lados a la misma zona.

**7) Upload de archivos — diagnóstico completo**: auditoría de punta a
punta, sin bugs de código encontrados en las 4 superficies. Confirmado (con
una reproducción real del error) que `BLOB_READ_WRITE_TOKEN` sigue sin
configurar en ningún ambiente. **Hallazgo nuevo**: sin `vercel.json`, el
deploy corre con el límite de ~4.5MB de body de Vercel Serverless
Functions — bastante menor que los límites propios de la app (hasta 50MB
por request de Evolución, 15MB Estudio, 5MB foto). No corregido a
propósito: la solución real es upload directo cliente→Blob
(`@vercel/blob/client`), un cambio de arquitectura que no se implementó a
ciegas sin poder probarlo contra Vercel real. Detalle completo en
`docs/architecture.md`.

**8) Cualquier turno editable sin importar el estado**: ya era así —
verificado y agregado un test explícito.

**9) Reorganización de la pantalla del Paciente**: se sacó la card lateral
de "Resumen clínico" — la card principal ocupa todo el ancho, y ese mismo
panel pasó a ser la primera tab (Resumen clínico → Ficha inicial →
Evoluciones → Turnos → Estudios). Ficha Inicial perdió su propia subpestaña
"Resumen" (quedaba duplicada) — ahora siempre abre en "Antecedentes".

**10) Dropdown de Diagnóstico**: ya tenía la implementación custom completa
de una ronda anterior — verificado, sin cambios nuevos necesarios.

**11) Click en Evolución = editar**: mismo handler que el lápiz si el
usuario puede editar esa evolución.

**12) Alta de Evolución colapsada**: arranca oculta detrás de "+ Cargar
evolución"; guardar/cancelar la vuelve a ocultar y limpia todo el estado.

**Producción**: dos migraciones aditivas pendientes de Aiven —
`20260817170811_turno_eliminado_at` (ronda anterior) y
`20260821100057_turno_es_sesion_consulta` (esta ronda).

Backend 215→220 tests (+5). Frontend 94→99 (+5). `tsc -b`/`build`/`lint`
limpios en ambos paquetes — único error de lint, el mismo preexistente de
siempre (`AuthContext.tsx`).

**Sin verificación con navegador real, otra vez** — mismo gap que la ronda
anterior. Ver "Known gaps" en `docs/tasks.md` para el detalle completo,
incluido el hallazgo del límite de body de Vercel.

---

## Sesión: Resumen clínico en dos columnas, Motivo eliminado, upload directo cliente→Blob

Tres pedidos puntuales. Sin migraciones nuevas.

**Resumen clínico en dos columnas**: `.clinical-summary` pasó a grid de 2
columnas; alertas/Antecedentes/el link de ficha ocupan el ancho completo,
el resto se acomoda de a dos. Colapsa a una columna en mobile.

**"Motivo y contexto" eliminado de la UI**: se sacó la sección completa y
sus 6 campos de la tab Antecedentes — las columnas de Prisma no se
tocaron. Se sacaron también de `FICHA_FORM_FIELDS` para que "Ficha
completa" siga siendo alcanzable (si no, ningún paciente nuevo podría
llegar nunca a ese estado).

**Upload directo cliente→Blob**: implementado el hallazgo de la ronda
anterior (límite de ~4.5MB de las funciones Serverless de Vercel). Las 4
superficies de archivos pasaron de subir por el backend (`multer`/buffer)
a un flujo de 3 pasos: pedir token acotado → el navegador sube directo a
Blob → confirmar para guardar la referencia. `multer` se sacó del todo
(sin uso). **Antes de implementar, se consultó con el usuario un hallazgo
de seguridad sin verificar**: el tipo del SDK para emitir el token de
cliente no tiene ningún campo `access` — `private` queda hardcodeado solo
del lado del código del navegador, sin forma de confirmar desde acá que
el servidor también lo fuerza (no hay token real para probarlo). El
usuario decidió avanzar igual, entendiendo que hay que verificarlo apenas
exista un token real — instrucciones concretas en `docs/architecture.md`.

Backend sigue en 220 tests (12 tests de upload reescritos al flujo nuevo,
mismos casos cubiertos). Frontend sigue en 98 (los componentes que llaman
a `api.uploadXxx()` no cambiaron — misma firma de función). `tsc -b`/
`build`/`lint` limpios en ambos paquetes.

## Sesión: rediseño 70/30 del Paciente, permisos, Plantillas de Evolución

Tres rondas seguidas en la misma sesión (mismo hilo de trabajo, ver detalle
completo de cada una en `docs/tasks.md`). Una migración nueva.

**Ronda 1 — "UX compacta, Evoluciones, permisos y rediseño de Paciente
(70/30)"**: tooltip del sidebar tapado por un menú contextual (era
z-index, no overflow — subido a 10010). Profesional compacto (`Lic.
Nombre`) en las 3 tablas relevantes, nuevo helper `professionalNameCompact()`.
"Sin obra social" → "Particular" (copy puro). Fecha en mobile: el
`<input type=date>` invisible pasa a cubrir todo el campo en touch en vez
de depender de `showPicker()` por JS. Evolución: click en fila vuelve a
ser solo-lectura (se había invertido a editar-directo en una ronda
anterior), lápiz es el único acceso a edición; nuevo popover de hover
sobre Resumen con el contenido completo. Autor de Evolución inmutable y
permisos ADMIN sobre Paciente/Turno: ya estaban bien implementados, se
agregaron tests de regresión explícitos. **Bug real encontrado de paso**:
`POST /api/profesionales` pedía `apellido` no vacío, pero el form de
"Nombre completo" (de una ronda previa) siempre manda `apellido: ''` —
crear un Profesional por UI estaba roto de raíz. Arreglado. Menú
contextual de Home: `Ver Historia Clínica` pasa a ir primero. Pantalla de
Paciente: layout `.patient-detail-layout` (grid 7fr/3fr) — tabs clínicas a
la izquierda, columna angosta a la derecha con `PatientProfileHeader` +
`ClinicalSummaryPanel` apilados. `activeTurno` ya no agrega ninguna card
visual (se sacó la vieja franja de estado/duración), solo un botón
"Finalizar atención" en la topbar. Resumen clínico dejó de ser una tab —
ahora es solo alertas clínicas (se sacaron Estado de ficha/Última
evolución/Próximo turno y el bloque de Antecedentes agrupados), con
"Ficha inicial pendiente" como una alerta más.

**Ronda 2 — "Ajustes finos sobre la nueva pestaña de Paciente"**: se sacó
todo el "Origen: ficha inicial..." de las cards de alerta; antecedentes
pasan a titularse "Antecedente personal/familiar/quirúrgico · X". Botón de
editar de la topbar y texto "Volver a Pacientes" más chicos. Badge
"Activo" oculto en el caso normal (solo se muestra si no está activo).
Badge/contador de alertas de la card superior eliminado sin reemplazo —
quedó redundante con la card de abajo; `PatientAlertsBadge.tsx` y
`ClinicalAlertsDetail.tsx` se borraron por quedar sin ningún uso. Más
espacio entre Fecha/Profesional en la tabla de Turnos del paciente.
"Nro. de Sesión" → "Sesión", columna angosta (`width:1%` + nowrap).

**Ronda 3 — "Plantillas de Evolución, tabs y ajustes de Ficha Inicial"**:
**bug real corregido** — la alerta "Ficha inicial pendiente" solo miraba
los campos escalares planos, nunca las listas estructuradas (antecedentes/
alergias/medicaciones/estudios) — con datos clínicos ya cargados, la
alerta seguía mostrándose igual. Nuevo helper `fichaHasAnyClinicalData()`.
Orden de tabs: Evoluciones → Ficha inicial → Estudios → Turnos (Evoluciones
ahora la tab default). Leyenda de Antecedentes eliminada. "Nueva
evolución" reordenada (editor arriba, Diagnóstico/Archivos debajo) dentro
de una card sutil (antes solo un borde superior). Diagnóstico default =
el de la evolución más reciente del paciente que tenga uno (sin request
nuevo, ya viene cargado). Chevron "suelto" del combobox custom
(Paciente/Profesional/Especialidad/Diagnóstico) arreglado de raíz: el
borde vivía en el `<input>` interno, no en el contenedor — se movió al
contenedor para que quede una sola caja. **Plantillas de Evolución (V1)**
nueva: modelo `PlantillaEvolucion` (consultorio-scoped, nunca global ni de
un Profesional en particular), CRUD completo, botón "Plantillas" en la
toolbar del editor, listar/aplicar/crear/editar/eliminar vía modales
propios — aplicar sobre contenido ya escrito pide confirmación custom
Kineq, nunca pisa en silencio.

Migración nueva: `20260822195351_plantilla_evolucion` (generada con
`prisma migrate diff`, nunca a mano — ver nota de case-sensitivity de
tablas en Aiven en `docs/database.md`). No aplicada a producción.

Tests: backend 215→236 (+21 entre las tres rondas). Frontend 94→105
(+11). `tsc -b`/`build`/`lint` limpios en ambos paquetes en todo momento.
**Verificado en vivo con Playwright** (no solo tsc/tests) en las tres
rondas — consultorios/pacientes/profesionales/turnos nuevos, registrados
vía el flujo público de alta, contra el dev server real.

## Sesión: Vercel Blob reescrito a OIDC (uploads seguían fallando en prod)

El store `kineq-files` (Private) ya estaba conectado a `kineq-api`, pero
las 4 superficies de archivos seguían fallando. Causa real: la
implementación vieja (`generateClientTokenFromReadWriteToken`) nunca
pasaba `storeId` a ninguna llamada del SDK — dependía por completo del
fallback a `BLOB_READ_WRITE_TOKEN`, que **nunca estuvo configurado en
ningún ambiente** (ya lo decía `docs/architecture.md` de una ronda
anterior). Conectar el store agrega `BLOB_READ_WRITE_TOKEN_STORE_ID`
automáticamente, pero esa variable por sí sola no autentica nada sin
pasarla explícitamente al SDK.

Reescrito `blobStorage.ts` para usar OIDC: `getBlobStoreId()` centraliza
`BLOB_READ_WRITE_TOKEN_STORE_ID`, pasado a cada llamada (`del`/`get`/
`issueSignedToken`) — con eso, `VERCEL_OIDC_TOKEN` (que Vercel inyecta
solo en cada invocación dentro de la plataforma) alcanza para autenticar
todo, sin ningún token estático. El client-token de subida directa se
reemplazó por `issueSignedToken()` + `presignUrl()` — el navegador ahora
sube con un `fetch` PUT crudo a una URL firmada, sin ningún paquete de
Vercel Blob en el frontend (`@vercel/blob` se sacó del frontend, ~100KB
menos de bundle). De paso, esto resuelve una nota de seguridad pendiente
de rondas anteriores: `access: 'private'` ahora es un parámetro explícito
de `presignUrl()`, ya no una expectativa sin confirmar. `uploadToBlob()`
(server-side directo, sin ningún uso real) se eliminó.

Tests: backend se mantiene en 236 (mismos endpoints ya cubiertos, solo se
actualizó el mock de `@vercel/blob` en `app.test.ts`). `tsc -b`/`build`/
`lint` limpios en ambos paquetes. **No verificado contra Vercel real**
(fuera del alcance de este entorno) — pendiente probar las 4 superficies
en el deployment real tras el redeploy; no hace falta ninguna variable de
entorno nueva, `BLOB_READ_WRITE_TOKEN_STORE_ID` ya está desde que se
conectó el store.

## Sesión: popover "Foto de perfil"/"Foto del paciente" recortado en el sidebar

Bug real reportado por el usuario con captura: al abrir el popover "Foto de
perfil" desde el avatar del sidebar colapsado, los botones ("Subir foto"/
"Cerrar") aparecían cortados/vacíos y el propio sidebar mostraba scroll
horizontal. Mismo mecanismo ya diagnosticado esta sesión para
`.sidebar-tooltip`: `.avatar-edit-popover` era `position: absolute`
relativo a `.avatar-wrapper`, que vive dentro de `.sidebar`
(`overflow-y: auto`, que por la interacción overflow-x/overflow-y del spec
recorta también el eje horizontal aunque nunca se declaró overflow-x
explícito) — un popover de 220px de ancho posicionado `left:0` sobre un
sidebar colapsado de 86px se salía muy por fuera de esos límites y quedaba
recortado.

Fix real, no un ancho reducido ni overflow-visible: `.avatar-edit-popover`
pasó a `position: fixed` (`z-index` de 20 a 9999), con `top`/`left`
calculados en JS vía `getBoundingClientRect()` del wrapper del avatar al
abrir el popover — mismo mecanismo que `.sidebar-tooltip`, ya establecido
en esta sesión para exactamente esta clase de problema. Aplicado en los dos
lugares que comparten esta clase CSS: `App.tsx` (foto de perfil del usuario
logueado, dentro del sidebar — el caso que reportó el bug) y
`PatientProfileHeader.tsx` (foto del paciente, fuera del sidebar — no tenía
el bug pero comparte la clase, así que necesitaba el mismo mecanismo para
no romperse cuando la CSS estática se sacó).

Tests: sin cambios de comportamiento testeable por unit tests (es
posicionamiento visual) — `tsc -b`/`build`/`lint` limpios en ambos
paquetes, sin cambios de conteo de tests. **Verificado en vivo con
Playwright**: el popover del sidebar ya no genera scroll horizontal en
`.sidebar` (`scrollWidth === clientWidth`, confirmado por script) y se
renderiza completo con sus dos botones visibles; el popover de foto de
paciente también verificado, sin regresión.

---

## Sesión: Turnos recurrentes (series) + alta rápida compacta desde Home

Ronda grande de un solo pedido. Detalle técnico completo en "Turnos
recurrentes (series)" dentro de `docs/modules/appointments.md` — acá el
resumen ejecutivo. Migración nueva, aditiva:
`20260904120000_turno_serie_recurrente` (tabla `SerieTurno` +
`Turno.serieId`/`Turno.ordenEnSerie` nullable). Igual que la sesión de
"pulido de UI" anterior, `prisma migrate dev` detectó el mismo drift de
checksum preexistente en el historial de migraciones de este entorno — se
generó el SQL con `prisma migrate diff` (contra la DB viva, no contra
shadow db) y se aplicó a mano (`prisma db execute` + `migrate resolve
--applied`), corrigiendo de paso una inconsistencia de casing
`turno`/`Turno` en el script generado (ver nota de casing de
`PlantillaEvolucion` en `docs/database.md`). **No aplicada a producción
(Aiven) todavía.**

### Backend

Tres endpoints nuevos, co-ubicados en `app.ts` junto al resto de rutas de
Turno (no se separaron a un módulo propio tipo `estadisticasRoutes.ts`
porque dependen de varios helpers privados ya scopeados ahí —
`overlapExists`, `sesionAutomaticaParaGrupo`,
`especialidadesInvalidasParaConsultorio` — exportarlos/duplicarlos hubiera
sido más costoso que el beneficio, y `app.ts` ya mezcla todo el CRUD de
Turno en un solo lugar):

- `POST /api/turnos/serie`: crea la serie + N turnos en una transacción
  (`prisma.$transaction`, callback interactivo, mismo estilo que ya usaba el
  alta de Profesional+Usuario). El frontend manda `fechasInicio` ya
  calculadas (mismo criterio de siempre: la conversión de zona horaria es
  responsabilidad del frontend, nunca del backend). Superposición nunca
  bloquea — si hay conflictos y no se manda `confirmarSuperposicion: true`,
  responde `409` con la lista antes de crear nada.
- `PATCH /api/turnos/:id/serie` / `DELETE /api/turnos/:id/serie`: "este
  turno y los siguientes". Parten la serie explícitamente en dos si quedan
  turnos antes del corte (nueva `SerieTurno`, la original ajusta su
  `cantidadSesiones`) — nunca cambian el significado retroactivo de una
  serie ya existente. `numeroSesion` nunca se toca en estas dos rutas.
- `GET /api/turnos/:id/serie`: turno-ancla + sus siguientes con `inicio`
  real de cada uno — lo usa el frontend para armar el payload de arriba, ya
  que el calendario diario de Home solo tiene cargado el día visible, no
  toda la serie.

16 tests nuevos en `app.test.ts` (describe `'series de turnos
(recurrencia)'`): creación semanal/quincenal, cantidad de ocurrencias fuera
de rango, aislamiento cross-consultorio, numeración consecutiva (inicial
manual y automática), superposición con confirmación, edición/eliminación
"este turno"/"este turno y los siguientes" (incluida la partición de serie),
permisos (profesional propio/ajeno), y que eliminar no renumera lo que
sobrevive. Suite completa: 252 tests (antes 236).

### Frontend

`TurnoFormFields` (`FormFields.tsx`) ganó un modo `compact` (+
`allowRecurrence`) en vez de un formulario paralelo — comparte estado,
dropdowns, validaciones y guardado con el formulario completo. En compacto:
Fecha+Hora inicio+Hora fin en una fila (duración se deriva, sigue siendo la
única fuente persistida), selector Repetición (`No se repite`/`Cada
semana`/`Cada 2 semanas` — ver limitación de días múltiples en
appointments.md) con `Cantidad de sesiones` condicional, Monto/Estado/
Duración(min) ocultos. "Nuevo turno"/click en slot vacío en `App.tsx` ahora
abre esta card compacta por default (`modal-card--compact`, `newTurnoForm`
sin resetear); "Más opciones" (`newTurnoExpanded`) revela el mismo
formulario completo de siempre.

Nuevo diálogo custom `serieScopeDialog` (mismo `.confirm-dialog` visual que
`confirmDialog`, pero de 2 vías con radios "Este turno"/"Este turno y los
siguientes") — se dispara al guardar una edición (no al abrir el formulario)
o al tocar "Eliminar turno", solo si el turno tiene `serieId`. Indicador de
recurrencia: ícono chico junto al nombre en la card del calendario (tooltip
"Sesión X de Y") y línea "Turno recurrente — Sesión X de Y" en "Datos del
turno" — `X`/`Y` vienen de `ordenEnSerie`/`serie.cantidadSesiones`, nunca del
`numeroSesion` clínico (pueden divergir).

Nueva utilidad pura y testeada `frontend/src/utils/recurrence.ts`
(`generateRecurrenceDates`/`buildSerieFechasInicio`/`weekdayLabel`) — la
aritmética de fechas es pura (por componentes de calendario, nunca sumando
milisegundos fijos), la conversión a UTC por ocurrencia reusa
`zonedTimeToUtcIso` existente para resolver DST correctamente por instante.
7 tests nuevos (`recurrence.test.ts`). Suite completa: 112 tests (antes
105).

### Qué no se implementó (a propósito)

Ver "Qué no se implementó" en `docs/modules/appointments.md`: múltiples días
por semana en la recurrencia, reasignar paciente en "este turno y los
siguientes", cambiar el patrón/cantidad restante desde una edición en
bloque, y migrar toda la edición de turnos (no solo la creación) al patrón
de card compacta — se mantuvo el editor completo existente detrás del
diálogo de alcance de serie.

### Verificación manual

`tsc -b`/`vitest run`/`npm run build` limpios en los dos paquetes (el único
lint error preexistente sigue siendo el mismo de `AuthContext.tsx`, no
tocado). Con Playwright (instalado en el scratchpad de la sesión, no como
dependencia del proyecto): registro de consultorio nuevo → alta rápida de
paciente/profesional/especialidad desde la propia card compacta → serie
semanal de 3 turnos creada con `numeroSesion` consecutivo (1,2,3) y mismo
`serieId`, verificado contra la API real; editar "este turno y los
siguientes" desde la 1ra ocurrencia (diálogo apareció al guardar, no al
abrir) cambió la hora de las 3; eliminar "este turno y los siguientes" desde
la 1ra (diálogo apareció al tocar "Eliminar turno") eliminó las 3; card
compacta también verificada en modo oscuro (todo el CSS nuevo usa
exclusivamente los tokens `var(--color-*)` ya existentes, sin ningún color
hardcodeado). Capturas guardadas en el scratchpad de la sesión.

---

## Sesión: corrección de UX del quick-create recurrente + recurrencia mensual

Ronda de corrección sobre la sesión anterior (Turnos recurrentes) — la
implementación funcional estaba bien, pero la card compacta seguía
pareciendo el formulario largo de siempre con tamaños reducidos, no una card
flotante real. Diagnóstico primero (con Playwright real, no solo lectura de
código) antes de tocar nada — encontró dos bugs reales además del pedido de
UX, ver abajo.

### Dos bugs reales encontrados en el diagnóstico

1. **El bloque de turno recurrente no mostraba el horario**: reproducido con
   Playwright — un turno recurrente con nombre de paciente largo mostraba
   "Nombre\n↻" sin `HH:MM - HH:MM`, exactamente como reportó el usuario. El
   ícono de recurrencia se agregó la ronda anterior *inline dentro de*
   `<strong>{patientDisplay}</strong>` — con un nombre lo bastante largo (o
   la card angosta por columnas superpuestas), el ícono se envolvía a una
   segunda línea dentro de ese mismo bloque de texto, duplicando su altura y
   empujando el `<span>` del horario (el siguiente hermano) fuera del área
   visible de la card (`overflow` implícito del bloque). Confirmado con
   `getBoundingClientRect()` real antes de arreglar: el `<span>` del horario
   arrancaba en un `y` posterior al borde inferior de la card. Fix: el ícono
   pasó a ser un `<span className="turno-card-recurrence-badge">` hermano,
   `position: absolute` en la esquina superior derecha (igual criterio que
   el punto de estado ya existente) — nunca participa del flujo de texto,
   así que ni el nombre ni el horario pueden perder espacio por su culpa,
   sin importar el largo del nombre. Verificado de nuevo con Playwright: el
   mismo nombre largo que antes rompía el layout ahora muestra nombre
   (envuelto en 2 líneas si hace falta) + horario, ambos visibles, sin
   overlap.
2. **Condición de carrera real en `TurnoFormFields`**: reproducida con
   Playwright sin esperas artificiales entre pasos (secuencia real de un
   usuario apurado) — crear paciente → profesional → especialidad por alta
   rápida y elegir Repetición inmediatamente después (sin esperar a que la
   creación de la especialidad terminara) podía terminar creando un turno
   único en vez de la serie elegida, sin ningún error visible. Causa:
   `createPatient`/`createProfessional`/`createSpecialty` son funciones
   async (esperan la respuesta de red de crear el recurso) que capturaban
   por closure el `value`/`updateValue` del render en que arrancaron; si el
   usuario tocaba otro campo (ej. Repetición) mientras esa promesa seguía
   pendiente, el `updateValue({ specialtyId: ... })` que corría al resolver
   pisaba silenciosamente cualquier cambio hecho mientras tanto con esa foto
   vieja del formulario. Fix: patrón estándar de "ref con el valor más
   reciente" — `valueRef` sincronizado en `useLayoutEffect` (no durante el
   render: el lint nuevo de `eslint-plugin-react-hooks`,
   `react-hooks/refs`, rechaza escribir un ref en el cuerpo del render) y
   `updateValue` arma el patch siempre contra `valueRef.current`, nunca
   contra el `value` cerrado en el momento en que arrancó el async. Cubre
   los tres alta-rápida (paciente/profesional/especialidad), no solo el caso
   de Repetición que lo destapó.

### Recurrencia mensual por ordinal de día de semana

Migración nueva, aditiva: `20260904150000_serie_turno_patron_mensual` —
`SerieTurno` ganó `patron PatronRecurrenciaSerie @default(SEMANAL)`
(`SEMANAL` | `MENSUAL_ORDINAL`) y `frecuenciaSemanas` pasó de `Int` a
`Int?` (sin sentido para el patrón mensual). Mismo drift de checksum
preexistente de siempre en este entorno → mismo mecanismo de recuperación
manual (`prisma migrate diff` contra la DB viva + `db execute` +
`migrate resolve --applied`), incluida la misma corrección de casing
`serieturno`→`SerieTurno` en el SQL generado.

`frontend/src/utils/recurrence.ts` ganó `ordinalOfWeekdayInMonth`,
`ordinalLabel`, `monthlyRecurrenceLabel`, `generateMonthlyOrdinalDates` y
`buildMonthlySerieFechasInicio` — mes calendario real (nunca sumando ~30
días), con la regla explícita pedida para el caso "quinto X" (si un mes no
tiene esa 5ta ocurrencia, se saltea y se sigue buscando en el siguiente,
nunca se reinterpreta como "último X") para que `cantidad` sea siempre el
total exacto. 8 tests nuevos, incluidos los dos ejemplos literales del
pedido (04/09/2026 → "primer viernes", 18/09/2026 → "tercer viernes") y el
caso de salto de mes (30/01/2026 → próxima real 29/05/2026). Backend:
`POST /api/turnos/serie` acepta `patron` (default `SEMANAL`,
`frecuenciaSemanas` solo se exige/persiste para ese patrón); partir una
serie (`PATCH .../serie`) copia `patron`+`frecuenciaSemanas` de la serie
original a la sub-serie nueva. 4 tests backend nuevos. Suites completas:
backend 256 (antes 252), frontend 120 (antes 112).

### Rediseño de la card compacta (sin tocar la arquitectura de recurrencia)

`TurnoFormFields` (modo `compact`) dejó de ser el formulario largo con
tamaños reducidos — ahora comparte el mismo estado/lógica pero con una
composición visual propia: ícono + control por fila (Paciente, Profesional,
Repetición) en vez de "label arriba, input grande abajo"; Especialidad usa
el punto de color ya existente como único indicador (sin ícono extra);
Sesión de consulta + Nro. de sesión comparten una fila; Diagnóstico nunca se
muestra en este modo (antes sí aparecía — era el motivo real por el que la
card seguía viéndose larga en la captura del pedido). Los labels
tradicionales de cada campo pasaron a `<label class="sr-only">` (nuevo
utilitario CSS estándar, nunca `display:none` — sigue siendo accesible para
lectores de pantalla) asociados por `id`/`htmlFor`, no solo comunicados por
placeholder. El header de la card compacta se achicó (sin ícono grande, sin
línea separadora) y el footer perdió el botón "Cancelar" (la `X` ya cierra;
"Cancelar" sigue existiendo, solo que ahora aparece exclusivamente en el
formulario completo de "Más opciones") — "Más opciones" pasó de
`secondary-button` a un nuevo `.ghost-button` (texto, sin fondo, accent de
Kineq, hover sutil) para que se lea como acción secundaria real, no como un
botón deshabilitado. Ancho de la card compacta: 460px (antes igual, pero
ahora con contenido genuinamente compacto adentro — con un turno no
recurrente, entra completo sin scroll interno, verificado con
`scrollHeight <= clientHeight`).

### Verificación manual

`tsc -b`/`vitest run`/`npm run build`/`npm run lint` limpios en los dos
paquetes (mismo único lint error preexistente de `AuthContext.tsx`, no
tocado). Con Playwright: 16 checks automatizados contra los criterios de
aceptación del pedido (sin Diagnóstico/Monto/Estado/Cancelar en compacto,
labels `sr-only` presentes para cada campo, "Más opciones" muestra
Cancelar/Monto/Estado, sin scroll interno) — los 16 pasaron. Reproducción
del bug del horario con nombre largo real (confirmado roto antes del fix,
confirmado arreglado después, con captura). Reproducción de la condición de
carrera con la secuencia exacta que la dispara (confirmado roto antes,
confirmado arreglado después — terminó pegándole a `/api/turnos/serie` en
vez de `/api/turnos`). Serie mensual creada end-to-end desde la UI real
("Todos los meses, el primer viernes"), turnos verificados contra la API.
Editar/eliminar "este turno y los siguientes" reverificados sin regresión.
Modo oscuro de la card rediseñada, verificado con captura.

### Qué no se tocó

Arquitectura de `SerieTurno`/split de series (sin cambios más allá de
agregar `patron`), semántica de "este turno"/"este turno y los siguientes",
límites ya documentados (múltiples días por semana, reasignar paciente en
edición en bloque, cambiar patrón/cantidad desde una edición en bloque,
migrar toda la edición de turnos al patrón compacto).

---

## Sesión: ajustes finales de UI en Turnos + recurrencia "Personalizado..."

Tercera ronda sobre Turnos recurrentes/quick-create — sin rehacer la
arquitectura de recurrencia ni el flujo de series, que ya funcionaban bien.
Dos frentes: (1) tres bugs de UI puntuales en el formulario de Turno
(compacto y completo), (2) recurrencia "Personalizado..." con intervalo
genérico + múltiples días de semana, la limitación explícita que había
quedado documentada en la ronda anterior.

### Bugs de UI corregidos (con causa raíz real, no parches)

1. **Doble recuadro en Paciente/Profesional/Especialidad/Diagnóstico**: los
   cuatro reusan `.dropdown-input-row` para verse como un único combobox
   custom (input + ícono/chevron/clear-button en una sola caja). El reset
   del input interior (`.dropdown-input-row input { border:none; ... }`)
   tenía **menos especificidad CSS** ((0,1,1)) que la regla global
   `.modal-body input:not([type="checkbox"])` ((0,2,1)) que le da estilo a
   todos los inputs del formulario — esa ganaba y le devolvía borde/fondo/
   padding al input de adentro, con el resultado de dos bordes visibles
   superpuestos. Fix real: `.dropdown-input-row input:not([type="checkbox"])`
   (empata la especificidad, y ya estaba declarada después en el archivo, así
   que gana el desempate) — mismo ajuste en la variante `:focus`. Nunca se
   usó `!important`.
2. **Spacing raro de "Sesión de consulta"/"Monto" en el formulario completo**:
   la ronda anterior había envuelto "Sesión de consulta" + "Nro. de sesión"
   en un mismo `<div>` (para compartir fila en la card compacta) sin pensar
   en el formulario completo, donde ese div sin `grid-column` caía en una
   sola celda del grid de 2 columnas — con dos líneas apiladas ahí adentro
   contra una sola en la celda vecina ("Monto"), la fila del grid se
   estiraba y Monto se veía con un "gap" enorme entre label e input que en
   realidad era la altura de la fila, no el campo. Fix: en el formulario
   completo, "Sesión de consulta" pasó a tener su propia fila completa
   (`grid-column:1/-1`, con `.checkbox-field--section` para un poco más de
   aire) y "Nro. de sesión"/"Monto" volvieron a ser celdas independientes
   normales, como antes de la ronda de Turnos recurrentes. El modo `compact`
   (quick-create) no se tocó — sigue compartiendo fila a propósito ahí.
3. **`Estado` + `Duración (min)` ahora comparten fila en desktop** (antes
   `Duración` tenía `.appointment-form-full-row` y quedaba sola en su
   propia fila) — se sacó esa clase, ahora es una celda normal consecutiva
   a Estado.

### Recurrencia "Personalizado..."

Cuarta opción del selector de Repetición. Al elegirla abre
`CustomRecurrenceModal.tsx` (modal/card custom Kineq, nunca un popup
nativo): `Repetir cada [N] [día/semana/mes/año]`, chips de día de semana
(`L M X J V S D`, solo si la unidad es semana, mínimo 1 seleccionado,
`aria-pressed`) y `Cantidad de sesiones` (sigue siendo el único límite de la
serie — nunca "Finaliza: Nunca/El/Después de X" de Google Calendar). `Listo`
solo valida y guarda la config en el propio `TurnoFormValue`
(`customRecurrence`) — la creación real sigue pasando por "Guardar turno".
El selector principal muestra un resumen legible (ej. "Cada semana, lunes y
miércoles"), nunca JSON; un ícono de lápiz al lado reabre el modal con los
valores ya guardados (nunca resetea). Cancelar el modal no cambia nada.

Generación de fechas nueva en `frontend/src/utils/recurrence.ts` (siempre
calendario real):

- `generateEveryNDaysDates` — cada N días.
- `generateWeeklyMultiDayDates` — uno o más días de semana, en **orden
  estrictamente cronológico** (nunca "todos los lunes primero"): cada semana
  de intervalo se recorre día por día en orden L→D. Regla de ancla: nunca
  ocurrencias antes de la fecha inicial; si la fecha inicial coincide con un
  día elegido es la primera ocurrencia, si no, la primera ocurrencia real es
  el próximo día válido posterior. Verificado con el ejemplo literal del
  pedido: viernes 04/09/2026, cada 1 semana lunes+viernes, cantidad 5 →
  `04/09, 07/09, 11/09, 14/09, 18/09`.
- `generateEveryNMonthsDates`/`generateEveryNYearsDates` — mismo día del
  mes/misma fecha, con clamp al último día real si el mes destino es más
  corto (31/01 + 1 mes → 28/02 o 29/02 en bisiesto) — deliberadamente
  distinto (y más simple) del patrón `MENSUAL_ORDINAL` ya existente
  ("el N-ésimo día de semana de cada mes"), que sigue existiendo sin cambios
  como opción directa del selector — no se duplicó esa lógica dentro de
  "Personalizado".
- `customRecurrenceSummary`/`generateCustomRecurrenceDates` — resumen legible
  y dispatcher según unidad, respectivamente.

Migración nueva, aditiva: `20260904200000_serie_turno_patron_personalizado`
— `SerieTurno.patron` gana `PERSONALIZADO`; tres columnas nuevas
`intervaloPersonalizado Int?`, `unidadPersonalizada
UnidadRecurrenciaPersonalizada?` (enum nuevo `DIA`/`SEMANA`/`MES`/`ANIO`),
`diasSemanaPersonalizado String?` (CSV `"1,5"`, solo con unidad `SEMANA`) —
todo `null` salvo `patron: PERSONALIZADO`, series `SEMANAL`/`MENSUAL_ORDINAL`
existentes intactas. Mismo mecanismo de recuperación de drift de checksum
preexistente de siempre en este entorno (`prisma migrate diff` contra la DB
viva + aplicar a mano + `migrate resolve --applied`), incluida la misma
corrección de casing `serieturno`→`SerieTurno`. Backend (`POST
/api/turnos/serie`) valida intervalo ≥ 1, unidad soportada, y semana con al
menos un día 0-6 válido — nunca confía solo en el frontend. Partir una serie
(`PATCH .../serie`, "este turno y los siguientes") propaga los tres campos
nuevos a la sub-serie igual que ya hacía con `patron`/`frecuenciaSemanas` —
mismo split existente, ninguna semántica nueva.

### Tests

Backend: 7 tests nuevos (creación PERSONALIZADO semanal con días
desordenados que persisten normalizados/ordenados, PERSONALIZADO sin
diasSemana para unidad día, validaciones de intervalo/unidad/días
inválidos, propagación de patron/intervalo/unidad/días al partir una serie
PERSONALIZADO). Suite completa: 259 (antes 252). Frontend: 16 tests nuevos
en `recurrence.test.ts` (día/semana-múltiples-días incluido el ejemplo
literal del pedido y el caso "nunca antes de la fecha inicial"/mes/año,
dispatcher, resumen legible, helpers de label de día de semana). Suite
completa: 136 (antes 120).

### Verificación manual

`tsc -b`/`vitest run`/`npm run build`/`npm run lint` limpios en los dos
paquetes (mismo único lint error preexistente de `AuthContext.tsx`, no
tocado); `prisma validate`/`migrate status` sin drift. Con Playwright,
contra los dev servers reales: confirmado un solo borde visual en los cuatro
comboboxes (`getComputedStyle` del input interior: `0px none`); capturas del
formulario completo mostrando Sesión de consulta en su propia fila y
Estado+Duración compartiendo fila; modal "Recurrencia personalizada"
end-to-end — día inicial preseleccionado por default, agregar/quitar días,
"Listo" arma el resumen correcto en el selector, reabrir con el ícono de
lápiz conserva la configuración exacta, Cancelar no cambia nada; serie real
de 5 turnos creada con lunes+viernes desde el 04/09/2026 → fechas exactas
`04/09, 07/09, 11/09, 14/09, 18/09` verificadas contra la API (mismo
resultado que el test puro); editar/eliminar "este turno y los siguientes"
reverificados sin regresión sobre una serie PERSONALIZADO real; modo oscuro
del modal, verificado con captura.

### Qué no se tocó

Arquitectura de `SerieTurno`/split de series (solo se agregaron los tres
campos *Personalizado, propagados igual que los existentes), semántica de
"este turno"/"este turno y los siguientes", límites ya documentados
(reasignar paciente en edición en bloque, cambiar patrón/cantidad desde una
edición en bloque, migrar toda la edición de turnos al patrón compacto,
combinar "Personalizado" mensual con el N-ésimo-día-de-semana ya existente
como opción directa).

---

## Sesión: Refinar Recurrencia Personalizada, acciones fijas en dropdowns y vistas Día/Semana/Mes/Año

Tres bloques, sin backend nuevo (`GET /api/turnos` ya soportaba `from`/`to`,
usado por `TurnosPage.tsx` — Semana/Mes lo reusan tal cual). Sin migraciones.

### Bloque 1 — Recurrencia Personalizada: estilo + bug real de sincronización

`CustomRecurrenceModal.tsx` vivía fuera de `.modal-body`, así que ninguno de
los estilos globales de Kineq (inputs/selects con padding/border-radius/foco)
le aplicaba — se veía nativo. Fix: contenido envuelto en
`<div className="modal-body custom-recurrence-body">` (hereda todo, sin
duplicar reglas); el `<select>` de unidad se envolvió en
`<span className="select-chevron-wrap">` (`appearance: none` + `::after`
con el mismo chevron `▾` que ya usan los demás selects custom de la app —
nunca la flecha nativa). Los chips de día de semana ya tenían la lógica;
solo se ajustó especificidad para heredar el acento morado de Kineq.

**El bug real de "Cantidad de sesiones desaparece"** no era de estado
duplicado — `recurrenceCount` ya era la única fuente de verdad en ambas
direcciones (`CustomRecurrenceModal` recibía `initialCount` y su `onConfirm`
escribía al mismo campo). Era una condición de visibilidad de una ronda
anterior: `FormFields.tsx` ocultaba el input externo
`.quick-repeat-count` cuando `recurrenceFrequency === 'custom'`. Fix de una
línea (`!== 'none'` en vez de `!== 'none' && !== 'custom'`). Verificado en
vivo: confirmar Personalizado con 8 → el campo externo muestra 8; editarlo
a 12 desde afuera y reabrir Personalizado → el modal muestra 12.

### Bloque 2 — Pie fijo "+ Agregar..." en los cuatro dropdowns

Paciente/Profesional/Especialidad/Diagnóstico comparten las mismas clases
(`.dropdown-list`/`.dropdown-footer`/`.dropdown-footer-edit`) en Nuevo turno
y Editar turno — un solo fix de CSS cubrió los cuatro campos y ambos flujos.
`position: sticky; bottom: -10px` + `background: var(--color-surface)` +
`border-top` en el footer; la lista de opciones sigue siendo el único
elemento que scrollea (mismo `max-height` de siempre). Verificado con 15
pacientes seedeados: el botón "+ Agregar paciente" queda fijo, con fondo
sólido, en modo oscuro también.

### Bloque 3 — Vistas de calendario Día/Semana/Mes/Año

Ver detalle completo en "Vistas de calendario: Día / Semana / Mes / Año" en
`docs/modules/dashboard.md`. Resumen de arquitectura: un solo ancla de
fecha (`selectedDate`, el mismo state que ya existía) del que las cuatro
vistas derivan su rango con utilidades puras nuevas
(`frontend/src/utils/calendarRange.ts`, 13 tests) — nunca cuatro
calendarios independientes. `WeekView`/`MonthView`/`YearView` (nuevos
componentes en `App.tsx`) comparten navegación, filtros, la card de turno y
el contexto de creación con la vista Día existente, que **no se tocó**
(sigue siendo el mismo `day-grid` de siempre).

Semana/Mes cargan turnos por rango (`rangeTurnosState`/`rangeTurnosLoading`,
un solo `getTurnos({from,to})` por cambio de rango — nunca por día/celda),
deliberadamente separado del estado de carga de Día para descartar
cualquier regresión ahí. Año no carga turnos — los indicadores de turno por
día eran opcionales en el pedido y no se implementaron (prioridad:
navegación > 12 meses > responsive, según el pedido).

Selector de vista persistido en `localStorage`
(`kineq-calendar-view`, try/catch). "Hoy" vuelve al período con la fecha
actual sin resetear la vista activa. El sidebar (mini calendario + "Datos
del turno") no se rediseñó — elegir un día ahí mueve `selectedDate` y cada
vista lo interpreta a su manera (Semana → su semana, Mes → su mes, Día →
directo).

### Verificación manual

`tsc -b --force`/`vitest run` (149 tests, frontend)/`npm run build`/
`npm run lint` limpios (mismo único error preexistente de
`AuthContext.tsx`). Sin cambios de backend, sin necesidad de reverificar esa
suite. Con Playwright contra los dev servers reales: las 4 vistas con datos
seedeados vía API (conteos exactos de turno-cards/chips/meses en cada una);
navegación prev/next Semana y "Hoy" en Año → vuelve a Día; sincronización de
"Cantidad de sesiones" en ambas direcciones; pie fijo del dropdown con 15
pacientes; regresión explícita de Día (vista por defecto, click derecho →
menú contextual, click izquierdo → detalle, click en slot vacío → alta
rápida) — todo sin abrir dos interacciones a la vez, evitando el error de
"modal ya abierto tapa el siguiente click" del propio script de prueba, no
de la app. Modo oscuro verificado en Semana/Mes/Año, el modal de
Recurrencia Personalizada y el dropdown con pie fijo. Responsive verificado
a 390px: Semana scrollea horizontalmente dentro de su propio contenedor sin
overflow de página, Año cae a 1 columna — `document.documentElement.
scrollWidth - clientWidth === 0` en los tres casos.

Nota aparte, no un bug de la app: una primera pasada de verificación mostró
el boot screen ("Preparando Kineq") tapando la vista Semana en una captura
— el splash es `position: fixed`/`z-index: 9999`, con un mínimo visible de
1900ms + 400ms de fade (`useBootPhase.ts`, sin cambios). El script de prueba
no esperaba a que el splash se ocultara antes de capturar; agregando
`page.waitForSelector('.boot-screen', { state: 'detached' })` antes de cada
captura, las tres vistas se ven limpias. Comportamiento normal de la app,
sin relación con las vistas nuevas.

### Qué no se tocó

Backend (el endpoint de turnos ya soportaba rango), esquema de Prisma, la
vista Día (`day-grid`) en sí misma, el sidebar (mini calendario + "Datos
del turno"), los indicadores de turno por día en Año (opcional, no
implementado por prioridad explícita del pedido).

---

## Sesión: Rediseño mobile-first del calendario de Home

Ronda enfocada exclusivamente en mobile (`≤820px`, mismo breakpoint
"CELULARES" ya existente — no se sumó un segundo breakpoint). Desktop
verificado explícitamente sin cambios. Sin backend, sin migraciones.

### Diagnóstico (antes de tocar código)

- `.hours-column { display: none }` a 480px — el eje horario de Día no
  estaba "poco visible", estaba **oculto por completo**. Se angostó
  (`44px`) en vez de ocultarse — arregla Día y de paso Semana (mismo
  `.hours-column`).
- Cero patrón de bottom sheet: `.modal-card` era una card centrada a
  cualquier ancho.
- `.dropdown-input-row input:not([type="checkbox"])` (buscador de
  Paciente/Profesional/Especialidad/Diagnóstico) tenía `font-size: 15px`
  con especificidad `(0,2,1)` — bajo el umbral de 16px que evita el zoom
  automático de iOS Safari. Afectaba a toda la app, crítico recién acá.
- `allowRecurrence` en `FormFields.tsx` estaba atado a `compact &&
  allowRecurrence` — el formulario completo nunca tuvo UI de Repetición.
  Saltar directo a "formulario completo" en mobile (sin "Más opciones")
  habría hecho desaparecer la recurrencia sin que lo pidieran — se
  desacopló el gate de `compact` (misma fila de controles, wrapper con
  ícono en compacto o label visible en el resto).
- `.side-panel` ya reflowing debajo de `<main>` desde el breakpoint de
  1170px — ocultarlo en mobile fue una regla de CSS, no una
  reestructuración.
- Tocar un turno ya abría el modal completo "Editar turno" — ya era la
  superficie de "tap → detalle" que pedía la spec, solo necesitaba el
  tratamiento visual de bottom sheet.
- `WeekView` (Semana) renderizaba 7 columnas de `min-width: 900px` con
  scroll horizontal — ilegible en ~390px. Se reusó el mismo timeline de
  un solo día que ya usa Día, con una franja de 7 días arriba para
  cambiar de día, en vez de una segunda grilla apretada.
- Sin librería de gestos en el stack — se descartó swipe-to-dismiss
  manual (permitido explícitamente por la spec si resulta frágil);
  cerrar es vía `X`/tap en el backdrop, que ya existía.

### Cambios

`frontend/src/hooks/useIsMobile.ts` (nuevo) — hook reactivo sobre
`matchMedia('(max-width: 820px)')`. Se usa solo donde el comportamiento
(no solo el estilo) cambia: formulario completo + Repetición siempre
visible al crear un turno, y el modo "un solo día" de `WeekView`. Todo lo
demás es CSS puro.

`App.tsx`: `newTurnoIsFull = newTurnoExpanded || isMobile` (fuerza el
formulario completo en mobile); `allowRecurrence={isMobile ||
!newTurnoExpanded}` (antes solo `!newTurnoExpanded`); FAB nuevo
(`.fab-new-turno`, mismo `openNewTurnoModal()` que el botón de header,
`z-index` **por debajo** de `.modal-overlay` — quedó clickeable encima de
un sheet abierto en la primera pasada, corregido); drag handle
decorativo + botón "Guardar" en el header de Nuevo/Editar turno
(`.modal-header-save-mobile`, mismos handlers `saveNewTurno`/
`saveEditedTurno`); `WeekView` gana prop `isMobile` — en mobile muestra
`.week-day-strip` (7 chips tocables) + un solo `renderDayColumn` (la
función de columna se extrajo del `.map` original para no duplicarla
entre el modo 7-columnas de desktop y el de 1-columna de mobile) + nuevo
`onSelectDate`.

`FormFields.tsx`: la fila de Repetición pasó de `compact && allowRecurrence`
a solo `allowRecurrence`, con el ícono+`sr-only` (compacto) o un label
visible "Repetición" (resto) sobre el mismo `<select>`/botón/input — sin
duplicar controles.

`App.css`, sección nueva "17. MOBILE-FIRST": bottom sheet compartido para
`.modal-card`/`.confirm-dialog`/`.custom-recurrence-modal` (align al
fondo, esquinas superiores redondeadas, `max-height: 92dvh` sin fallback
—mismo criterio que ya usa `.sidebar` en otro lado del archivo—, animación
`sheet-slide-up`, ya cubierta por la regla global existente de
`prefers-reduced-motion`); `.side-panel`/breadcrumb/botón de header
ocultos; FAB con `env(safe-area-inset-bottom)`; guard de zoom iOS
(`font-size: 16px` en inputs del modal, con una regla de especificidad
`(0,3,1)` para empatar y ganarle a la de 15px del combobox, sin
`!important`); franja de días de Semana; densidad de Mes ajustada.

### Qué se dejó afuera (permitido por el pedido)

Swipe-to-dismiss real (drag handle decorativo), auto-scroll a la hora
actual/primer turno al abrir Día, wheel time picker custom, prueba con
Playwright WebKit real (no instalado en este entorno — se verificó con
Chromium emulando 390×844, mismo método ya usado en rondas anteriores).

### Verificación manual

`tsc -b --force`/`vitest run` (149/149)/`npm run build`/`npm run lint`
(mismo único error preexistente de `AuthContext.tsx`) limpios. Con
Playwright, 390×844: sidebar/"Datos del turno" ocultos, FAB visible con
el z-index correcto, eje horario visible, 0px de overflow horizontal en
Día/Nuevo turno/Semana, tap a un turno abre el bottom sheet de detalle,
FAB abre "Nuevo turno" en formulario completo (sin "Más opciones", con
"Guardar" en el header, con Repetición visible), input de Paciente en
16px, Recurrencia Personalizada como bottom sheet apilado, Semana mobile
con 1 columna + franja de días, modo oscuro correcto en Home/sheet/
Semana. Regresión de desktop (1400×950) explícita: FAB oculto, sidebar
visible, botón de header visible, card compacta + "Más opciones" sin
cambios, Repetición sigue desapareciendo del formulario completo tal
cual antes de esta ronda (comportamiento preexistente, no una
regresión).

---

## Sesión: ajustes de feedback sobre el rediseño mobile-first del Home

Ronda corta de feedback directo del usuario, cuatro pedidos puntuales sobre
la ronda anterior. Sin backend, sin tests nuevos (cambios puramente
visuales/de contenido, ya cubiertos por la suite existente).

- **"No hay turnos para este día" eliminado** (desktop y mobile): era un
  `<p className="empty-day-message">` en `App.tsx`, sin reemplazo — un día
  vacío ahora solo muestra la grilla horaria en blanco. CSS sin uso
  (`.empty-day-message`) borrado.
- **Gap título↔controles en mobile, corregido de verdad**: la ronda
  anterior le había puesto `margin-bottom: 8px` a `.main-header`, sin
  efecto — el gap real lo pone `gap: 24px` de `.main-area` (flex), no el
  margin de un hijo. Angostado a `8px` en el breakpoint mobile.
- **"Calendario del día"/"Calendario semanal" (`<h2>`) oculto en mobile**,
  en las 4 vistas — redundante con el selector de vista.
- **Fecha larga (`<p>`) oculta en mobile, solo en Día/Semana** — Mes/Año la
  conservan (más corta, y sin otro indicador de qué mes/año se ve, dado que
  el sidebar también está oculto en mobile).
- **Header "VIE / 4 sep" para Día en mobile**: mismo bloque visual que ya
  tenía el header de columna de Semana (`.week-day-header`), ahora también
  arriba del timeline de Día — nueva clase `.week-day-header--active`
  (misma regla CSS que `--today`, pero con semántica distinta: Día siempre
  la aplica al único día visible, sea o no hoy; Semana sigue usando
  `--today` para su sentido original de "hoy" literal).

`tsc -b --force`/`vitest run` (149/149)/`build`/`lint` limpios. Verificado
con Playwright en 390×844: gap angosto, sin `<h2>`, sin fecha larga en
Día/Semana, pill "VIE / 4 sep" arriba del timeline, "No hay turnos"
ausente. Desktop regresión explícita: sin cambios.

---

## Sesión: Exportar plan de sesiones (PDF)

Nueva funcionalidad en la tab Turnos del Paciente: botón "Exportar plan de
sesiones" que descarga un PDF A4 con el cronograma de próximas sesiones.
Ver el detalle completo en "Exportar plan de sesiones (PDF)" en
`docs/modules/patients.md` — acá el resumen de arquitectura.

### Diagnóstico previo

- `PatientAppointmentsTable.tsx` (tab Turnos) es puramente presentacional
  (`turnos`/`onEditTurno`), sin toolbar propia — `turnos` ya es la lista
  completa (no eliminada) del paciente, cargada una vez en
  `PatientDetailPage.tsx` vía `api.getTurnos({ pacienteId })`, ya scopeada
  por `consultorioId` del lado del servidor.
- `Turno.numeroSesion` es nullable; `EstadoTurno` tiene 6 valores
  (`ASIGNADO`/`EN_ESPERA`/`ATENDIENDO`/`FINALIZADO`/`AUSENTE`/`CANCELADO`).
  `GET /api/turnos` ya soporta `pacienteId`+`from`/`to`, sin `requireRole`
  (los 4 roles autenticados del consultorio).
- `Consultorio` no tiene ningún campo de logo — se confirmó explícitamente
  (grep de "logo" en todo el repo, sin verdaderos positivos) antes de
  decidir el branding del PDF.
- Cero dependencia de PDF instalada en el repo (ni frontend ni backend);
  `fetchAuthorizedBlob`/`openAuthorizedFile` (`services/api.ts`) es el
  único patrón de descarga existente, pero pensado para un archivo real ya
  almacenado (Vercel Blob) — no aplica acá, este PDF nunca se persiste.

### Decisión de arquitectura: 100% cliente, sin endpoint nuevo

`turnos` ya es exactamente el dato que pedía la spec (todas las sesiones
del paciente, ya autorizado/scopeado) — generar el PDF en el cliente a
partir de eso, en vez de agregar un endpoint backend, significa cero
superficie de seguridad nueva: nunca se accede a datos que esta pantalla
no tuviera ya cargados legítimamente. Único dato adicional: el nombre del
consultorio, pedido on-demand (`api.getConsultorio()`) recién al exportar
— no se suma al `Promise.all` de carga inicial del paciente.

Dependencia nueva: `jspdf@4.2.1` (sin `jspdf-autotable` — layout de lista
simple, no justifica el plugin de tablas). Agrega un chunk separado
(~200KB, `html2canvas`, por el import condicional del método `.html()` de
jsPDF que acá no se usa) — Vite lo separa solo, nunca se descarga en la
práctica.

### Cambios

`frontend/src/utils/sesionesPlan.ts` (nuevo): `selectUpcomingSesiones`
(turnos no `CANCELADO` con `inicio` ≥ ahora, orden ascendente — comparar
instantes UTC nunca depende de zona horaria, a diferencia de *mostrar*
fecha/hora, que sí usa `utcIsoToZonedParts` existente) y
`buildSesionesPlanDocument` (DTO puro con todos los strings ya
formateados — separa "normalizar datos" de "dibujar el PDF" para poder
testear el contenido sin parsear el binario). `frontend/src/utils/
sesionesPlanPdf.ts` (nuevo): `renderSesionesPlanPdf`, la única pieza que
importa `jspdf` — A4, paginado automático, footer con fecha de generación
+ número de página en cada página.

`PatientDetailPage.tsx`: nuevo estado `exportingPlan`/`exportPlanFeedback`,
handler `exportSesionesPlan` (sin sesiones → mensaje inline, nunca
`alert()`; error → mensaje inline con el texto genérico pedido), botón
"Exportar plan de sesiones" (`.turnos-tab-toolbar`) arriba de
`PatientAppointmentsTable` en el panel de la tab Turnos. Sin gate de rol
— igual que la tab en sí y que los endpoints que ya usa.

### Tests

19 nuevos (`sesionesPlan.test.ts`: selección de próximas sesiones —
futuro/pasado/cancelado/orden/individual+serie coexistiendo/ocurrencia
reprogramada usa su fecha real/numeroSesion nunca recalculado/hueco de
numeración no se corrige/sin sesiones; timezone cruzando el día
UTC↔Buenos Aires; slugify/filename — y `sesionesPlanPdf.test.ts`: PDF
válido, contenido incluye paciente/consultorio/sesión/hora, pagina con
muchas sesiones). Sin snapshot pixel-perfect (frágil, evitado a propósito).

### Verificación manual

`tsc -b --force`/`vitest run` (168/168)/`build`/`lint` (mismo único error
preexistente de `AuthContext.tsx`) limpios. Con Playwright, contra los dev
servers reales: paciente con turnos futuros ASIGNADO (uno con hueco de
numeración, `numeroSesion` 1 y 5, sin 2/3/4) + uno `CANCELADO` futuro + uno
`FINALIZADO` pasado → descarga real de
`plan-sesiones-nicolas-zotalis-2026-09-04.pdf`, PDF válido (`%PDF-`),
contenido leído (paciente/consultorio reales, `Sesión 1`/`Sesión 5` sin
renumerar, cancelado y pasado ausentes); paciente sin próximas sesiones →
mensaje inline, sin descarga. Modo oscuro y mobile (390×844) verificados.

### Qué no se implementó (fuera de alcance explícito)

Envío por WhatsApp/email, firma digital, plantillas configurables de PDF,
almacenamiento histórico del PDF generado, entidad `PlanSesiones` nueva,
endpoint backend (no hacía falta ninguno de los dos últimos).

---

## Sesión: fix — tooltip/popover de la sidebar quedaban tapados por contenido de la página

**Bug real, reproducido y diagnosticado antes de tocar código** (no un ajuste de z-index a ciegas): el hover-tooltip de los íconos de la sidebar (`.sidebar-tooltip`) y el popover "Foto de perfil" (`.avatar-edit-popover`) son `position: fixed` con `z-index` altísimo (10010 y 9999 respectivamente) — en teoría, deberían ganar cualquier comparación de stacking. En la práctica, en Chromium, perdían contra contenido posterior en el DOM (ej. el `<small>` de `.turnos-summary-card`, que tiene `opacity: 0.86`).

**Causa raíz confirmada con Playwright** (`document.elementsFromPoint` + forzar `.sidebar` a `position: static` y comparar): `.sidebar` es `position: sticky` — Chromium trata `position: sticky` como creador de stacking context **siempre**, con o sin `z-index` explícito (no es un detalle universal del spec CSS, es un comportamiento de motor bien conocido). Eso atrapa a cualquier `position: fixed` descendiente dentro del stacking context de `.sidebar` para efectos de *pintado* — su z-index solo gana comparaciones **dentro** de ese contexto, nunca contra el de un hermano posterior en el DOM (`<main>`) que también cree su propio stacking context (acá, vía `opacity` en el `<small>`). Confirmado experimentalmente: forzar `.sidebar { position: static }` hacía que el popover ganara de inmediato, sin tocar ningún z-index.

**Fix**: `.sidebar-tooltip` y `.avatar-edit-popover` (`App.tsx`) se renderizan ahora vía `createPortal(..., document.body)` — primer uso de portales en el proyecto. Al salir del DOM de `.sidebar`, quedan completamente afuera de su stacking context, sin depender de ganar una comparación de z-index. El popover necesitó un ajuste adicional: su lógica de "cerrar al hacer click afuera" comparaba contra `avatarWrapperRef` (el contenedor del ícono en la sidebar) — al portar el popover, ya no es descendiente DOM de ese wrapper, así que cualquier click *adentro* del popover portado se hubiera interpretado como "afuera" y lo hubiera cerrado. Se agregó una ref propia (`avatarPopoverRef`) y la condición pasó a `!insideWrapper && !insidePopover`. El cierre por Escape no dependía de contención DOM, así que no necesitó cambios.

Verificado con Playwright: ambos overlays confirmados renderizando como hijos directos de `<body>`; el popover sigue abriendo/cerrando igual que antes (click en "Subir foto" no lo cierra, "Cerrar"/click afuera sí); capturas antes/después mostrando el texto de fondo ("Pacientes esperando atención hoy") ya no se filtra a través del botón "Cerrar". `tsc -b --force`/`vitest run` (168/168)/`build`/`lint` limpios, sin cambios de backend.

---

## Sesión: Ajustes mobile de Home/Paciente/Configuración/Estadísticas + Estudios multi-archivo

Ronda grande, dos partes: (1) rediseño mobile pasada 2 — swipe del calendario, un bug real de stacking del header sticky, semántica mobile de Hoy/Mes, un selector compacto reusable para 3 pantallas, un bug real de touch en Evoluciones, alineación de Nro. de sesión, back button icon-only; (2) feature real — Estudios ahora soporta múltiples archivos.

**Bug real #1 (Evoluciones, mobile)**: `EvolutionTable.tsx` mostraba un popover de "Resumen" al `mouseenter`/`focus` (pensado para el resumen truncado de desktop). En touch, un tap dispara `mouseenter`+`focus` sintéticos sin su `mouseleave` correspondiente — el popover quedaba colgado, superpuesto a la card que el mismo tap acababa de expandir, duplicando el contenido. En mobile el resumen ya no trunca (se muestra completo), así que el popover no cumplía ningún propósito ahí. Fix: `showResumenPopover` no hace nada si `useIsMobile()`. Sin cambios en desktop.

**Bug real #2 (sheet de turno, mobile)**: mismo mecanismo que el bug del popover de la sidebar de la sesión anterior — `.modal-header` es `position: sticky`, que Chromium siempre trata como creador de stacking context. Un descendiente posicionado del formulario que aparece después en el DOM (`.date-input-picker-button`) podía pintarse encima del header sticky al scrollear, tapando "Guardar". Reproducido con `document.elementFromPoint` antes/después. Fix: `z-index: 2` explícito en `.modal-header` (mobile).

**Swipe del calendario** (`frontend/src/hooks/useSwipeNavigation.ts`, primer uso de eventos táctiles del proyecto): `onTouchStart`/`onTouchEnd` sobre `.calendar-swipe-area`, reusa `goToNextPeriod`/`goToPreviousPeriod` (los mismos handlers de las flechas) — nunca duplica lógica de navegación. Umbral 50px, descarta gesto si es mayormente vertical o arranca muy cerca del borde (compite con el swipe-back de iOS).

**Mobile: Hoy → Día, Mes-tap-turno → Semana** (`App.tsx`, `isMobile`): "Hoy" ahora también fuerza `calendarView` a `'day'` en mobile (antes solo movía la fecha). Tocar un turno-chip (no una celda vacía) en Mes navega a Semana en vez de Día, en mobile — desktop sigue yendo a Día en ambos casos, sin cambios.

**`MobileSectionSelect`** (nuevo componente compartido): reemplaza filas de tabs/chips que no entran bien en `≤820px` — usado en Ficha Inicial (`AssessmentSectionNav`), Configuración (`ClinicalTabs` gana `mobileCollapse` opt-in, default `false` — no afecta las tabs principales del Paciente) y Estadísticas (chips de período). Un componente, tres usos, en vez de tres implementaciones casi iguales.

**Ficha Inicial mobile**: dos leyendas puramente redundantes ocultas ("Completá la información clínica base..."/"Texto libre complementario..."), placeholder de alergia unificado a "Buscar o crear alergia".

**Turnos del Paciente / back button, mobile**: "Nro. de sesión" se resetea a `width: auto` en mobile (el `nth-child` fijo de desktop lo apretaba en el medio de la card); "Volver a Pacientes" muestra solo el ícono, con `aria-label` para el nombre accesible.

**Estudios: múltiples archivos** (feature real, no solo mobile): nueva tabla `EstudioArchivo` (migración `20260906120000_estudio_archivo_multiple`, con backfill de cualquier archivo histórico de las 4 columnas escalares viejas de `FichaEstudioComplementario`, que quedan deprecadas sin dropearse) — mismo shape que `EvolucionImagen`. Rutas reescritas sobre el patrón de `evolucionImagenesRoutes.ts`: `/archivos/upload-tokens` (plural, hasta 10 por estudio, valida toda la tanda antes de emitir tokens), `/archivos/confirm` (`$transaction`, todo o nada), `/archivos/:archivoId/contenido` y `DELETE /archivos/:archivoId` (por archivo puntual). Frontend: `<input multiple>`, lista de archivos staged/guardados uno por fila (nunca scroll horizontal), cada uno con su propia acción de quitar/eliminar. 8 tests backend nuevos/reescritos (incluye uno que simula un estudio "viejo" migrado a mano, confirmando que el backfill deja los históricos funcionando).

**Verificado con Playwright** (`hasTouch: true`, `TouchEvent` sintéticos — `page.mouse` no dispara eventos táctiles): swipe cambia de período, Hoy vuelve a Día desde Mes, tap en turno-chip de Mes navega a Semana, selects mobile de Ficha Inicial/Configuración/Estadísticas visibles y funcionando (incluido dark mode), alineación de Nro. de sesión corregida, back button icon-only, staged/remove de 3→2 archivos en Estudios antes de guardar. La subida real a Blob no se pudo completar en este entorno (mismo `BLOB_READ_WRITE_TOKEN_STORE_ID` sin configurar en local de siempre) — falla con el mensaje amigable esperado, sin crashear; la lógica de subida está cubierta por los tests backend (blob mockeado). `tsc -b --force`/`vitest run` (frontend 168/168, backend 262/262)/`build`/`lint`/`prisma validate` limpios en ambos paquetes. Regresión de desktop explícita (Configuración/Estadísticas mantienen sus tabs/chips de siempre).

---

## Sesión: Ajustes de navegación del calendario y simplificación mobile

Ronda chica y acotada, solo Home/calendario: dos interacciones nuevas de navegación (Mes → Semana y Año → Mes) y labels compactos mobile para Mes/Año. Sin cambios de backend.

**Mes → Semana ahora en ambas plataformas** (`MonthView`'s `onSelectDay`, `App.tsx`): se quitó el `isMobile ? 'week' : 'day'` de la sesión anterior — tocar un turno-chip (o "+N más") en Mes siempre navega a Semana con ese día seleccionado, en desktop y mobile por igual. Reemplaza la decisión mobile-only de la ronda anterior por pedido explícito de esta (no una corrección de bug).

**Año → Mes, ambas plataformas, con regla de fecha ancla** (`YearView`'s `onSelectMonth`, `App.tsx`): tocar un mes en Año navega a Mes con ese mes activo. Regla explícita: si `selectedDate` ya pertenece al mes tocado se mantiene tal cual (día preservado); si no, se usa el día 1 del mes tocado — nunca la fecha actual si pertenece a otro mes. Toda la tarjeta de mes (`.year-view-month`) es clickeable ahora, no solo el nombre — con `role="button"`/`tabIndex`/`onKeyDown`/`aria-label` para teclado. Los botones de día dentro de la tarjeta llaman `event.stopPropagation()` para que tocar un día siga yendo a Día sin disparar también la navegación de la tarjeta.

**Labels compactos mobile, Mes/Año** (nuevo `.calendar-period-compact-label`): "Sep 2026" en Mes, "2026" en Año — reemplazan el título largo (`.calendar-nav-title`, ej. "Calendario mensual" / "septiembre de 2026") que quedaba redundante junto a las flechas en mobile. Día y Semana no lo necesitaban (ya tenían su propio label: el pill "VIE / 4 sep" de Día y la franja de 7 días de Semana) y no se tocaron. `.calendar-nav-title` ahora se oculta en mobile para las 4 vistas (antes solo Día/Semana); en desktop sigue visible sin cambios.

**Explícitamente sin tocar**: "Hoy" (`goToToday`, incluido que en desktop no cambia `calendarView`), flechas, swipe (`useSwipeNavigation`), header/sidebar/filtros/alta rápida/modo oscuro.

**Verificado con Playwright** (desktop 1400×900 y mobile 390×844 `hasTouch: true`): Mes → tocar turno-chip → Semana con el día de hoy resaltado en ambas plataformas; Año → tocar tarjeta de mes distinto → Mes activo con día 1 (label "Nov 2026"); Año → tocar tarjeta del mes **actual** → Mes activo con el día original preservado (confirmado llevando a Semana y viendo el día seleccionado de la franja mobile, "6" y no "1"); Año → tocar un día dentro de una tarjeta → Día sin navegación duplicada; labels compactos correctos y visibles en dark mode; `.calendar-nav-title` oculto en mobile (4 vistas)/visible en desktop; regresión de Hoy/flechas/swipe sin cambios. `tsc -b --force`/`vitest run` (168/168)/`build`/`lint` limpios.

### Corrección posterior, misma sesión: Mes/Año abrían "Nuevo turno" por error; "Nro. de sesión" desalineado en Listado de turnos

**Bug real encontrado y corregido**: la ronda anterior (arriba) le dio a Mes una navegación propia (celda → Semana), pero la celda de `MonthView` (`.month-view-cell`) todavía tenía `onClick={() => (canCreate ? onCreateSlot(date) : onSelectDay(date))}` — para Administrador/Recepción/Supervisor (`canCreate = true`, la mayoría de los usuarios reales), tocar la celda en cualquier punto que no fuera exactamente un turno-chip abría "Nuevo turno" en vez de navegar a Semana. No era un bug nuevo de esa rama condicional en sí (ya existía, deliberada, de una ronda anterior a la de navegación) — era un conflicto real entre dos features de rondas distintas que nunca se había reconciliado. Fix: se eliminó `onCreateSlot`/`canCreate` de `MonthView` por completo — la celda ahora siempre navega, sin excepción de rol. Mes queda como Año: vista de navegación pura, sin creación rápida propia (crear un turno en una fecha de Mes ahora pasa por navegar a Semana/Día y usar el slot horario, o el botón "Nuevo turno"/FAB). Se verificó explícitamente con Playwright que `YearView` no tenía ningún camino equivalente hacia "Nuevo turno" (ya estaba limpia desde la ronda de navegación).

**Bug real #2**: mismo defecto que ya se había corregido en la tabla de Turnos del Paciente (`.patient-turnos-table`, sesión "Ajustes mobile de Home/Paciente/Configuración/Estadísticas"), pero sin replicar el fix en la tabla del "Listado de turnos" (`TurnosPage.tsx`) — `.turnos-table-col-sesion` (`width: 1%` en desktop) no se reseteaba en mobile, apretando "Sesión" contra el label en vez de alinearlo a la derecha del resto de la card. Mismo fix: `width: auto` en el breakpoint mobile.

**Verificado con Playwright**, usuario Administrador (el caso que reproducía el bug): Mes → celda vacía → Semana sin modal; Mes → celda con turno (tocando el número de día, no el chip) → Semana sin modal; Año → tarjeta de mes → Mes sin modal, ambas plataformas. Regresión: Día/Semana slot vacío siguen abriendo "Nuevo turno", botón de header y FAB también — los 4 caminos válidos de creación intactos. Listado de turnos mobile: "Sesión" con valor de 1 y 2 dígitos, confirmado alineado al borde derecho de la card. `tsc -b --force`/`vitest run` (168/168)/`build`/`lint` limpios, sin cambios de backend.

### Corrección posterior, misma sesión: label compacto de Mes/Año se veía también en desktop

**Bug real**: `.calendar-period-compact-label` (nueva en esta sesión, Ronda 3) solo tenía reglas dentro de `@media (max-width: 820px)` — nada la ocultaba en desktop, y un `<p>` es `display: block` por defecto, así que en Mes/Año aparecía en desktop duplicando la fecha que ya muestra `.calendar-nav-title` debajo de "Calendario mensual"/"Calendario anual". Fix: se sumó al bloque existente de "oculto por defecto, se reactiva solo en mobile" (mismo patrón que `.fab-new-turno`/`.day-grid-mobile-header`/etc., `App.css`) en vez de inventar un mecanismo nuevo. Verificado con Playwright: `display: none` en desktop (Mes y Año), `display: block` con el texto correcto en mobile. `tsc -b --force`/`vitest run` (168/168)/`build` limpios.

---

## Sesión: Mejorar estados de carga y feedback de acciones + 2 fixes chicos

Ronda transversal (loading UX + pending action feedback), sin cambios de backend, más dos pedidos chicos que llegaron a mitad de la ronda (Hoy en desktop, duplicado de Evoluciones en mobile).

**Diagnóstico**: ya existía `BootScreen.tsx` (splash de arranque, pantalla completa, solo dark, con anillos SVG + isologo Kineq animados) y `Skeleton.tsx` (shimmer, ya usado en Turnos/Pacientes/Estadísticas — no se tocó, ya estaba bien resuelto). Quedaban ~13 `<p>Cargando X...</p>` sueltos en Paciente, Home (Turnos/Datos del turno), Configuración (las 5 tabs), catálogos clínicos, Ficha Inicial, Estudios, Resumen clínico. En botones: **todos** los formularios principales (`PatientFormModal`, `ProfesionalFormModal`, `EspecialidadFormModal`, `ObraSocialFormModal`, `UsuarioFormModal`, `GrupoEvolucionModal`, `ConfiguracionGeneral`, `FichaEstudiosList`, `EvolutionTable`, "Exportar plan de sesiones") ya tenían el patrón `saving`/`disabled`/texto contextual correctamente implementado — el único hueco real era el modal de **Nuevo/Editar turno** en `App.tsx`, sin ningún estado de "en curso" pese a tener 4 rutas de guardado.

**`KineqLoader`** (nuevo, `frontend/src/components/KineqLoader.tsx` + `.css`): reusa el lenguaje visual de `BootScreen` (anillos + isologo) pero con tokens de tema (no fijos) y sin pantalla completa — `size="small"/"medium"/"large"`, `role="status" aria-live="polite"`, texto accesible vía `.sr-only` (default "Cargando"), respeta `prefers-reduced-motion`. Reemplazó los 13 `<p>Cargando...</p>` — ver detalle completo en `docs/architecture.md`, "Loading UX y feedback de acciones".

**Turno modal — estado `saving` agregado** (`App.tsx`): nuevo `savingTurno` (state, para el render de los 4 botones "Guardar"/"Guardar turno"/"Guardar cambios") + `savingTurnoRef` (`useRef`, el guard real contra doble submit). **Bug real encontrado con Playwright, no solo teórico**: 3 clicks sintéticos disparados en el mismo tick de JS (sin ceder el hilo entre ellos — el peor caso de un doble click real) dispararon **3 POST** al backend cuando el guard vivía solo en `state` (`if (savingTurno) return` lee un valor stale por clausura, ya que las 3 invocaciones ocurren antes del primer re-render). Cambiado a un `ref` (se actualiza sincrónicamente): mismo test, 1 solo POST. Se agregó también a `useModalDismiss`/click-outside del modal (no cierra mientras `savingTurno`) y a `.primary-button:disabled`/`.secondary-button:disabled`/`.modal-header-save-mobile:disabled` (sin estilo `:disabled` global previo — los botones deshabilitados no se veían distintos de los habilitados).

**Fix chico #1 — "Hoy" en desktop ahora fuerza Día**: se quitó el `if (isMobile)` de `goToToday` — antes solo mobile forzaba `calendarView` a `'day'`, ahora ambas plataformas. Pedido explícito, no un bug.

**Fix chico #2 — Evoluciones mobile, duplicado de contenido al expandir**: la card colapsada ya muestra el Resumen completo (sin truncar) y el Diagnóstico en mobile — expandir la card igual renderizaba `<EvolucionContent>` completo debajo, repitiendo el mismo texto en un bloque más angosto. Fix: en mobile sin editar, expandir ya no renderiza `EvolucionContent` — solo lo que la card colapsada no muestra (Archivos, si tiene); sin archivos, la fila expandida no se renderiza. Desktop sin cambios (ahí el Resumen colapsado sí trunca, así que `EvolucionContent` sigue aportando algo). Detalle completo en `docs/modules/clinical-history.md`.

**Verificado con Playwright** (desktop 1400×900 y mobile 390×844): `KineqLoader` aparece en Paciente/Configuración/catálogos con delays de red simulados (`page.route` con delay, más determinístico que el throttling de DevTools contra un dev server local) y desaparece al resolver; tabs/header de Configuración siguen visibles mientras solo el área de lista carga; turno modal — botón deshabilitado + texto contextual durante el guardado, modal cierra solo al terminar, 3 clicks sintéticos same-tick → 1 solo POST; dark mode — anillos con color de stroke no transparente (`--color-primary-border`); "Hoy" desde Mes en desktop → Día; Evoluciones mobile — card con Resumen completo expandida sin fila duplicada (0 `.evolution-expanded-row`), texto del resumen presente una sola vez. `tsc -b --force`/`vitest run` (168/168)/`build`/`lint` (mismo único error preexistente de `AuthContext.tsx`) limpios, sin cambios de backend.

### Corrección posterior, misma sesión: 3 fixes chicos más (Estudios, menú contextual de Semana)

**Estudios — tacho de basura desalineado**: en un archivo staged (recién adjuntado, todavía no guardado), el nombre se renderiza como texto suelto sin ningún elemento que ocupe el espacio restante (a diferencia del archivo ya subido, que sí envuelve el nombre en un botón `flex: 1 1 auto`) — nada empujaba el ícono de eliminar hacia la derecha, quedaba pegado al nombre. Fix: `margin-left: auto` en el botón dentro de `.ficha-estudio-staged-archivo-chip`, cubre ambos casos por igual.

**Bug real — menú contextual vacío en Semana**: al hacer click derecho sobre un turno de un día **distinto** al `selectedDate` actual en vista Semana, el menú aparecía como un rectángulo blanco vacío (ni siquiera "Ver Historia Clínica", que nunca debería depender de permisos). Causa: el render del menú buscaba el turno clickeado solo en `turnosState` (los turnos del día seleccionado únicamente) — pero Semana/Mes renderizan sus bloques desde `rangeTurnosState` (el rango completo visible), así que un turno de otro día de la semana no se encontraba ahí, `menuTurno` quedaba `undefined`, y como cada ítem del menú depende de esa variable, ninguno se renderizaba. Fix: la búsqueda ahora cae a `rangeTurnosState` si no lo encuentra en `turnosState` — un solo punto de fix, ya que Día y Semana/Mes comparten el mismo bloque de render del menú contextual. Detalle completo en `docs/modules/appointments.md`.

**Verificado con Playwright**: staged file con el ícono de eliminar a 13px del borde derecho (el padding del item, no pegado al nombre); click derecho sobre un turno de otro día de la semana en vista Semana → menú completo con las 6 acciones esperadas (antes: vacío). `tsc -b --force`/`vitest run` (168/168)/`build` limpios, sin cambios de backend.

### Corrección posterior, misma sesión: "Repetir cada"/"Cantidad de sesiones" no se podían borrar en Recurrencia personalizada

**Bug real, mucho más notorio en mobile**: `CustomRecurrenceModal.tsx` clampeaba ambos inputs numéricos ("Repetir cada", "Cantidad de sesiones") en cada `onChange`, no solo al perder el foco — borrar el dígito hacía `Number('') = 0`, `0 || 1 = 1`, y el input controlado volvía a mostrar "1" en el instante, nunca llegaba a quedar vacío. En desktop pasaba desapercibido (seleccionar todo + sobreescribir en un gesto lo evita), en mobile (borrar primero, escribir después) quedaba visiblemente trabado. Fix: `intervalo`/`cantidad` pasan a `number | ''` (`''` transitorio mientras se escribe, nunca se persiste así — `canConfirm` ya lo excluye), con recuperación a un valor válido en `onBlur` si queda vacío o fuera de rango. Verificado con Playwright en viewport mobile: borrar el campo lo deja vacío de verdad, escribir un valor nuevo funciona, y salir del campo vacío lo recupera a su mínimo. Detalle en `docs/modules/appointments.md`.

**Reporte de Estudios en mobile ("solo deja subir un archivo a la vez") — no era un bug de código**: el botón del screenshot decía "Subir archivo" (singular) — el código local actual ya dice "Subir archivos" (plural) y ambos `<input type="file">` de Estudios ya tienen `multiple` desde la ronda de "Estudios multi-archivo" de esta misma sesión (ver más arriba). Esto indica que la prueba del colega fue contra la versión **desplegada en producción** (`kineqpro.com`, visible en el pie del screenshot), que todavía no tiene ese cambio — no un bug nuevo. Falta: desplegar esta sesión de cambios a producción y volver a probar ahí; si el selector nativo de archivos de iOS sigue restringiendo a uno solo aun con `multiple` presente, sería un comportamiento del picker del sistema operativo (no del código), a confirmar recién después del deploy.
