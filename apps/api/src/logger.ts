import type { MiddlewareHandler } from 'hono';

/**
 * Logger mínimo: método, path sin query, status y duración.
 * No registra body, headers de auth, cookies, tokens ni query strings.
 */
export function requestLogger(): MiddlewareHandler {
  return async (c, next) => {
    const startedAt = performance.now();
    let status = 500;

    try {
      await next();
      status = c.res.status;
    } finally {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      console.log(`${c.req.method} ${c.req.path} ${status} ${durationMs}ms`);
    }
  };
}
