# Modelo de datos

Fuente de verdad: `apps/api/src/db/schema.ts` (Drizzle). Migraciones SQL
versionadas en `apps/api/drizzle/`.

## Tablas

### Dominio de compras

| Tabla                     | Propósito                                                   |
| ------------------------- | ----------------------------------------------------------- |
| `purchase_requests`       | Solicitudes de compra (una fila por solicitud)              |
| `purchase_request_events` | Auditoría append-only: cada acción deja un evento inmutable |
| `units`                   | Catálogo de unidades de medida (13 en el seed)              |
| `idempotency_keys`        | Claves de idempotencia de creación, TTL 24 h                |
| `mcp_tokens`              | Tokens de agentes MCP (solo hash)                           |

### Auth (Better Auth)

| Tabla          | Propósito                                                   |
| -------------- | ----------------------------------------------------------- |
| `user`         | Usuarios; incluye `role` (`user`/`admin`) asignado por hook |
| `session`      | Sesiones con expiración (12 h)                              |
| `account`      | Cuentas del proveedor auth (OTP no usa password)            |
| `verification` | OTP/verificaciones con expiración (5 min)                   |

## Estados de una solicitud

| Valor interno | Label UI    | Columna kanban |
| ------------- | ----------- | -------------- |
| `solicitado`  | Solicitado  | 1              |
| `en_revision` | En revisión | 2              |
| `en_transito` | En tránsito | 3              |
| `completado`  | Completado  | 4              |

- El enum vive en `packages/shared` (`PURCHASE_STATUSES` / `STATUS_LABELS`) y
  es el mismo en DB, API, UI y tools MCP.
- Transiciones solo por `PATCH /api/admin/requests/:id` (admin) o por la tool
  MCP `compras_update_request` (scope `compras:write`).
- El cierre es por **estado**, nunca por `DELETE`: el runtime no tiene
  privilegio de borrado sobre `purchase_requests`.

## Auditoría append-only

`purchase_request_events` registra cada acción con:

| Columna                     | Contenido                                                                  |
| --------------------------- | -------------------------------------------------------------------------- |
| `request_id`                | Solicitud afectada (`ON DELETE RESTRICT`)                                  |
| `actor_type`                | `user` \| `agent` \| `system`                                              |
| `actor_id`                  | Email del usuario, id del token MCP o `cron:overdue`                       |
| `action`                    | `created`, `updated`, `overdue_notified`, …                                |
| `from_status` / `to_status` | transición de estado (si aplica)                                           |
| `changes`                   | JSON con los campos cambiados (antes/después)                              |
| `ip` / `user_agent`         | metadatos del request (no se registran en eventos de creación de listados) |
| `created_at`                | timestamp                                                                  |

**Garantías:**

- Dos triggers (`purchase_request_events_no_update`,
  `purchase_request_events_no_delete`) bloquean `UPDATE`/`DELETE` fila a fila
  con `SIGNAL SQLSTATE '45000'` — para **cualquier** usuario, incluido el
  admin.
- El runtime solo recibe `SELECT`/`INSERT` sobre la tabla.
- Los triggers **no cubren DDL**: `TRUNCATE` y `DROP TRIGGER` no son DML. Por
  eso el gate `db:verify-security` exige que el runtime no tenga DDL (salvo la
  excepción one-off documentada en SECURITY.md).
- La purga por retención (24 meses) requiere un procedimiento admin auditado
  (drop temporal de triggers), nunca un `DELETE` normal.

## Idempotencia

- Namespace único: `(actor_type, actor_id, operation, key)` con colación
  binaria (evita colisiones por mayúsculas/acentos).
- `key` es un hash SHA-256 (64 hex) derivado del payload; el cliente envía
  `Idempotency-Key` y la UI la regenera si cambia el payload.
- TTL: **24 horas** (`expires_at`). El runtime no tiene `DELETE` sobre
  `idempotency_keys`; la purga la hace el migrador/admin.
- Replay: si la clave ya existe, se devuelve la respuesta guardada con el
  header `Idempotency-Replayed` (sin crear una segunda solicitud).

## Concurrencia optimista (`version`)

- `purchase_requests.version` arranca en 1 y sube en cada actualización.
- `PATCH /api/admin/requests/:id` y la tool MCP `compras_update_request`
  exigen `version` en el body.
- El `UPDATE` es condicional (`WHERE id = ? AND version = ?`): si otro actor
  actualizó primero, no se modifica nada y responde **409** con la versión
  actual; el cliente debe refrescar y reintentar.
- El cron de vencidas también condiciona por `overdueNotifiedAt` leído para no
  pisar la marca en una carrera con el admin.

## Vencidas

- `estimated_delivery_date` (fecha `YYYY-MM-DD`) + estado distinto de
  `completado` ⇒ vencida.
- `overdue_notified_at` marca que el cron ya registró el evento
  `overdue_notified` (una sola vez por fecha estimada).
- Si el admin cambia la fecha estimada, `overdue_notified_at` se resetea a
  `null` para que el cron pueda volver a evaluar.
- El cálculo usa `todayInTimeZone('America/Santiago')` para no depender de la
  zona horaria del servidor.

## Unidades

- Tabla `units` con `id` (texto corto, p. ej. `un`, `kilo`, `n/a`), `label`,
  `sort_order` y `active`.
- Seed idempotente de **13 unidades** (`DEFAULT_UNITS` en shared): Unidad,
  Par, Pack, Caja, Set, Rollo, Metro, Metro cuadrado, Kilo, Litro, Docena,
  100to, N/A.
- `purchase_requests.unit_id` es FK a `units.id`; la API valida que la unidad
  exista y esté activa.
- El seed escribe con el migrador porque el runtime solo puede leer `units`.

## Tokens MCP

| Columna        | Contenido                                                        |
| -------------- | ---------------------------------------------------------------- |
| `id`           | UUID del token (se usa como `actorId` en auditoría)              |
| `name`         | Nombre descriptivo del token                                     |
| `token_hash`   | SHA-256 hex (64 chars, `ascii_bin`); **nunca** el token en claro |
| `scopes`       | Allowlist: `compras:read`, `compras:write` o ambos               |
| `created_by`   | Quién emitió el token                                            |
| `expires_at`   | Obligatorio; máximo 90 días                                      |
| `last_used_at` | Último uso (throttle para no escribir por request)               |
| `revoked_at`   | Revocación; un token revocado o vencido no autentica             |

- Checks en DB: scopes contra allowlist y `expires_at > created_at`.
- El token en claro (`cmp_` + 43 chars) se imprime **una sola vez** al crearlo
  y no se guarda en ningún lado.

## Retención

| Datos                  | Retención | Purga con                        |
| ---------------------- | --------- | -------------------------------- |
| Solicitudes cerradas   | 24 meses  | migrador/admin                   |
| Auditoría              | 24 meses  | procedimiento admin auditado     |
| Claves de idempotencia | 24 horas  | migrador/admin                   |
| Tokens MCP             | 90 días   | expiración + revocación          |
| Sesiones expiradas     | diaria    | job de mantenimiento             |
| OTP/`verification`     | 5 minutos | automática al vencer             |
| Usuarios dados de baja | —         | desactivar/anonimizar, no borrar |

## Índices relevantes

- `purchase_requests`: `status`, `project`, `urgency`, `requester_id`,
  `created_at`, `estimated_delivery_date`.
- `purchase_request_events`: `request_id`, `created_at`.
- `idempotency_keys`: único `(actor_type, actor_id, operation, key)`,
  `expires_at`, `request_id`.
- `session`: `user_id`, `expires_at`.
