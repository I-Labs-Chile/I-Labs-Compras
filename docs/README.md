# Documentación · I-Labs Compras

Mapa de la documentación del proyecto: arquitectura, decisiones, formatos,
convenciones, runbooks y bitácoras de sesión.

> **Advertencia — repositorio público.** Este repo es público. Ningún archivo
> de `docs/` puede contener secretos, passwords, tokens, IPs de servidor,
> IDs de cuenta del proveedor ni valores reales de `.env`. Usá siempre
> placeholders (`<runtime_user>`, `<db_name>`, `<host>`, `<token>`). Si
> encontrás un dato sensible, reportalo de inmediato y rotá la credencial
> (ver [runbooks/rotate-secrets.md](runbooks/rotate-secrets.md)).

## Cómo leer esta documentación

| Si querés...                                | Empezá por                                                     |
| ------------------------------------------- | -------------------------------------------------------------- |
| Entender qué es y cómo funciona la app      | [architecture/overview.md](architecture/overview.md)           |
| Saber cómo se guarda la información         | [architecture/data-model.md](architecture/data-model.md)       |
| Entender login, sesiones y roles            | [architecture/auth.md](architecture/auth.md)                   |
| Integrar un agente por MCP                  | [architecture/mcp.md](architecture/mcp.md)                     |
| Consultar endpoints y contratos             | [reference/api.md](reference/api.md)                           |
| Revisar formatos de fechas, moneda, errores | [reference/formats.md](reference/formats.md)                   |
| Escribir código que encaje con el proyecto  | [reference/conventions.md](reference/conventions.md)           |
| Saber qué variables de entorno existen      | [reference/env.md](reference/env.md)                           |
| Desplegar o redeployear                     | [runbooks/deploy-hostinger.md](runbooks/deploy-hostinger.md)   |
| Rotar credenciales                          | [runbooks/rotate-secrets.md](runbooks/rotate-secrets.md)       |
| Responder a un incidente de seguridad       | [runbooks/incident-response.md](runbooks/incident-response.md) |
| Correr o entender los tests                 | [testing/strategy.md](testing/strategy.md)                     |
| Entender por qué se decidió algo así        | [adr/](adr/)                                                   |
| Ver qué pasó en cada sesión de trabajo      | [sessions/](sessions/)                                         |

Orden sugerido para alguien nuevo: `overview` → `data-model` → `auth` →
`reference/api` → `reference/conventions` → `runbooks/deploy-hostinger`.

## Estado actual (2026-11-28)

- **App desplegada y verificada** en `https://compras.i-labs.cl`:
  `/` 200, `/api/health` 200 y `/api/ready` 200.
- **Deploy por ZIP** del código fuente; el panel instala y compila (sin
  integración GitHub). Último commit: `0d5d3b2`.
- **Base de datos migrada**: migraciones aplicadas, triggers append-only
  activos y 13 unidades sembradas.
- **Excepción aceptada**: el runtime en hosting compartido conserva DDL;
  `ALLOW_RUNTIME_DDL=1` se usa solo en un one-off de verificación. Detalle y
  riesgo en [SECURITY.md](../SECURITY.md) y en
  [adr/0010](adr/0010-deploy-zip-hostinger-ddl-exception.md).
- **MCP stateless**: endpoint MCP operativo y token emitido; conector Claude
  documentado (configuración en Claude según el runbook). El token no se
  documenta ni se versiona.
- **Pendientes conocidos**: rotación de credenciales expuestas, cron diario de
  vencidas, auditoría de lecturas MCP, topología de red de `/mcp`, MFA admin,
  tests web, migración futura a VPS/DB gestionada.

## Estructura de `docs/`

```
docs/
├── README.md                 # este índice
├── architecture/             # cómo está construida la app
│   ├── overview.md
│   ├── data-model.md
│   ├── auth.md
│   └── mcp.md
├── adr/                      # Architecture Decision Records
│   ├── README.md
│   └── 0001-…0011-….md
├── reference/                # contratos y convenciones
│   ├── api.md
│   ├── formats.md
│   ├── conventions.md
│   └── env.md
├── runbooks/                 # procedimientos operativos
│   ├── deploy-hostinger.md
│   ├── rotate-secrets.md
│   └── incident-response.md
├── sessions/                 # bitácoras de trabajo
│   ├── README.md
│   └── 2026-11-27-28-implementacion.md
└── testing/
    └── strategy.md
```

## Reglas para editar esta documentación

1. **Español claro**, tablas cuando aporten más que párrafos.
2. **Sin secretos**: placeholders, nunca valores reales.
3. **Markdown compatible con Prettier**: correr `npm run format` antes de
   cerrar cambios.
4. **Documentá decisiones, no implementación interna**: si algo cambia para
   usuarios, operadores o integradores, va acá; los detalles de código van en
   el código.
5. Las ADRs son históricas: una vez **Aceptada**, no se reescribe; se agrega
   una ADR nueva que la reemplace.
