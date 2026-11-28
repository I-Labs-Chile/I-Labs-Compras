# Runbook · Deploy en hosting compartido (ZIP)

Procedimiento de despliegue actual. **No hay integración GitHub**: el deploy
se hace subiendo un **ZIP del código fuente** (sin `node_modules` ni `dist`)
por el panel del proveedor (`<host>`); **el panel instala y compila**. No es
un artefacto precompilado.

> Sin credenciales en este documento. Los valores de variables de entorno se
> definen en el panel o en un shell one-off; ver [env.md](../reference/env.md).

## 1. Precondiciones

- Node.js 22 local solo para tests/verificación opcional (`npm run smoke`);
  el build de producción lo hace el panel.
- Acceso al panel del proveedor (app en directorio propio, separado de otros
  sitios del plan).
- Base MySQL creada en el panel; anotar los nombres **reales** que impone el
  proveedor (pueden venir prefijados) para usarlos como
  `EXPECTED_DATABASE` / `DATABASE_APP_USER`.
- `.env` local completo para poder correr migraciones y gates.

## 2. Build settings (panel)

| Setting              | Valor                          |
| -------------------- | ------------------------------ |
| Runtime              | Node.js 22                     |
| Comando de build     | `npm run build`                |
| Comando de inicio    | `npm start`                    |
| Entry file           | `apps/api/dist/index.js`       |
| Variables de entorno | definidas **solo** en el panel |

- `npm run build` ejecuta `scripts/build.mjs`: si faltan `tsc`/`vite`
  (el panel instala con `NODE_ENV=production` y omite devDependencies), los
  instala con `npm ci --include=dev --legacy-peer-deps` y luego compila
  `shared` → `api` → `web`.
- `npm run build:hostinger` es alias compatible de `npm run build`.

## 3. Empaquetado y subida (ZIP)

Generar el ZIP desde el árbol versionado:

```bash
git archive --format=zip --output=deploy.zip HEAD
```

- El ZIP es de **código fuente**: **no** incluye `.env`, `node_modules`,
  `dist`, `state/` ni `.git`.
- El panel hace el `npm install` y el `npm run build` al desplegar.
- `npm run smoke` local es **opcional** (verificación previa en el puerto
  3111).
- Subir el ZIP desde el panel; sobrescribe el directorio de la app.

## 4. Variables de entorno (panel)

Setear **por nombre** (sin valores en el repo):

`PORT`, `HOST`, `NODE_ENV=production`, `DATABASE_URL`, `BETTER_AUTH_SECRET`,
`BETTER_AUTH_URL`, `TRUSTED_ORIGINS`, `TRUSTED_PROXIES`, `ADMIN_EMAILS`,
`ALLOWED_EMAILS`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`,
`SMTP_FROM`.

- `DATABASE_MIGRATION_URL` **no** va al panel: es de los scripts one-off
  (migrate/seed/verify), igual que `DATABASE_ADMIN_URL`.
- `ALLOW_RUNTIME_DDL` **no** se setea en el panel: solo one-off del gate.
- Detalle y obligatoriedad: [env.md](../reference/env.md).

## 5. Migraciones, seed y verificación (one-off)

Ejecutar en un shell con el entorno completo (nunca en el proceso de la app):

```bash
# 1) DDL + triggers (usuario migrador)
npm run db:migrate

# 2) Seed idempotente de unidades (13)
npm run db:seed

# 3) Permisos del runtime (si hay admin con GRANT OPTION; ver ADR 0010)
npm run db:grants

# 4) Gate fail-closed
npm run db:verify-security
```

Si el proveedor impone prefijos o el runtime conserva DDL (caso aceptado en
hosting compartido), el gate se corre **one-off** con:

```bash
ALLOW_RUNTIME_DDL=1 \
EXPECTED_DATABASE="<db_name>" \
NODE_ENV=development \
node apps/api/dist/db/verify-security.js
```

- Requiere `DATABASE_URL` y `DATABASE_MIGRATION_URL` o `DATABASE_ADMIN_URL`.
- El flag solo convierte el DDL del runtime en advertencia: **no** omite
  chequeos de triggers, nombre de base ni URLs.
- **Nunca** definir `ALLOW_RUNTIME_DDL=1` en CI ni en el entorno de
  `npm start`.

También puede hacerse `db:sync-admins` para promover los emails de
`ADMIN_EMAILS` (no degrada a nadie).

## 6. Cron diario de vencidas

En el panel (cron del proveedor), una corrida diaria:

```bash
npm run cron:overdue:prod -- --limit 500
```

- Opcional: `--dry-run` para ver cuántas se marcarían.
- Requiere el entorno completo de la app (base incluida).
- Sin workers persistentes: una corrida diaria liviana.

## 7. Token MCP (one-off)

En **producción** (el CLI corre contra la base real; `NODE_ENV=development`
evita el arranque fail-closed de producción, `DATABASE_URL` apunta a la base
real):

```bash
NODE_ENV=development DATABASE_URL=... \
node apps/api/dist/mcp/token-cli.js create \
  --name "<nombre-del-token>" --scopes compras:read,compras:write --days 90
```

- En **local**, el alias `npm run mcp:token -- create ...` es equivalente
  (carga el `.env` local).
- El token en claro se imprime **una sola vez**: copiarlo al gestor de
  secretos del conector (p. ej. Claude) y **no** guardarlo en el repo, en
  `state/` ni en chats. Nunca pegar tokens reales en documentación.
- Listar/revocar: misma CLI con `list` / `revoke` (o
  `npm run mcp:token -- list|revoke` en local).
- Máximo de vida: 90 días.

## 8. Smoke post-deploy

```bash
curl -fsS -o /dev/null -w "%{http_code}\n" https://<host>/            # 200
curl -fsS https://<host>/api/health                                    # 200 {status:'ok'}
curl -fsS https://<host>/api/ready                                     # 200 {status:'ready'}
```

Verificar además:

- Login con OTP de un email corporativo (flujo completo).
- `/solicitud` crea una solicitud; `/compras` y `/cerradas` responden 403
  para un `user`.
- Headers de seguridad presentes (CSP, `X-Frame-Options: DENY`).

## 9. Rollback

1. **Código:** conservar el ZIP anterior; volver a subirlo y redeployear
   (el panel instala y compila el código fuente).
2. **Base:** restaurar desde el backup tomado antes del deploy (el proveedor
   ofrece backups del plan; descargarlo antes de cada deploy relevante).
3. **Migraciones:** si la versión nueva agregó migraciones, evaluar si el
   rollback de código es compatible con el esquema ya migrado; si no,
   restaurar backup y redeployear el ZIP anterior.
4. Re-verificar smoke (health/ready 200) tras el rollback.

## 10. Troubleshooting

| Síntoma en el build                                    | Causa y fix                                                                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tsc: not found` / `vite: not found`                   | El panel instaló sin devDependencies. `npm run build` se autoinstala (`92200ad`, `f7b5b80`). Si persiste, correr `npm ci --include=dev --legacy-peer-deps` a mano. |
| Error de Rolldown / "Resource temporarily unavailable" | Thread pool de Vite 8 en host con pocos hilos. El build limita el pool con `RAYON_NUM_THREADS=1` (`10b7ad0`).                                                      |
| `db:verify-security` falla por nombre de base          | El proveedor prefija la base. Usar `EXPECTED_DATABASE="<db_name>"` (`ca95717`).                                                                                    |
| `db:verify-security` falla por DDL del runtime         | No hay `GRANT OPTION` para lograr DML-only. Excepción one-off `ALLOW_RUNTIME_DDL=1` (ADR 0010); en CI sigue fail-closed.                                           |
| Falso positivo de DDL / grants raros                   | Grants escapados por el proveedor. Versión con detección de grants escapados (`ca95717`).                                                                          |
| `db:grants` falla sin `DATABASE_ADMIN_URL`             | Esperado: `db:grants` nunca usa `DATABASE_URL` ni `DATABASE_MIGRATION_URL`.                                                                                        |
| `/api/ready` 503                                       | `DATABASE_URL` ausente o MySQL inaccesible; revisar variables del panel.                                                                                           |
| Build OK pero la app no arranca                        | Falta `DATABASE_URL` con `NODE_ENV=production` (fail-closed por diseño).                                                                                           |

## Documentos relacionados

- Excepción DDL y riesgo: [adr/0010](../adr/0010-deploy-zip-hostinger-ddl-exception.md)
- Rotación de credenciales: [rotate-secrets.md](rotate-secrets.md)
- Incidentes: [incident-response.md](incident-response.md)
- Seguridad: [SECURITY.md](../../SECURITY.md)
