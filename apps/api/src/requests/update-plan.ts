import type { PurchaseStatus, UpdatePurchaseRequestInput } from '@ilabs/compras-shared';
import type { PurchaseRequestRow } from '../db/schema.js';

export interface PurchaseRequestUpdatePlan {
  changed: boolean;
  values: {
    status: PurchaseStatus;
    estimatedDeliveryDate: string | null;
    receiptNumber: string | null;
    purchaseOrderNumber: string | null;
    comments: string | null;
    completedAt: Date | null;
    overdueNotifiedAt: Date | null;
    updatedAt: Date;
    version: number;
  };
  changes: Record<string, { from: unknown; to: unknown }>;
  action: 'updated' | 'status_changed';
  fromStatus: PurchaseStatus;
  toStatus: PurchaseStatus;
}

function sameInstant(a: Date | null, b: Date | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }

  return a.getTime() === b.getTime();
}

/**
 * Calcula, sin tocar la base, la fila resultante de una actualización admin.
 * Es puro: recibe la fila actual, el input validado y el reloj `now`.
 *
 * Reglas de trazabilidad:
 * - Un campo presente en el input se usa tal cual (incluido `null`); uno
 *   ausente conserva el valor actual.
 * - `completedAt` solo se fija al entrar en `completado` y se limpia al salir.
 * - Cambiar `estimatedDeliveryDate` invalida la marca de vencimiento.
 */
export function buildPurchaseRequestUpdatePlan(
  current: PurchaseRequestRow,
  input: UpdatePurchaseRequestInput,
  now: Date,
): PurchaseRequestUpdatePlan {
  const status = input.status ?? current.status;

  const estimatedDeliveryDate =
    input.estimatedDeliveryDate !== undefined
      ? input.estimatedDeliveryDate
      : (current.estimatedDeliveryDate ?? null);
  const receiptNumber =
    input.receiptNumber !== undefined ? input.receiptNumber : (current.receiptNumber ?? null);
  const purchaseOrderNumber =
    input.purchaseOrderNumber !== undefined
      ? input.purchaseOrderNumber
      : (current.purchaseOrderNumber ?? null);
  const comments = input.comments !== undefined ? input.comments : (current.comments ?? null);

  let completedAt: Date | null;

  if (status !== 'completado') {
    completedAt = null;
  } else if (current.status !== 'completado') {
    completedAt = now;
  } else {
    completedAt = current.completedAt ?? null;
  }

  const estimatedDeliveryDateChanged =
    estimatedDeliveryDate !== (current.estimatedDeliveryDate ?? null);
  const overdueNotifiedAt = estimatedDeliveryDateChanged
    ? null
    : (current.overdueNotifiedAt ?? null);

  const changes: Record<string, { from: unknown; to: unknown }> = {};

  if (status !== current.status) {
    changes['status'] = { from: current.status, to: status };
  }

  if (estimatedDeliveryDateChanged) {
    changes['estimatedDeliveryDate'] = {
      from: current.estimatedDeliveryDate ?? null,
      to: estimatedDeliveryDate,
    };
  }

  if (receiptNumber !== (current.receiptNumber ?? null)) {
    changes['receiptNumber'] = {
      from: current.receiptNumber ?? null,
      to: receiptNumber,
    };
  }

  if (purchaseOrderNumber !== (current.purchaseOrderNumber ?? null)) {
    changes['purchaseOrderNumber'] = {
      from: current.purchaseOrderNumber ?? null,
      to: purchaseOrderNumber,
    };
  }

  if (comments !== (current.comments ?? null)) {
    changes['comments'] = {
      from: current.comments ?? null,
      to: comments,
    };
  }

  if (!sameInstant(completedAt, current.completedAt ?? null)) {
    changes['completedAt'] = {
      from: current.completedAt ?? null,
      to: completedAt,
    };
  }

  const changed = Object.keys(changes).length > 0;

  return {
    changed,
    values: {
      status,
      estimatedDeliveryDate,
      receiptNumber,
      purchaseOrderNumber,
      comments,
      completedAt,
      overdueNotifiedAt,
      updatedAt: now,
      version: current.version + 1,
    },
    changes,
    action: status !== current.status ? 'status_changed' : 'updated',
    fromStatus: current.status,
    toStatus: status,
  };
}
