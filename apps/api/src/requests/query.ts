import { PURCHASE_STATUSES, type PurchaseStatus } from '@ilabs/compras-shared';
import type { RequestCursor } from './service.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
export const CURSOR_MAX_LENGTH = 512;

const PROJECT_MAX_LENGTH = 120;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const URGENCY_PATTERN = /^\d+$/;
const STATUS_SET: ReadonlySet<string> = new Set(PURCHASE_STATUSES);

/**
 * Valida un límite de página. `undefined` o un string vacío/solo espacios usa
 * el default; cualquier valor fuera de `1..maxLimit` (o no entero) devuelve
 * `null`.
 */
export function parseLimit(
  raw: string | undefined,
  defaultLimit: number = DEFAULT_PAGE_SIZE,
  maxLimit: number = MAX_PAGE_SIZE,
): number | null {
  if (raw === undefined || raw.trim().length === 0) {
    return defaultLimit;
  }

  if (!/^\d+$/.test(raw)) {
    return null;
  }

  const value = Number(raw);

  return value >= 1 && value <= maxLimit ? value : null;
}

/**
 * Decodifica el cursor opaco `{ createdAt, id }` en base64url. Comparte
 * formato y validaciones con la lista de solicitudes propias.
 */
export function parseCursor(raw: string | undefined): RequestCursor | null | 'invalid' {
  if (raw === undefined) {
    return null;
  }

  if (raw.length === 0 || raw.length > CURSOR_MAX_LENGTH) {
    return 'invalid';
  }

  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const value: unknown = JSON.parse(decoded);

    if (typeof value !== 'object' || value === null) {
      return 'invalid';
    }

    const record = value as { createdAt?: unknown; id?: unknown };

    if (typeof record.createdAt !== 'string' || typeof record.id !== 'string') {
      return 'invalid';
    }

    const createdAt = new Date(record.createdAt);

    if (Number.isNaN(createdAt.getTime()) || record.id.length === 0 || record.id.length > 36) {
      return 'invalid';
    }

    return { createdAt, id: record.id };
  } catch {
    return 'invalid';
  }
}

/** Serializa un cursor para la paginación `createdAt DESC, id DESC`. */
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), 'utf8').toString(
    'base64url',
  );
}

/**
 * Acepta solo fechas reales en formato `YYYY-MM-DD`. Rechaza días
 * inexistentes (p. ej. `2026-02-30`) y meses fuera de rango.
 */
export function parseIsoDate(raw: string | undefined): string | null | 'invalid' {
  if (raw === undefined || raw.trim().length === 0) {
    return null;
  }

  if (!ISO_DATE_PATTERN.test(raw)) {
    return 'invalid';
  }

  const parsed = new Date(`${raw}T00:00:00.000Z`);

  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    return 'invalid';
  }

  return raw;
}

/** Valida urgencia Likert 1..5. */
export function parseUrgency(raw: string | undefined): number | null | 'invalid' {
  if (raw === undefined || raw.trim().length === 0) {
    return null;
  }

  if (!URGENCY_PATTERN.test(raw)) {
    return 'invalid';
  }

  const value = Number(raw);

  return value >= 1 && value <= 5 ? value : 'invalid';
}

/**
 * Proyecto: texto recortado y no vacío, hasta 120 caracteres. `undefined` o un
 * string vacío/solo espacios se interpreta como ausencia de filtro.
 */
export function parseProject(raw: string | undefined): string | null | 'invalid' {
  if (raw === undefined) {
    return null;
  }

  const value = raw.trim();

  if (value.length === 0) {
    return null;
  }

  if (value.length > PROJECT_MAX_LENGTH) {
    return 'invalid';
  }

  return value;
}

/** Estado de compra válido según `PURCHASE_STATUSES`. */
export function parseStatus(raw: string | undefined): PurchaseStatus | null | 'invalid' {
  if (raw === undefined || raw.trim().length === 0) {
    return null;
  }

  return STATUS_SET.has(raw) ? (raw as PurchaseStatus) : 'invalid';
}

/**
 * Un rango es válido salvo que ambos extremos existan y `from > to`.
 * Las fechas `YYYY-MM-DD` comparan correctamente como strings.
 */
export function isValidDateRange(from: string | null, to: string | null): boolean {
  if (from === null || to === null) {
    return true;
  }

  return from <= to;
}
