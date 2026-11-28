# Runbook · Rotación de credenciales

Procedimiento para rotar secretos del proyecto. Aplicar siempre que se sospeche
exposición (repo, logs, chat, dispositivo) y de forma periódica.

> Este documento **no** contiene valores. Los nuevos secretos se generan y
> guardan fuera del repo (panel, gestor de secretos, `.env` local ignorado).

## Orden de rotación

Rotar en este orden para no dejar la app sin poder autenticarse contra la base
mientras se cambian las demás credenciales:

1. Credenciales de base de datos (runtime, migrador, admin).
2. `BETTER_AUTH_SECRET`.
3. Credenciales SMTP.
4. Tokens MCP.
5. SSH / acceso al panel (si aplica).

Después de cada rotación: smoke (`/api/health`, `/api/ready`, login) y, si
corresponde, redeploy del ZIP con el entorno actualizado.

## 1. Base de datos

| Rol      | Variable                 | Dónde rotar                       | Efecto                             |
| -------- | ------------------------ | --------------------------------- | ---------------------------------- |
| runtime  | `DATABASE_URL`           | Panel de hosting (usuario de app) | Corta conexiones activas de la app |
| migrador | `DATABASE_MIGRATION_URL` | Shell one-off / config del panel  | Afecta migrate/seed/verify         |
| admin    | `DATABASE_ADMIN_URL`     | Shell one-off                     | Afecta `db:grants`                 |

Pasos:

1. Crear la nueva contraseña en el panel (o rotar el usuario si el plan lo
   permite).
2. Actualizar `DATABASE_URL` en el panel y redeployear/reiniciar la app.
3. Verificar: `curl https://<host>/api/ready` → `200`.
4. Actualizar `DATABASE_MIGRATION_URL`/`DATABASE_ADMIN_URL` donde vivan.
5. Correr `npm run db:verify-security` (one-off) para confirmar que nada se
   rompió.
6. Revocar la contraseña anterior.

## 2. `BETTER_AUTH_SECRET`

1. Generar uno nuevo (≥ 32 caracteres aleatorios).
2. Actualizar en el panel y reiniciar la app.
3. **Efecto:** todas las sesiones y cookies existentes quedan inválidas; los
   usuarios deben volver a loguearse (esperado).
4. Verificar login completo con OTP.

## 3. Credenciales SMTP

1. Rotar la contraseña del usuario SMTP en el panel del proveedor de correo.
2. Actualizar `SMTP_USER`/`SMTP_PASSWORD` en el entorno de la app.
3. Reiniciar y probar el flujo de login (envío de OTP).
4. Si se cambia el remitente (`SMTP_FROM`), revisar SPF/DKIM/DMARC
   (ver [SECURITY.md](../../SECURITY.md#entregabilidad-de-correo-spfdkimdmarc)).

## 4. Tokens MCP

1. Emitir un token nuevo:

   ```bash
   npm run mcp:token -- create --name "<nombre>" --scopes compras:read,compras:write --days 90
   ```

2. Actualizar el token en el conector del agente (p. ej. Claude).
3. Revocar el token anterior:

   ```bash
   npm run mcp:token -- revoke --id <token_id>
   ```

4. Verificar con `npm run mcp:token -- list`: el viejo debe aparecer
   revocado; el nuevo, vigente.
5. **Nunca** guardar el token en claro en el repo, en `state/` ni en chats.

## 5. SSH / acceso al panel

- Rotar la contraseña o clave de acceso al panel y al hosting desde la
  configuración de la cuenta del proveedor.
- Si se usó una clave SSH temporal, eliminarla de los servidores autorizados.
- Verificar que el acceso de emergencia sigue funcionando antes de cerrar la
  sesión de la cuenta.

## Checklist de verificación final

- [ ] `/api/health` → 200
- [ ] `/api/ready` → 200
- [ ] Login OTP completo funciona
- [ ] Envío de OTP recibe correo
- [ ] `npm run mcp:token -- list` muestra el token nuevo vigente y el viejo revocado
- [ ] `npm run db:verify-security` (one-off) pasa
- [ ] Ningún secreto nuevo quedó en el repo (`git status` limpio, sin `.env`)
- [ ] Credenciales antiguas revocadas

## Cuándo rotar

- Ante cualquier sospecha de exposición (ver
  [incident-response.md](incident-response.md)).
- De forma preventiva: al salir de alguien del equipo, al perder un
  dispositivo y en revisiones periódicas.
- Tokens MCP: como máximo cada **90 días** (vida máxima del token).
