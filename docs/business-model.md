# Kineq - Business Model and Plans

## Licensing Logic

Kineq plans scale based on:
- Number of active professionals
- Number of administrative users
- Number of locations
- Advanced features
- WhatsApp usage
- Support level
- Integrations
- Onboarding needs

The main pricing driver should be the number of active professionals, not every system user.

## Plans

### Kineq Esencial

For independent kinesiologists.

Includes:
- 1 professional
- 1 administrative user
- Appointment calendar
- Patient records
- Basic clinical history
- Session evolution notes
- Online booking link
- Basic reminders

### Kineq Consultorio

For small practices.

Includes:
- Up to 3 professionals
- 2 administrative users
- Multiple calendars
- Complete clinical history
- WhatsApp reminders
- Appointment confirmation
- Waiting list
- File attachments
- Basic reports

### Kineq Centro

For medium-sized centers.

Includes:
- Up to 10 professionals
- Multiple administrative users
- Roles and permissions
- Multiple locations
- Advanced reports
- Metrics by professional
- Treatment protocols
- Digital consent forms
- Advanced follow-up
- Data export
- Priority support

### Kineq Institucional

For sanatoriums, clinics, and large institutions.

Includes:
- Custom number of professionals
- Multi-location support
- Advanced integrations
- Audit logs
- Advanced security
- SLA
- Team training
- Custom implementation
- Management dashboards
- Dedicated support
## Freemium: registro, plan Gratis y suscripción (implementado)

- El registro público (`/auth/register`, pantalla "Creá tu consultorio"; desde la landing `app.kineqpro.com/?registro`) crea el consultorio en `GRATIS`: no vence y nunca se bloquea.
- Estados de cuenta (`Consultorio.estadoCuenta`): `GRATIS`, `ACTIVA` (plan pago vigente), `CORTESIA` (consultorios previos al registro público: todas las funciones, sin límite), y legados `PRUEBA` (registros previos al freemium: funciones pagas hasta `pruebaHasta`, después = Gratis) y `SUSPENDIDA` (= Gratis).
- "Plan pago" = `tienePlanPago()` en `backend/src/suscripcion.ts`: CORTESIA, ACTIVA o PRUEBA vigente.
- Funciones 👑 (solo plan pago), validadas en el backend con 402 `PLAN_REQUERIDO`: estadísticas (`/api/estadisticas`), cobro de señas (activar `senaActiva`; sin plan pago la reserva online sigue, sin seña) y más de 1 profesional activo (409 `LIMITE_PLAN`). Pendientes de gatear: recordatorios por WhatsApp, recepción/usuarios adicionales, roles avanzados; IA y seguridad avanzada aún no existen.
- Suscripción: Configuración → Plan. Débito automático mensual con Mercado Pago (preapproval) cobrado en la cuenta de Kineq (`MP_ACCESS_TOKEN`). El webhook `subscription_preapproval` (o la vuelta con `preapproval_id`) verifica referencia, monto y moneda y activa el plan; `paused`/`cancelled` vuelve a `GRATIS`.
- Límites de profesionales activos: Gratis 1, Esencial 3, Consultorio 10, Institucional sin límite (se activa a mano). Precios y límites en `backend/src/suscripcion.ts` (`PLANES`, `GRATIS_MAX_PROFESIONALES`).
