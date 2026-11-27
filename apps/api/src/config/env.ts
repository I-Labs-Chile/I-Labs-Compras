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

/**
 * Variables de entorno de la API. La base de datos es opcional para que la
 * app pueda arrancar y responder health sin MySQL en desarrollo, tests y
 * smoke. En producción `DATABASE_URL` es obligatoria y el arranque falla.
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
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && !env.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL es obligatoria cuando NODE_ENV=production.',
      });
    }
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
