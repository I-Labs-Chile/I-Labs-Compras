import type { PurchaseStatus } from '@ilabs/compras-shared';

export type StatusTone = 'waiting' | 'attention' | 'active' | 'done';

/** Tono visual de cada estado, alineado con los tokens semánticos. */
export const STATUS_TONE: Record<PurchaseStatus, StatusTone> = {
  solicitado: 'waiting',
  en_revision: 'attention',
  en_transito: 'active',
  completado: 'done',
};

export const URGENCY_OPTIONS = [
  { value: 1, label: 'Muy baja' },
  { value: 2, label: 'Baja' },
  { value: 3, label: 'Media' },
  { value: 4, label: 'Alta' },
  { value: 5, label: 'Urgente' },
] as const;

export function urgencyLabel(value: number): string {
  const option = URGENCY_OPTIONS.find((item) => item.value === value);

  return option?.label ?? `Urgencia ${value}`;
}
