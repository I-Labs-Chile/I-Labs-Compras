# ADR 0006 — Rol admin para kanban y solicitudes cerradas

## Contexto

El kanban de compras y la tabla de solicitudes cerradas (con export CSV)
muestran solicitudes de **todos** los usuarios, incluyendo datos de contacto y
montos. No puede estar disponible para cualquier usuario autenticado del
dominio.

## Decisión

- Rol `admin` en `user.role` (enum `user`/`admin`), asignado en el servidor
  por el hook `user.create.before` a partir de `ADMIN_EMAILS`.
- El rol es `input: false`: **nunca** lo envía ni lo puede modificar el
  cliente.
- Guards `requireAdmin` sobre `/api/admin/*` (board, list, closed, CSV,
  PATCH) y sobre las rutas web `/compras` y `/cerradas`.
- El rail de navegación se filtra por rol: un `user` no ve esas entradas.
- `npm run db:sync-admins` promueve emails existentes de `ADMIN_EMAILS`;
  **no degrada** a nadie (quienes salen de la lista conservan el rol y se
  cambian a mano).
- Rate limits diferenciados para admin: lecturas 120/min, escritura 60/min,
  CSV 5/hora.

## Alternativas

- **Roles granulares (viewer/editor/owner):** más flexible, pero no hay caso
  de uso hoy; se puede agregar después sin romper el contrato.
- **Todo el dominio ve todo:** expone PII y montos de todos los compañeros;
  inaceptable.
- **Admin por variable de entorno sin columna en DB:** no permite consultar
  el rol en sesión ni auditá por usuario; la columna en DB es la fuente de
  verdad.
- **Permisos por proyecto:** el catálogo de proyectos es texto libre, no hay
  estructura de equipos que lo sustente hoy.

## Consecuencias

- Dos guards (`requireAuth`, `requireAdmin`) centralizados en middleware.
- Cambios de rol son operativos (editar `ADMIN_EMAILS` + `db:sync-admins` o
  UPDATE manual), no de código.
- El CSV y el kanban quedan tras doble barrera: sesión admin + rate limit
  acotado.
- **Sin MFA para admin** queda como riesgo documentado (ver
  [ADR 0002](0002-email-otp-en-lugar-de-magic-link.md) y
  [auth.md](../architecture/auth.md)).
- La autorización de rutas admin hoy se verifica con tests de integración y
  verificación manual; falta un test permanente en CI (deuda registrada).

## Estado

Aceptada

## Fecha

2026-11-27
