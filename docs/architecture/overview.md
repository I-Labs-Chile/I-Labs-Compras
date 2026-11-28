# Arquitectura · Overview

Visión general de los componentes de I-Labs Compras, cómo se conectan y dónde
están los límites de confianza.

## Componentes

| Componente    | Tecnología                                  | Rol                                                  |
| ------------- | ------------------------------------------- | ---------------------------------------------------- |
| API           | Hono + TypeScript ESM (`@hono/node-server`) | HTTP: auth, solicitudes, admin, MCP, health/ready    |
| SPA           | React 19 + Vite + React Router              | UI: Solicitud, Compras (kanban), Cerradas, Login     |
| Compartido    | `packages/shared` (Zod 4 + tipos)           | Contratos de dominio usados por API, web y tools MCP |
| Base de datos | MySQL 8.4 + Drizzle ORM (`mysql2`)          | Persistencia, triggers de auditoría, idempotencia    |
| MCP           | `@modelcontextprotocol/server` (stateless)  | Endpoint `/mcp` para agentes con token               |
| Cron          | CLI Node (`cron:overdue`)                   | Marcado diario de vencidas con evento de auditoría   |
| SMTP          | Hostinger SMTP (TLS implícito)              | Envío de OTP de login                                |

## Monorepo

npm workspaces con tres paquetes:

```
apps/api/            # backend Hono (src/ + drizzle/ + dist/)
apps/web/            # SPA React (src/ + dist/)
packages/shared/     # contratos Zod y catálogos de dominio
scripts/             # build.mjs (build de producción) y smoke.mjs
```

- `packages/shared` es la **única fuente de verdad** de contratos: estados,
  monedas, schemas de creación/actualización, respuestas y errores. API, web y
  las tools MCP importan de acá; no se duplican validaciones.
- El build de producción (`npm run build`) compila en orden `shared` → `api` →
  `web`. En producción la API sirve `apps/web/dist` con fallback SPA.
- En desarrollo, Vite proxya `/api` hacia la API en el puerto 3000.

## API (Hono)

- `src/app.ts` construye una app testeable (`createApp()`): secure headers,
  logger, `/api/health`, `/api/ready` y el montaje de rutas.
- `src/index.ts` es el entrypoint de producción: puerto, shutdown gracioso y
  cierre del pool de MySQL.
- El pool es **lazy**: importar la app no abre conexiones; `/api/health`
  funciona sin base y `/api/ready` responde 503 si no hay base.
- Rutas `/api/*` y `/mcp` están excluidas del fallback SPA: nunca devuelven
  HTML de la SPA.
- Middlewares transversales: secure headers (CSP, `X-Frame-Options: DENY`,
  `Permissions-Policy`), logger sin query strings ni PII, validación de
  `Origin` contra `TRUSTED_ORIGINS` en toda escritura.

## SPA (React)

- Rutas: `/login`, `/solicitud` (formulario + lista propia), `/compras`
  (kanban admin), `/cerradas` (tabla + CSV admin).
- Guards: `RequireAuth` para `/solicitud`; `RequireAdmin` para `/compras` y
  `/cerradas`. El rail de navegación se filtra por rol.
- La SPA consume la API con `fetch` same-origin; las cookies de sesión son
  `HttpOnly` y nunca se leen desde JavaScript.

## Base de datos (MySQL + Drizzle)

- `apps/api/src/db/schema.ts` es la fuente de verdad del esquema;
  `apps/api/drizzle/` guarda las migraciones SQL versionadas.
- **Tres roles de conexión**: runtime (`DATABASE_URL`, solo DML),
  migrador (`DATABASE_MIGRATION_URL`, DDL + DML acotado) y admin
  (`DATABASE_ADMIN_URL`, solo one-off para grants).
- **Auditoría append-only** por triggers sobre `purchase_request_events`:
  `UPDATE`/`DELETE` fila a fila bloqueados con `SIGNAL SQLSTATE '45000'`.
- Gate fail-closed: `npm run db:verify-security` detiene el deploy si faltan
  triggers, si el runtime conserva DDL (salvo la excepción one-off
  `ALLOW_RUNTIME_DDL=1`) o si las conexiones apuntan a bases distintas.

## MCP

- Endpoint **stateless** `POST /mcp` (spec 2026-07-28): sin `Mcp-Session-Id`,
  un `McpServer` nuevo por request, `responseMode: 'json'`.
- Auth por `Authorization: Bearer <token>` con token `cmp_` hasheado
  (SHA-256) en la tabla `mcp_tokens`; scopes `compras:read` / `compras:write`.
- Tools de lectura (`compras_list_requests`, `compras_get_request`,
  `compras_list_units`) y de escritura (`compras_update_request`).
- Detalle completo en [mcp.md](mcp.md).

## Cron

- Un solo job diario, liviano, sin workers persistentes (requisito del
  hosting compartido): `npm run cron:overdue` (dev) o
  `npm run cron:overdue:prod` (producción).
- Marca `overdue_notified_at` en solicitudes vencidas no completadas y
  registra un evento `overdue_notified` con `actorType='system'`.
- Procesa a lo sumo 500 candidatos por corrida, con `FOR UPDATE` y update
  condicional para evitar carreras con ediciones admin.

## Flujo de una solicitud

```text
1. Usuario abre /login → POST /api/request-otp {email}
   → valida Origin, dominio @i-labs.cl, allowlist, rate limit
   → responde 200 {ok:true} fire-and-forget (anti-enumeración)
2. Usuario ingresa los 6 dígitos → POST /api/auth/sign-in/email-otp
   → Better Auth crea/valida sesión (cookie HttpOnly, 12 h)
3. POST /api/requests con Idempotency-Key
   → auth + Origin + rate limit 30/10 min + Zod .strict()
   → transacción: INSERT solicitud + evento `created` + idempotencia
   → 201 {request} (o replay con header Idempotency-Replayed)
4. Admin abre /compras → GET /api/admin/requests/board
   → 4 columnas, 20 recientes por columna, filtros, no-store
5. Admin edita → PATCH /api/admin/requests/:id con version
   → concurrencia optimista: si version no coincide → 409
   → transacción: UPDATE + evento append-only con changes
6. Cron diario → scanOverdueRequests → evento `overdue_notified`
7. Agente MCP → POST /mcp con Bearer token
   → valida hash, expiración, revocación, scopes y rate limit
   → compras_update_request con version → mismo camino de auditoría
```

## Límites de confianza

| Frontera                   | Del lado de afuera             | Controles                                                          |
| -------------------------- | ------------------------------ | ------------------------------------------------------------------ |
| Internet → proxy Hostinger | Cualquier cliente              | WAF (a activar), TLS, rate limit por IP                            |
| Proxy → API                | `X-Forwarded-For` no confiable | `TRUSTED_PROXIES`: solo se confía el header si el socket es proxy  |
| API → sesión de usuario    | Navegador con cookie           | OTP + cookies `HttpOnly`/`Secure` + Origin en escrituras           |
| API → token de agente      | Cualquier cliente con token    | Hash SHA-256, expiración ≤ 90 días, revocación, scopes, rate limit |
| API → MySQL runtime        | Código con SQL                 | Solo DML por tabla, sin `DELETE` en auditoría/solicitudes          |
| Migrador/admin → MySQL     | Shell one-off                  | DDL acotado a la base; admin solo para grants                      |
| Hosting compartido         | Otros sitios del plan          | Aislamiento **lógico**, no fuerte (ver SECURITY.md)                |

**Límite honesto:** en hosting compartido el aislamiento es lógico. Un
compromiso de otro sitio del plan puede habilitar riesgo lateral. Si se
requiere aislamiento fuerte, la salida es VPS o contenedores dedicados.

## Documentos relacionados

- Modelo de datos: [data-model.md](data-model.md)
- Autenticación: [auth.md](auth.md)
- MCP: [mcp.md](mcp.md)
- Excepción de DDL en hosting compartido: [adr/0010](../adr/0010-deploy-zip-hostinger-ddl-exception.md)
