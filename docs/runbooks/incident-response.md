# Runbook · Respuesta a incidentes

Procedimiento ante compromiso de credenciales o incidente de seguridad en
I-Labs Compras. El objetivo es: **contener, revocar, rotar, auditar,
restaurar y aprender**.

> Reportes de vulnerabilidades de terceros: ver
> [SECURITY.md](../../SECURITY.md#reporte-de-vulnerabilidades). Este runbook
> es para el equipo interno.

## 1. Contención inmediata

| Escenario                    | Acción inmediata                                                 |
| ---------------------------- | ---------------------------------------------------------------- |
| Token MCP expuesto           | `npm run mcp:token -- revoke --id <token_id>`                    |
| Sesión/admin comprometida    | Revocar sesiones (cambiar `BETTER_AUTH_SECRET` invalida todas)   |
| Password SMTP expuesto       | Rotar en el panel del proveedor de correo                        |
| Credencial de DB expuesta    | Rotar usuario/contraseña en el panel y actualizar `DATABASE_URL` |
| Acceso al panel comprometido | Cambiar password del proveedor + revisar sesiones activas        |
| Código malicioso en el repo  | Sacar de `main`, rotar todos los secretos, revisar historial     |

Regla: **revocar primero, investigar después.** No esperar al diagnóstico
completo para cortar el acceso.

## 2. Auditoría

Revisar qué hizo el actor comprometido:

1. **Auditoría de solicitudes** — tabla `purchase_request_events` (append-only,
   no editable):

   ```sql
   SELECT id, request_id, actor_type, actor_id, action,
          from_status, to_status, changes, ip, created_at
   FROM purchase_request_events
   ORDER BY created_at DESC
   LIMIT 200;
   ```

   Filtrar por `actor_id` del token o email comprometido y por ventana
   horaria del incidente.

2. **Tokens MCP** — `mcp_tokens`: `last_used_at`, `revoked_at`, `created_by`
   para ver qué tokens estuvieron activos.

3. **Sesiones** — tabla `session`: sesiones activas del usuario afectado
   (`expires_at`, `ip_address`, `user_agent`).

4. **Logs de la app** — método, path sin query, status y duración (el logger
   no registra cookies, tokens, OTP ni emails completos).

5. **Si hay DDL en runtime** (excepción de hosting compartido, ADR 0010):
   revisar también la posibilidad de `TRUNCATE`/`DROP TRIGGER`, que **no**
   aparece en los triggers. Contrastar con backups y con el historial del
   panel del proveedor.

## 3. Revocación y rotación

Seguir el orden de [rotate-secrets.md](rotate-secrets.md):

1. DB (runtime → migrador → admin).
2. `BETTER_AUTH_SECRET` (invalida todas las sesiones).
3. SMTP.
4. Tokens MCP (revocar viejos, emitir nuevos).
5. Acceso al panel/SSH.

Verificación tras rotar: health/ready 200, login OTP, envío de correo, token
nuevo funcionando y viejo revocado.

## 4. Backups y restauración

- **Antes** de cada operación de recuperación, descargar el backup más
  reciente de la base (el proveedor del plan ofrece backups).
- Si la auditoría o los datos fueron alterados (caso DDL):
  1. Restaurar el backup al estado conocido-bueno.
  2. Redeployear el ZIP de la versión de código correcta.
  3. Correr `db:migrate` + `db:verify-security` (one-off) para confirmar
     triggers y gate.
  4. Re-auditar la ventana comprometida contra el backup.
- Guardar evidencia (consultas, logs, timestamps) antes de restaurar.

## 5. Logging y comunicación

- Registrar el incidente: fecha/hora, qué credencial, cómo se detectó, ventana
  afectada, acciones tomadas, hora de contención y de resolución.
- No pegar secretos ni PII en el registro; usar IDs y hashes.
- Comunicar internamente a quien corresponda; si hay datos de usuarios
  afectados, evaluar obligaciones de notificación.
- Abrir una ADR o actualizar pendientes si el incidente revela una decisión
  de arquitectura a revisar (p. ej. la excepción DDL o la falta de MFA).

## 6. Post-mortem

- [ ] Causa raíz identificada (sin culpar personas).
- [ ] Credenciales rotadas y verificadas.
- [ ] Auditoría completa de la ventana comprometida.
- [ ] Backups verificados / restauración probada.
- [ ] Acciones preventivas con responsable y fecha (p. ej. MFA admin,
      auditoría de lecturas MCP, topología de `/mcp`, migración a VPS/DB
      gestionada).
- [ ] Lecciones agregadas a `docs/` (runbook, ADR o bitácora).

## Escalación

- Vulnerabilidad reportada por un tercero → `security@i-labs.cl` (ver
  SECURITY.md); no abrir issues públicos.
- Incidente que exceda el alcance del hosting compartido (riesgo lateral a
  otros sitios del plan) → evaluar de inmediato migración a VPS/contenedores.
