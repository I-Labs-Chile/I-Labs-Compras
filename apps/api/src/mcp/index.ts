import type { Hono, MiddlewareHandler } from 'hono';
import { mcpHandler } from './handler.js';
import { requireMcpIpRateLimit, requireMcpOrigin, requireMcpToken } from './middleware.js';

/**
 * Monta el endpoint MCP stateless. Sin sesiones ni GET/DELETE propios: el
 * handler del SDK resuelve la spec 2026-07-28 por request.
 */
export function registerMcpRoutes(app: Hono): void {
  const noStore: MiddlewareHandler = async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  };

  app.all('/mcp', noStore, requireMcpOrigin, requireMcpIpRateLimit, requireMcpToken, async (c) => {
    const response = await mcpHandler.fetch(c.req.raw, { authInfo: c.get('mcpAuth') });

    // El handler del SDK devuelve un `Response` crudo: `c.header` del
    // middleware no se hereda, así que se re-inyecta `no-store` en la copia.
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });
}
