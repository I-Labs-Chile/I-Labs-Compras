/**
 * Catálogo y reglas de dominio compartidas entre API, web y agentes.
 * Los valores de moneda y estado se usan tal cual en la base de datos.
 */

export const CURRENCIES = ['CLP', 'USD', 'EUR', 'GBP'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const PURCHASE_STATUSES = [
  'solicitado',
  'en_revision',
  'en_transito',
  'completado',
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const STATUS_LABELS: Record<PurchaseStatus, string> = {
  solicitado: 'Solicitado',
  en_revision: 'En revisión',
  en_transito: 'En tránsito',
  completado: 'Completado',
};

export const URGENCY_MIN = 1;
export const URGENCY_MAX = 5;

export interface UnitDefinition {
  /** Identificador estable que se guarda en `purchase_requests.unit_id`. */
  id: string;
  label: string;
  sortOrder: number;
}

/**
 * Unidades de medida iniciales. El seed las inserta/actualiza de forma
 * idempotente; `n/a` cubre solicitudes sin unidad aplicable.
 */
export const DEFAULT_UNITS: readonly UnitDefinition[] = [
  { id: 'un', label: 'Unidad', sortOrder: 1 },
  { id: 'par', label: 'Par', sortOrder: 2 },
  { id: 'pack', label: 'Pack', sortOrder: 3 },
  { id: 'caja', label: 'Caja', sortOrder: 4 },
  { id: 'set', label: 'Set', sortOrder: 5 },
  { id: 'rollo', label: 'Rollo', sortOrder: 6 },
  { id: 'metro', label: 'Metro', sortOrder: 7 },
  { id: 'metro2', label: 'Metro cuadrado', sortOrder: 8 },
  { id: 'kilo', label: 'Kilo', sortOrder: 9 },
  { id: 'litro', label: 'Litro', sortOrder: 10 },
  { id: 'docena', label: 'Docena', sortOrder: 11 },
  { id: '100to', label: '100to', sortOrder: 12 },
  { id: 'n/a', label: 'N/A', sortOrder: 13 },
];
