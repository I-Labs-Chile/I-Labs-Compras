# Formatos de datos

Contratos de formato entre API, base de datos, UI y agentes MCP. La fuente de
verdad de los contratos es `packages/shared` (Zod).

> Todos los ejemplos usan datos **ficticios**, sin PII real.

## Fechas

| Contexto                   | Formato              | Ejemplo                    |
| -------------------------- | -------------------- | -------------------------- |
| API (respuestas)           | ISO 8601 datetime    | `2026-11-28T14:30:00.000Z` |
| API (solo fecha)           | ISO `YYYY-MM-DD`     | `2026-12-15`               |
| Base de datos (`date`)     | `YYYY-MM-DD`         | `2026-12-15`               |
| Base de datos (`datetime`) | ISO con milisegundos | `2026-11-28T14:30:00.000`  |
| UI (mostrar)               | `DD/MM/AAAA`         | `15/12/2026`               |
| UI (input de fecha)        | `DDMMAAAA`           | `15122026`                 |

- El input del diálogo acepta además `DD/MM/AAAA` y `DD-MM/AAAA`; vacío
  significa «sin fecha».
- La UI muestra `—` cuando la fecha es `null`.
- El cálculo de vencidas usa la zona `America/Santiago`, no la del servidor.
- En API, `createdAt`/`updatedAt`/`completedAt` son datetime ISO con `Z`;
  `estimatedDeliveryDate` es solo fecha (`YYYY-MM-DD`) o `null`.

## Moneda y montos

| Campo            | Tipo en API | Decimales | Ejemplo       |
| ---------------- | ----------- | --------- | ------------- |
| `estimatedTotal` | string      | 2         | `"149990.00"` |
| `currency`       | enum        | —         | `"CLP"`       |

- Monedas permitidas: **CLP, USD, EUR, GBP**.
- En DB: `DECIMAL(14,2)`. En API se serializa como **string** para no perder
  precisión.
- Máximo aceptado: `999999999999.99`; mínimo `0`.
- La validación rechaza más de 2 decimales (no se redondea en silencio).

## Cantidades

| Campo      | Tipo en API | Decimales | Ejemplo   |
| ---------- | ----------- | --------- | --------- |
| `quantity` | string      | 3         | `"2.500"` |

- En DB: `DECIMAL(12,3)`, debe ser `> 0`.
- Máximo: `999999999.999`; máximo 3 decimales.
- `unitId` referencia el catálogo `units` (13 unidades, incluida `n/a`).

## Estados

| Valor interno | Label UI    |
| ------------- | ----------- |
| `solicitado`  | Solicitado  |
| `en_revision` | En revisión |
| `en_transito` | En tránsito |
| `completado`  | Completado  |

- El valor interno es el que viaja en API, DB y MCP; el label es solo para UI.
- Orden del kanban: `solicitado` → `en_revision` → `en_transito` →
  `completado`.

## Urgencia

- Escala Likert **1 a 5** (entero).
- `1` = menos urgente, `5` = más urgente.
- Validado en Zod y con `CHECK` en DB (`BETWEEN 1 AND 5`).

## Errores

Envelope JSON único para errores de la API:

```json
{
  "error": "invalid_request",
  "fields": { "estimatedTotal": ["Máximo 2 decimales."] },
  "message": "Debe incluir al menos un campo además de version."
}
```

| Campo     | Tipo            | Cuándo aparece                           |
| --------- | --------------- | ---------------------------------------- |
| `error`   | string (código) | siempre                                  |
| `fields`  | objeto campo→[] | validación de contrato (400)             |
| `message` | string          | error de formulario sin campo específico |

Códigos de `error` usados:

| `error`             | HTTP | Significado                                            |
| ------------------- | ---- | ------------------------------------------------------ |
| `invalid_request`   | 400  | Falló la validación Zod o el body no es JSON           |
| `forbidden`         | 403  | Origin no confiable o rol insuficiente                 |
| `not_found`         | 404  | Recurso inexistente o sin permiso (respuesta genérica) |
| `payload_too_large` | 413  | Body sobre el límite (32 KB / 16 KB / 64 KiB)          |
| `conflict`          | 409  | Conflicto de `version` o idempotencia                  |
| `rate_limited`      | 429  | Rate limit agotado (con header `Retry-After`)          |
| `internal`          | 500  | Error interno sin detalles                             |

- `401` de sesión: `{ "error": "unauthorized" }` (genérico).
- Los errores **nunca** filtran stack traces, hosts, usuarios ni credenciales.

## Paginación (cursor)

- Listados con `?limit=` (1..50, default 20) y `?cursor=`.
- Respuesta: `{ "items": [...], "nextCursor": "..." | null }`.
- Cursor **opaco**: base64url de `{ createdAt, id }`; orden
  `createdAt DESC, id DESC` (keyset, estable ante inserciones).
- `nextCursor: null` = última página.
- Cursor inválido → `400` con `fields.cursor`.
- El board admin usa `limitPerColumn` (1..50, default 20) en lugar de cursor.

Ejemplo:

```http
GET /api/requests?limit=20&cursor=eyJjcmVhdGVkQXQiOiIyMDI2LTExLTI4In0
```

```json
{
  "items": [{ "id": "0f1e2d3c-0000-4000-8000-000000000001" }],
  "nextCursor": null
}
```

## Idempotencia

- Header del request: `Idempotency-Key: <clave-opaca>`.
- Aplica a `POST /api/requests`.
- Primera ejecución → `201` con el cuerpo de la solicitud.
- Replay (misma clave, mismo payload) → misma respuesta con header
  `Idempotency-Replayed: true`.
- Clave ligada al fingerprint del payload: si el payload cambia, la UI
  genera una clave nueva.
- TTL: 24 horas.

## CSV (export de cerradas)

| Propiedad    | Valor                                                           |
| ------------ | --------------------------------------------------------------- |
| Codificación | UTF-8 con **BOM**                                               |
| Delimitador  | `,`                                                             |
| Quoting      | RFC 4180 (comillas si hay coma/comilla/salto de línea)          |
| Fórmulas     | celdas que empiezan con `= + - @`, tab o CR se prefijan con `'` |
| Filename     | sanitizado, extensión `.csv`                                    |
| Cache        | `Cache-Control: no-store`                                       |
| Tope         | 5000 filas → `413`                                              |
| Rate limit   | 5/hora por usuario admin                                        |

## MCP (JSON-RPC)

- Spec Streamable HTTP **stateless** (2026-07-28), respuestas JSON.
- Métodos: `initialize`, `tools/list`, `tools/call`, `ping`,
  `notifications/*`.
- Envelope JSON-RPC estándar:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [{ "type": "text", "text": "..." }],
    "structuredContent": { "items": [] }
  }
}
```

- Tools con `inputSchema`/`outputSchema` (Zod de `shared`) y
  `structuredContent`.
- Errores de aplicación dentro del envelope; auth/DB → HTTP genérico sin
  detalles internos.
- `Cache-Control: no-store` en 200 y 4xx/5xx.

## Ejemplo completo de solicitud (ficticio)

```json
{
  "id": "0f1e2d3c-0000-4000-8000-000000000001",
  "requesterEmail": "persona.ejemplo@i-labs.cl",
  "itemName": "Teclado mecánico",
  "purchaseUrl": "https://tienda.ejemplo.cl/teclado",
  "purpose": "Reemplazo de equipo de diseño",
  "project": "Rediseño web",
  "estimatedTotal": "89990.00",
  "currency": "CLP",
  "quantity": "2.000",
  "unitId": "un",
  "unitLabel": "Unidad",
  "urgency": 3,
  "status": "solicitado",
  "estimatedDeliveryDate": "2026-12-15",
  "receiptNumber": null,
  "purchaseOrderNumber": null,
  "comments": null,
  "version": 1,
  "createdAt": "2026-11-28T14:30:00.000Z",
  "updatedAt": "2026-11-28T14:30:00.000Z",
  "completedAt": null
}
```
