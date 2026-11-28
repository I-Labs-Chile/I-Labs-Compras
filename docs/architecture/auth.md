# Autenticación y autorización

Implementada con **Better Auth + email OTP** (sin magic link ni passwords).

## Login con OTP de 6 dígitos

| Aspecto        | Valor                                                                  |
| -------------- | ---------------------------------------------------------------------- |
| Código         | 6 dígitos numéricos                                                    |
| Expiración     | 5 minutos                                                              |
| Intentos       | 3                                                                      |
| Almacenamiento | OTP cifrado (`storeOTP: 'encrypted'`); identificador hasheado          |
| Envío          | Fire-and-forget: la API responde `200 {ok:true}` sin esperar el correo |

**Flujo:**

1. `POST /api/request-otp` con `{ email }` — valida `Origin` contra
   `TRUSTED_ORIGINS`, normaliza el email, exige dominio `@i-labs.cl` y, si
   `ALLOWED_EMAILS` está definida, pertenencia a la allowlist.
2. El OTP llega por correo (SMTP Hostinger, TLS implícito). En dev/test sin
   SMTP se usa un sink en memoria que no envía ni loguea el código.
3. `POST /api/auth/sign-in/email-otp` con `{ email, otp }` — Better Auth crea
   el usuario en el primer login.

**Anti-enumeración:** emails inválidos, de otro dominio o fuera de la
allowlist reciben siempre `200 {ok:true}` **sin** llamar a Better Auth: no se
crea usuario ni fila en `verification`. El tiempo de respuesta tampoco
distingue usuarios válidos de inválidos.

**Endpoints de envío directo bloqueados:** los endpoints del plugin que
emiten OTP sin pasar por `/api/request-otp` responden `404` genérico. Solo
queda habilitado el wrapper propio.

## Sesión y cookies

| Aspecto       | Valor                                                        |
| ------------- | ------------------------------------------------------------ |
| Duración      | 12 horas                                                     |
| Refresh       | cada 1 hora                                                  |
| `cookieCache` | deshabilitado                                                |
| Cookies       | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` en producción |
| Endpoint      | `GET /api/me` → usuario o `401` genérico                     |

- El cliente nunca lee la cookie: es `HttpOnly` y las llamadas van
  same-origin con `fetch`.
- Logout: `POST /api/auth/sign-out`.

## Roles

| Rol     | Cómo se asigna                              | Acceso                                            |
| ------- | ------------------------------------------- | ------------------------------------------------- |
| `user`  | default al registrarse                      | crear y ver sus propias solicitudes               |
| `admin` | emails en `ADMIN_EMAILS` (hook de creación) | todo lo anterior + kanban, edición, cerradas, CSV |

- El rol es `input: false`: **nunca** lo envía el cliente; lo asigna el hook
  `user.create.before` en el servidor.
- `npm run db:sync-admins` promueve a admin los emails existentes de
  `ADMIN_EMAILS`. **No degrada** a nadie: los admins que salen de la lista
  conservan el rol y se cambian a mano.
- Middlewares `requireAuth` y `requireAdmin` protegen las rutas.

## Rate limits

Todos los limitadores son **en memoria y single-instance** (viven en el
proceso; se reinician con él). Si la API escala horizontalmente hay que
reemplazarlos por un store compartido.

| Endpoint / acción                        | Cupo                 | Ventana |
| ---------------------------------------- | -------------------- | ------- |
| `POST /api/request-otp` por email        | 3                    | 15 min  |
| `POST /api/request-otp` por IP           | 10                   | 5 min   |
| `POST /api/request-otp` global           | 100 (cuota SMTP)     | 5 min   |
| `POST /api/requests` (creación)          | 30 por usuario       | 10 min  |
| Lecturas admin (`board`/`list`/`closed`) | 120 por kind+usuario | 1 min   |
| `PATCH` admin (escritura)                | 60 por usuario       | 1 min   |
| CSV admin                                | 5 por usuario        | 1 hora  |
| MCP `/mcp` por IP (pre-auth)             | 300                  | 1 min   |
| MCP por token                            | 120                  | 1 min   |
| MCP escritura                            | 30                   | 1 min   |

- Los `429` incluyen `Retry-After` en segundos.
- Un email inválido u externo consume los cupos de IP y global, pero no el
  cupo por email.

## IP real detrás del proxy

- `TRUSTED_PROXIES` (default loopback) define qué proxies se confían al leer
  `X-Forwarded-For`.
- Se recorre la cabecera de derecha a izquierda y se toma el primer hop **no**
  confiable: un cliente directo no puede falsificar su IP.
- Si el proxy no está configurado, el header se ignora y el rate limit por IP
  cae sobre la IP del proxy (un único bucket para todos).

## Allowlist y dominio

- Dominio corporativo `@i-labs.cl` obligatorio, validado en el servidor y
  también en `databaseHooks.user.create.before`.
- `ALLOWED_EMAILS` (opcional, coma-separada): si está definida, solo esos
  emails pueden autenticarse.
- `ADMIN_EMAILS` (coma-separada): emails con rol admin.

## CSRF

- Toda escritura exige un `Origin` presente en `TRUSTED_ORIGINS`; si falta o no
  coincide → `403`.
- Cubre también `POST /api/auth/sign-in/*`, donde Better Auth todavía no
  tiene cookies con las que validar el origen.

## Endpoints Better Auth deshabilitados

Responden `404` genérico: `/send-verification-email`, `/request-password-reset`,
`/reset-password`, `/change-password`, `/update-user`, `/delete-user`,
`/revoke-session(s)`, `/revoke-other-sessions`,
`/email-otp/request-password-reset`, `/email-otp/request-email-change`.

Quedan habilitados: `/sign-in/email-otp`, `/get-session`, `/sign-out`.

## Decisión: sin MFA por ahora

**Los administradores se autentican solo con OTP de email, sin segundo
factor.** Es una decisión deliberada y documentada (ver
[adr/0002](../adr/0002-email-otp-en-lugar-de-magic-link.md) y
[adr/0006](../adr/0006-rol-admin-kanban-cerradas.md)):

- El acceso admin queda protegido por OTP de 6 dígitos + rate limit + allowlist
  de dominio + cookies `Secure`/`HttpOnly`.
- **Pendiente:** incorporar MFA/step-up para el rol admin. Está en la lista de
  pendientes del proyecto y debe revisarse antes de cargar datos sensibles de
  mayor volumen.

## Privacidad en logs

No se registran cookies, tokens, códigos OTP ni emails completos. El logger
solo guarda método, path sin query string, status y duración.
