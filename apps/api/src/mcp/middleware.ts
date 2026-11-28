import type { Context, MiddlewareHandler } from 'hono';
import { getEnv } from '../config/env.js';
import { getClientIp } from '../auth/client-ip.js';
import { extractBearerToken, verifyMcpToken, type McpAuthInfo } from './auth.js';
import { consumeMcpIpRateLimit, consumeMcpRequestRateLimit } from './rate-limit.js';

declare module 'hono' {
  interface ContextVariableMap {
    mcpAuth: McpAuthInfo;
  }
}

function unauthorized(c: Context): Response {
  c.header('WWW-Authenticate', 'Bearer realm="compras"');
  c.header('Cache-Control', 'no-store');

  return c.json({ error: 'unauthorized' }, 401);
}

/**
 * Validación de `Origin` para `/mcp`.
 *
 * Un `Origin` ausente se permite: los clientes MCP server-to-server no lo
 * envían. Si viene, debe figurar exactamente en `TRUSTED_ORIGINS`. A
 * diferencia de `requireTrustedOrigin`, este middleware no rechaza la
 * ausencia de `Origin`.
 */
export const requireMcpOrigin: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header('origin');

  if (origin !== undefined && !getEnv().TRUSTED_ORIGINS.includes(origin)) {
    return c.json({ error: 'forbidden' }, 403);
  }

  await next();
};

/**
 * Rate limit por IP antes de validar el token. Un token con formato válido
 * pero inexistente provoca un SELECT en `mcp_tokens`; el cupo por token no
 * protege ese camino. La IP nunca se loguea.
 */
export const requireMcpIpRateLimit: MiddlewareHandler = async (c, next) => {
  const decision = consumeMcpIpRateLimit(getClientIp(c));

  if (!decision.allowed) {
    c.header('Retry-After', String(decision.retryAfterSeconds));
    c.header('Cache-Control', 'no-store');

    return c.json({ error: 'rate_limited' }, 429);
  }

  await next();
};

/**
 * Exige `Authorization: Bearer <token>` válido, no revocado y no vencido.
 * Luego aplica el rate limit MCP (120/min por token) y deja el `AuthInfo`
 * disponible en `c.get('mcpAuth')` para el handler.
 *
 * Un fallo de base de datos en `verifyMcpToken` se responde como 500 genérico
 * sin filtrar stack, SQL ni token.
 */
export const requireMcpToken: MiddlewareHandler = async (c, next) => {
  const raw = extractBearerToken(c.req.header('authorization'));

  if (raw === null) {
    return unauthorized(c);
  }

  let auth: McpAuthInfo | null;

  try {
    auth = await verifyMcpToken(raw);
  } catch {
    c.header('Cache-Control', 'no-store');

    return c.json({ error: 'internal' }, 500);
  }

  if (auth === null) {
    return unauthorized(c);
  }

  const decision = consumeMcpRequestRateLimit(auth.clientId);

  if (!decision.allowed) {
    c.header('Retry-After', String(decision.retryAfterSeconds));
    c.header('Cache-Control', 'no-store');

    return c.json({ error: 'rate_limited' }, 429);
  }

  // La IP y el User-Agent se agregan acá (no se loguean) para que las tools de
  // escritura puedan dejar trazabilidad del cliente MCP.
  const enriched: McpAuthInfo = {
    ...auth,
    extra: {
      ...auth.extra,
      ip: getClientIp(c),
      userAgent: c.req.header('user-agent') ?? null,
    },
  };

  c.set('mcpAuth', enriched);
  await next();
};
