import { MCP_READ_SCOPE, MCP_WRITE_SCOPE } from './auth.js';

/**
 * Validaciones puras de la CLI de tokens MCP. Se mantienen fuera de
 * `token-cli.ts` para poder testearlas sin abrir la base ni ejecutar `main`.
 */

export const NAME_MAX_LENGTH = 120;
export const CREATED_BY_MAX_LENGTH = 255;
export const DAYS_MIN = 1;
export const DAYS_MAX = 90;
export const DEFAULT_DAYS = 90;
export const DAY_MS = 24 * 60 * 60 * 1000;

const ALLOWED_SCOPES: ReadonlySet<string> = new Set([MCP_READ_SCOPE, MCP_WRITE_SCOPE]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class UsageError extends Error {}

/**
 * Normaliza scopes separados por coma y devuelve la forma canónica que acepta
 * el CHECK de `mcp_tokens`: `compras:read`, `compras:write` o ambos en ese
 * orden. Rechaza cualquier scope fuera de la allowlist.
 */
export function buildScopes(raw: string): string {
  const requested = new Set(
    raw
      .split(',')
      .map((scope) => scope.trim())
      .filter((scope) => scope.length > 0),
  );

  if (requested.size === 0) {
    throw new UsageError('--scopes no puede estar vacío.');
  }

  for (const scope of requested) {
    if (!ALLOWED_SCOPES.has(scope)) {
      throw new UsageError(
        `Scope inválido: "${scope}". Permitidos: ${MCP_READ_SCOPE}, ${MCP_WRITE_SCOPE}.`,
      );
    }
  }

  const hasRead = requested.has(MCP_READ_SCOPE);
  const hasWrite = requested.has(MCP_WRITE_SCOPE);

  // La columna tiene un CHECK con estos tres strings exactos.
  if (hasRead && hasWrite) {
    return `${MCP_READ_SCOPE},${MCP_WRITE_SCOPE}`;
  }

  return hasRead ? MCP_READ_SCOPE : MCP_WRITE_SCOPE;
}

/** Valida y normaliza `--days` (entero 1..90); ausente usa el default. */
export function parseDays(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_DAYS;
  }

  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`--days debe ser un entero entre ${DAYS_MIN} y ${DAYS_MAX}.`);
  }

  const value = Number(raw);

  if (value < DAYS_MIN || value > DAYS_MAX) {
    throw new UsageError(`--days debe ser un entero entre ${DAYS_MIN} y ${DAYS_MAX}.`);
  }

  return value;
}

/** Valida y recorta `--name` (1..120 caracteres). */
export function parseName(raw: string): string {
  const name = raw.trim();

  if (name.length < 1 || name.length > NAME_MAX_LENGTH) {
    throw new UsageError(`--name debe tener entre 1 y ${NAME_MAX_LENGTH} caracteres.`);
  }

  return name;
}

/**
 * Valida el email de `--created-by` (o `MCP_TOKEN_CREATED_BY`). El valor es
 * obligatorio y debe ser un email válido de hasta 255 caracteres.
 */
export function parseCreatedBy(raw: string | undefined): string {
  const createdBy = raw?.trim() ?? '';

  if (!EMAIL_PATTERN.test(createdBy) || createdBy.length > CREATED_BY_MAX_LENGTH) {
    throw new UsageError('Falta --created-by (o MCP_TOKEN_CREATED_BY) con un email válido.');
  }

  return createdBy;
}

/** Valida `--id` como UUID. */
export function parseUuid(raw: string): string {
  if (!UUID_PATTERN.test(raw)) {
    throw new UsageError('--id debe ser un UUID válido.');
  }

  return raw;
}
