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
  Nunca se usa `root`.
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
  solo sobre `compras.*`;
- secretos cargados exclusivamente por variables de entorno del panel;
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

## Prácticas para contribuir

- No debilitar validaciones, autorización, rate limiting ni sanitización para
  hacer pasar un test.
- No agregar dependencias sin justificarlas y auditarlas.
- No commitear `.env`, claves, certificados ni dumps de base de datos.
- Reportar cualquier hallazgo de seguridad antes de mergear a `main`.
