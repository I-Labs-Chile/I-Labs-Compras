# ADR 0007 — MCP stateless (spec 2026-07-28)

## Contexto

El endpoint MCP debe correr en hosting compartido: sin workers persistentes,
sin WebSockets entrantes y con límites de conexiones. Un servidor MCP con
sesiones (`Mcp-Session-Id`) y streams SSE largos consume recursos por cliente
y complica el balanceo. Además, la spec Streamable HTTP vigente (2026-07-28)
permite modo stateless request/response.

## Decisión

- Endpoint `POST /mcp` **stateless**: sin `Mcp-Session-Id`, sin estado global
  entre requests.
- Un `McpServer` nuevo por request, construido por factory con el `authInfo`
  validado por el middleware.
- `responseMode: 'json'` (request/response, sin streams SSE de larga vida).
- `maxRequestBodySize: 64 KiB` y `maxSubscriptions: 1` (un único stream
  concurrente basta; evita el default de 1024 streams).
- `maxToolInputElements: 50` para acotar payloads anidados en
  `tools/call.arguments`.
- SDK `@modelcontextprotocol/server` con **pin exacto de versión** (se descartó
  `@modelcontextprotocol/hono` por no usarse).
- Auth por bearer token hasheado, validado por request (ver
  [ADR 0008](0008-escritura-mcp-read-write-y-actor-agent.md)).

## Alternativas

- **MCP con sesiones (`Mcp-Session-Id`):** mantiene estado por cliente;
  en hosting compartido implica sesiones huérfanas, más memoria y problemas si
  la app se reinicia. No aporta para tools request/response.
- **SSE de larga vida:** el hosting no garantiza WebSockets entrantes y los
  streams abiertos consumen slots del plan.
- **SDK v1 / transporte stdio:** stdio no aplica (es un servicio HTTP
  compartido); el SDK v1 no cubre la spec vigente.
- **Proxy MCP externo:** agrega un proveedor y un hop de red para una app
  interna; innecesario.

## Consecuencias

- Cada request paga el costo de construir el servidor (aceptable: tools
  ligeras y body acotado).
- No hay estado que perder al reiniciar el proceso.
- La validación de token/expiración/revocación es **por request**: revocar un
  token surte efecto inmediato.
- Los rate limits siguen en memoria (single-instance), coherente con una app
  de instancia única.
- El contrato JSON-RPC es el de la spec 2026-07-28; los clientes deben
  soportar respuestas JSON directas.

## Estado

Aceptada

## Fecha

2026-11-28
