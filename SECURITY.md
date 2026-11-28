# Seguridad · I-Labs Compras

## Reporte de vulnerabilidades

Si encontrás una vulnerabilidad, **no abras un issue público**. Escribí a
`security@i-labs.cl` con:

- descripción del problema y pasos para reproducirlo;
- impacto estimado y activos afectados;
- versión o commit afectado;
- evidencia acotada, sin datos personales ni secretos completos.

Confirmaremos recepción y coordinaremos la divulgación. No se promete
recompensa económica.

## Versiones soportadas

Solo la rama `main` recibe correcciones de seguridad. La aplicación aún no
está en producción.

## Manejo de secretos

- Los secretos viven **solo en variables de entorno** del panel de Hostinger
  o del entorno local. Nunca en el repositorio, issues, logs ni capturas.
- `.env` y `.env.*` están ignorados por git; solo se versiona
  `.env.example` con valores vacíos o locales.
- No se loguean tokens, passwords, cookies, códigos OTP ni emails/PII completa.
  Si hace falta depurar, se usan IDs, hashes o fragmentos mínimos.
- `BETTER_AUTH_SECRET`, `SMTP_PASSWORD` y `DATABASE_URL` deben rotarse si se
  sospecha exposición.
- El usuario de base de datos de producción debe ser `compras_app`, con
  permisos únicamente sobre `compras.*` (a verificar en el slice de deploy).
  Nunca se usa `root` en runtime. Las migraciones usan `compras_migrator`
  (`ALL` sobre `compras.*`, sin `GRANT OPTION`). `db:grants` (o un provisioning
  equivalente del panel) es **obligatorio antes del deploy**: revoca el DDL del
  runtime y aplica grants por tabla con `DATABASE_ADMIN_URL` en un shell
  one-off. Sin ese paso el runtime conserva DDL y el gate falla (salvo la
  excepción one-off `ALLOW_RUNTIME_DDL=1` documentada más abajo).
- `db:verify-security` es **obligatorio en deploy/CI y fail-closed**. Se
  ejecuta con `DATABASE_MIGRATION_URL` o `DATABASE_ADMIN_URL` para leer
  `information_schema.TRIGGERS` (el runtime `compras_app` **no** tiene
  privilegio `TRIGGER` y no puede verlos) y con `DATABASE_URL` para revisar
  grants y `DATABASE()`. Falla con exit 1 si falta un trigger, si su
  evento/timing/cuerpo no incluye `SIGNAL SQLSTATE '45000'`, si el runtime
  conserva DDL (salvo `ALLOW_RUNTIME_DDL=1`) o si las conexiones no apuntan a
  la base `compras`.
- `DATABASE_ADMIN_URL` se usa **solo en un shell one-off** de mantenimiento,
  nunca en el entorno persistente de `npm start`.
- La CI no recibe secretos reales: solo ejecuta build, lint, tests y auditoría.

## Modelo de aislamiento

Hostinger Business es hosting compartido y convive con dos WordPress
(`i-labs.cl` y `rkmln.cl`). El modelo de aislamiento está definido, pero las
medidas que dependen del entorno de Hostinger están **a verificar/implementar
en el slice de deploy** y no se consideran aplicadas todavía.

### Ya aplicado en el repo

- secretos no versionados; `.env` ignorado y `.env.example` sin valores reales;
- CSP estricta, `X-Frame-Options: DENY` y `Permissions-Policy` restrictiva;
- logger que registra solo método, path sin query, status y duración;
- dependencias mínimas y auditadas;
- tests y smoke post-build en CI;
- MySQL local del compose escuchando solo en `127.0.0.1:3307`.

### A verificar/implementar en el slice de deploy

- app en directorio propio, sin symlinks y sin lectura de directorios de
  WordPress;
- base MySQL `compras` separada y usuario `compras_app` con grants verificados
  solo sobre `compras.*` y **sin DDL**;
- secretos cargados exclusivamente por variables de entorno del panel;
- verificar `@@log_bin`/`@@log_bin_trust_function_creators` y que el usuario de
  migración pueda crear triggers; si no, el deploy se bloquea;
- sin workers persistentes; solo cron diario liviano cuando se implemente;
- confirmar que el filesystem y los límites del plan no exponen archivos de
  otros sitios.

**Límite real:** el aislamiento es lógico, no fuerte. Un compromiso de
cualquiera de los WordPress puede habilitar riesgo lateral (sistema de
archivos, procesos o base compartida). Si se requiere aislamiento fuerte, se
debe migrar a un VPS o a contenedores dedicados. Esta decisión debe tomarse
antes de cargar datos reales de compras.

## Modelo de autenticación (Slice 3)

Implementado con **Better Auth + email OTP** (sin magic link ni password):

- **Solicitud:** `POST /api/request-otp` (validado por `Origin` contra
  `TRUSTED_ORIGINS`, body máximo 16 KB). El frontend usa este endpoint, no el
  del plugin.
- **Dominio y allowlist:** solo `@i-labs.cl`; si `ALLOWED_EMAILS` está definida,
  además debe pertenecer a esa lista. Se valida **en el servidor** y también en
  `databaseHooks.user.create.before`.
- **Sin registro abierto:** emails inválidos, externos o fuera de la allowlist
  reciben `200 { ok: true }` genérico y **no** se llaman a Better Auth ni se
  crean usuarios/filas en `verification` (anti-enumeración).
- **OTP:** 6 dígitos, 5 minutos, 3 intentos, almacenado cifrado
  (`storeOTP: 'encrypted'`) y con `verification.storeIdentifier: 'hashed'`.
- **Rate limit:** `/api/request-otp` aplica **3 / 15 min por email**
  (independiente de la IP), **10 / 5 min por IP** y **100 / 5 min global**
  (protege la cuota SMTP) con `429` y `Retry-After`. Un email inválido o
  externo consume IP y global, pero no el cupo por email. Es un limitador
  **en memoria single-instance**; requiere un store compartido si se escala
  horizontalmente.
- **IP real detrás del proxy (`TRUSTED_PROXIES`):** solo se confía en
  `X-Forwarded-For` si el socket proviene de un proxy listado (default
  `127.0.0.1,::1`). Se recorre la cabecera de derecha a izquierda y se toma el
  primer hop no confiable; un cliente directo no puede falsificar su IP. Si el
  proxy de Hostinger no se configura, `X-Forwarded-For` se ignora y el rate
  limit por IP cae sobre la IP del proxy (un único bucket para todos).
- **CSRF de login:** todo `POST /api/auth/sign-in/*` exige un `Origin`
  presente en `TRUSTED_ORIGINS`; si falta o no coincide responde `403`. Cubre
  el primer login, donde Better Auth aún no tiene cookies.
- **Envío fire-and-forget:** `/api/request-otp` responde antes de que termine
  el envío del OTP; el tiempo/resultado no filtra si el email existe.
- **Endpoints deshabilitados:** Better Auth responde `404` a
  `/send-verification-email`, `/request-password-reset`, `/reset-password`,
  `/change-password`, `/update-user`, `/delete-user`, `/revoke-session`,
  `/revoke-sessions`, `/revoke-other-sessions`,
  `/email-otp/request-password-reset` y `/email-otp/request-email-change`.
  Solo quedan habilitados `/sign-in/email-otp`, `/get-session` y `/sign-out`.
- **Riesgo aceptado — admin sin MFA:** hasta Slice 10, los administradores se
  autentican solo con OTP de email, sin segundo factor. Es una **decisión
  documentada** (no un olvido): el acceso admin queda protegido por OTP + rate
  limit + allowlist de dominio, y se revisará al incorporar MFA/step-up.
- **Roles:** `ADMIN_EMAILS` asigna `role = admin`; el resto es `user`. El rol es
  `input: false`, nunca lo envía el cliente.
- **Sesión:** 12 h de expiración, refresh cada 1 h, `cookieCache` deshabilitado.
  Cookies `HttpOnly`, `SameSite=Lax`, `Path=/` y `Secure` en producción.
  `GET /api/me` responde el usuario o `401` genérico.
- **Envío:** SMTP Hostinger `smtp.hostinger.com:465` (`secure: true`). En
  dev/test sin SMTP se usa un sink en memoria que no envía ni loguea el OTP.
- **Logs:** no se registran cookies, tokens, OTP ni emails.

Pendiente para slices siguientes: auditoría de transiciones administrativas y
UI de login. La aplicación no debe exponerse con datos reales hasta completar
el deploy seguro (WAF, TLS y secretos del panel).

### Entregabilidad de correo (SPF/DKIM/DMARC)

El dominio de envío (`SMTP_FROM`) es **compartido con WordPress**, así que cada
registro DNS debe revisarse y **fusionarse**, nunca sobrescribirse. Antes de
tocar nada, exportar los registros actuales (`dig TXT <dominio>`, `dig TXT
_dmarc.<dominio>`, `dig TXT <selector>._domainkey.<dominio>`).

1. **SPF:** debe existir **un único** registro TXT SPF en el apex. Si WordPress
   ya publica uno, agregar el mecanismo de Hostinger al mismo registro (no crear
   un segundo SPF). Mientras se valida usar `~all` (softfail); pasar a `-all`
   sólo cuando todos los emisores (Hostinger + WordPress) estén incluidos.
2. **DKIM:** activar DKIM en el panel de Hostinger y publicar el registro TXT
   del selector (p. ej. `hostinger._domainkey`) que entrega el panel. Si
   WordPress ya usa otro selector, mantener ambos coexistiendo.
3. **DMARC:** publicar TXT en `_dmarc.<dominio>`. Empezar con `p=none` y un
   `rua=mailto:...` para monitorear reportes agregados; al confirmar alineación
   de ambos emisores, avanzar a `p=quarantine` y luego `p=reject`. Si se endurece
   antes de alinear WordPress, el correo de marketing/transaccional puede caer.
4. **Verificación:** `SMTP_FROM` debe pertenecer al dominio autenticado y las
   pruebas de envío deben pasar SPF y DKIM (revisar los `Authentication-Results`
   del correo recibido).

### Retención de datos de auth (propuesta, Slice 3)

El runtime (`compras_app`) no tiene `DELETE` sobre `user`/`account`; las purgas
se ejecutan con el migrador/admin o un cron acotado:

- **`session`:** purgar sesiones expiradas a diario (job de mantenimiento).
- **`verification`:** eliminar verificaciones/OTP vencidos automáticamente.
- **`user`:** al dar de baja, **desactivar** y, si corresponde, **anonimizar**
  los datos personales (email/nombre), preservando el `id` para la integridad
  referencial de la auditoría. No se hard-deletean usuarios desde el runtime.

## Controles actuales del Slice 1

- `secureHeaders()` de Hono en todas las respuestas.
- Validación de contrato de health con Zod compartido.
- TypeScript estricto y `no any` en APIs públicas.
- Rutas `/api/*` y `/mcp` excluidas del fallback SPA.
- CI con lint, formato, typecheck, tests, build y `npm audit`.
- Sin base de datos, sin auth, sin MCP y sin secretos reales en este slice.

## Modelo de datos y privilegios (Slice 2)

- **Auditoría append-only (control primario por triggers, con límites):**
  `purchase_request_events` tiene `ON DELETE RESTRICT` y dos triggers
  (`purchase_request_events_no_update`, `purchase_request_events_no_delete`)
  que bloquean `UPDATE`/`DELETE` **fila a fila** para cualquier usuario,
  incluido el administrador. El runtime (`compras_app`) solo recibe `SELECT` e
  `INSERT`.
- **Los triggers no cubren DDL:** `TRUNCATE` y `DROP TRIGGER` no son DML y no
  disparan los triggers. Por eso `db:verify-security` **falla (exit 1)** si el
  runtime conserva `ALL PRIVILEGES`, `CREATE`, `ALTER`, `DROP`, `INDEX`,
  `REFERENCES` o `TRIGGER`. La garantía append-only completa exige que el
  runtime **no tenga DDL**.
- **`db:grants` es obligatorio antes del deploy**, ya no opcional: quita el DDL
  del runtime y otorga solo `SELECT/INSERT/UPDATE` por tabla. Si no hay admin
  para ejecutarlo, el panel debe lograr el mismo provisioning por otra vía;
  mientras el runtime conserve DDL, el deploy queda bloqueado.
- **Solicitudes sin borrado runtime:** `compras_app` no tiene `DELETE` sobre
  `purchase_requests`. El borrado lógico/cierre se hace por estado, no por
  fila.
- **Idempotencia:** namespace único `(actor_type, actor_id, operation, key)`;
  las claves vencen a las **24 h** (TTL) y se limpian con el migrador/admin,
  no con el usuario runtime, que no tiene `DELETE` sobre `idempotency_keys`.
- **Tokens MCP:** expiración obligatoria con **máximo 90 días**; el token se
  guarda solo como hash en columna `ascii_bin`; los `scopes` se validan contra
  una **allowlist** (`compras:read`, `compras:write`).
- **`purchase_url`:** el esquema MySQL solo restringe el prefijo `http://` o
  `https://` mediante un `CHECK`. La validación completa de esquemas permitidos
  y el rechazo de `userinfo` (usuario:password en la URL) quedan **pendientes
  en el endpoint de creación (Slice 4)**; hoy la API todavía no valida la URL.
- **`/api/ready`:** ping a MySQL con **timeout de 2 s** y **caché de 5 s**
  para no saturar la base; responde `503` sin filtrar host, usuario ni
  credenciales.
- **Arranque en producción:** si `NODE_ENV=production` y falta `DATABASE_URL`,
  la app falla al arrancar (no levanta en un estado sin base de datos).
- **Exposición pública aceptada:** servir la app en Internet es una decisión
  aceptada del proyecto; se mitiga con autenticación fuerte, rate limiting y
  WAF en el deploy (a activar antes de datos reales).

### Gate fail-closed y runbook de deploy

`db:verify-security` es la puerta que **detiene el deploy** (exit 1) si:

- falta `purchase_request_events_no_update` o `purchase_request_events_no_delete`;
- su evento/timing no es `BEFORE UPDATE` / `BEFORE DELETE`;
- el cuerpo normalizado no contiene `SIGNAL SQLSTATE '45000'` (un trigger no-op
  con el nombre correcto falla);
- el runtime conserva DDL (`ALL PRIVILEGES`, `CREATE`, `ALTER`, `DROP`,
  `INDEX`, `REFERENCES`, `TRIGGER`) sobre `*.*`, `compras.*` o las tablas,
  **salvo** que se ejecute con `ALLOW_RUNTIME_DDL=1` (excepción one-off
  documentada abajo);
- `DATABASE()` del migrador/admin y del runtime difieren, o no es `compras`;
- falta `DATABASE_MIGRATION_URL`/`DATABASE_ADMIN_URL` o `DATABASE_URL`.

Runbook obligatorio antes de cargar datos reales:

1. Ejecutar `SELECT @@log_bin, @@log_bin_trust_function_creators;`.
2. Verificar que el usuario que corre la migración `0002` tenga privilegio
   `TRIGGER` y, si el binary log está activo, `SUPER` o
   `log_bin_trust_function_creators=1`.
3. Correr `db:migrate` y confirmar que ambos triggers existen con cuerpo
   `SIGNAL SQLSTATE '45000'`.
4. Correr `db:grants` (o provisioning equivalente del panel) y confirmar que el
   runtime no tiene DDL.
5. Correr `db:verify-security`. Si falla, **el deploy no debe continuar**.
6. Si el usuario de migración no puede crear triggers, o si Hostinger no
   permite quitar DDL al runtime, el deploy se detiene. Hay que decidir entre
   VPS, base gestionada con admin, un administrador puntual de DB, o aceptar
   explícitamente una garantía **DML-only**. La excepción aceptada para
   Hostinger shared se documenta en la subsección siguiente; hasta tomarla
   **no se cargan datos reales**.

### Excepción aceptada — Hostinger shared (2026-11-28)

En el deploy de Hostinger shared el único usuario de base disponible es
`u602107752_app_compras` con `GRANT ALL` sobre su base y **sin** `GRANT OPTION`.
No es posible crear un usuario runtime DML-only ni revocar el DDL sin un
administrador de MySQL. Por eso se acepta de forma explícita y acotada una
excepción al gate de DDL:

- **DB:** `u602107752_app_compras`.
- **Usuario runtime:** `u602107752_app_compras` con `GRANT ALL`.
- **Motivo:** Hostinger shared no permite `GRANT OPTION` ni un usuario
  DML-only.
- **Decisión humana:** aceptada por el responsable el **2026-11-28** para el
  deploy de ese día.
- **Riesgo:** el runtime puede ejecutar DDL (`CREATE`/`ALTER`/`DROP`),
  `TRUNCATE` y `DROP TRIGGER`. Los triggers de auditoría protegen **fila a
  fila** (`UPDATE`/`DELETE`), pero no las operaciones DDL.
- **Compensaciones:** triggers append-only, backups, WAF/allowlist si aplica,
  revisión de código, rotación de credenciales y plan de migración a VPS o base
  gestionada con admin.
- **Cómo se ejecuta (one-off, no persistente):**

  ```bash
  ALLOW_RUNTIME_DDL=1 \
  EXPECTED_DATABASE=u602107752_app_compras \
  NODE_ENV=development \
  node apps/api/dist/db/verify-security.js
  ```

  También requiere `DATABASE_URL` y `DATABASE_MIGRATION_URL` o
  `DATABASE_ADMIN_URL`. El flag solo convierte el DDL del runtime en
  advertencia: **no** omite los chequeos de triggers, nombre de base ni URLs
  faltantes.

- **CI y runtime persistente:** siguen fail-closed; sin `ALLOW_RUNTIME_DDL=1`
  el DDL del runtime es fatal. El flag nunca se define en el entorno de
  `npm start` ni en CI.

La **purga de auditoría** por retención se hace con un procedimiento de
mantenimiento admin auditado (drop temporal de los triggers o un job con el
admin), nunca con un `DELETE` normal desde el runtime.

### Retención de PII

- Solicitudes cerradas: **24 meses**.
- Auditoría: **24 meses** (append-only por triggers durante ese período).
- Claves de idempotencia: **24 horas**.
- Tokens MCP: **90 días** como máximo.

Las purgas se ejecutan con el usuario migrador/admin o un cron acotado, nunca
con `compras_app`. La purga de auditoría requiere un procedimiento explícito
(drop temporal de los triggers o un job admin auditado); un `DELETE` normal
falla con SQLSTATE `45000`. No se conservan datos personales más allá de lo
necesario para la operación de compras y la auditoría.

## Prácticas para contribuir

- No debilitar validaciones, autorización, rate limiting ni sanitización para
  hacer pasar un test.
- No agregar dependencias sin justificarlas y auditarlas.
- No commitear `.env`, claves, certificados ni dumps de base de datos.
- Reportar cualquier hallazgo de seguridad antes de mergear a `main`.
