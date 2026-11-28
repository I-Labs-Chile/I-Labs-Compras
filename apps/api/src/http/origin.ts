import type { MiddlewareHandler } from 'hono';
import { getEnv } from '../config/env.js';

/** Métodos que modifican estado y por eso exigen un Origin confiable. */
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

/**
 * CSRF por Origin: toda request mutante debe venir de un origen listado en
 * `TRUSTED_ORIGINS`. Un `Origin` ausente se rechaza igual que uno inválido.
 */
export const requireTrustedOrigin: MiddlewareHandler = async (c, next) => {
  if (MUTATING_METHODS.has(c.req.method.toUpperCase())) {
    if (!isTrustedOrigin(c.req.header('origin'), getEnv().TRUSTED_ORIGINS)) {
      return c.json({ error: 'forbidden' }, 403);
    }
  }

  await next();
};
