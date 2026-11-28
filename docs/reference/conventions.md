# Convenciones

Guía para escribir código que encaje con el proyecto. Complementa
[formats.md](formats.md) (contratos) y las ADRs (decisiones).

## TypeScript

- **Estricto**: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `noImplicitOverride`, `verbatimModuleSyntax` (ver `tsconfig.base.json`).
- **Sin `any`** en APIs públicas; usar `unknown` + narrowing o tipos
  inferidos (`$inferSelect`/`$inferInsert` de Drizzle).
- ESM con sufijo `.js` en imports relativos (`moduleResolution: NodeNext`).
- Tipos de dominio importados desde `@ilabs/compras-shared`, nunca
  redeclarados.
- Sin `console.log` en runtime de API: usar el logger de `src/logger.ts`.

## Validación (Zod)

- Todo input externo (body, query, params) se valida con un schema Zod de
  `packages/shared`.
- Schemas de creación/actualización con `.strict()`: campos desconocidos se
  rechazan.
- Los schemas son la fuente de verdad de los contratos documentados en
  [api.md](api.md) y [formats.md](formats.md).

## Base de datos (Drizzle)

- `apps/api/src/db/schema.ts` es la fuente de verdad del esquema.
- Migraciones generadas con `npm run db:generate`; **revisar el SQL** antes de
  commitear.
- Nombres en `snake_case`; columnas de tiempo `created_at`/`updated_at` con
  `fsp: 3`.
- Claves técnicas (hashes, keys) con colación `ascii_bin`.
- Nunca escribir SQL concatenando strings: usar el query builder de Drizzle o
  `sql` template con parámetros.
- El runtime no tiene `DELETE` sobre auditoría/solicitudes ni DDL: no
  diseñar features que lo requieran.

## API (Hono)

- Rutas en `src/requests/routes.ts`, `src/requests/admin-routes.ts`,
  `src/auth/routes.ts`; montaje en `src/app.ts`.
- Guards en orden: `bodyLimit` → `requireTrustedOrigin` → `requireAuth` /
  `requireAdmin` → rate limit → handler.
- Respuestas de error con el envelope `{ error, fields?, message? }`
  (ver [formats.md](formats.md)).
- `Cache-Control: no-store` en respuestas autenticadas y en admin.
- No registrar query strings ni PII en logs.

## Estructura de paquetes

| Paquete           | Contiene                                 | No contiene                        |
| ----------------- | ---------------------------------------- | ---------------------------------- |
| `packages/shared` | schemas Zod, catálogos, tipos de dominio | lógica de IO, dependencias pesadas |
| `apps/api`        | Hono, DB, auth, MCP, cron                | JSX, estilos                       |
| `apps/web`        | React, páginas, helpers de UI            | secrets, acceso directo a DB       |

- La web **nunca** accede a la base de datos: solo por API.
- La lógica compartida (formato de fechas de dominio, validaciones) vive en
  `shared` solo si la usan ambos lados; los helpers puramente visuales
  quedan en `apps/web/src/lib`.

## Nombres

- Archivos: `kebab-case` para TS/MD (`admin-routes.ts`), páginas React en
  PascalCase (`Compras.tsx`).
- Variables y funciones: `camelCase`; tipos: `PascalCase`; constantes de
  dominio: `UPPER_SNAKE` (`PURCHASE_STATUSES`).
- Códigos de error: `snake_case` (`invalid_request`, `rate_limited`).
- Commits y branches: ver más abajo.

## CSS (sistema visual i-labs)

- Tokens en `apps/web/src/styles/tokens.css`; componentes en `app.css`.
- **Prefijo `il-`** para componentes reutilizables (`.il-btn`, `.il-card`…).
- Espaciado solo con tokens **`--sp-*`** (no valores mágicos).
- Colores y superficies con tokens `--il-*` (`--il-bg`, `--il-ink`,
  `--il-brand`, `--il-focus`…).
- **Foco visible** siempre (`:focus-visible` con outline usando
  `--il-focus`); no remover outlines.
- **Sin estilos inline** en JSX: clases CSS o tokens.
- El sistema visual completo (paleta, tipografía, gráficos) se define en el
  skill/guía `i-labs-visual-identity` y en `guidelines.md`.

## Commits (Conventional Commits)

```
<type>(<scope>): <descripción corta en inglés>
```

- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`,
  `chore`, `ci`, `build`, `security`.
- Scopes usados: `auth`, `api`, `web`, `db`, `mcp`, `cron`, `deploy`,
  `scaffold`, `ci`.
- Ejemplos reales del repo:
  - `feat(mcp): add stateless MCP server with token auth and read tools`
  - `fix(deploy): limit Rolldown threads during build`
  - `security(db): add explicit runtime DDL exception for Hostinger`
- Un commit por slice/cambio coherente; no commitear con la CI rota.

## Ramas

- `main`: única rama protegida; recibe correcciones de seguridad.
- Commits directos a `main` en esta fase (repo en construcción), siempre con
  gates PASS.

## Tests y gates

- Antes de commitear: `lint`, `format:check`, `typecheck`, `npm test`,
  `build`, `smoke`.
- Gates del pipeline: `tester` PASS y `security-reviewer` PASS sobre el diff.
- `npm run db:verify-security` es obligatorio en deploy/CI (fail-closed).
- **No debilitar** tests, validaciones, autorización ni rate limits para que
  un test pase.

## Documentación

- En **español**, orientada a quién retome el trabajo.
- Markdown compatible con Prettier (`npm run format`).
- ADRs para decisiones de arquitectura; bitácoras en `docs/sessions/` para
  sesiones de trabajo.
- Sin secretos: placeholders (`<db_name>`, `<runtime_user>`, `<host>`,
  `<token>`).

## Seguridad por defecto

- Todo lo que llega del exterior se valida (Zod) y se autoriza (guards).
- Escrituras con validación de `Origin`.
- Rate limit en endpoints sensibles.
- Fail-closed: si falta configuración crítica en producción, el arranque o el
  gate fallan en lugar de degradar.
- Logs sin cookies, tokens, OTP ni emails completos.

## Prohibiciones

| Prohibido                                           | Por qué                                 |
| --------------------------------------------------- | --------------------------------------- |
| Secretos en el repo (`.env`, claves, dumps, tokens) | repo público; rotación difícil          |
| `dangerouslySetInnerHTML`                           | superficie XSS                          |
| SQL concatenado / strings interpolados en queries   | inyección SQL                           |
| Debilitar tests/checks/validaciones para que pasen  | oculta defectos y agujeros de seguridad |
| `any` en APIs públicas                              | pierde el tipado extremo                |
| Estilos inline en JSX                               | rompe el sistema visual i-labs          |
| Borrar o reescribir auditoría                       | es append-only por diseño               |
| Usar `root`/admin en runtime                        | privilegios de más                      |
| Documentar valores reales de `.env` o tokens        | fuga de credenciales en repo público    |
