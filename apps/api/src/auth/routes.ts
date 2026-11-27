import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getEnv } from '../config/env.js';
import { getClientIp } from './client-ip.js';
import { isEmailAllowed, normalizeEmail } from './email.js';
import { getAuth } from './index.js';
import { requireAuth } from './middleware.js';
import { consumeRequestOtpRateLimit } from './rate-limit.js';

const REQUEST_OTP_BODY_LIMIT_BYTES = 16 * 1024;

/**
 * Endpoints del plugin `emailOTP` que emiten un código directamente, sin pasar
 * por `/api/request-otp` (allowlist, Origin y rate limit propio). Se comparan
 * contra el path normalizado para cubrir variantes de mayúsculas, barras
 * repetidas y slash final.
 */
const BLOCKED_OTP_SEND_PATHS = new Set([
  '/api/auth/email-otp/send-verification-otp',
  '/api/auth/email-otp/request-password-reset',
  '/api/auth/forget-password/email-otp',
  '/api/auth/email-otp/request-email-change',
]);

function normalizeRequestPath(pathname: string): string {
  let decoded = pathname;

  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Path malformado: se usa el valor crudo (no debería matchear).
  }

  const normalized = decoded
    .toLowerCase()
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '');

  return normalized.length > 0 ? normalized : '/';
}

function isTrustedOrigin(origin: string | undefined, trustedOrigins: string[]): boolean {
  return origin !== undefined && trustedOrigins.includes(origin);
}

/**
 * Monta las rutas de auth antes del fallback SPA:
 * - `/api/auth/*`: handler de Better Auth.
 * - `/api/request-otp`: wrapper propio con Origin, allowlist y anti-enumeración.
 * - `/api/me`: sesión actual.
 */
export function registerAuthRoutes(app: Hono): void {
  // Bloquea el envío directo de OTP del plugin antes del handler de Better
  // Auth. Cualquier método y variante de path cae acá; el envío interno
  // (`auth.api.sendVerificationOTP`) no pasa por HTTP y sigue funcionando.
  app.use('/api/auth/*', async (c, next) => {
    if (BLOCKED_OTP_SEND_PATHS.has(normalizeRequestPath(c.req.path))) {
      // 404 genérico: no confirma que el endpoint exista ni el motivo.
      return c.json({ error: 'not_found' }, 404);
    }

    await next();
  });

  // CSRF de login: un POST a /sign-in/* debe traer un Origin confiable. El
  // chequeo de Better Auth no cubre el primer login (sin cookies), así que se
  // exige acá antes de que el handler procese credenciales/OTP.
  app.use('/api/auth/*', async (c, next) => {
    const path = normalizeRequestPath(c.req.path);

    if (c.req.method === 'POST' && path.startsWith('/api/auth/sign-in/')) {
      const env = getEnv();

      if (!isTrustedOrigin(c.req.header('origin'), env.TRUSTED_ORIGINS)) {
        return c.json({ error: 'forbidden' }, 403);
      }
    }

    await next();
  });

  app.all('/api/auth/*', async (c) => getAuth().handler(c.req.raw));

  app.post(
    '/api/request-otp',
    bodyLimit({
      maxSize: REQUEST_OTP_BODY_LIMIT_BYTES,
      onError: (c) => c.json({ ok: false }, 413),
    }),
    async (c) => {
      const env = getEnv();

      if (!isTrustedOrigin(c.req.header('origin'), env.TRUSTED_ORIGINS)) {
        return c.json({ ok: false }, 403);
      }

      let payload: unknown;

      try {
        payload = await c.req.json();
      } catch {
        return c.json({ ok: false }, 400);
      }

      const rawEmail =
        typeof payload === 'object' && payload !== null
          ? (payload as { email?: unknown }).email
          : undefined;
      const email = normalizeEmail(rawEmail);
      const permitted = email !== null && isEmailAllowed(email, env.ALLOWED_EMAILS);

      // Los tres límites se aplican antes de cualquier trabajo costoso. Un
      // email inválido/externo consume IP y global, pero no el cupo por email.
      const decision = consumeRequestOtpRateLimit({
        email: permitted ? email : null,
        ip: getClientIp(c),
      });

      if (!decision.allowed) {
        c.header('Retry-After', String(decision.retryAfterSeconds));

        return c.json({ ok: false }, 429);
      }

      // Email inválido o fuera de allowlist: 200 genérico y cero filas nuevas.
      if (!email || !permitted) {
        return c.json({ ok: true }, 200);
      }

      // Anti-enumeración temporal: no se espera el envío (ni su fallo) para
      // responder. Válidos e inválidos tardan lo mismo a ojos del cliente.
      void getAuth()
        .api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
        .catch(() => {
          // Sin email/OTP en el log: solo el hecho del fallo.
          console.error('[auth] No se pudo procesar la solicitud de código.');
        });

      return c.json({ ok: true }, 200);
    },
  );

  app.get('/api/me', requireAuth, (c) => {
    const { id, email, name, role } = c.get('authUser');

    return c.json({ user: { id, email, name, role } });
  });
}
