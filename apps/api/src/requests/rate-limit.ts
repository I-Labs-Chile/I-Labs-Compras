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

// ---------------------------------------------------------------------------
// Rate limit de lectura/escritura admin
// ---------------------------------------------------------------------------

/**
 * `board`, `list`, `closed` y `write` tienen buckets independientes de 60 s;
 * las lecturas permiten 120/min y las escrituras 60/min. `csv` tiene su propio
 * bucket de 5/hora.
 */
export type AdminRateLimitKind = 'board' | 'list' | 'closed' | 'csv' | 'write';

const ADMIN_READ_WINDOW_MS = 60 * 1000;
const ADMIN_READ_MAX_REQUESTS = 120;
const ADMIN_WRITE_MAX_REQUESTS = 60;
const ADMIN_CSV_WINDOW_MS = 60 * 60 * 1000;
const ADMIN_CSV_MAX_REQUESTS = 5;

/** Tope duro de buckets admin: protege memoria en procesos de larga vida. */
const ADMIN_READ_MAX_BUCKETS = 10_000;

interface AdminReadBucket {
  count: number;
  resetAt: number;
}

const adminReadBuckets = new Map<string, AdminReadBucket>();

export interface AdminReadRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

function ensureAdminReadCapacity(now: number): void {
  if (adminReadBuckets.size < ADMIN_READ_MAX_BUCKETS) {
    return;
  }

  for (const [key, bucket] of adminReadBuckets) {
    if (now >= bucket.resetAt) {
      adminReadBuckets.delete(key);
    }
  }

  while (adminReadBuckets.size >= ADMIN_READ_MAX_BUCKETS) {
    const oldest = adminReadBuckets.keys().next().value;

    if (oldest === undefined) {
      break;
    }

    adminReadBuckets.delete(oldest);
  }
}

/**
 * Cupo admin por `kind` y usuario, ventana fija. `csv` tiene su propio límite
 * horario para no exponer exportaciones masivas y `write` un cupo menor que
 * las lecturas.
 */
export function consumeAdminReadRateLimit(
  userId: string,
  kind: AdminRateLimitKind,
): AdminReadRateLimitDecision {
  const isCsv = kind === 'csv';
  const windowMs = isCsv ? ADMIN_CSV_WINDOW_MS : ADMIN_READ_WINDOW_MS;
  const maxRequests = isCsv
    ? ADMIN_CSV_MAX_REQUESTS
    : kind === 'write'
      ? ADMIN_WRITE_MAX_REQUESTS
      : ADMIN_READ_MAX_REQUESTS;
  const key = `${kind}:${userId}`;
  const now = Date.now();
  const bucket = adminReadBuckets.get(key);

  if (bucket && now < bucket.resetAt && bucket.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  if (!bucket || now >= bucket.resetAt) {
    adminReadBuckets.delete(key);
    ensureAdminReadCapacity(now);
    adminReadBuckets.set(key, { count: 1, resetAt: now + windowMs });

    return { allowed: true, retryAfterSeconds: 0 };
  }

  bucket.count += 1;

  return { allowed: true, retryAfterSeconds: 0 };
}

/** Solo para tests: limpia el estado del limitador admin entre casos. */
export function resetAdminReadRateLimit(): void {
  adminReadBuckets.clear();
}
