# ADR 0001 — Stack: Hono + React + MySQL/Drizzle

## Contexto

App interna de compras para i-labs: formulario de solicitudes, kanban de
compras, historial de cerradas y un endpoint MCP para agentes. Se despliega en
hosting compartido (Node.js 22, MySQL gestionado, sin Docker, sin workers
persistentes) y el repo es público. Se necesitaba un stack seguro, estable y
liviano, con tipado extremo de punta a punta.

## Decisión

- **Backend:** Hono + TypeScript ESM servido con `@hono/node-server`.
- **Frontend:** React 19 + Vite + TypeScript + React Router (SPA).
- **Base de datos:** MySQL 8.4 + Drizzle ORM (`drizzle-orm`/`mysql2`).
- **Contratos:** Zod 4 en `packages/shared`, compartidos por API, web y tools
  MCP.
- **Auth:** Better Auth con email OTP.
- **MCP:** `@modelcontextprotocol/server` (spec 2026-07-28).
- **Monorepo:** npm workspaces (`apps/api`, `apps/web`, `packages/shared`).
- **Calidad:** TypeScript estricto, ESLint flat config, Prettier, Vitest, CI
  con MySQL real.

## Alternativas

- **Express/Fastify:** maduros pero con menos tipado nativo y middleware más
  verboso; Hono da lo mismo con menos peso y mejor soporte ESM.
- **Next.js:** overkill para una API + SPA interna; introduce complejidad de
  rendering y de build que el hosting compartido no necesita.
- **Prisma:** más pesado en runtime y con generación de cliente más frágil en
  entornos sin devDependencies; Drizzle mantiene el esquema como código
  tipado y genera SQL migrable.
- **SQLite:** descartado por el hosting (filesystem efímero, sin soporte).
- **PostgreSQL:** el hosting trae MySQL gestionado; cambiar de motor
  agregaba costo sin beneficio para este alcance.

## Consecuencias

- Tipado extremo de punta a punta: un cambio de contrato en `shared` rompe
  compilación en API y web.
- El build de producción necesita devDependencies (tsc/vite); el script de
  build las autoinstala si el panel las omitió.
- Drizzle exige revisar el SQL generado antes de commitear migraciones.
- El limitador de rate en memoria es single-instance: escalar horizontalmente
  requiere un store compartido.
- Monorepo con workspaces obliga a compilar `shared` primero.

## Estado

Aceptada

## Fecha

2026-11-27
