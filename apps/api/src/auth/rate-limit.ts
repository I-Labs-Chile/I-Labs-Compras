/**
 * Limitador en memoria para `POST /api/request-otp`.
 *
 * Ventanas y cupos:
 * - por email: 3 / 15 min (independiente de la IP).
 * - por IP: 10 / 5 min.
 * - global: 100 / 5 min (protege la cuota SMTP).
 *
 * Better Auth aplica su propio rate limit al endpoint del plugin, pero ese
 * limitador no se garantiza para llamadas server-side (`auth.api.*`) y su
 * clave no separa email/IP/global. Este limitador es **single-instance**: vive
 * en el proceso de la API y se reinicia con él. Si la API escala
 * horizontalmente, reemplazar por un store compartido (Redis/DB) antes del
 * deploy multi-réplica.
 */
const EMAIL_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_MAX_REQUESTS = 3;

const IP_WINDOW_MS = 5 * 60 * 1000;
const IP_MAX_REQUESTS = 10;

const GLOBAL_WINDOW_MS = 5 * 60 * 1000;
const GLOBAL_MAX_REQUESTS = 100;

/** Tope duro de buckets: protege memoria en procesos de larga vida. */
const MAX_BUCKETS = 10_000;

interface Bucket {
  count: number;
  resetAt: number;
}

interface Scope {
  key: string;
  max: number;
  windowMs: number;
}

const buckets = new Map<string, Bucket>();

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Garantiza espacio antes de insertar un bucket nuevo: primero descarta los
 * expirados y, si el Map sigue lleno, evicta por orden de inserción (el más
 * viejo primero). No alcanza con mirar expirados: bajo un flood de claves
 * únicas la mayoría sigue vigente.
 */
function ensureCapacity(now: number): void {
  if (buckets.size < MAX_BUCKETS) {
    return;
  }

  for (const [key, bucket] of buckets) {
    if (now >= bucket.resetAt) {
      buckets.delete(key);
    }
  }

  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;

    if (oldest === undefined) {
      break;
    }

    buckets.delete(oldest);
  }
}

function touchBucket(scope: Scope, now: number): void {
  const bucket = buckets.get(scope.key);

  if (!bucket || now >= bucket.resetAt) {
    // Se reinserta para que el orden de inserción refleje la ventana nueva.
    buckets.delete(scope.key);
    ensureCapacity(now);
    buckets.set(scope.key, { count: 1, resetAt: now + scope.windowMs });

    return;
  }

  bucket.count += 1;
}

/**
 * Consume un intento aplicando los tres límites de forma atómica. Si alguno
 * está agotado no se consume ninguno y se devuelve el mayor `Retry-After`.
 *
 * `email` se omite (null/undefined) para correos inválidos o externos: igual
 * consumen IP y global, pero no el cupo por email.
 */
export function consumeRequestOtpRateLimit(input: {
  email?: string | null;
  ip: string;
  now?: number;
}): RateLimitDecision {
  const now = input.now ?? Date.now();
  const scopes: Scope[] = [];

  if (input.email) {
    scopes.push({
      key: `email:${input.email}`,
      max: EMAIL_MAX_REQUESTS,
      windowMs: EMAIL_WINDOW_MS,
    });
  }

  scopes.push({ key: `ip:${input.ip}`, max: IP_MAX_REQUESTS, windowMs: IP_WINDOW_MS });
  scopes.push({ key: 'global', max: GLOBAL_MAX_REQUESTS, windowMs: GLOBAL_WINDOW_MS });

  let retryAfterSeconds = 0;

  for (const scope of scopes) {
    const bucket = buckets.get(scope.key);

    if (bucket && now < bucket.resetAt && bucket.count >= scope.max) {
      retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil((bucket.resetAt - now) / 1000));
    }
  }

  if (retryAfterSeconds > 0) {
    return { allowed: false, retryAfterSeconds: Math.max(1, retryAfterSeconds) };
  }

  for (const scope of scopes) {
    touchBucket(scope, now);
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

/** Solo para tests: limpia el estado del limitador entre casos. */
export function resetRequestOtpRateLimit(): void {
  buckets.clear();
}
