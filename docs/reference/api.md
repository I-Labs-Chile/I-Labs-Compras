# API

Todos los endpoints bajo `/api/*` (y `/mcp` para agentes). Los contratos de
respuesta están definidos con Zod en `packages/shared/src/requests.ts` y
`packages/shared/src/health.ts`: **esos schemas son la fuente de verdad**;
este documento es el mapa.

- Formatos (fechas, moneda, errores, cursor): [formats.md](formats.md).
- Autenticación y rate limits: [architecture/auth.md](../architecture/auth.md).
- Tools MCP: [architecture/mcp.md](../architecture/mcp.md).

## Convenciones globales

- JSON con `Content-Type: application/json`; respuestas autenticadas con
  `Cache-Control: no-store`.
- Escrituras exigen `Origin` en `TRUSTED_ORIGINS` (si no → `403`).
- Errores con envelope `{ error, fields?, message? }`.
- Rate limit con `429` + `Retry-After`.
- Límites de body: 16 KB (`request-otp`), 32 KB (creación/PATCH), 64 KiB
  (`/mcp`).

## Salud

| Método | Ruta          | Auth | Descripción                                      | Respuesta                                              |
| ------ | ------------- | ---- | ------------------------------------------------ | ------------------------------------------------------ |
| GET    | `/api/health` | No   | Liveness: no toca la DB                          | `200 {status:'ok', service, version, timestamp}`       |
| GET    | `/api/ready`  | No   | Readiness: ping a MySQL (timeout 2 s, caché 5 s) | `200 {status:'ready'}` \| `503 {status:'unavailable'}` |

`/api/ready` nunca expone host, usuario ni credenciales.

## Autenticación

| Método | Ruta                          | Auth   | Descripción                                                                                                                                       |
| ------ | ----------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/request-otp`            | Origin | Solicita código de 6 dígitos. Body `{email}` → `200 {ok:true}` (siempre, anti-enumeración); `403` sin Origin; `429` rate limit; `413` body grande |
| POST   | `/api/auth/sign-in/email-otp` | Origin | Login. Body `{email, otp}` → sesión (cookie)                                                                                                      |
| GET    | `/api/auth/get-session`       | Cookie | Sesión actual (Better Auth)                                                                                                                       |
| POST   | `/api/auth/sign-out`          | Cookie | Cierra sesión                                                                                                                                     |
| GET    | `/api/me`                     | Sesión | `200 {user:{id,email,name,role}}` o `401`                                                                                                         |

- Endpoints Better Auth no usados responden `404` genérico (ver
  [auth.md](../architecture/auth.md)).
- Roles: `user` | `admin`. El rol lo asigna el servidor (`ADMIN_EMAILS`).

## Solicitudes (usuario)

| Método | Ruta                | Auth            | Rate limit            | Descripción                                |
| ------ | ------------------- | --------------- | --------------------- | ------------------------------------------ |
| POST   | `/api/requests`     | Sesión + Origin | 30/10 min por usuario | Crea solicitud. Requiere `Idempotency-Key` |
| GET    | `/api/requests`     | Sesión          | —                     | Lista **propias**, cursor                  |
| GET    | `/api/requests/:id` | Sesión          | —                     | Detalle propio (o admin) + eventos         |
| GET    | `/api/units`        | Sesión          | —                     | Unidades activas                           |

### `POST /api/requests`

Body (`.strict()`, campos desconocidos → `400`):

```json
{
  "itemName": "Teclado mecánico",
  "purchaseUrl": "https://tienda.ejemplo.cl/teclado",
  "purpose": "Reemplazo de equipo de diseño",
  "project": "Rediseño web",
  "estimatedTotal": 89990,
  "currency": "CLP",
  "quantity": 2,
  "unitId": "un",
  "urgency": 3
}
```

- `purchaseUrl` opcional: solo `http(s)`, sin credenciales en la URL.
- `estimatedTotal` ≤ 2 decimales; `quantity` ≤ 3 decimales y `> 0`;
  `urgency` 1-5; `unitId` debe existir y estar activa.
- Campos de trazabilidad (`id`, `requesterId`, `status`, `version`, fechas)
  los fija el servidor y **no** se aceptan.

Respuestas:

| Código | `error`             | Cuándo                                                 |
| ------ | ------------------- | ------------------------------------------------------ |
| `201`  | —                   | Creada: `{request}` (schema `PurchaseRequestSchema`)   |
| `200`  | —                   | Replay de idempotencia (header `Idempotency-Replayed`) |
| `400`  | `invalid_request`   | Validación fallida (`fields`)                          |
| `401`  | `unauthorized`      | Sin sesión                                             |
| `403`  | `forbidden`         | Origin no confiable                                    |
| `409`  | `conflict`          | Conflicto de idempotencia                              |
| `413`  | `payload_too_large` | Body > 32 KB                                           |
| `429`  | `rate_limited`      | 30 creaciones/10 min                                   |
| `500`  | `internal`          | Error interno                                          |

### `GET /api/requests`

Query: `limit` (1..50, default 20), `cursor` (opaco).
Respuesta: `{ items: PurchaseRequest[], nextCursor: string|null }`.
El DTO **no** incluye `requesterId`.

### `GET /api/requests/:id`

Respuesta: `{ request, events }` donde `events` es el historial append-only
(`PurchaseRequestEventSchema`: `action`, `actorType`, `fromStatus`,
`toStatus`, `changes`, `createdAt`). Sin IP/userAgent en la respuesta.

### `GET /api/units`

Respuesta: `{ items: [{ id, label, sortOrder }] }`.

## Admin

Todos requieren rol `admin` (`requireAdmin`), `Cache-Control: no-store` y
tienen rate limit propio.

| Método | Ruta                             | Rate limit       | Descripción                                     |
| ------ | -------------------------------- | ---------------- | ----------------------------------------------- |
| GET    | `/api/admin/requests/board`      | 120/min por kind | Kanban: 4 columnas + `projects` + `generatedAt` |
| GET    | `/api/admin/requests`            | 120/min por kind | Lista keyset `createdAt DESC`                   |
| GET    | `/api/admin/requests/closed`     | 120/min por kind | Cerradas (fuerza `completado`)                  |
| GET    | `/api/admin/requests/closed.csv` | 5/hora           | Export CSV (ver [formats.md](formats.md))       |
| PATCH  | `/api/admin/requests/:id`        | 60/min           | Actualización con `version`                     |

### Filtros comunes (query)

| Param                         | Tipo                           | Notas                      |
| ----------------------------- | ------------------------------ | -------------------------- |
| `urgency`                     | 1..5                           |                            |
| `project`                     | texto exacto                   |                            |
| `createdFrom`/`createdTo`     | `YYYY-MM-DD` (UTC, inclusivos) | rango inválido → `400`     |
| `estimatedFrom`/`estimatedTo` | `YYYY-MM-DD` (inclusivos)      | rango inválido → `400`     |
| `limit`                       | 1..50 (default 20)             | board usa `limitPerColumn` |
| `cursor`                      | opaco                          | listas                     |

Parámetros vacíos se ignoran; inválidos → `400` con `fields`.

### Board

```json
{
  "columns": {
    "solicitado": [],
    "en_revision": [],
    "en_transito": [],
    "completado": []
  },
  "projects": ["Rediseño web"],
  "generatedAt": "2026-11-28T14:30:00.000Z"
}
```

### `PATCH /api/admin/requests/:id`

Body (`.strict()`, `version` obligatorio y al menos un campo más):

```json
{
  "version": 1,
  "status": "en_transito",
  "estimatedDeliveryDate": "2026-12-20",
  "receiptNumber": "B-1234",
  "purchaseOrderNumber": "OC-789",
  "comments": "Retiro en tienda"
}
```

- `estimatedDeliveryDate` acepta `null` para limpiar; string vacío → `null`.
- `completedAt` se fija al entrar a `completado` y se limpia al salir.
- Cambiar la fecha estimada resetea `overdueNotifiedAt`.

Respuestas:

| Código | `error`             | Cuándo                                                     |
| ------ | ------------------- | ---------------------------------------------------------- |
| `200`  | —                   | `{request}` actualizada                                    |
| `400`  | `invalid_request`   | Validación (incluye `version` faltante)                    |
| `401`  | `unauthorized`      | Sin sesión                                                 |
| `403`  | `forbidden`         | No admin u Origin inválido                                 |
| `404`  | `not_found`         | Id con formato inválido o inexistente                      |
| `409`  | `conflict`          | `version` desactualizada (respuesta con la versión actual) |
| `413`  | `payload_too_large` | Body > límite                                              |
| `429`  | `rate_limited`      | 60/min                                                     |

## MCP

| Método | Ruta   | Auth           | Descripción                          |
| ------ | ------ | -------------- | ------------------------------------ |
| POST   | `/mcp` | Bearer `cmp_…` | JSON-RPC stateless (spec 2026-07-28) |

Tools: `compras_list_requests`, `compras_get_request`,
`compras_list_units` (scope `compras:read`) y `compras_update_request`
(scope `compras:write` + `compras:read`). Detalle en
[architecture/mcp.md](../architecture/mcp.md).

## Schemas compartidos

| Schema                               | Definición                        |
| ------------------------------------ | --------------------------------- |
| `CreatePurchaseRequestSchema`        | `packages/shared/src/requests.ts` |
| `PurchaseRequestSchema`              | idem                              |
| `UpdatePurchaseRequestSchema`        | idem                              |
| `ListPurchaseRequestsResponseSchema` | idem                              |
| `AdminRequestsBoardResponseSchema`   | idem                              |
| `UnitsResponseSchema`                | idem                              |
| `HealthResponse`                     | `packages/shared/src/health.ts`   |
| Estados/monedas/labels               | `packages/shared/src/domain.ts`   |
