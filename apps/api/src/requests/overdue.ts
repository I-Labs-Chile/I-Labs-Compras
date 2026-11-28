import type { PurchaseStatus } from '@ilabs/compras-shared';

/**
 * Cálculo puro de vencimiento. No toca la base ni el reloj global.
 *
 * Zona horaria del negocio: el "hoy" se calcula en horario de Chile
 * continental, no en UTC ni en el locale del servidor. Esto evita que una
 * solicitud se marque vencida un día antes/después según dónde corra el cron.
 */
export const OVERDUE_TIME_ZONE = 'America/Santiago';

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

interface ParsedIsoDate {
  year: number;
  month: number;
  day: number;
  /** Medianoche UTC del día calendario, en milisegundos. */
  epochMs: number;
}

/**
 * Formatea el día calendario de `now` en `timeZone` como `YYYY-MM-DD`.
 *
 * Se usa `Intl.DateTimeFormat` + `formatToParts` con un locale explícito para
 * no depender del locale del servidor ni del orden de los componentes. La
 * fecha y hora de entrada son absolutas; el resultado es el día local de la
 * zona pedida (por ejemplo, `2026-01-16T03:30Z` ya es el 16 en Santiago).
 */
export function todayInTimeZone(now: Date, timeZone = OVERDUE_TIME_ZONE): string {
  if (Number.isNaN(now.getTime())) {
    throw new Error('Fecha inválida: no se puede calcular el día de una instancia inválida.');
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const parts = formatter.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new Error('No se pudo calcular la fecha en la zona horaria solicitada.');
  }

  return `${year}-${month}-${day}`;
}

/**
 * Parsea y valida una fecha `YYYY-MM-DD`.
 *
 * Los inputs vienen de la base (`date`, ya validado por MySQL) o de
 * constantes del código. Aun así se valida formato y existencia real del día
 * (por ejemplo, `2026-02-30` se rechaza) para que un dato corrupto no se
 * compare silenciosamente como si fuera una fecha.
 */
function parseIsoDate(value: string): ParsedIsoDate {
  const match = ISO_DATE_PATTERN.exec(value);
  const yearRaw = match?.[1];
  const monthRaw = match?.[2];
  const dayRaw = match?.[3];

  if (!yearRaw || !monthRaw || !dayRaw) {
    throw new Error('Fecha inválida: se esperaba el formato YYYY-MM-DD.');
  }

  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const epochMs = Date.UTC(year, month - 1, day);
  const date = new Date(epochMs);

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error('Fecha inválida: el día no existe en el calendario.');
  }

  return { year, month, day, epochMs };
}

/** Valida `YYYY-MM-DD` y la existencia del día; lanza si no es una fecha real. */
export function assertIsoDate(value: string): void {
  parseIsoDate(value);
}

/**
 * Diferencia en días calendario UTC entre `todayIso` y la fecha estimada.
 *
 * Devuelve la diferencia real `today - estimate`:
 * - `0` si la fecha estimada es hoy;
 * - positivo si ya pasó (vencida);
 * - negativo si todavía es futura.
 */
export function daysOverdue(todayIso: string, estimatedDeliveryDate: string): number {
  const today = parseIsoDate(todayIso);
  const estimated = parseIsoDate(estimatedDeliveryDate);

  return Math.round((today.epochMs - estimated.epochMs) / MS_PER_DAY);
}

/**
 * Indica si una solicitud está vencida respecto de `todayIso`.
 *
 * Reglas:
 * - `completado` nunca se considera vencida;
 * - sin fecha estimada, tampoco;
 * - la fecha estimada debe ser estrictamente anterior a hoy (hoy no vence).
 *
 * `todayIso` y `estimatedDeliveryDate` se validan; un valor inválido lanza.
 */
export function isOverdueDate(
  estimatedDeliveryDate: string | null,
  todayIso: string,
  status: PurchaseStatus,
): boolean {
  const today = parseIsoDate(todayIso);

  if (status === 'completado') {
    return false;
  }

  if (estimatedDeliveryDate === null) {
    return false;
  }

  const estimated = parseIsoDate(estimatedDeliveryDate);

  return estimated.epochMs < today.epochMs;
}
