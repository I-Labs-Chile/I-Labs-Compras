import { isIP } from 'node:net';
import { z } from 'zod';

function emptyToUndefined(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }

  return value;
}

const MySqlUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'mysql:';
    } catch {
      return false;
    }
  }, 'Debe ser una URL válida con esquema mysql://');

const HttpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;

      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Debe ser una URL válida con esquema http:// o https://');

/** Mínimo de Better Auth para firmar cookies/tokens. */
export const BETTER_AUTH_SECRET_MIN_LENGTH = 32;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lista separada por comas; cada item se normaliza a minúsculas. */
function parseEmailList(value: string | undefined): string[] {
  if (!value) {
    return [];
  }

  const emails = value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);

  for (const email of emails) {
    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      throw new Error(`Email inválido en una lista de allowlist: "${email}".`);
    }
  }

  return [...new Set(emails)];
}

/** Lista separada por comas de orígenes; se valida como URL http(s). */
function parseOriginList(value: string | undefined): string[] {
  if (!value) {
    return [];
  }

  const origins = value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  for (const origin of origins) {
    HttpUrlSchema.parse(origin);
  }

  return [...new Set(origins)];
}

/**
 * Lista de proxies de confianza (IP o CIDR). Default: solo loopback, que es
 * lo que ve la API detrás del proxy local de Hostinger en el mismo host.
 */
function parseProxyList(value: string | undefined): string[] {
  const fallback = ['127.0.0.1', '::1'];

  if (!value) {
    return fallback;
  }

  const entries = value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  for (const entry of entries) {
    const [address = '', prefixRaw, ...rest] = entry.split('/');
    const normalized = address.replace(/^\[|\]$/g, '');
    const version = isIP(normalized);

    if (rest.length > 0 || version === 0) {
      throw new Error(`IP/CIDR inválida en TRUSTED_PROXIES: "${entry}".`);
    }

    if (prefixRaw !== undefined) {
      const prefix = Number(prefixRaw);
      const max = version === 4 ? 32 : 128;

      if (!Number.isInteger(prefix) || prefix < 0 || prefix > max) {
        throw new Error(`Prefijo CIDR inválido en TRUSTED_PROXIES: "${entry}".`);
      }
    }
  }

  return [...new Set(entries)];
}

function isLocalhostHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();

  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0'
  );
}

/**
 * Variables de entorno de la API. La base de datos es opcional para que la
 * app pueda arrancar y responder health sin MySQL en desarrollo, tests y
 * smoke. En producción `DATABASE_URL` y `BETTER_AUTH_SECRET` son
 * obligatorias y el arranque falla.
 *
 * `getAuth()` es perezoso: importar el módulo de auth no valida el secreto
 * ni abre conexiones. El parseo de entorno, en cambio, sí exige el secreto
 * en producción para fallar rápido antes de aceptar tráfico.
 */
export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    HOST: z.string().trim().min(1).max(255).default('0.0.0.0'),
    DATABASE_URL: z.preprocess(emptyToUndefined, MySqlUrlSchema.optional()),
    DATABASE_MIGRATION_URL: z.preprocess(emptyToUndefined, MySqlUrlSchema.optional()),
    // DATABASE_ADMIN_URL no forma parte del contrato de la API: `db:grants` la
    // lee directo de process.env en un shell one-off, nunca en `npm start`.

    // Auth (Better Auth). El secreto se exige en producción; en dev/test es
    // opcional para no romper health/smoke cuando no se usa auth.
    BETTER_AUTH_SECRET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .trim()
        .min(
          BETTER_AUTH_SECRET_MIN_LENGTH,
          `BETTER_AUTH_SECRET debe tener al menos ${BETTER_AUTH_SECRET_MIN_LENGTH} caracteres.`,
        )
        .max(4096)
        .optional(),
    ),
    BETTER_AUTH_URL: z.preprocess(emptyToUndefined, HttpUrlSchema.optional()),
    // Lista cruda separada por comas; se normaliza a array en el transform.
    TRUSTED_ORIGINS: z.preprocess(emptyToUndefined, z.string().trim().max(4096).optional()),
    // Proxies cuyo X-Forwarded-For se confía. Default loopback. Documentada.
    TRUSTED_PROXIES: z.preprocess(emptyToUndefined, z.string().trim().max(4096).optional()),
    ALLOWED_EMAILS: z.preprocess(emptyToUndefined, z.string().trim().max(8192).optional()),
    ADMIN_EMAILS: z.preprocess(emptyToUndefined, z.string().trim().max(8192).optional()),

    // SMTP Hostinger. Opcional en dev/test (se usa un sink) y también en
    // producción, donde el deploy puede inyectar la config por el panel.
    SMTP_HOST: z.preprocess(emptyToUndefined, z.string().trim().max(255).optional()),
    SMTP_PORT: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(65535).default(465),
    ),
    SMTP_USER: z.preprocess(emptyToUndefined, z.string().trim().max(255).optional()),
    SMTP_PASSWORD: z.preprocess(emptyToUndefined, z.string().max(1024).optional()),
    SMTP_FROM: z.preprocess(emptyToUndefined, z.string().trim().max(320).optional()),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL es obligatoria cuando NODE_ENV=production.',
      });
    }

    if (env.NODE_ENV === 'production' && !env.BETTER_AUTH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['BETTER_AUTH_SECRET'],
        message: 'BETTER_AUTH_SECRET es obligatoria cuando NODE_ENV=production.',
      });
    }

    if (env.NODE_ENV === 'production') {
      if (!env.BETTER_AUTH_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['BETTER_AUTH_URL'],
          message: 'BETTER_AUTH_URL es obligatoria cuando NODE_ENV=production.',
        });
      } else {
        const url = new URL(env.BETTER_AUTH_URL);

        if (url.protocol !== 'https:') {
          ctx.addIssue({
            code: 'custom',
            path: ['BETTER_AUTH_URL'],
            message: 'BETTER_AUTH_URL debe usar https:// en producción.',
          });
        }

        if (isLocalhostHost(url.hostname)) {
          ctx.addIssue({
            code: 'custom',
            path: ['BETTER_AUTH_URL'],
            message: 'BETTER_AUTH_URL no puede apuntar a localhost en producción.',
          });
        }
      }

      if (!env.TRUSTED_ORIGINS) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUSTED_ORIGINS'],
          message: 'TRUSTED_ORIGINS es obligatoria cuando NODE_ENV=production.',
        });
      } else {
        for (const origin of env.TRUSTED_ORIGINS.split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0)) {
          try {
            const url = new URL(origin);

            if (url.protocol !== 'https:') {
              ctx.addIssue({
                code: 'custom',
                path: ['TRUSTED_ORIGINS'],
                message: `TRUSTED_ORIGINS debe usar https:// en producción: "${origin}".`,
              });
            }

            if (isLocalhostHost(url.hostname)) {
              ctx.addIssue({
                code: 'custom',
                path: ['TRUSTED_ORIGINS'],
                message: `TRUSTED_ORIGINS no puede apuntar a localhost en producción: "${origin}".`,
              });
            }
          } catch {
            ctx.addIssue({
              code: 'custom',
              path: ['TRUSTED_ORIGINS'],
              message: `Origen inválido en TRUSTED_ORIGINS: "${origin}".`,
            });
          }
        }
      }
    }

    if (env.NODE_ENV === 'production') {
      // En producción el mailer real es obligatorio: sin SMTP no se puede
      // entregar el OTP y el login quedaría inutilizable.
      const requiredSmtp: [keyof typeof env, string][] = [
        ['SMTP_HOST', 'SMTP_HOST es obligatoria cuando NODE_ENV=production.'],
        ['SMTP_USER', 'SMTP_USER es obligatoria cuando NODE_ENV=production.'],
        ['SMTP_PASSWORD', 'SMTP_PASSWORD es obligatoria cuando NODE_ENV=production.'],
        ['SMTP_FROM', 'SMTP_FROM es obligatoria cuando NODE_ENV=production.'],
      ];

      for (const [key, message] of requiredSmtp) {
        if (!env[key]) {
          ctx.addIssue({ code: 'custom', path: [key], message });
        }
      }
    }

    // Si se configuró SMTP, exigir las credenciales mínimas para no fallar en
    // el primer envío con una configuración a medias.
    const smtpConfigured = Boolean(env.SMTP_HOST || env.SMTP_USER || env.SMTP_PASSWORD);

    if (smtpConfigured && (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message: 'SMTP_HOST, SMTP_USER y SMTP_PASSWORD deben configurarse juntas.',
      });
    }
  })
  .transform((env) => {
    const allowedEmails = parseEmailList(env.ALLOWED_EMAILS);
    const adminEmails = parseEmailList(env.ADMIN_EMAILS);
    // En dev/test se permite arrancar sin URL pública (health/smoke).
    const betterAuthUrl = env.BETTER_AUTH_URL ?? 'http://localhost:5173';

    // Lista de orígenes explícita o, si no se definió: en producción solo el
    // baseURL; en dev/test además los puertos locales de web/API.
    const explicitOrigins = parseOriginList(env.TRUSTED_ORIGINS);
    const fallbackOrigins =
      env.NODE_ENV === 'production'
        ? [betterAuthUrl]
        : [betterAuthUrl, 'http://localhost:5173', 'http://localhost:3000'];
    const trustedOrigins = explicitOrigins.length > 0 ? explicitOrigins : fallbackOrigins;

    return {
      ...env,
      BETTER_AUTH_URL: betterAuthUrl,
      TRUSTED_ORIGINS: [...new Set(trustedOrigins)],
      TRUSTED_PROXIES: parseProxyList(env.TRUSTED_PROXIES),
      ALLOWED_EMAILS: allowedEmails,
      ADMIN_EMAILS: adminEmails,
    };
  });

export type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | null = null;

/** Parsea y cachea el entorno. Lanza solo cuando se necesita la config. */
export function getEnv(): Env {
  cachedEnv ??= EnvSchema.parse(process.env);

  return cachedEnv;
}

/** Solo para tests que necesiten reevaluar `process.env`. */
export function resetEnvCache(): void {
  cachedEnv = null;
}
