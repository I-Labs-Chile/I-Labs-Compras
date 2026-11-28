import type { Currency, PurchaseStatus } from '@ilabs/compras-shared';

const moneyFormatters: Record<Currency, Intl.NumberFormat> = {
  CLP: new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }),
  USD: new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'USD' }),
  EUR: new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'EUR' }),
  GBP: new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'GBP' }),
};

const dateFormatter = new Intl.DateTimeFormat('es-CL', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const quantityFormatter = new Intl.NumberFormat('es-CL', {
  maximumFractionDigits: 3,
});

/** Los montos llegan como string decimal desde la API. */
export function formatMoney(value: string, currency: Currency): string {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return value;
  }

  return moneyFormatters[currency].format(amount);
}

/** Fecha en formato chileno, por ejemplo «sáb 4 dic 2026». */
export function formatDate(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  return dateFormatter.format(date).replace(',', '');
}

/** Cantidades con hasta tres decimales y separador de miles local. */
export function formatQuantity(value: string): string {
  const quantity = Number(value);

  if (!Number.isFinite(quantity)) {
    return value;
  }

  return quantityFormatter.format(quantity);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Construye un ISO date válido solo si el día/mes/año existen de verdad. */
function toIsoDate(day: number, month: number, year: number): string | null {
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year)) {
    return null;
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
}

/** Toma los primeros diez caracteres de un ISO date/datetime. */
function readIsoDateParts(value: string): { day: string; month: string; year: string } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);

  if (match === null) {
    return null;
  }

  const [, year, month, day] = match;

  if (year === undefined || month === undefined || day === undefined) {
    return null;
  }

  return { day, month, year };
}

/** Fecha `YYYY-MM-DD` (o ISO datetime) en formato `DD/MM/AAAA`; `null` → «—». */
export function formatDateDdMmYyyy(value: string | null): string {
  if (value === null || value.length === 0) {
    return '—';
  }

  const parts = readIsoDateParts(value);

  if (parts === null) {
    return value;
  }

  const iso = toIsoDate(Number(parts.day), Number(parts.month), Number(parts.year));

  if (iso === null) {
    return value;
  }

  return `${parts.day}/${parts.month}/${parts.year}`;
}

/** `YYYY-MM-DD` → `DDMMAAAA` para inicializar el input del diálogo. */
export function toDdMmYyyyInput(value: string | null): string {
  if (value === null) {
    return '';
  }

  const parts = readIsoDateParts(value);

  if (parts === null) {
    return '';
  }

  const iso = toIsoDate(Number(parts.day), Number(parts.month), Number(parts.year));

  if (iso === null) {
    return '';
  }

  return `${parts.day}${parts.month}${parts.year}`;
}

/**
 * Acepta `DDMMAAAA`, `DD/MM/AAAA` y `DD-MM-AAAA`. Vacío significa «sin fecha»
 * y se devuelve como `iso: null`; cualquier fecha inexistente es inválida.
 */
export function parseDdMmYyyy(value: string): { ok: true; iso: string | null } | { ok: false } {
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    return { ok: true, iso: null };
  }

  let day: number;
  let month: number;
  let year: number;

  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(trimmed);
  const separated = /^(\d{2})([/-])(\d{2})\2(\d{4})$/.exec(trimmed);

  if (compact !== null) {
    const [, rawDay, rawMonth, rawYear] = compact;

    if (rawDay === undefined || rawMonth === undefined || rawYear === undefined) {
      return { ok: false };
    }

    day = Number(rawDay);
    month = Number(rawMonth);
    year = Number(rawYear);
  } else if (separated !== null) {
    const [, rawDay, , rawMonth, rawYear] = separated;

    if (rawDay === undefined || rawMonth === undefined || rawYear === undefined) {
      return { ok: false };
    }

    day = Number(rawDay);
    month = Number(rawMonth);
    year = Number(rawYear);
  } else {
    return { ok: false };
  }

  const iso = toIsoDate(day, month, year);

  return iso === null ? { ok: false } : { ok: true, iso };
}

/** Fecha local de hoy en formato `YYYY-MM-DD` (sin desfase UTC). */
export function todayIsoDate(): string {
  const now = new Date();

  return `${String(now.getFullYear()).padStart(4, '0')}-${pad2(now.getMonth() + 1)}-${pad2(
    now.getDate(),
  )}`;
}

/** Una solicitud está vencida si su entrega estimada ya pasó y no se completó. */
export function isOverdue(estimatedDeliveryDate: string | null, status: PurchaseStatus): boolean {
  if (status === 'completado' || estimatedDeliveryDate === null) {
    return false;
  }

  return estimatedDeliveryDate.slice(0, 10) < todayIsoDate();
}

/**
 * Solo se aceptan enlaces http(s) sin credenciales embebidas; cualquier otro
 * esquema o un usuario/contraseña en la URL se descarta.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);

    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}
