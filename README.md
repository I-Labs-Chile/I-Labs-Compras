# I-Labs Compras

Aplicación interna de compras de i-labs: solicitudes, tablero de compras y
historial de solicitudes cerradas. Se despliega en `compras.i-labs.cl`
(Hostinger Business) y solo debe ser usada por trabajadores de i-labs.

> **Estado:** Slice 1 (scaffold). Hay shell visual, health check y CI, pero
> todavía no hay autenticación, base de datos, migraciones, MCP ni deploy.

## Stack

- **Monorepo:** npm workspaces.
- **Backend:** Hono + TypeScript ESM, servido con `@hono/node-server`.
- **Frontend:** React 19 + Vite + TypeScript + React Router.
- **Compartido:** Zod 4 y tipos comunes en `packages/shared`.
- **Tests:** Vitest sobre la app Hono (`app.request`).
- **Calidad:** TypeScript estricto, ESLint flat config y Prettier.
- **Base de datos (siguiente slice):** MySQL 8.4 + Drizzle.
- **Target de ejecución:** Node.js 22 (Hostinger). Local: Node 22 o superior.

## Estructura

```
.
├── apps/
│   ├── api/                 # Hono + TypeScript ESM
│   │   ├── src/app.ts       # app testeable (secure headers + health)
│   │   ├── src/index.ts     # servidor, puerto, shutdown
│   │   └── src/static.ts    # build web + fallback SPA
│   └── web/                 # React + Vite
│       ├── src/components/  # AppShell
│       ├── src/pages/       # Solicitud, Compras, Cerradas
│       ├── src/lib/         # tema y health
│       └── src/styles/      # tokens y componentes visuales
├── packages/
│   └── shared/              # Zod + tipos compartidos
├── docker/
│   └── mysql/init/          # usuario local con permisos acotados
├── docker-compose.yml       # MySQL 8.4 solo para desarrollo local
├── .github/workflows/ci.yml
├── .env.example
├── SECURITY.md
└── guidelines.md            # sistema visual obligatorio de i-labs
```

## Aislamiento en Hostinger Business

El plan Business es **hosting compartido**. La app convive con dos WordPress
(`i-labs.cl` y `rkmln.cl`). El repositorio define el modelo de máximo
aislamiento posible, pero las medidas que dependen del entorno de Hostinger
están **a verificar/implementar en el slice de deploy** y no deben considerarse
aplicadas todavía.

### Ya presente en el repo

- Sin secretos versionados: `.env` está ignorado y `.env.example` no contiene
  valores reales.
- Dependencias mínimas y auditadas (`npm audit --omit=dev`).
- CSP estricta, `X-Frame-Options: DENY`, `Permissions-Policy` restrictiva y
  logger que no registra query strings ni datos sensibles.
- Tests y smoke post-build en CI.
- Compose local aislado: MySQL escucha solo en `127.0.0.1:3307`.

### A verificar/implementar en el slice de deploy

- App en **directorio propio**, sin symlinks y sin lectura de directorios de
  WordPress.
- Base MySQL `compras` y usuario `compras_app` con permisos únicamente sobre
  `compras.*`; verificar grants reales en Hostinger y no usar `root`.
- Secretos cargados solo por **variables de entorno** del panel. No deben
  quedar en el repo, archivos públicos ni logs.
- **Sin workers persistentes.** Solo un cron diario liviano para auditoría de
  vencimientos (se implementa más adelante).
- Confirmar en el panel que el filesystem y los límites del plan no exponen
  archivos de otros sitios.

**Límite real:** en hosting compartido el aislamiento es lógico, no fuerte. Si
un WordPress se compromete, existe riesgo lateral a nivel de sistema de
archivos, procesos o base de datos compartida. Si se exige aislamiento fuerte,
la decisión correcta es un **VPS o contenedores dedicados**, no Business.
Esto debe revisarse antes de mover datos reales.

## Desarrollo local

Requisitos: Node.js 22 o superior y npm. Docker es opcional en este slice:
MySQL todavía no se usa.

```bash
npm install
cp .env.example .env   # completar solo localmente; .env está ignorado por git
npm run dev
```

- Web: http://localhost:5173 (proxy `/api` hacia la API).
- API: http://localhost:3000/api/health.
- MySQL opcional: `docker compose up -d mysql` (puerto local 3307). El
  compose crea el usuario local `compras`; el init de `docker/mysql/init`
  crea `compras_app`, que es el usuario acotado que usa `DATABASE_URL`.

No se debe crear ni commitear un `.env` real. En este slice la app no lee la
base de datos.

## Scripts

| Script                 | Qué hace                                                   |
| ---------------------- | ---------------------------------------------------------- |
| `npm run dev`          | Compila `shared` y levanta API y web en paralelo.          |
| `npm run build`        | Compila `shared`, API y web.                               |
| `npm run smoke`        | Levanta el build en 3111 y verifica health, SPA y headers. |
| `npm start`            | Inicia la API en producción sirviendo `apps/web/dist`.     |
| `npm run lint`         | ESLint sobre todo el repo.                                 |
| `npm run format`       | Prettier con escritura.                                    |
| `npm run format:check` | Prettier en modo verificación.                             |
| `npm run typecheck`    | TypeScript estricto en `shared`, API y web.                |
| `npm test`             | Tests de la API con Vitest.                                |
| `npm run audit`        | `npm audit --omit=dev --audit-level=high`.                 |

## Variables de entorno

Ver `.env.example`. Nunca se commitean valores reales.

| Variable             | Uso                                               |
| -------------------- | ------------------------------------------------- |
| `PORT`               | Puerto HTTP de la API (default `3000`).           |
| `HOST`               | Interfaz de escucha (default `0.0.0.0`).          |
| `NODE_ENV`           | `development`, `test` o `production`.             |
| `DATABASE_URL`       | Conexión MySQL; en producción `compras_app`.      |
| `BETTER_AUTH_SECRET` | Secreto de auth; se completa en el slice de auth. |
| `BETTER_AUTH_URL`    | URL pública de la app.                            |
| `SMTP_*`             | Envío de magic links; se completa después.        |
| `ADMIN_EMAILS`       | Allowlist de administradores separada por comas.  |

## Build y ejecución de producción

```bash
npm ci
npm run build
npm start
```

`npm start` levanta la API en modo producción y sirve `apps/web/dist` con
fallback SPA. Las rutas `/api/*` y `/mcp` nunca devuelven el HTML de la SPA.

## CI

`.github/workflows/ci.yml` corre en Node 22: `npm ci`, lint, verificación de
formato, typecheck, tests, build, smoke post-build y
`npm audit --omit=dev --audit-level=high`.

## Deploy (nota, no implementado en este slice)

Hostinger Business con **integración GitHub** (push-to-deploy). Configurar en
el panel:

- Node.js 22.
- Comando de build: `npm ci && npm run build`.
- Comando de inicio: `npm start`.
- Variables de entorno cargadas en el panel, nunca en el repo.
- Base MySQL `compras` y usuario `compras_app` con permisos solo sobre
  `compras.*` (a verificar en el slice de deploy).
- Directorio de la app separado de los WordPress y sin symlinks (a verificar
  en el slice de deploy).

El deploy real, la verificación de aislamiento, el smoke test en
`compras.i-labs.cl` y la configuración de dominio quedan para el slice de
deploy.

## Licencia

MIT © 2026 i-labs. Ver `LICENSE`.
