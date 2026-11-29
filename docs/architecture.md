# Architecture

Kineq is organized as a monorepo with two main applications:

- Backend API
- Frontend web app

The backend owns:
- Authentication
- Authorization
- Database access
- Business rules
- Integrations
- Notifications

The frontend owns:
- User interface
- Forms
- Calendars
- Dashboards
- Patient views
- Clinical record views

## Archivos: Vercel Blob, upload directo cliente → Blob con OIDC (implementado)

Cuatro superficies suben archivos hoy: imágenes de Evolución, archivo adjunto de Estudio, foto de Usuario, foto de Paciente. Todas comparten la misma infraestructura, no hay implementaciones separadas.

**Por qué no pasan por la función Serverless del backend**: Vercel limita a ~4.5MB el body de un request a una Serverless Function — un límite de la *plataforma*, no de esta app. Los límites propios de Kineq son más grandes (10MB por imagen de Evolución, hasta 150MB en una carga de 15 imágenes; 15MB Estudio; 5MB foto) — con el archivo pasando por el backend (`multer` + `Buffer`, como funcionaba antes), cualquier archivo real por encima de ~4.5MB nunca llegaba ni a esta función, con o sin token configurado.

**Solución — upload directo navegador → Vercel Blob**: el archivo nunca pasa por la función Serverless, así que el límite de 4.5MB no aplica. Tres pasos, iguales en las 4 superficies:

1. **`POST .../upload-token`** (o `.../upload-tokens`, plural, solo para imágenes de Evolución que pueden ser varias en una operación): el backend valida todo lo que antes validaba en el `POST` único (recurso existe, permisos/rol/vínculo profesional, formato MIME permitido, tamaño máximo, cupo de 15 imágenes por evolución), arma un `pathname` único (`withUniqueSuffix()`, `blobStorage.ts` — un `crypto.randomUUID()` antes del nombre original) y emite una **URL de subida (`PUT`) firmada y de un solo uso** (`issueSignedToken()` + `presignUrl()`, `@vercel/blob`) acotada a ese `pathname` exacto — nunca a "cualquier lugar del store".
2. El navegador sube el archivo **directo** a Vercel Blob con un `fetch(presignedUrl, { method: 'PUT', body: file, headers: {...} })` crudo (`frontend/src/services/api.ts` → `uploadFileViaClientToken()`/`putToPresignedUrl()`), sin pasar por el backend. El frontend no depende de ningún paquete de Vercel Blob — la única lógica del lado del cliente es un `fetch` PUT plano.
3. **`POST .../confirm`**: el backend vuelve a validar permisos (nunca confía en la validación del paso 1 sola) y en que el pathname devuelto por el cliente empiece con el prefijo esperado para ese recurso (defensa en profundidad) — recién ahí crea/actualiza la fila en MySQL con la referencia (`pathname` + metadata), igual que antes.

**Autenticación — OIDC del deployment, no un token estático**: el store conectado a `kineq-api` provee `BLOB_READ_WRITE_TOKEN_STORE_ID` (el store id) — corriendo dentro de Vercel, cada invocación de Function ya trae `VERCEL_OIDC_TOKEN` inyectado automáticamente por la plataforma, sin ninguna configuración manual. El SDK (`@vercel/blob@2.8.0`) usa OIDC en cuanto se le pasa `storeId` explícitamente a cualquier llamada (`del`, `get`, `issueSignedToken`) — nunca de forma implícita. `getBlobStoreId()` (`blobStorage.ts`) centraliza la lectura de esa variable y falla con un error claro si no está seteada. **`BLOB_READ_WRITE_TOKEN` ya no se lee en ningún lado del código** (confirmado: cero referencias a `process.env.BLOB_READ_WRITE_TOKEN` fuera de esta nota) — no hace falta generarlo, rotarlo ni configurarlo en ningún ambiente.

**Causa real de que los uploads fallaran aunque el store ya estuviera conectado al proyecto**: la implementación anterior (`generateClientTokenFromReadWriteToken`, `@vercel/blob/client`) nunca pasaba `storeId` a ninguna llamada del SDK — dependía enteramente del fallback por default a `process.env.BLOB_READ_WRITE_TOKEN`, que **nunca estuvo configurado en ningún ambiente** (ver historial de este archivo). Conectar un store a un proyecto en Vercel agrega `BLOB_READ_WRITE_TOKEN_STORE_ID`/`BLOB_READ_WRITE_TOKEN_WEBHOOK_PUBLIC_KEY` automáticamente, pero **ninguna de las dos es por sí sola una credencial utilizable** sin pasar explícitamente `storeId` al SDK (para OIDC) — de ahí que el store apareciera "conectado" y los uploads siguieran fallando. No fue un bug de código en las 4 superficies, fue una capa de autenticación (OIDC) nunca activada explícitamente.

**Nota de seguridad — resuelta (antes sin verificar)**: la implementación anterior no podía confirmar que `access: 'private'` quedara forzado del lado del servidor (el tipo de `generateClientTokenFromReadWriteToken` no exponía ningún campo `access`, ver commits previos). Con `presignUrl()`, `access` es un parámetro **explícito y obligatorio** de la llamada que arma la URL firmada — el nivel de acceso queda codificado en la firma misma, verificable por el propio tipo del SDK, ya no es una expectativa sin confirmar.

- **Storage**: [`@vercel/blob`](https://vercel.com/docs/storage/vercel-blob) `2.8.0` (backend únicamente — ya no es dependencia del frontend). Nunca binarios en MySQL — cada tabla/columna relacionada guarda solo `pathname` (clave dentro del blob store) + metadata (`nombreOriginal`, `mimeType`, `sizeBytes`).
- **Helpers compartidos** (`backend/src/blobStorage.ts`): `issuePresignedUploadUrl()` (URL de `PUT` firmada, reemplaza a `issueClientUploadToken()`), `withUniqueSuffix()`, `deleteFromBlob()`, `streamBlobToResponse()`, `getBlobStoreId()` (interno) — usados por las 4 rutas, nunca se llama a `del`/`get`/`issueSignedToken`/`presignUrl` de `@vercel/blob` directamente desde una ruta. `uploadToBlob()` (`put()` server-side directo) se eliminó por quedar sin ningún uso real — las 4 superficies ya subían todas vía client-direct-upload. `backend/src/uploadMiddleware.ts` (multipart vía `multer`) ya estaba eliminado de una ronda anterior.
- **Nunca la URL cruda de Vercel Blob al frontend**: cada recurso sigue exponiendo su propia ruta `.../contenido` (`GET`) para *leer* — valida consultorio/paciente/dueño y recién ahí llama a `get()` (con `storeId`, vía OIDC) y hace streaming de la respuesta. Sin cambios acá. Ver `AuthorizedImg.tsx` (imágenes) y `openAuthorizedFile()` en `services/api.ts` (archivos no-imagen, ej. PDF de un Estudio).
- **Logging técnico**: cada `catch` de `/upload-token(s)` loguea `[blob] issue upload url failed` con `resource`/el id del recurso/`errorCode`/`message` — nunca el token/URL firmada ni ninguna credencial. El cliente solo ve "No se pudo subir el archivo. Volvé a intentar."
- Detalle por superficie (modelo, endpoints, límites): `docs/modules/clinical-history.md` (Evolución y Estudio) y `docs/modules/users-and-roles.md`/`docs/modules/patients.md` (foto de Usuario/Paciente).

### Environment Variables

Solo una variable propia de Blob, y **Vercel la agrega sola** al conectar el store al proyecto — nunca hace falta copiarla a mano ni generarla:

- `BLOB_READ_WRITE_TOKEN_STORE_ID` — el store id. Junto con `VERCEL_OIDC_TOKEN` (inyectado por la plataforma en cada invocación dentro de Vercel, nunca configurable a mano) alcanza para autenticar todas las operaciones del SDK.
- `BLOB_READ_WRITE_TOKEN_WEBHOOK_PUBLIC_KEY` — no se usa en este proyecto (ver "Por qué no se usó el callback `onUploadCompleted`" más abajo); no es un secreto de escritura, nunca sirve como reemplazo de nada de lo anterior.
- `BLOB_READ_WRITE_TOKEN` (el token estático viejo) — **ya no se lee en ningún lado del código**. No hace falta configurarlo. Si existe una variable con este nombre agregada a mano en algún ambiente y no corresponde a una credencial real del store conectado, no se usa para nada — es seguro dejarla o borrarla.

**Local development** (no es el objetivo principal — la app funciona igual sin Blob configurado en local, la subida solo falla con un mensaje amigable): no hay `VERCEL_OIDC_TOKEN` corriendo `npm run dev` fuera de Vercel. Para probar Blob en local, preferir `vercel link` + `vercel env pull` (trae las variables reales del proyecto a un `.env.local`) en vez de copiar valores de Production al repo a mano. `backend/.env` documenta esto en el bloque de `BLOB_READ_WRITE_TOKEN_STORE_ID`.

**Por qué no se usó el callback `onUploadCompleted`/webhook de Vercel para confirmar el upload**: Vercel puede notificar al backend cuando termina un upload vía un callback HTTP que dispara hacia la función desplegada — pero ese callback nunca llega en desarrollo local (Vercel no puede alcanzar `localhost`), lo que hubiera dejado el flujo roto en dev. En su lugar, es el **propio cliente** el que llama a `/confirm` explícitamente después de que el `fetch` PUT resuelve en el navegador — funciona igual en local y en producción, sin depender de que Vercel pueda alcanzar el backend por su cuenta.

### Producción — pasos manuales pendientes

- El store `kineq-files` ya está conectado (Private) a `kineq-api` — no hace falta reconectarlo ni migrarlo, la conexión ya provee `BLOB_READ_WRITE_TOKEN_STORE_ID` automáticamente.
- **Redeploy requerido**: como con cualquier cambio de código, hay que desplegar esta versión de `kineq-api` para que el flujo OIDC quede activo — `VERCEL_OIDC_TOKEN` ya se inyecta solo en cada invocación una vez desplegado, no hace falta ninguna variable de entorno nueva a mano.
- No hace falta tocar Environment Variables en el dashboard de Vercel para este cambio — `BLOB_READ_WRITE_TOKEN_STORE_ID` ya está ahí desde que se conectó el store.
- **Prueba real pendiente en el deployment de Vercel** (no se pudo verificar contra la infraestructura real desde este entorno de desarrollo): subir una imagen de Evolución, un archivo de Estudio, una foto de Paciente y una foto de Usuario; confirmar que cada uno aparece en el Blob Store, que la fila en MySQL tiene el `pathname` correcto, que la miniatura/preview carga en la UI, y que eliminar hace desaparecer el archivo del store.

## PDFs generados en cliente (implementado)

Distinto del punto anterior: un PDF generado *on demand* (nunca persistido, nunca pasa por Vercel Blob) se arma **enteramente en el navegador** con `jspdf` (única dependencia agregada, sin plugin de tablas). Primer y único caso hoy: "Exportar plan de sesiones" del paciente (ver `docs/modules/patients.md`) — toma datos ya cargados/scopeados por endpoints existentes (`GET /api/turnos`, `GET /api/pacientes/:id`, `GET /api/consultorio`), nunca requiere un endpoint nuevo ni backend adicional. Si una futura funcionalidad necesita un PDF con datos que el cliente no tiene ya cargados de forma segura, evaluar en ese momento si conviene generarlo en el backend en cambio — este patrón (cliente) asume que todos los datos ya pasaron por endpoints scopeados por `consultorioId`.

## Loading UX y feedback de acciones (implementado)

**Loader reusable de Kineq** (`frontend/src/components/KineqLoader.tsx` + `KineqLoader.css`): reemplaza los textos sueltos `<p>Cargando X...</p>` que quedaban perdidos arriba a la izquierda de un espacio en blanco. Reusa el mismo lenguaje visual que `BootScreen` (anillos SVG + isologo Kineq) pero como componente independiente, con tokens de tema (claro/oscuro vía `--color-primary`/`--color-primary-border`/`--color-primary-hover`) en vez de los colores fijos de `BootScreen` (que sigue siendo pantalla completa, solo para el arranque — ver `docs/ui/loading-animation-reference.md`, "Do not appear during normal internal route changes"; `KineqLoader` es exactamente lo contrario: nunca pantalla completa, siempre dentro de un contenedor existente).

- **Tamaños**: `size="small"` (36px, actualizaciones en background dentro de una vista ya renderizada — ej. "Cargando turnos..." en Día/Semana/Mes mientras el rango de fechas cambia, "Cargando datos del turno..." en el panel lateral), `size="medium"` (64px, contenido de una tab/sección — Configuración, Ficha Inicial, Estudios, catálogos clínicos), `size="large"` (112px, carga inicial de una página completa — Paciente).
- **Accesibilidad**: `role="status" aria-live="polite"` en el contenedor, un `label` (default `"Cargando"`) en un `<span className="sr-only">` — el lector de pantalla nunca depende solo de la animación visual, y la animación decorativa (anillos) queda con `aria-hidden`.
- **`prefers-reduced-motion`**: la rotación/pulso de los anillos solo se aplica dentro de `@media (prefers-reduced-motion: no-preference)` — sin esa preferencia, los anillos quedan estáticos (mismo criterio que `BootScreen`).
- **Dónde se usa**: Paciente (`.patient-detail-page--loading`, `size="large"`), Home/Turnos (`size="small"`, en Día/Semana/Mes y en "Datos del turno"), Configuración (todas las tabs, `.tab-content-loading`, `size="medium"`), catálogos clínicos (`.catalogo-drawer-loader`, `size="medium"`), Ficha Inicial, Estudios, Resumen clínico. **No se tocó** Turnos/Pacientes/Estadísticas, que ya usaban `Skeleton.tsx` (shimmer) — un patrón visualmente ya resuelto, sin motivo para reemplazarlo.

**Feedback de botones que disparan una acción asíncrona**: la convención ya establecida en la mayoría de los formularios (`PatientFormModal`, `ProfesionalFormModal`, `EspecialidadFormModal`, `ObraSocialFormModal`, `UsuarioFormModal`, `GrupoEvolucionModal`, `ConfiguracionGeneral`, `FichaEstudiosList`, `EvolutionTable`, "Exportar plan de sesiones") es un estado `saving`/`exportingPlan` que: deshabilita el botón de submit, cambia su texto a algo contextual ("Guardando...", "Creando...", "Generando..."), y se resetea en un `finally` (tanto éxito como error). El único hueco real encontrado era el modal de **Nuevo/Editar turno** (`App.tsx`) — sin ningún estado de "en curso" pese a tener 4 rutas de guardado (individual, serie, edición única, edición "y los siguientes", más los reintentos que disparan los diálogos de confirmación de superposición/alcance de serie). Se agregó `savingTurno` (state, para el render de los botones) + `savingTurnoRef` (`useRef`, el guard real).

**Por qué un ref y no solo el state para el guard**: dos clicks (o un tap + un click sintético) que llegan en el mismo tick de JS invocan el handler dos veces *antes* de que React re-renderice con `saving=true` — ambas invocaciones leen el mismo valor stale de `saving` por clausura y ambas pasan el guard `if (saving) return`, disparando dos requests. Confirmado con Playwright disparando 3 clicks sintéticos sin ceder el hilo entre ellos: con el guard basado en `state`, las 3 llegaban al backend; con un `ref` (que se actualiza sincrónicamente, sin esperar un render), solo la primera. Los formularios existentes (arriba) no tienen este problema porque además de `disabled={saving}` alcanza con que el usuario real casi nunca dispara dos eventos de click en el mismo tick de JS — pero es una suposición implícita que vale la pena tener documentada si se agrega un nuevo formulario con este patrón: **el guard de doble-submit debe vivir en una ref, el state solo maneja el render**.

**Diálogo de confirmación genérico** (`ConfirmDialog`/`SerieScopeDialog`, ambos en `App.tsx`, usados por Eliminar turno/paciente/evolución, desactivar usuario, etc.): deliberadamente sin cambios — cierra sincrónicamente al confirmar y dispara `onConfirm()` como fire-and-forget, sin esperar a que la operación async termine. Evaluado agregarle un estado de "confirming" genérico (hubiera cubierto "Eliminando..." en todos los usos de una sola vez) pero se descartó por desproporcionado para esta ronda: el riesgo real de doble-submit ahí es bajo (reabrir el diálogo no dispara una segunda request, solo permite volver a confirmar deliberadamente) y el cambio tocaría la firma de `onConfirm` en todos sus ~10 usos actuales.

## Título de la app

**Actualización (implementado)**: `frontend/index.html` tenía `<title>frontend</title>` (el default de Vite, nunca actualizado) — visible como el nombre de la pestaña del navegador en todo ambiente, dev y producción. Cambiado a `<title>Kineq</title>`. No hay ningún `document.title` dinámico en el resto del frontend que lo sobrescriba en tiempo de ejecución.
## Notificaciones de turnos por WhatsApp (implementado — apagado por defecto)

WhatsApp Cloud API oficial de Meta, llamada directa desde el backend (sin Make/Twilio). Archivos: `backend/src/whatsapp.ts` (config, teléfonos, plantillas, cliente HTTP), `backend/src/whatsappNotificaciones.ts` (procesador + `GET /cron/whatsapp`), `backend/src/whatsappPrueba.ts` (envío manual). Sin cambios en frontend ni en las rutas de turnos.

**Cómo decide qué enviar**: no hay hooks en crear/editar/cancelar turno. Cada ejecución del procesador detecta a partir del estado vigente de `Turno`:

| Tipo | Se detecta cuando | Plantilla (default, `es_AR`) | Parámetros |
|---|---|---|---|
| `RESERVA` | **Desactivado (2026-11-28)**: un turno creado por el consultorio desde Kineq no lleva aviso de reserva. Reservado para la futura autoreserva del paciente desde una página pública (marcar el origen del turno y detectar solo esos) | `kineq_turno_reservado_utility` | paciente, fecha, hora, profesional, consultorio |
| `RECORDATORIO_24H` | `ASIGNADO` y `inicio − 24 h` cayó en los últimos 30 min | `kineq_recordatorio_24h_es` | paciente, fecha, hora, profesional, consultorio |
| `RECORDATORIO_2H` | ídem con `inicio − 2 h` | `kineq_recordatorio_2h_es` | paciente, hora, profesional, consultorio |
| `CANCELACION` | `CANCELADO` desde `WHATSAPP_EVENTOS_DESDE`, todavía futuro | `kineq_turno_cancelado_es` | paciente, fecha, hora, consultorio |

Fecha/hora se formatean en `Consultorio.zonaHoraria` (ej. "martes 3 de noviembre", "14:30"). Nunca datos clínicos ni obra social.

**Reglas**: solo pacientes activos con `Paciente.whatsappOptInAt` (consentimiento; `null` = nunca se envía, aunque tenga teléfono). **Excepción configurable (2026-11-28)**: con `WHATSAPP_REQUIRE_OPT_IN=false` se envía a todo paciente activo con teléfono válido, sin consentimiento registrado — decisión del consultorio; riesgo: la política de WhatsApp Business exige opt-in y los bloqueos/reportes de pacientes bajan la calidad del número. No se avisan reservas/cancelaciones anteriores al opt-in (sin ráfaga retroactiva al habilitar). Reserva con menos anticipación que el recordatorio → ese recordatorio no se envía. Reprogramar: los recordatorios siguen al horario nuevo; no se reenvía la confirmación de reserva (no hay plantilla de reprogramación). Edición irrelevante: nada. Eliminar (`eliminadoAt`), pasar a otro estado o archivar al paciente (que cancela sus turnos sin aviso de cancelación): el turno deja de detectarse o se descarta al revalidar. Un `DELETE` físico de paciente arrastra las filas por cascada. Horario de silencio 22–8 hora local: no se envía nada; lo que vence durante el silencio (ej. el de 24 h de un turno de las 7:30, el de 2 h de uno de las 9:30) sale en la primera corrida después de las 8:00, siempre que el turno no haya empezado. Solo se pierde el de 2 h de un turno que empieza antes de las 8:00 (ya no tiene sentido).

**Eventos sin ventana de antigüedad**: reservas y cancelaciones se avisan si ocurrieron después de `WHATSAPP_EVENTOS_DESDE` (marca de activación, obligatoria para la automatización) y el turno sigue futuro y en ese estado — no se pierden por un cron poco frecuente, el silencio nocturno o una pausa del procesador, y nunca se mandan cancelaciones/reservas históricas. El procesador ve estados, no cada transición: crear y cancelar entre dos corridas manda solo la cancelación; cancelar y reabrir entre dos corridas no manda nada (no cambió nada). Límite conocido: si la cancelación ya se avisó y el turno se reabre (`CANCELADO → ASIGNADO`), no hay aviso de reapertura (no hay plantilla; el unique impide repetir la reserva) — el recordatorio de 24 h sí sale y lo deja claro; mientras tanto, avisar desde el consultorio.

**Series**: la 1ra ocurrencia se confirma al crear la serie; cada una de las siguientes, cuando falta ≤ 7 días, además de sus recordatorios. No se confirman todas juntas: hasta 60 plantillas seguidas al mismo número chocan con el límite de Meta por destinatario (131056) y con los topes de Marketing (131049). Para informar el cronograma completo de una vez haría falta una plantilla de serie (no existe hoy).

**Idempotencia y fallos** (tabla `NotificacionWhatsapp`, unique `(turnoId, tipo, turnoInicio)`): el envío se reclama insertando la fila; ejecuciones repetidas o concurrentes chocan contra el unique. Justo antes de llamar a Meta se relee el turno (mismo consultorio, mismo horario, estado elegible, consentimiento, teléfono válido, allowlist). Estados: `ACEPTADA` (Meta devolvió `wamid`; **no** significa entregado ni leído — no hay webhook de estados), `PENDIENTE` (error temporal, hasta 3 intentos con backoff 5/10 min), `FALLIDA` (permanente: plantilla no aprobada, parámetros, límite de marketing 131049...), `INCIERTA` (timeout o función interrumpida: **nunca se reintenta sola**, revisar a mano), `DESCARTADA` (no correspondía al revalidar; motivo en `ultimoError`). Error de token (401/190) corta el lote.

**Plantillas Marketing**: hoy Meta las clasifica como Marketing. No se bloquea por eso y el payload no manda `category`, pero Marketing tiene otra tarifa y Meta puede no entregar si el usuario ya recibió demasiados mensajes de marketing (código 131049, se registra `FALLIDA`). Para pasar a versiones Utility solo hay que cambiar `WHATSAPP_TEMPLATE_*`.

### Variables de entorno

Ver `backend/.env.example`. Flags separados, todos fail-closed: `WHATSAPP_ENABLED` (cualquier envío real), `WHATSAPP_AUTOMATION_ENABLED` (procesador), `WHATSAPP_TEST_MODE` (allowlist `WHATSAPP_ALLOWED_RECIPIENTS`; se apaga solo con `false`). Credenciales `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_API_VERSION`. `CRON_SECRET` (≥ 16 caracteres) para la ruta de cron. El token nunca llega al frontend, a logs ni a `ultimoError`; los teléfonos se loguean enmascarados.

### Activación (pasos manuales, en orden — cada uno requiere aprobación explícita)

1. **Migración, ANTES de desplegar el código**: `20261029120000_whatsapp_notificaciones` (aditiva: tabla nueva + columna nullable en `Paciente`). El cliente Prisma nuevo lee `Paciente.whatsappOptInAt` en toda consulta de pacientes: desplegar `kineq-api` sin la migración rompe todo lo que lista o abre pacientes, aunque WhatsApp esté apagado. Orden: `npx prisma migrate status` (contra Aiven) → `npx prisma migrate deploy` → deploy. Verificada reproduciendo el historial completo desde cero en una base local descartable: resultado idéntico al schema. `migrate deploy` aplica además cualquier migración anterior que falte en Aiven (revisar el `status`). El envío manual de prueba (`whatsapp:prueba`) no usa la base: no necesita la migración en ningún lado.
2. **Prueba manual** (cuando Meta apruebe las plantillas): en `backend/.env` local, credenciales + `WHATSAPP_ALLOWED_RECIPIENTS`. `npm run whatsapp:prueba -- RESERVA` muestra el payload sin enviar; con `WHATSAPP_ENABLED=true`, `npm run whatsapp:prueba -- RESERVA --enviar` envía uno real. El destino siempre tiene que estar en la allowlist.
3. **Procesador en modo prueba**: paciente de prueba con el teléfono autorizado y `whatsappOptInAt` seteado a mano (no hay UI todavía: `UPDATE Paciente SET whatsappOptInAt = NOW(3) WHERE id = ...`), `WHATSAPP_AUTOMATION_ENABLED=true`, `WHATSAPP_TEST_MODE=true`, `WHATSAPP_EVENTOS_DESDE=<ahora, ISO UTC>`. Invocar: `curl -H "Authorization: Bearer $CRON_SECRET" https://<backend>/cron/whatsapp`.
4. **Producción real**: `WHATSAPP_TEST_MODE=false` + definir cómo se registra el consentimiento de cada paciente. No está hecho.

### Vercel Cron (preparado, NO activado)

**Estado (2026-11-15)**: `kineq-api` estaba en Hobby (visto en el dashboard el 2026-10-30) y se pasa a Pro. Pro no requiere cambios de código ni redeploy por sí solo; habilita el cron cada 5 minutos. El procesador, la ruta protegida, la idempotencia, la zona horaria, el normalizador de teléfonos y el consentimiento ya están implementados (secciones de arriba). Lo que falta para usarlo es solo decisión y configuración: plantillas aprobadas, definir cómo se registra el consentimiento de cada paciente (hoy solo por SQL), variables de entorno en Vercel y el `vercel.json` de abajo (que sí requiere deploy).

Pasos al activar, en orden y cada uno con aprobación: (1) cargar en Vercel `CRON_SECRET` y las `WHATSAPP_*` con `WHATSAPP_ENABLED=false`; (2) crear `backend/vercel.json` y desplegar: el cron corre pero devuelve `deshabilitado`; (3) prueba manual (`npm run whatsapp:prueba`); (4) `WHATSAPP_ENABLED=true` + `WHATSAPP_AUTOMATION_ENABLED=true` + `WHATSAPP_EVENTOS_DESDE` con `WHATSAPP_TEST_MODE=true`; (5) recién después, modo prueba apagado.

**Cron agregado en `backend/vercel.json` (2026-11-28)**, cada 5 min. Con la configuración incompleta o los flags apagados, cada corrida responde `deshabilitado`/`configuracion_incompleta` y no envía nada. Contenido:

```json
{ "crons": [{ "path": "/cron/whatsapp", "schedule": "*/5 * * * *" }] }
```

- **Pro**: `*/5 * * * *` (cada 5 min, en UTC) encaja con la tolerancia default de 30 min.
- **Hobby**: solo una vez por día (`0 12 * * *`); una expresión más frecuente hace fallar el deploy. Con una sola corrida diaria, los recordatorios de 24 h/2 h solo salen si su ventana coincide con esa corrida, así que en la práctica no sirven. Opciones: pasar a Pro, invocar la ruta a mano con curl, o subir mucho `WHATSAPP_TOLERANCIA_MINUTOS` (y aceptar avisos corridos de hora). No usar `setInterval` (serverless).
- Vercel manda `Authorization: Bearer $CRON_SECRET` si la variable existe en el proyecto. La ruta no confía en el User-Agent. Las corridas superpuestas o duplicadas las absorbe el unique.
