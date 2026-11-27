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
- No se loguean tokens, passwords, cookies, magic links ni PII completa. Si
  hace falta depurar, se usan IDs, hashes o fragmentos mínimos.
- `BETTER_AUTH_SECRET`, `SMTP_PASSWORD` y `DATABASE_URL` deben rotarse si se
  sospecha exposición.
- El usuario de base de datos de producción debe ser `compras_app`, con
  permisos únicamente sobre `compras.*` (a verificar en el slice de deploy).
  Nunca se usa `root` en runtime. Las migraciones usan `compras_migrator`
  (`ALL` sobre `compras.*`, sin `GRANT OPTION`). `db:grants` (o un provisioning
  equivalente del panel) es **obligatorio antes del deploy**: revoca el DDL del
  runtime y aplica grants por tabla con `DATABASE_ADMIN_URL` en un shell
  one-off. Sin ese paso el runtime conserva DDL y el gate falla.
- `db:verify-security` es **obligatorio en deploy/CI y fail-closed**. Se
  ejecuta con `DATABASE_MIGRATION_URL` o `DATABASE_ADMIN_URL` para leer
  `information_schema.TRIGGERS` (el runtime `compras_app` **no** tiene
  privilegio `TRIGGER` y no puede verlos) y con `DATABASE_URL` para revisar
  grants y `DATABASE()`. Falla con exit 1 si falta un trigger, si su
  evento/timing/cuerpo no incluye `SIGNAL SQLSTATE '45000'`, si el runtime
  conserva DDL o si las conexiones no apuntan a la base `compras`.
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

## Modelo de autenticación (a completar)

Todavía **no hay autenticación implementada**. El modelo aprobado para los
siguientes slices:

- login por **magic link** enviado por SMTP de Hostinger;
- solo direcciones del dominio corporativo `@i-labs.cl` y allowlist explícita;
- sin registro abierto: el exterior no puede crear solicitudes;
- tokens de un solo uso, con expiración y **hash en base de datos**;
- validación del dominio **en el servidor**, no en el cliente;
- sesiones con cookies `HttpOnly`, `Secure` y `SameSite`;
- rate limiting en solicitud de enlace y verificación;
- primer administrador definido por variable de entorno;
- toda transición y acción administrativa auditada.

Hasta que esto exista, la aplicación no debe exponerse con datos reales.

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
  `INDEX`, `REFERENCES`, `TRIGGER`) sobre `*.*`, `compras.*` o las tablas;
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
   explícitamente una garantía **DML-only**. Hasta tomar esa decisión **no se
   cargan datos reales**.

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
