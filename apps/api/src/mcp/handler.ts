import { createMcpHandler } from '@modelcontextprotocol/server';
import { createComprasMcpServer } from './server.js';

/** Tope del body JSON aceptado por el handler MCP (64 KiB). */
export const MAX_MCP_BODY_BYTES = 64 * 1024;

/**
 * Handler MCP stateless (spec 2026-07-28). El factory se invoca una vez por
 * request y construye un `McpServer` nuevo; no hay sesiones ni estado global.
 * El `authInfo` llega desde `handler.fetch(request, { authInfo })`.
 */
export const mcpHandler = createMcpHandler((ctx) => createComprasMcpServer(ctx.authInfo), {
  responseMode: 'json',
  maxRequestBodySize: MAX_MCP_BODY_BYTES,
  // Este endpoint es stateless y de request/response: un único stream de
  // `subscriptions/listen` concurrente basta para clientes que lo usen y evita
  // 1024 streams SSE de larga vida por defecto.
  maxSubscriptions: 1,
});
