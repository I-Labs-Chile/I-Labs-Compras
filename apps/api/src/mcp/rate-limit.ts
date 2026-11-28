/**
 * Rate limit en memoria para el endpoint MCP (`/mcp`).
 *
 * Tres buckets independientes, ventana fija de 60 s:
 * - requests MCP por token: 120/min.
 * - escrituras (tool de escritura, Slice 8b) por token: 30/min.
 * - requests por IP (antes de validar el token): 300/min.
 *
 * Es **single-instance** (vive en el proceso de la API). Si la API escala
 * horizontalmente, reemplazar por un store compartido antes del deploy
 * multi-réplica.
 */
const WINDOW_MS = 60 * 1000;
const MAX_REQUEST_REQUESTS = 120;
const MAX_WRITE_REQUESTS = 30;
const MAX_IP_REQUESTS = 300;

/** Tope duro de buckets por store: protege memoria en procesos de larga vida. */
const MAX_BUCKETS = 10_000;

interface Bucket {
  count: number;
  resetAt: number;
}

const requestBuckets = new Map<string, Bucket>();
const writeBuckets = new Map<string, Bucket>();
const ipBuckets = new Map<string, Bucket>();

export interface McpRateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Garantiza espacio antes de insertar un bucket nuevo: descarta expirados y,
 * si sigue lleno, evicta por orden de inserción (el más viejo primero).
 */
function ensureCapacity(buckets: Map<string, Bucket>, now: number): void {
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

function consume(
  buckets: Map<string, Bucket>,
  key: string,
  maxRequests: number,
): McpRateLimitDecision {
  const now = Date.now();
  const bucket = buckets.get(key);

  if (bucket && now < bucket.resetAt && bucket.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  if (!bucket || now >= bucket.resetAt) {
    // Se reinserta para que el orden de inserción refleje la ventana nueva.
    buckets.delete(key);
    ensureCapacity(buckets, now);
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });

    return { allowed: true, retryAfterSeconds: 0 };
  }

  bucket.count += 1;

  return { allowed: true, retryAfterSeconds: 0 };
}

/** Cupo de requests MCP: 120/min por token. */
export function consumeMcpRequestRateLimit(tokenId: string): McpRateLimitDecision {
  return consume(requestBuckets, tokenId, MAX_REQUEST_REQUESTS);
}

/** Cupo de escrituras MCP: 30/min por token (usado por la tool de 8b). */
export function consumeMcpWriteRateLimit(tokenId: string): McpRateLimitDecision {
  return consume(writeBuckets, tokenId, MAX_WRITE_REQUESTS);
}

/**
 * Cupo de requests por IP: 300/min. Se aplica antes de validar el token para
 * acotar el costo del SELECT en `mcp_tokens` disparado por tokens con formato
 * válido pero inexistentes.
 */
export function consumeMcpIpRateLimit(ip: string): McpRateLimitDecision {
  return consume(ipBuckets, ip, MAX_IP_REQUESTS);
}

/** Solo para tests: limpia todos los limitadores entre casos. */
export function resetMcpRateLimit(): void {
  requestBuckets.clear();
  writeBuckets.clear();
  ipBuckets.clear();
}
