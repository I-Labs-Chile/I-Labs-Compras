import type { PurchaseRequest, PurchaseRequestEvent } from '@ilabs/compras-shared';
import type { PurchaseRequestEventRow, PurchaseRequestRow } from '../db/schema.js';

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoStringOrNull(value: Date | string | null): string | null {
  return value === null ? null : toIsoString(value);
}

/** `changes` es json: mysql2 puede devolver el objeto ya parseado o un string. */
function normalizeChanges(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);

      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Un json corrupto no debe romper la respuesta; se devuelve vacío.
    }
  }

  return {};
}

/**
 * Proyección pública de una solicitud. Omite a propósito `requesterId` (y
 * cualquier columna interna como `overdueNotifiedAt`).
 */
export function toPurchaseRequestDto(row: PurchaseRequestRow, unitLabel: string): PurchaseRequest {
  return {
    id: row.id,
    requesterEmail: row.requesterEmail,
    itemName: row.itemName,
    purchaseUrl: row.purchaseUrl ?? null,
    purpose: row.purpose,
    project: row.project,
    estimatedTotal: row.estimatedTotal,
    currency: row.currency,
    quantity: row.quantity,
    unitId: row.unitId,
    unitLabel,
    urgency: row.urgency,
    status: row.status,
    estimatedDeliveryDate: row.estimatedDeliveryDate ?? null,
    receiptNumber: row.receiptNumber ?? null,
    purchaseOrderNumber: row.purchaseOrderNumber ?? null,
    comments: row.comments ?? null,
    version: row.version,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
    completedAt: toIsoStringOrNull(row.completedAt),
  };
}

/** Proyección pública de un evento: nunca incluye IP ni user-agent. */
export function toPurchaseRequestEventDto(row: PurchaseRequestEventRow): PurchaseRequestEvent {
  return {
    id: row.id,
    action: row.action,
    actorType: row.actorType,
    fromStatus: row.fromStatus ?? null,
    toStatus: row.toStatus ?? null,
    changes: normalizeChanges(row.changes),
    createdAt: toIsoString(row.createdAt),
  };
}
