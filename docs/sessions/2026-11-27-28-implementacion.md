# Sesión — Implementación y deploy (slices 1-9)

- **Fecha:** 2026-11-27 → 2026-11-28
- **Objetivo:** construir la app interna de compras de punta a punta (slices
  1 a 9), desplegarla en `compras.i-labs.cl` y dejarla verificada.
- **Estado final:** **live** — `/` 200, `/api/health` 200, `/api/ready` 200.

## Qué se hizo

| Slice | Contenido                                                                            | Commit                                     |
| ----- | ------------------------------------------------------------------------------------ | ------------------------------------------ |
| 1     | Scaffold del monorepo, CI, Docker MySQL, health endpoint, shell visual               | `e7bceee`                                  |
| 2     | Esquema DB, migraciones, triggers append-only, seed de 13 unidades, gate fail-closed | `4ae3c28`                                  |
| 3a    | Auth email OTP: backend, sesiones, rate limits, allowlist                            | `c33d66d`                                  |
| 3c    | UI de login y guard de sesión                                                        | `4fa6c66`                                  |
| 4     | API de solicitudes: crear/listar/detalle, auditoría e idempotencia                   | `5f739e6`                                  |
| 5     | UI Solicitud: formulario y lista propia                                              | `63a8eff`                                  |
| 6a    | API admin de lectura: board kanban, listas y cerradas                                | `648b7c8`                                  |
| 6b    | API admin de escritura (PATCH con `version`) y export CSV                            | `6d2d9b7`                                  |
| 7a    | UI Compras: kanban de 4 columnas con edición                                         | `f00da0f`                                  |
| 7b    | UI Cerradas: tabla paginada y export CSV                                             | `16deaa5`                                  |
| 8a    | MCP stateless: endpoint `/mcp`, tokens `cmp_` y tools de lectura                     | `5bca7a8`                                  |
| 8b    | MCP escritura: tool `compras_update_request` con actor `agent`                       | `a4f6b72`                                  |
| 9     | Vencidas: cálculo en America/Santiago y cron diario con eventos                      | `a20d7da`                                  |
| —     | Ajuste de spacing del login                                                          | `878b840`                                  |
| —     | Fixes de deploy (ver incidentes)                                                     | `92200ad`, `f7b5b80`, `10b7ad0`, `ca95717` |
| —     | Excepción DDL documentada para hosting compartido                                    | `0d5d3b2`                                  |

Rango completo de la sesión: `e7bceee` → `0d5d3b2` (19 commits).

## Decisiones

- **Auth:** se reemplazó el magic link planificado por **email OTP de 6
  dígitos** (ADR 0002): el código va en el body, nunca en query strings.
- **Auditoría:** `purchase_request_events` append-only con triggers
  `SIGNAL SQLSTATE '45000'` y `ON DELETE RESTRICT` (ADR 0003).
- **Idempotencia:** namespace `(actor_type, actor_id, operation, key)` con
  TTL 24 h y colación binaria (ADR 0005).
- **Concurrencia:** `version` obligatoria en toda actualización, 409 ante
  conflicto (ADR 0004).
- **Roles:** `admin` desde `ADMIN_EMAILS`, `input: false`, sin MFA por ahora
  (riesgo aceptado y documentado).
- **MCP:** stateless spec 2026-07-28, token `cmp_` hasheado, scopes
  `compras:read`/`compras:write`, actor `agent` en auditoría (ADR 0007/0008).
- **Vencidas:** cálculo con `America/Santiago` + cron diario liviano, sin
  email/Slack (ADR 0009).
- **Deploy:** ZIP sin integración GitHub; excepción DDL one-off aceptada
  (ADR 0010).

## Gates

| Gate              | Resultado | Notas                                                                       |
| ----------------- | --------- | --------------------------------------------------------------------------- |
| tester            | PASS      | Cada slice gateado antes de commitear; suite final de 230 tests con DB real |
| security-reviewer | PASS      | Los slices 1 y 2 tuvieron FAIL iniciales, se corrigieron y re-gatearon      |

Notas de gates relevantes:

- **Slice 1 FAIL inicial:** sin CSP ni Permissions-Policy; logger global
  registraba query strings. Corregido y re-gateado → PASS.
- **Slice 2 FAIL inicial:** auditoría con `ON DELETE CASCADE`; idempotencia
  global sin namespace; varios medios. Corregidos → PASS.
- **Slice 6b:** los gates no pudieron ejecutarse por un bloqueo de saldo del
  proveedor de subagentes (`Insufficient balance`); verificación local
  (lint/format/typecheck/tests/build/smoke) OK. Se reintentó cuando hubo
  saldo y ambos dieron PASS antes de commitear.

## Incidentes de deploy

1. **`prepare`/`tsc` faltante** — el panel instala con
   `NODE_ENV=production` y omite devDependencies, así que `tsc` no existía y
   el build fallaba.
   - Fix: `scripts/build.mjs` detecta `tsc`/`vite` ausentes y corre
     `npm ci --include=dev --legacy-peer-deps` solo en ese caso
     (`92200ad`, `f7b5b80`).
2. **Rolldown (Vite 8) con exceso de hilos** — el thread pool global de
   Rolldown fallaba en el contenedor del plan compartido.
   - Fix: limitar los hilos de Rolldown durante el build (`10b7ad0`).
3. **DB prefijada** — el proveedor impone prefijos en el nombre de la base y
   el usuario, y el gate asumía `compras`.
   - Fix: flags `EXPECTED_DATABASE` (y `DATABASE_APP_USER`) para que
     `db:verify-security` valide la base real (`ca95717`).
4. **GRANT escapado** — los grants del proveedor venían con escapes que el
   detector no reconocía y marcaba DDL residual donde no lo había.
   - Fix: detectar grants escapados en `db:grants`/verify (`ca95717`).
5. **Excepción DDL** — el único usuario disponible tiene `GRANT ALL` sin
   `GRANT OPTION`: no hay forma de lograr DML-only en este plan.
   - Decisión: excepción aceptada y documentada con `ALLOW_RUNTIME_DDL=1`
     one-off (`0d5d3b2`, ADR 0010, SECURITY.md).

## Evidencia

- `https://compras.i-labs.cl` → 200
- `https://compras.i-labs.cl/api/health` → 200
- `https://compras.i-labs.cl/api/ready` → 200
- Migraciones aplicadas, triggers append-only activos, 13 unidades sembradas.
- Gate `db:verify-security` en one-off con `ALLOW_RUNTIME_DDL=1` y
  `EXPECTED_DATABASE="<db_name>"` (flag no persistente).
- Token MCP emitido para el conector Claude (scopes read+write); el token en
  claro no se guardó en el repo ni en `state/`.
- Último commit de la sesión: `0d5d3b2`.

## Pendientes

- [ ] **Rotar credenciales expuestas** durante el deploy (ver
      [runbooks/rotate-secrets.md](../runbooks/rotate-secrets.md)).
- [ ] Configurar el **cron diario** de vencidas en el panel
      (`cron:overdue:prod`).
- [ ] **Auditoría de lecturas MCP** (hoy solo se auditan escrituras): definir
      mecanismo y retención.
- [ ] **Topología de red de `/mcp`**: VPN/allowlist o aceptación de
      exposición pública.
- [ ] **MFA admin** (riesgo aceptado hasta ahora).
- [ ] **Tests web**: runner en `apps/web` y e2e permanentes en CI.
- [ ] **VPS / DB gestionada** para eliminar la excepción DDL.
- [ ] Deuda menor: 429 por IP en MCP, `maxSubscriptions`, test de carrera
      cron↔admin, índice compuesto para export de cerradas.
