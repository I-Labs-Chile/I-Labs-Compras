# Variables de entorno

Catálogo de variables por **nombre**. Este documento **no contiene valores**:
los valores viven en `.env` local (ignorado por git) o en las variables de
entorno del panel de hosting.

- Plantilla local: `.env.example` (valores vacíos o de desarrollo).
- En producción se setean en el **panel de hosting** (o en el shell one-off
  de mantenimiento), nunca en el repo.

Leyenda de columnas:

- **Prod**: obligatoria en producción.
- **Secreto**: debe tratarse como secreto (rotación si se expone).
- **Dónde**: dónde se define.

## Servidor

| Variable   | Propósito                               | Prod | Secreto | Dónde          |
| ---------- | --------------------------------------- | ---- | ------- | -------------- |
| `PORT`     | Puerto HTTP de la API (default `3000`)  | No   | No      | Panel / `.env` |
| `HOST`     | Interfaz de escucha (default `0.0.0.0`) | No   | No      | Panel / `.env` |
| `NODE_ENV` | `development` \| `test` \| `production` | Sí   | No      | Panel          |

## Base de datos (tres roles)

| Variable                 | Propósito                                                                                                                                                                               | Prod              | Secreto | Dónde                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------- | ---------------------- |
| `DATABASE_URL`           | Conexión **runtime** (usuario de app, solo DML). En la excepción de hosting compartido el runtime **conserva DDL** (ver [ADR 0010](../adr/0010-deploy-zip-hostinger-ddl-exception.md)). | Sí                | Sí      | Panel / `.env`         |
| `DATABASE_MIGRATION_URL` | Conexión de **migrador** (DDL + DML acotado) para migrate/seed/verify                                                                                                                   | No (solo scripts) | Sí      | Shell one-off / `.env` |
| `DATABASE_ADMIN_URL`     | **Admin** solo para `db:grants` (one-off); nunca en `npm start`                                                                                                                         | No (one-off)      | Sí      | Shell one-off          |

`DATABASE_MIGRATION_URL` y `DATABASE_ADMIN_URL` se usan en shells one-off de
scripts (migrate/seed/verify/grants), no en el proceso persistente de la app.

### Flags one-off de deploy

| Variable            | Propósito                                                                                                                                                                                  | Prod                                         | Secreto | Dónde                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- | ------- | ----------------------- |
| `EXPECTED_DATABASE` | Base real contra la que valida `db:verify-security` (default `compras`). Solo nombres simples `[A-Za-z0-9_]`.                                                                              | No (solo si el proveedor prefija la base)    | No      | Shell one-off del gate  |
| `DATABASE_APP_USER` | Usuario runtime (`<runtime_user>`) que ajusta `db:grants`. Solo `[A-Za-z0-9_]`.                                                                                                            | No (solo si el proveedor prefija el usuario) | No      | Shell one-off de grants |
| `ALLOW_RUNTIME_DDL` | `1` convierte el DDL del runtime de error fatal a **advertencia** en `db:verify-security`. **Solo one-off**: nunca en CI ni en el entorno persistente de `npm start` (debe quedar en `0`). | No                                           | No      | Shell one-off del gate  |

## Auth (Better Auth + email OTP)

| Variable             | Propósito                                                                | Prod           | Secreto | Dónde          |
| -------------------- | ------------------------------------------------------------------------ | -------------- | ------- | -------------- |
| `BETTER_AUTH_SECRET` | Secreto de firma de sesiones/cookies (mínimo 32 caracteres)              | Sí             | **Sí**  | Panel / `.env` |
| `BETTER_AUTH_URL`    | URL pública del frontend; en prod debe ser `https://`                    | Sí             | No      | Panel / `.env` |
| `TRUSTED_ORIGINS`    | Orígenes permitidos separados por coma (default: `BETTER_AUTH_URL`)      | Sí (implícito) | No      | Panel / `.env` |
| `TRUSTED_PROXIES`    | IPs/CIDR de proxies confiables para `X-Forwarded-For` (default loopback) | No             | No      | Panel / `.env` |
| `ALLOWED_EMAILS`     | Allowlist opcional de emails (coma); si se define, restringe acceso      | No             | No      | Panel / `.env` |
| `ADMIN_EMAILS`       | Emails con rol admin (coma)                                              | Sí             | No      | Panel / `.env` |

## SMTP

| Variable        | Propósito                                        | Prod | Secreto | Dónde          |
| --------------- | ------------------------------------------------ | ---- | ------- | -------------- |
| `SMTP_HOST`     | Host SMTP del proveedor                          | Sí   | No      | Panel / `.env` |
| `SMTP_PORT`     | Puerto SMTP (default `465`, TLS implícito)       | No   | No      | Panel / `.env` |
| `SMTP_USER`     | Usuario SMTP                                     | Sí   | **Sí**  | Panel / `.env` |
| `SMTP_PASSWORD` | Password SMTP                                    | Sí   | **Sí**  | Panel / `.env` |
| `SMTP_FROM`     | Remitente del OTP (dominio autenticado SPF/DKIM) | Sí   | No      | Panel / `.env` |

## CLI de tokens MCP

| Variable               | Propósito                                                         | Prod | Secreto | Dónde             |
| ---------------------- | ----------------------------------------------------------------- | ---- | ------- | ----------------- |
| `MCP_TOKEN_CREATED_BY` | Quién emite el token (opcional; alternativa: flag `--created-by`) | No   | No      | Shell one-off CLI |

## Flags de test

| Variable                     | Propósito                                                                                                                | Prod | Secreto | Dónde                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---- | ------- | --------------------- |
| `ALLOW_DESTRUCTIVE_DB_TESTS` | Habilita la limpieza controlada de la base de **CI** (drop temporal del trigger de auditoría). Solo sobre la base de CI. | No   | No      | CI / entorno de tests |

## Reglas

1. **Nunca** commitear `.env` ni valores reales; `.env` está en `.gitignore`.
2. Los valores secretos se rotan si se exponen
   (ver [runbooks/rotate-secrets.md](../runbooks/rotate-secrets.md)).
3. `DATABASE_ADMIN_URL` y `ALLOW_RUNTIME_DDL=1` solo existen en shells
   one-off: no los agregues al entorno persistente de la app.
4. En producción, si falta `DATABASE_URL` con `NODE_ENV=production`, la app
   **no arranca** (fail-closed).
5. La CI no recibe secretos reales: solo build, lint, tests y auditoría.
