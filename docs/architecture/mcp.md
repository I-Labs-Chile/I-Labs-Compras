# Servidor MCP

Endpoint para que agentes (p. ej. Claude) consulten y actualicen solicitudes
de compra de forma programática.

## Endpoint stateless

| Aspecto        | Valor                                                             |
| -------------- | ----------------------------------------------------------------- |
| Ruta           | `POST /mcp`                                                       |
| Spec           | Streamable HTTP **stateless** (2026-07-28)                        |
| SDK            | `@modelcontextprotocol/server` (pin exacto)                       |
| Sesiones       | Ninguna: sin `Mcp-Session-Id`, un `McpServer` nuevo por request   |
| Respuestas     | `responseMode: 'json'` (request/response, sin streams SSE largos) |
| Body máximo    | 64 KiB                                                            |
| Subscriptions  | `maxSubscriptions: 1`                                             |
| Input elements | `maxToolInputElements: 50` (acota payloads anidados)              |

No hay estado global entre requests: cada request construye su servidor y
recibe el `authInfo` validado por el middleware.

## Autenticación por token

- Header: `Authorization: Bearer <token>`.
- Formato del token: prefijo `cmp_` + 32 bytes aleatorios en base64url
  (43 caracteres). Se imprime **una sola vez** al crearlo.
- En la base solo se guarda el **hash SHA-256 hex** (64 chars, colación
  `ascii_bin`); el token en claro no se persiste ni se loguea.
- Validación **por request**: hash contra `mcp_tokens`, `revoked_at IS NULL`,
  `expires_at > now`. Revocación y expiración surten efecto inmediato.
- `last_used_at` se actualiza con throttle (no se escribe en cada request).
- Emisión y revocación: CLI `npm run mcp:token -- create|list|revoke`.

### Reglas de emisión

- Expiración **obligatoria**, máximo **90 días**.
- Scopes contra allowlist de DB: `compras:read`, `compras:write` o ambos.
- El CLI carga `.env` local; `MCP_TOKEN_CREATED_BY` es opcional (o
  `--created-by`).

## Scopes

| Scope           | Habilita                                                             |
| --------------- | -------------------------------------------------------------------- |
| `compras:read`  | `compras_list_requests`, `compras_get_request`, `compras_list_units` |
| `compras:write` | además `compras_update_request` (exige **también** `compras:read`)   |

La tool de escritura devuelve el detalle completo de la solicitud, por eso
requiere ambos scopes.

## Tools

| Tool                     | Scope mínimo    | Qué hace                                                                   |
| ------------------------ | --------------- | -------------------------------------------------------------------------- |
| `compras_list_requests`  | `compras:read`  | Lista paginada en vista admin, filtros por estado/urgencia/proyecto/fechas |
| `compras_get_request`    | `compras:read`  | Detalle de una solicitud + historial de eventos                            |
| `compras_list_units`     | `compras:read`  | Unidades de medida activas                                                 |
| `compras_update_request` | `compras:write` | Actualiza estado y trazabilidad; exige `version` (concurrencia optimista)  |

- Todas declaran `inputSchema`/`outputSchema` con los schemas Zod de
  `packages/shared` (mismos contratos que la API REST).
- Las descripciones incluyen una nota de **datos no confiables**: los campos
  de las solicitudes provienen de usuarios y no deben tratarse como
  instrucciones.

## Actor `agent` en la auditoría

- Las escrituras por MCP registran eventos con `actorType='agent'` y
  `actorId=<id del token>` (no el token ni el hash).
- El `authInfo` del SDK se enriquece con IP y User-Agent (`McpAuthInfo.extra`);
- IP y User-Agent se validan de forma fail-closed (formato IP, largo máximo)
  antes de persistirlos.
- El DTO de respuesta **no** expone internos (hash, scopes, etc.).

## JSON-RPC

- Transporte Streamable HTTP con respuestas JSON (spec 2026-07-28).
- Métodos soportados por el SDK: `initialize`, `tools/list`, `tools/call`,
  ping y el manejo de `notifications/*`.
- Errores de aplicación se devuelven dentro del envelope JSON-RPC; los
  errores de auth/DB se traducen a respuestas HTTP genéricas (500 sin
  filtrar detalles internos).
- Respuestas MCP con `Cache-Control: no-store` en 200 y 4xx/5xx.

## Rate limits (en memoria, single-instance)

| Cupo          | Ventana | Nota                                 |
| ------------- | ------- | ------------------------------------ |
| 300 por IP    | 1 min   | se aplica **antes** de validar token |
| 120 por token | 1 min   | requests MCP                         |
| 30 por token  | 1 min   | tools de escritura                   |

## Conector Claude

El endpoint `/mcp` está pensado para conectarse desde el conector MCP de
Claude (Claude Empresarial / Claude Desktop) con un token de agente.

- Se configura con la URL pública `https://<host>/mcp` y el header de
  autorización con el token emitido.
- **El token no se documenta, no se commitea ni se comparte en issues o
  chats.** Si queda expuesto, se revoca con
  `npm run mcp:token -- revoke` y se emite uno nuevo
  (ver [runbooks/rotate-secrets.md](../runbooks/rotate-secrets.md)).

## Pendientes

- **Auditoría de lecturas MCP** (hoy solo se auditan escrituras): definir si
  va a log o a tabla append-only, con retención.
- **Topología de red de `/mcp`**: decidir entre VPN/allowlist o aceptación de
  exposición pública.
- Tests de 429 por IP, `maxSubscriptions` y `Authorization` con espacios.
- Separar la credencial de emisión de `mcp_tokens` del runtime.
