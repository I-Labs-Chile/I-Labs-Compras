# ADR 0008 — Escritura MCP con scopes read/write y actor `agent`

## Contexto

El MCP inicial solo leía. Se necesitaba que los agentes actualicen estado y
trazabilidad (kanban), pero con el mismo nivel de auditoría y control que un
admin web: quién cambió qué, desde dónde, con concurrencia optimista y sin
dar más privilegios de los necesarios.

## Decisión

- **Scopes por token:** `compras:read` y `compras:write`, validados contra
  allowlist en DB (check a nivel de columna).
- La tool `compras_update_request` exige **ambos** scopes: `compras:write`
  para escribir y `compras:read` porque la respuesta devuelve el detalle
  completo de la solicitud (incluye PII).
- **Actor explícito:** `updatePurchaseRequest` acepta
  `actor: { type: 'user' | 'agent', id }`. El PATCH admin usa
  `type:'user'` con el email; el MCP usa `type:'agent'` con el **id del
  token** (nunca el token ni su hash).
- Auditoría con `actorType='agent'`, `actorId=<token id>`, `changes`, IP y
  User-Agent tomados del `authInfo` enriquecido (`McpAuthInfo.extra`).
- `version` obligatoria: misma concurrencia optimista que la UI (409 ante
  conflicto).
- Validación de entrada compartida con la API REST (mismo schema Zod).
- Endurecimientos: lectura de token/IP fail-closed, IP validada con `isIP`
  y largo ≤ 45, fecha vacía → `null`.
- Rate limit de escritura: 30/min por token.

## Alternativas

- **MCP solo lectura:** no cubre el caso de uso (agentes actualizando
  trazabilidad).
- **Reusar la sesión de usuario para el agente:** mezclaría identidades en la
  auditoría y obligaría a compartir cookies; un token propio es revocable e
  independiente.
- **Actor genérico `system` para todo lo MCP:** perdería la trazabilidad de
  qué token actuó; `agent` + id de token permite revocar y auditar por token.
- **Scopes más finos (por campo o por estado):** overkill hoy; la allowlist
  de dos scopes es verificable con un CHECK en DB.
- **Devolver solo confirmación en la escritura:** se eligió devolver el
  detalle para que el agente verifique el resultado; por eso el tool exige
  también `compras:read`.

## Consecuencias

- Un token con solo `compras:read` no puede escribir ni ver detalle por la
  tool de escritura.
- La auditoría distingue claramente actores web (`user`) y agentes (`agent`).
- Revocar un token corta su capacidad de escritura de inmediato (validación
  por request).
- El DTO de respuesta no expone internos del token.
- Deuda: falta test de integración permanente del update exitoso (hoy manual)
  y auditoría de **lecturas** MCP (hoy solo se auditan escrituras).

## Estado

Aceptada

## Fecha

2026-11-28
