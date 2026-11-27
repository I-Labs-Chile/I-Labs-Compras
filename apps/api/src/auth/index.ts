import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { getEnv } from '../config/env.js';
import { getDb } from '../db/client.js';
import * as schema from '../db/schema.js';
import { isCompanyEmail, localPart, normalizeEmail } from './email.js';
import { sendOtpEmail } from './mailer.js';

/**
 * Construye la instancia de Better Auth. Solo se llama desde `getAuth()`, de
 * forma perezosa, para que importar el módulo no valide el secreto ni abra
 * conexiones: health/smoke pueden funcionar sin DB ni auth.
 */
function createAuth() {
  const env = getEnv();
  const secret = env.BETTER_AUTH_SECRET;

  if (!secret) {
    throw new Error('BETTER_AUTH_SECRET no está configurada: auth no está disponible.');
  }

  const isProduction = env.NODE_ENV === 'production';
  const allowedEmails = new Set(env.ALLOWED_EMAILS);
  const adminEmails = new Set(env.ADMIN_EMAILS);
  const hasAllowlist = env.ALLOWED_EMAILS.length > 0;

  const isPermittedEmail = (email: string): boolean =>
    isCompanyEmail(email) && (!hasAllowlist || allowedEmails.has(email));

  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret,
    trustedOrigins: env.TRUSTED_ORIGINS,
    // Endpoints de Better Auth que la app no usa. Se pasan sin el prefijo
    // `/api/auth`: Better Auth los normaliza y responde 404 genérico.
    // El envío interno `auth.api.sendVerificationOTP` no pasa por HTTP, por eso
    // deshabilitar estos paths no afecta al wrapper `/api/request-otp`.
    // Quedan habilitados `/sign-in/email-otp`, `/get-session` y `/sign-out`.
    disabledPaths: [
      '/send-verification-email',
      '/request-password-reset',
      '/reset-password',
      '/change-password',
      '/update-user',
      '/delete-user',
      '/revoke-session',
      '/revoke-sessions',
      '/revoke-other-sessions',
      '/email-otp/request-password-reset',
      '/email-otp/request-email-change',
    ],
    database: drizzleAdapter(getDb(), {
      provider: 'mysql',
      schema,
    }),
    // El único método de acceso es OTP por email.
    emailAndPassword: { enabled: false },
    session: {
      expiresIn: 60 * 60 * 12,
      updateAge: 60 * 60,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: isProduction,
      // Better Auth 1.7.28 resuelve la IP para rate limit/sesión con la misma
      // cadena de proxies que el limitador propio de `/api/request-otp`.
      ipAddress: {
        ipAddressHeaders: ['x-forwarded-for'],
        trustedProxies: env.TRUSTED_PROXIES,
      },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      },
    },
    user: {
      additionalFields: {
        // Lo asigna únicamente el hook de creación; el cliente no lo envía.
        role: {
          type: 'string',
          required: false,
          defaultValue: 'user',
          input: false,
        },
      },
    },
    verification: {
      storeIdentifier: 'hashed',
    },
    rateLimit: {
      enabled: true,
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const email = normalizeEmail(user.email);

            if (!email || !isCompanyEmail(email)) {
              // Mensaje genérico: no confirma datos del dominio ni del email.
              throw new APIError('FORBIDDEN', {
                message: 'El correo no está autorizado para acceder.',
              });
            }

            if (hasAllowlist && !allowedEmails.has(email)) {
              throw new APIError('FORBIDDEN', {
                message: 'El correo no está autorizado para acceder.',
              });
            }

            const role = adminEmails.has(email) ? 'admin' : 'user';
            const name =
              typeof user.name === 'string' && user.name.trim().length > 0
                ? user.name
                : localPart(email);

            return {
              data: {
                ...user,
                email,
                role,
                name,
              },
            };
          },
        },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        storeOTP: 'encrypted',
        rateLimit: {
          window: 300,
          max: 3,
        },
        sendVerificationOTP: async ({ email, otp }) => {
          const normalized = normalizeEmail(email);

          // Doble control: aunque el hook ya filtra creación de usuarios,
          // un usuario preexistente fuera de la allowlist no recibe OTP.
          if (!normalized || !isPermittedEmail(normalized)) {
            return;
          }

          try {
            await sendOtpEmail({ to: normalized, otp });
          } catch {
            // Sin email/OTP en el log: solo el hecho del fallo.
            console.error('[auth] No se pudo enviar el código de acceso.');
          }
        },
      }),
    ],
  });
}

type AuthInstance = ReturnType<typeof createAuth>;

let authInstance: AuthInstance | null = null;

/** Singleton lazy: se crea en el primer uso real de auth. */
export function getAuth(): AuthInstance {
  authInstance ??= createAuth();

  return authInstance;
}
