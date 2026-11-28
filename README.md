# I-Labs Compras

Aplicación interna de compras de i-labs: solicitudes, tablero de compras y
historial de solicitudes cerradas. Se despliega en `compras.i-labs.cl`
(Hostinger Business) y solo debe ser usada por trabajadores de i-labs.

> **Estado:** la app está desplegada y verificada en `compras.i-labs.cl`
> (health/ready 200), con deploy por ZIP, DB migrada y MCP stateless operativo.
> Pendientes: rotación de credenciales, cron diario, MFA admin y tests e2e.

## Documentación

La documentación vive en [`docs/`](docs/README.md): arquitectura, modelo de
datos, auth, MCP, ADRs, formatos, convenciones, runbooks de deploy y
rotación, estrategia de tests y bitácoras de sesión.

- Empezar por: [docs/README.md](docs/README.md)
- Seguridad y excepción de DDL: [SECURITY.md](SECURITY.md)
- Reglas visuales: [guidelines.md](guidelines.md)

> **Repo público:** ningún documento puede contener secretos, passwords,
> tokens, IPs ni IDs de cuenta. Usá placeholders (`<db_name>`,
> `<runtime_user>`, `<host>`, `<token>`).

## Stack

- **Monorepo:** npm workspaces.
- **Backend:** Hono + TypeScript ESM, servido con `@hono/node-server`.
- **Frontend:** React 19 + Vite + TypeScript + React Router.
- **Compartido:** Zod 4 y tipos comunes en `packages/shared`.
- **Tests:** Vitest sobre la app Hono (`app.request`) + integración MySQL.
- **Calidad:** TypeScript estricto, ESLint flat config y Prettier.
- **Base de datos:** MySQL 8.4 + Drizzle ORM (`drizzle-orm`/`mysql2`).
- **Target de ejecución:** Node.js 22 (Hostinger). Local: Node 22 o superior.

## Estructura

```
.
├── apps/
│   ├── api/                 # Hono + TypeScript ESM
│   │   ├── src/app.ts       # app testeable (secure headers + health + ready)
│   │   ├── src/index.ts     # servidor, puerto, shutdown (cierra pool DB)
│   │   ├── src/config/      # env Zod y carga opcional de .env
│   │   ├── src/db/          # schema, cliente lazy, migrador y seed
│   │   ├── drizzle/         # migraciones SQL versionadas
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

### Exposición pública

Exponer la app en `compras.i-labs.cl` (Internet accesible, sin VPN ni IP
allowlist en el hosting compartido) es una **decisión aceptada** del proyecto.
No se considera una omisión: se mitiga en el deploy con autenticación fuerte
(email OTP corporativo + sesión con cookies seguras), **rate limiting** en los
endpoints sensibles y **WAF** (reglas del proveedor o Cloudflare) delante del
dominio. Estos controles deben estar activos antes de cargar datos reales.

## Desarrollo local

Requisitos: Node.js 22 o superior, npm y Docker (para MySQL local).

```bash
npm install
cp .env.example .env   # completar solo localmente; .env está ignorado por git
docker compose up -d mysql
# esperar a que el healthcheck pase: docker compose ps
npm run db:migrate   # DDL + triggers con DATABASE_MIGRATION_URL
npm run db:grants    # quita DDL al runtime (obligatorio antes del deploy)
npm run db:seed      # upsert de unidades con DATABASE_MIGRATION_URL
npm run db:verify-security  # gate fail-closed: triggers, cuerpo, DDL y base
npm run dev
```

- Web: http://localhost:5173 (proxy `/api` hacia la API).
- API: http://localhost:3000/api/health y http://localhost:3000/api/ready.
- MySQL local: `docker compose up -d mysql` (puerto 3307). El compose crea el
  usuario `compras`; el init de `docker/mysql/init` crea `compras_app`, que es
  el usuario acotado que usa `DATABASE_URL`.

No se debe crear ni commitear un `.env` real. La API no abre conexiones al
importar (`getPool` es lazy) y `/api/health` sigue funcionando sin MySQL. Si
`DATABASE_URL` falta, `/api/ready` responde 503 y los comandos de base fallan
solo al usarla.

### Base de datos y migraciones

- `apps/api/src/db/schema.ts` es la fuente de verdad del esquema.
- `apps/api/drizzle/` contiene las migraciones SQL versionadas. Se generan con
  `npm run db:generate`; revisar el SQL antes de commitear.
- `npm run db:migrate` aplica migraciones pendientes con el migrador
  programático de Drizzle. La migración `0002_audit_append_only` instala los
  triggers que hacen la auditoría append-only y es reintentable: dropea con
  `IF EXISTS` antes de crear, así una ejecución parcial se puede repetir.
- `npm run db:grants` es **obligatorio antes del deploy** (o reemplazado por
  provisioning equivalente del panel): con **`DATABASE_ADMIN_URL`** descubre
  los hosts reales de `compras_app` en `mysql.user` y aplica grants por tabla
  (revoca todo y vuelve a otorgar), **sin DDL** y sin `DELETE` sobre
  solicitudes, idempotencia ni auditoría. Sin este paso (o su equivalente) el
  runtime conserva `ALL` de la base y `db:verify-security` falla.
- `npm run db:seed` hace upsert idempotente de las unidades de
  `DEFAULT_UNITS` (escribe con el migrador, porque `compras_app` solo puede
  leer `units`).
- `npm run db:sync-admins` recorre `ADMIN_EMAILS`, normaliza a minúsculas y
  hace `UPDATE user SET role='admin'` sobre los emails existentes, usando
  `DATABASE_MIGRATION_URL ?? DATABASE_URL` (DML). **No degrada** a nadie: los
  admins que ya no figuran en la lista conservan su rol y se cambian a mano.
- `npm run db:verify-security` es **obligatorio en deploy/CI y fail-closed**:
  falla con exit 1 si faltan triggers, si el evento/timing/cuerpo no contiene
  `SIGNAL SQLSTATE '45000'`, si el runtime conserva DDL (salvo la excepción
  explícita `ALLOW_RUNTIME_DDL=1`), si las conexiones apuntan a bases distintas
  o si la base no es `compras`. Como el runtime
  (`compras_app`) no tiene privilegio `TRIGGER` y `information_schema.TRIGGERS`
  le devuelve vacío, los triggers se consultan con
  **`DATABASE_MIGRATION_URL` o `DATABASE_ADMIN_URL`** (migrador/admin). El
  runtime **no** necesita privilegio `TRIGGER`.

**Triggers append-only (control primario, con límites explícitos):**

- `purchase_request_events` es inmutable **fila a fila** para cualquier
  usuario: ni el admin ni el runtime pueden hacer `UPDATE`/`DELETE` (SQLSTATE
  `45000`).
- `TRUNCATE` y `DROP TRIGGER` **no** son DML: requieren que el runtime **no**
  tenga DDL. Por eso `db:verify-security` falla si detecta
  `ALL PRIVILEGES`/`CREATE`/`ALTER`/`DROP`/`INDEX`/`REFERENCES`/`TRIGGER`
  sobre `*.*`, `compras.*` o tablas. `db:grants` (o provisioning equivalente)
  es **obligatorio antes del deploy**, no opcional.
- Crear triggers con binary log activo requiere que el usuario de migración
  tenga `SUPER` o que el servidor tenga `log_bin_trust_function_creators=1`.
  En CI el migrador es `root`; en local lo habilita `docker-compose.yml`; en
  Hostinger debe verificarse en el deploy (ver runbook).
- La **purga de auditoría** por retención requiere un procedimiento de
  mantenimiento explícito (drop temporal de los triggers o un job con el
  admin), nunca un `DELETE` normal.

**Runbook fail-closed antes de cargar datos reales:**

1. `SELECT @@log_bin, @@log_bin_trust_function_creators;` en MySQL.
2. Verificar que el usuario que corre la migración `0002` pueda crear
   triggers (privilegio `TRIGGER` + `SUPER` o `log_bin_trust_function_creators=1`
   si el binary log está activo).
3. Aplicar `db:migrate` y confirmar que los dos triggers existen con cuerpo
   `SIGNAL SQLSTATE '45000'`.
4. Quitar DDL al runtime (`db:grants` o provisioning del panel) y correr
   `db:verify-security`.
5. Si el usuario de migración no puede crear triggers, **el deploy se
   detiene** (fail-closed): hay que decidir entre VPS, base gestionada con
   admin o un administrador puntual para la migración.
6. Si Hostinger no permite quitar DDL al runtime, **no se deben cargar datos
   reales** hasta decidir entre VPS/DB gestionada o aceptar explícitamente una
   garantía DML-only. La excepción aceptada para Hostinger shared está
   documentada en [SECURITY.md](SECURITY.md#excepción-aceptada--hostinger-shared-2026-11-28).

**Tres roles de base de datos (producción):**

| Variable                 | Rol      | Uso                                               | Permisos MySQL                                                                 |
| ------------------------ | -------- | ------------------------------------------------- | ------------------------------------------------------------------------------ |
| `DATABASE_URL`           | runtime  | API (`compras_app`)                               | `SELECT/INSERT/UPDATE` por tabla; sin DDL ni `DELETE` en auditoría/solicitudes |
| `DATABASE_MIGRATION_URL` | migrador | `db:migrate`, `db:seed`, `db:sync-admins`, verify | `ALL` sobre `compras.*` (DDL + DML + `TRIGGER`), sin `GRANT OPTION`            |
| `DATABASE_ADMIN_URL`     | admin    | `db:grants` (one-off)                             | privilegios de administrador para `REVOKE`/`GRANT`                             |

`compras_migrator` recibe `ALL` sobre `compras.*` **sin `GRANT OPTION`**: es
DDL + DML acotado a la base, no un administrador global y no puede otorgar
permisos. El único que aplica permisos es el administrador
(`DATABASE_ADMIN_URL`), que en local es `root` y en producción se ejecuta una
vez desde el panel. `db:grants` no crea usuarios ni otorga privilegios al
migrador.

En producción hay que crear tres roles:

- `compras_migrator`: `ALL` sobre `compras.*`, sin `GRANT OPTION`.
- `compras_app`: solo DML acotado por tabla, **sin DDL** y sin `DELETE` sobre
  `purchase_requests`, `purchase_request_events` ni `idempotency_keys`.
- administrador (root o equivalente del panel): para ejecutar `db:grants` una
  vez. Si no hay admin, el panel debe quitar el DDL al runtime por otra vía;
  sin eso `db:verify-security` falla y el deploy se bloquea.

El orden de despliegue es: correr `db:migrate` y `db:seed` con el migrador
(`DATABASE_MIGRATION_URL`), quitar el DDL del runtime con `db:grants`
(`DATABASE_ADMIN_URL`) o provisioning equivalente, correr `db:verify-security`
(**fail-closed**) y **después** arrancar la app con `compras_app`
(`DATABASE_URL`). Si `DATABASE_MIGRATION_URL` no se define, migrate/seed caen a
`DATABASE_URL` en local/CI, pero en producción fallan al arrancar para evitar
migrar con el usuario de app. `db:grants` nunca usa `DATABASE_MIGRATION_URL` ni
`DATABASE_URL`: sin `DATABASE_ADMIN_URL` falla con un mensaje claro.
`db:verify-security` requiere `DATABASE_MIGRATION_URL` o `DATABASE_ADMIN_URL`
para leer los triggers, más `DATABASE_URL` para revisar grants y la base.

### Autenticación (email OTP)

- **Solicitud de código:** el frontend llama `POST /api/request-otp` con
  `{ email }`. La API valida el `Origin` contra `TRUSTED_ORIGINS`, normaliza el
  email y exige dominio `@i-labs.cl`; si `ALLOWED_EMAILS` está definida, además
  exige pertenencia.
- **Envío directo bloqueado:** los endpoints del plugin que emiten OTP sin
  pasar por `/api/request-otp` (`/api/auth/email-otp/send-verification-otp`,
  `request-password-reset`, `forget-password/email-otp` y
  `request-email-change`) responden `404` genérico para cualquier método y
  variante de path. El envío interno `auth.api.sendVerificationOTP` sigue
  funcionando para el wrapper.
- **Anti-enumeración:** para emails inválidos, de otro dominio o fuera de la
  allowlist, la respuesta es siempre `200 { ok: true }` **sin** llamar a Better
  Auth: no se crea usuario ni fila en `verification`.
- **Emisión del OTP:** Better Auth `emailOTP` con 6 dígitos, expiración de 5
  minutos, 3 intentos, `storeOTP: 'encrypted'` y
  `verification.storeIdentifier: 'hashed'`.
- **Rate limit:** `/api/request-otp` aplica tres ventanas en memoria y responde
  `429` con `Retry-After`: **3 / 15 min por email** (independiente de la IP),
  **10 / 5 min por IP** y **100 / 5 min global** (protege la cuota SMTP). Un
  email inválido o externo consume IP y global, pero no el cupo por email. El
  limitador es **single-instance** (vive en el proceso y se reinicia con él);
  si la API escala horizontalmente hay que reemplazarlo por un store compartido
  (Redis/DB).
- **IP real detrás del proxy:** `TRUSTED_PROXIES` (default `127.0.0.1,::1`)
  define qué proxies se confían al leer `X-Forwarded-For`. Detrás del proxy de
  Hostinger en el mismo host, el socket es `127.0.0.1`: se recorre la cabecera
  de derecha a izquierda y se toma el primer hop **no** confiable. Si el proxy
  no está configurado, `X-Forwarded-For` se ignora y el rate limit por IP cae
  sobre la IP del proxy, dejando a todos los clientes en un único bucket.
- **Envío fire-and-forget / anti-enumeración:** el wrapper responde
  `200 { ok: true }` sin esperar el envío del OTP ni su resultado. Emails
  inválidos, de otro dominio o fuera de allowlist reciben la misma respuesta
  **sin** llamar a Better Auth, así que ni el cuerpo ni el tiempo distinguen
  usuarios válidos de inválidos.
- **CSRF de login:** todo `POST /api/auth/sign-in/*` debe traer un `Origin`
  confiable (presente en `TRUSTED_ORIGINS`); si falta o no coincide, responde
  `403`. Esto cubre el primer login, cuando Better Auth todavía no tiene
  cookies para validar el origen.
- **Endpoints deshabilitados:** Better Auth responde `404` genérico a los
  endpoints que la app no usa: `/send-verification-email`,
  `/request-password-reset`, `/reset-password`, `/change-password`,
  `/update-user`, `/delete-user`, `/revoke-session`, `/revoke-sessions`,
  `/revoke-other-sessions`, `/email-otp/request-password-reset` y
  `/email-otp/request-email-change`. Quedan habilitados
  `/sign-in/email-otp`, `/get-session` y `/sign-out`.
- **Riesgo aceptado (hasta Slice 10):** los administradores se autentican solo
  con OTP de email, **sin segundo factor (MFA)**. Es una decisión deliberada de
  este slice y se revisa al incorporar MFA/step-up.
- **Login:** `POST /api/auth/sign-in/email-otp` con `{ email, otp }`. Better Auth
  crea el usuario en el primer login; el hook `user.create.before` valida
  dominio/allowlist y asigna `role` (`user|admin`) según `ADMIN_EMAILS`. El
  cliente nunca puede enviar `role` (`input: false`).
- **Sesión:** `GET /api/me` (protegido) devuelve
  `{ user: { id, email, name, role } }` o `401` genérico. Los middlewares
  `requireAuth` y `requireAdmin` quedan disponibles para slices futuros.
- **Cookies:** `HttpOnly`, `SameSite=Lax`, `Path=/` y `Secure` en producción
  (`useSecureCookies`). La sesión expira a las 12 h y se refresca cada 1 h.
- **SMTP:** Hostinger `smtp.hostinger.com:465` con `secure: true`, credenciales
  `SMTP_USER`/`SMTP_PASSWORD` y remitente `SMTP_FROM`. En dev/test sin SMTP se
  usa un sink (`jsonTransport`) que no envía correo ni loguea el OTP.
- **Privacidad:** no se loguean cookies, tokens, OTP ni emails.

### Retención de datos

- **Solicitudes cerradas:** 24 meses.
- **Auditoría (`purchase_request_events`):** 24 meses (append-only por
  triggers; sin `UPDATE` ni `DELETE` desde ningún usuario).
- **Claves de idempotencia:** 24 horas (TTL; el runtime no tiene `DELETE`, la
  purga la hace el migrador/admin).
- **Tokens MCP:** 90 días como máximo.
- **Auth — `session`:** las sesiones expiradas se purgan a diario (job
  admin/cron), no desde el runtime.
- **Auth — `verification`:** las verificaciones/OTP expirados se eliminan
  automáticamente al vencer.
- **Auth — `user`:** los usuarios dados de baja se **desactivan** y, si
  corresponde, se **anonimizan**; no se borran desde el runtime.

Estas tres últimas son la **propuesta** de retención del Slice 3 y quedan
pendientes de implementar como job de mantenimiento. Las purgas de datos
vencidos se harán con el migrador o un cron acotado, no con el usuario runtime. Para la auditoría, la purga debe dropear temporalmente
el trigger de `DELETE` (o usar un job admin auditado).

## Scripts

| Script                       | Qué hace                                                          |
| ---------------------------- | ----------------------------------------------------------------- |
| `npm run dev`                | Compila `shared` y levanta API y web en paralelo.                 |
| `npm run build`              | Instala devDependencies si faltan y compila `shared`, API y web.  |
| `npm run smoke`              | Levanta el build en 3111 y verifica health, SPA y headers.        |
| `npm start`                  | Inicia la API en producción sirviendo `apps/web/dist`.            |
| `npm run lint`               | ESLint sobre todo el repo.                                        |
| `npm run format`             | Prettier con escritura.                                           |
| `npm run format:check`       | Prettier en modo verificación.                                    |
| `npm run typecheck`          | TypeScript estricto en `shared`, API y web.                       |
| `npm test`                   | Tests unitarios y de integración (si hay `DATABASE_URL`).         |
| `npm run db:generate`        | Genera una migración SQL desde `schema.ts`.                       |
| `npm run db:migrate`         | Aplica migraciones pendientes (DDL + triggers).                   |
| `npm run db:grants`          | Quita DDL al runtime (requerido una vez con admin o equivalente). |
| `npm run db:seed`            | Upsert idempotente de las unidades iniciales.                     |
| `npm run db:sync-admins`     | Promueve a `admin` los emails de `ADMIN_EMAILS` existentes.       |
| `npm run db:verify-security` | Gate fail-closed obligatorio en CI/deploy (triggers + DDL).       |
| `npm run audit`              | `npm audit --omit=dev --audit-level=high`.                        |

## Variables de entorno

Ver `.env.example`. Nunca se commitean valores reales.

| Variable                 | Uso                                                                           |
| ------------------------ | ----------------------------------------------------------------------------- |
| `PORT`                   | Puerto HTTP de la API (default `3000`).                                       |
| `HOST`                   | Interfaz de escucha (default `0.0.0.0`).                                      |
| `NODE_ENV`               | `development`, `test` o `production`.                                         |
| `DATABASE_URL`           | Conexión MySQL runtime; en producción `compras_app` (solo DML).               |
| `DATABASE_MIGRATION_URL` | Conexión de migrate/seed/verify (DDL + `TRIGGER`); en producción obligatoria. |
| `DATABASE_ADMIN_URL`     | Admin **solo one-off** para `db:grants`; no se usa en `npm start`.            |
| `BETTER_AUTH_SECRET`     | Secreto de firma de sesión/cookies; mínimo 32 chars y obligatorio en prod.    |
| `BETTER_AUTH_URL`        | URL pública del frontend; obligatoria en producción.                          |
| `TRUSTED_ORIGINS`        | Orígenes permitidos (coma); en prod default a `BETTER_AUTH_URL`.              |
| `TRUSTED_PROXIES`        | IPs/CIDR de proxies confiables para `X-Forwarded-For` (default loopback).     |
| `ALLOWED_EMAILS`         | Allowlist opcional de emails (coma); si se define, restringe el acceso.       |
| `ADMIN_EMAILS`           | Emails con rol admin (coma).                                                  |
| `SMTP_HOST`              | Host SMTP (`smtp.hostinger.com`); obligatorio en producción.                  |
| `SMTP_PORT`              | Puerto SMTP (default `465`, TLS implícito).                                   |
| `SMTP_USER`              | Usuario SMTP; obligatorio en producción.                                      |
| `SMTP_PASSWORD`          | Password SMTP; obligatorio en producción.                                     |
| `SMTP_FROM`              | Remitente del OTP; obligatorio en producción.                                 |

## Build y ejecución de producción

```bash
npm ci
npm run build
npm start
```

`npm start` levanta la API en modo producción y sirve `apps/web/dist` con
fallback SPA. Las rutas `/api/*` y `/mcp` nunca devuelven el HTML de la SPA.

El comando de build es siempre `npm run build`. El panel de Hostinger ejecuta la
instalación con `NODE_ENV=production`, por lo que omite `devDependencies`
(TypeScript, Vite, etc.) y `tsc` no queda disponible. `npm run build` ejecuta
`scripts/build.mjs`, que detecta si faltan `node_modules/.bin/tsc` o
`node_modules/.bin/vite` y, solo en ese caso, corre
`npm ci --include=dev --legacy-peer-deps` para forzar las devDependencies
necesarias para compilar. Con las devDependencies ya presentes no reinstala:
compila directamente los workspaces. `npm run build:hostinger` se mantiene como
alias compatible de `npm run build`.

El runtime de producción solo necesita la salida compilada: **no** requiere
`tsx` ni Vite.

## CI

`.github/workflows/ci.yml` corre en Node 22 con un servicio `mysql:8.4`
(base `compras`, usuario `compras_app` y `root` para migrar/grants): `npm ci`,
lint, verificación de formato, typecheck, `db:migrate` + `db:grants` +
`db:seed` (con `DATABASE_MIGRATION_URL` y `DATABASE_ADMIN_URL` de root),
`db:verify-security` como **gate fail-closed** (triggers, cuerpo, DDL y base),
tests (incluida la integración MySQL con `DATABASE_URL` de `compras_app`),
build, smoke post-build y `npm audit --omit=dev --audit-level=high`. El job
define `ALLOW_DESTRUCTIVE_DB_TESTS=1` solo para la limpieza controlada de la
base `compras` de CI.

## Deploy (nota, no implementado en este slice)

Hostinger Business con **integración GitHub** (push-to-deploy). Configurar en
el panel:

- Node.js 22.
- Comando de build: `npm run build` (alias compatible: `npm run build:hostinger`).
- Comando de inicio: `npm start`.
- Entry file: `apps/api/dist/index.js`.
- Variables de entorno cargadas en el panel, nunca en el repo.
- Base MySQL `compras` y usuario `compras_app` con permisos solo sobre
  `compras.*`, **sin DDL** (a verificar en el slice de deploy).
- Directorio de la app separado de los WordPress y sin symlinks (a verificar
  en el slice de deploy).

**Precondiciones fail-closed (si no se cumplen, no se deploya):**

- Verificar `SELECT @@log_bin, @@log_bin_trust_function_creators;`.
- El usuario que corre la migración `0002` debe tener privilegio `TRIGGER` y,
  con binary log activo, `SUPER` o `log_bin_trust_function_creators=1`.
- Correr `db:migrate`, quitar el DDL del runtime (`db:grants` o provisioning
  equivalente del panel) y correr `db:verify-security`.
- Si `db:migrate`/`db:verify-security` fallan (triggers o DDL del runtime), el
  deploy se detiene. Hay que decidir entre VPS, DB gestionada con admin, admin
  puntual de DB, o aceptar explícitamente una garantía DML-only; no se cargan
  datos reales hasta resolverlo.

**Excepción Hostinger shared (2026-11-28):** el único usuario de base disponible
tiene `GRANT ALL` y no hay `GRANT OPTION`, así que no se puede crear un runtime
DML-only. El gate se puede ejecutar una vez con `ALLOW_RUNTIME_DDL=1` para el
deploy de ese día: el flag solo convierte el DDL del runtime en advertencia,
mientras que los triggers, el nombre de base y las URLs se siguen verificando y
la CI permanece fail-closed sin el flag. Detalle, riesgo y compensaciones en
[SECURITY.md](SECURITY.md#excepción-aceptada--hostinger-shared-2026-11-28).

El deploy real, la verificación de aislamiento, el smoke test en
`compras.i-labs.cl` y la configuración de dominio quedan para el slice de
deploy.

## Licencia

MIT © 2026 i-labs. Ver `LICENSE`.
