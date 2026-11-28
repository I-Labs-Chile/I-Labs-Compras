const RETRY_AFTER_HEADER = 'Retry-After';

/**
 * Error de la API con el estado HTTP y el cuerpo ya parseado. La UI decide el
 * mensaje según `status`; este módulo nunca redirige ni toca la sesión.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfterSeconds: number | null;

  constructor(status: number, body: unknown, retryAfterSeconds: number | null) {
    super(`La API respondió con estado ${status}.`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** `Retry-After` puede venir en segundos o como fecha HTTP. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);

    return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
  }

  const date = Date.parse(trimmed);

  if (Number.isNaN(date)) {
    return null;
  }

  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();

  if (text.length === 0) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/**
 * Extrae `fields` del cuerpo de error 400 sin confiar en su forma. Es la misma
 * forma que usa la API (`Record<campo, string[]>`) y devuelve solo el primer
 * mensaje de cada campo.
 */
export function readApiFieldErrors(body: unknown): Record<string, string> {
  if (typeof body !== 'object' || body === null) {
    return {};
  }

  const { fields } = body as { fields?: unknown };

  if (typeof fields !== 'object' || fields === null) {
    return {};
  }

  const result: Record<string, string> = {};

  for (const [name, value] of Object.entries(fields)) {
    if (!Array.isArray(value)) {
      continue;
    }

    const first = value.find(
      (entry): entry is string => typeof entry === 'string' && entry.length > 0,
    );

    if (first !== undefined) {
      result[name] = first;
    }
  }

  return result;
}

/**
 * Cliente JSON del navegador. Usa la cookie de sesión del mismo origen y
 * respeta las cabeceras que pase quien llama (por ejemplo `Idempotency-Key`).
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);

  if (!headers.has('accept')) {
    headers.set('accept', 'application/json');
  }

  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  const body = await readBody(response);

  if (!response.ok) {
    throw new ApiError(
      response.status,
      body,
      parseRetryAfter(response.headers.get(RETRY_AFTER_HEADER)),
    );
  }

  return body as T;
}
