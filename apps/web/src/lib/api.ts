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

const FILENAME_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Extrae un nombre de archivo seguro de `Content-Disposition`. Solo se aceptan
 * caracteres `[A-Za-z0-9._-]`; cualquier otra cosa hace que se use el fallback.
 */
function filenameFromDisposition(header: string | null): string | null {
  if (header === null) {
    return null;
  }

  const utf8Match = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  const raw = utf8Match?.[1] ?? plainMatch?.[1];

  if (raw === undefined) {
    return null;
  }

  let decoded = raw.trim();

  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Si no es un valor percent-encoded válido se usa tal cual.
  }

  const base = decoded.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '');

  // Rechaza nombres que no son un archivo real: `.`, `..` o cualquier nombre
  // oculto/relativo que empiece con punto.
  if (cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) {
    return null;
  }

  return FILENAME_PATTERN.test(cleaned) ? cleaned : null;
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

/**
 * Descarga un archivo desde la API. Si la respuesta no es OK lanza `ApiError`
 * con el cuerpo y `Retry-After`; si es OK dispara la descarga con un object URL
 * temporal, sin abrir ventanas ni inyectar HTML.
 */
export async function apiDownload(path: string, fallbackFilename: string): Promise<void> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { accept: 'text/csv' },
  });

  if (!response.ok) {
    throw new ApiError(
      response.status,
      await readBody(response),
      parseRetryAfter(response.headers.get(RETRY_AFTER_HEADER)),
    );
  }

  const blob = await response.blob();
  const filename =
    filenameFromDisposition(response.headers.get('content-disposition')) ?? fallbackFilename;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');

  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.hidden = true;

  document.body.appendChild(anchor);

  try {
    anchor.click();
  } finally {
    anchor.remove();
    // No revocamos en el mismo tick: algunos navegadores cancelan la descarga.
    // Programamos la revocación para darle tiempo a iniciar.
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 1000);
  }
}
