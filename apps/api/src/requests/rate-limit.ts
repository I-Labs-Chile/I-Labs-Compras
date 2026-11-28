/**
 * Limitador en memoria para `POST /api/requests`.
 *
 * Cupo: 30 creaciones cada 10 min por `user.id`, ventana fija. Es
 * **single-instance** (vive en el proceso de la API); si la API escala
 * horizontalmente, reemplazar por un store compartido antes del deploy
 * multi-réplica.
 */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 30;

/** Tope duro de buckets: protege memoria en procesos de larga vida. */
const MAX_BUCKETS = 10_000;

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export interface CreateRequestRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Garantiza espacio antes de insertar un bucket nuevo: descarta expirados y,
 * si sigue lleno, evicta por orden de inserción (el más viejo primero).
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

export function consumeCreateRequestRateLimit(userId: string): CreateRequestRateLimitDecision {
  const now = Date.now();
  const bucket = buckets.get(userId);

  if (bucket && now < bucket.resetAt && bucket.count >= MAX_REQUESTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  if (!bucket || now >= bucket.resetAt) {
    // Se reinserta para que el orden de inserción refleje la ventana nueva.
    buckets.delete(userId);
    ensureCapacity(now);
    buckets.set(userId, { count: 1, resetAt: now + WINDOW_MS });

    return { allowed: true, retryAfterSeconds: 0 };
  }

  bucket.count += 1;

  return { allowed: true, retryAfterSeconds: 0 };
}

/** Solo para tests: limpia el estado del limitador entre casos. */
export function resetCreateRequestRateLimit(): void {
  buckets.clear();
}
