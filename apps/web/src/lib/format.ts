import type { Currency } from '@ilabs/compras-shared';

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
