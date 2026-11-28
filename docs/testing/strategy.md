# Estrategia de testing

Cómo se prueba I-Labs Compras, qué comandos correr y qué deuda queda.

## Capas

| Capa            | Qué cubre                                                                   | Dónde vive                        | Requiere DB |
| --------------- | --------------------------------------------------------------------------- | --------------------------------- | ----------- |
| Unitario        | Lógica pura: validación, fechas, CSV, rate limits, grants, tokens           | `*.test.ts` junto al código       | No          |
| Integración API | Endpoints reales vía `app.request`: auth, roles, contratos, 401/403/409/429 | `*.integration.test.ts`           | Sí          |
| Integración DB  | Migraciones, triggers, grants, idempotencia, concurrencia real              | `src/db/db.integration.test.ts`   | Sí          |
| Integración MCP | JSON-RPC real, scopes, rate limit, update con evento `agent`                | `src/mcp/mcp.integration.test.ts` | Sí          |
| Contrato        | Schemas Zod compartidos (request/response)                                  | tests en `shared` y API           | No          |
| Abuso           | Rate limits, body limits, Origin, enumeración, inyección                    | tests de auth/requests/MCP        | Parcial     |
| E2E / smoke     | Build servido: health, SPA, headers                                         | `scripts/smoke.mjs`               | No          |

## Comandos

```bash
npm run lint            # ESLint
npm run format:check    # Prettier (modo verificación)
npm run typecheck       # TS estricto en shared, api y web
npm test                # build de shared + vitest de apps/api
npm run build           # build completo (autoinstala devDeps si faltan)
npm run smoke           # sirve el build en 3111 y verifica health/SPA/headers
npm run audit           # npm audit --omit=dev --audit-level=high
npm run db:verify-security   # gate fail-closed de la base
```

Para tests de integración con base real hace falta `DATABASE_URL` (y
`DATABASE_MIGRATION_URL`/`DATABASE_ADMIN_URL` para los de migración/grants).

## `ALLOW_DESTRUCTIVE_DB_TESTS`

- Flag **solo de CI/tests**: habilita la limpieza controlada de la base de
  tests (drop temporal del trigger de auditoría para borrar filas de test).
- Se define únicamente en el job de CI, sobre la base `compras` de CI.
- Los helpers lo verifican **junto con** el nombre de la base (solo
  `compras`/`test`): sin ambas condiciones, el cleanup se omite y los tests
  que dependen de él se saltan.
- **Nunca** setearlo en producción ni en un entorno con datos reales.

## Gates (pipeline)

| Gate                | Qué exige                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tester`            | lint, format, typecheck, tests, build, smoke, audit                                                                                                   |
| `security-reviewer` | hallazgos de seguridad sin bloqueantes antes de commitear                                                                                             |
| CI (GitHub Actions) | Node 22 + MySQL 8.4: npm ci → lint → format → typecheck → migrate → grants → seed → **verify-security (fail-closed)** → tests → build → smoke → audit |

- Un commit solo con ambos gates en PASS.
- `db:verify-security` es **fail-closed**: sin triggers, con DDL residual
  (salvo excepción one-off) o con bases distintas → exit 1 → deploy bloqueado.

## Estado de los tests hoy

- ~216 tests en `apps/api` con DB real al cierre de la sesión de
  implementación.
- Runner de tests: **solo en `apps/api`** (`vitest run`).
- `vitest.config.ts` usa `fileParallelism: false` por los triggers
  compartidos de auditoría.

## Deuda registrada

- [ ] **Runner de tests en `apps/web`**: no hay tests de frontend; agregar
      vitest + testing library.
- [ ] **E2E permanentes**: hoy el smoke cubre health/SPA/headers; faltan
      flujos completos (login → crear → editar → CSV) en CI.
- [ ] **429 por IP en MCP**: falta test del rate limit pre-auth por IP.
- [ ] **`maxSubscriptions`**: falta test del límite de streams del handler
      MCP.
- [ ] **Carrera cron↔admin**: test automatizado (hoy verificado manualmente).
- [ ] **Autorización admin en CI**: verificación manual de 401/403 en rutas
      admin; mover a test de integración permanente.
- [ ] **Update MCP exitoso**: test de integración permanente (hoy manual).
- [ ] **Índice compuesto** `(status, completed_at, id)` para el export de
      cerradas: decisión/migración pendiente.

## Buenas prácticas

- Los tests de DB aíslan datos por `requesterId`/IDs propios y limpian al
  final; no dependen del estado previo de la base.
- No debilitar validaciones, autorización ni rate limits para que un test
  pase (ver [conventions.md](../reference/conventions.md)).
- Los tests que tocan triggers comparten la base: mantener
  `fileParallelism: false` o aislar por esquema.
