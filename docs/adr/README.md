# Architecture Decision Records (ADR)

Registro de las decisiones de arquitectura del proyecto. Cada ADR documenta
**por qué** se eligió un camino y qué se descartó.

## Convención

- Formato por ADR: **Contexto / Decisión / Alternativas / Consecuencias /
  Estado / Fecha**.
- Numeración correlativa de 4 dígitos: `0001`, `0002`, …
- Nombre de archivo: `NNNN-titulo-corto.md` en minúsculas y guiones.
- Una ADR **Aceptada** no se reescribe: si la decisión cambia, se crea una
  ADR nueva que la reemplace y se marca la vieja como `Supersada por NNNN`.
- Idioma: español.

## Índice

| ADR                                                    | Título                                                  | Estado   |
| ------------------------------------------------------ | ------------------------------------------------------- | -------- |
| [0001](0001-stack-hono-react-mysql.md)                 | Stack: Hono + React + MySQL/Drizzle                     | Aceptada |
| [0002](0002-email-otp-en-lugar-de-magic-link.md)       | Email OTP en lugar de magic link                        | Aceptada |
| [0003](0003-auditoria-append-only-triggers.md)         | Auditoría append-only por triggers                      | Aceptada |
| [0004](0004-concurrencia-optimista-version.md)         | Concurrencia optimista con `version`                    | Aceptada |
| [0005](0005-idempotencia-creacion.md)                  | Idempotencia en la creación de solicitudes              | Aceptada |
| [0006](0006-rol-admin-kanban-cerradas.md)              | Rol admin para kanban y solicitudes cerradas            | Aceptada |
| [0007](0007-mcp-stateless-v2.md)                       | MCP stateless (spec 2026-07-28)                         | Aceptada |
| [0008](0008-escritura-mcp-read-write-y-actor-agent.md) | Escritura MCP con scopes y actor `agent`                | Aceptada |
| [0009](0009-vencidas-cron-santiago.md)                 | Vencidas calculadas en America/Santiago con cron diario | Aceptada |
| [0010](0010-deploy-zip-hostinger-ddl-exception.md)     | Deploy por ZIP en hosting compartido con excepción DDL  | Aceptada |
| [0011](0011-csv-export-seguro.md)                      | Export CSV seguro (BOM, quoting, fórmulas)              | Aceptada |

## Cómo escribir una nueva ADR

1. Copiá la plantilla de cualquier ADR existente.
2. Numerá en orden (siguiente libre).
3. Completá las seis secciones; en **Alternativas** listá qué se descartó y
   por qué.
4. Estado inicial: `Aceptada` (o `Propuesta` si requiere aprobación).
5. Agregá la fila al índice de este archivo.
