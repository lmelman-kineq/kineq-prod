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
## Registro, prueba y suscripción (implementado)

- El registro público (`/auth/register`, pantalla "Creá tu consultorio"; desde la landing `app.kineqpro.com/?registro`) crea el consultorio en `PRUEBA` por 3 meses.
- Estados de cuenta (`Consultorio.estadoCuenta`): `CORTESIA` (consultorios previos al registro público; nunca se bloquean, plan asignado a mano), `PRUEBA`, `ACTIVA`, `SUSPENDIDA`.
- Prueba vencida o suspendida: la app queda en **solo lectura** (402 `SUSCRIPCION_REQUERIDA` en toda escritura de `/api`, salvo `/api/suscripcion`) y la página pública de reservas deja de estar disponible. Los datos siempre se pueden ver y exportar.
- Suscripción: Configuración → Plan. Débito automático mensual con Mercado Pago (preapproval) cobrado en la cuenta de Kineq (`MP_ACCESS_TOKEN`). Si se suscribe durante la prueba, el primer débito es al terminarla. El webhook `subscription_preapproval` (o la vuelta con `preapproval_id`) verifica referencia, monto y moneda y activa el plan; `paused`/`cancelled` suspende.
- Límites: Esencial hasta 3 profesionales activos, Consultorio hasta 10, Institucional sin límite (se activa a mano). Solo aplican con plan `ACTIVA`. Precios y límites en `backend/src/suscripcion.ts` (`PLANES`).
