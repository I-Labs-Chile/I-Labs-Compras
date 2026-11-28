import type { PurchaseRequestRow } from '../db/schema.js';
import { describe, expect, it } from 'vitest';
import { buildPurchaseRequestUpdatePlan } from './update-plan.js';

function makeRow(overrides: Partial<PurchaseRequestRow> = {}): PurchaseRequestRow {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    requesterId: 'user-1',
    requesterEmail: 'persona@i-labs.cl',
    itemName: 'Notebook',
    purchaseUrl: null,
    purpose: 'Reemplazo de equipo',
    project: 'Operaciones',
    estimatedTotal: '100.00',
    currency: 'CLP',
    quantity: '1.000',
    unitId: 'un',
    urgency: 3,
    status: 'solicitado',
    estimatedDeliveryDate: null,
    receiptNumber: null,
    purchaseOrderNumber: null,
    comments: null,
    overdueNotifiedAt: null,
    version: 1,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    completedAt: null,
    ...overrides,
  };
}

const NOW = new Date('2026-02-01T12:00:00.000Z');

describe('buildPurchaseRequestUpdatePlan', () => {
  it('cambia de solicitado a en_revision sin tocar completedAt', () => {
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({ status: 'solicitado' }),
      { version: 1, status: 'en_revision' },
      NOW,
    );

    expect(plan.changed).toBe(true);
    expect(plan.action).toBe('status_changed');
    expect(plan.fromStatus).toBe('solicitado');
    expect(plan.toStatus).toBe('en_revision');
    expect(plan.values.status).toBe('en_revision');
    expect(plan.values.completedAt).toBeNull();
    expect(plan.values.version).toBe(2);
    expect(plan.values.updatedAt).toBe(NOW);
    expect(plan.changes['status']).toEqual({ from: 'solicitado', to: 'en_revision' });
    expect(plan.changes).not.toHaveProperty('completedAt');
  });

  it('fija completedAt al pasar a completado', () => {
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({ status: 'en_transito', completedAt: null }),
      { version: 1, status: 'completado' },
      NOW,
    );

    expect(plan.changed).toBe(true);
    expect(plan.action).toBe('status_changed');
    expect(plan.values.completedAt).toBe(NOW);
    expect(plan.changes['completedAt']).toEqual({ from: null, to: NOW });
  });

  it('limpia completedAt al salir de completado', () => {
    const previous = new Date('2026-01-15T00:00:00.000Z');
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({ status: 'completado', completedAt: previous, version: 3 }),
      { version: 3, status: 'en_transito' },
      NOW,
    );

    expect(plan.values.completedAt).toBeNull();
    expect(plan.changes['completedAt']).toEqual({ from: previous, to: null });
    expect(plan.values.version).toBe(4);
  });

  it('conserva completedAt si ya estaba completado', () => {
    const previous = new Date('2026-01-15T00:00:00.000Z');
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({ status: 'completado', completedAt: previous }),
      { version: 2, comments: 'actualizado' },
      NOW,
    );

    expect(plan.values.status).toBe('completado');
    expect(plan.values.completedAt).toBe(previous);
    expect(plan.changes).not.toHaveProperty('completedAt');
  });

  it('resetea overdueNotifiedAt al cambiar la fecha estimada', () => {
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({
        status: 'en_transito',
        estimatedDeliveryDate: '2026-01-10',
        overdueNotifiedAt: new Date('2026-01-11T00:00:00.000Z'),
      }),
      { version: 1, estimatedDeliveryDate: '2026-01-20' },
      NOW,
    );

    expect(plan.values.estimatedDeliveryDate).toBe('2026-01-20');
    expect(plan.values.overdueNotifiedAt).toBeNull();
    expect(plan.changes['estimatedDeliveryDate']).toEqual({
      from: '2026-01-10',
      to: '2026-01-20',
    });
  });

  it('conserva overdueNotifiedAt si la fecha estimada no cambia', () => {
    const notified = new Date('2026-01-11T00:00:00.000Z');
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({
        estimatedDeliveryDate: '2026-01-10',
        overdueNotifiedAt: notified,
      }),
      { version: 1, comments: 'sin tocar fecha' },
      NOW,
    );

    expect(plan.values.overdueNotifiedAt).toBe(notified);
  });

  it('no toca completedAt ni overdueNotifiedAt al cambiar comentarios', () => {
    const completed = new Date('2026-01-15T00:00:00.000Z');
    const notified = new Date('2026-01-11T00:00:00.000Z');
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({
        status: 'completado',
        completedAt: completed,
        estimatedDeliveryDate: '2026-01-10',
        overdueNotifiedAt: notified,
      }),
      { version: 2, comments: 'nuevo comentario' },
      NOW,
    );

    expect(plan.changed).toBe(true);
    expect(plan.action).toBe('updated');
    expect(plan.values.completedAt).toBe(completed);
    expect(plan.values.overdueNotifiedAt).toBe(notified);
    expect(plan.changes['comments']).toEqual({ from: null, to: 'nuevo comentario' });
  });

  it('devuelve changed=false cuando no hay diferencias', () => {
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({ status: 'solicitado', comments: 'igual' }),
      { version: 1 },
      NOW,
    );

    expect(plan.changed).toBe(false);
    expect(plan.changes).toEqual({});
    expect(plan.action).toBe('updated');
    expect(plan.values.status).toBe('solicitado');
  });

  it('registra cambios múltiples y bumpea la versión', () => {
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({ status: 'solicitado', receiptNumber: null, comments: null, version: 7 }),
      {
        version: 7,
        status: 'en_revision',
        receiptNumber: 'B-1',
        comments: 'hola',
      },
      NOW,
    );

    expect(plan.changed).toBe(true);
    expect(plan.action).toBe('status_changed');
    expect(plan.values.version).toBe(8);
    expect(plan.changes['status']).toEqual({ from: 'solicitado', to: 'en_revision' });
    expect(plan.changes['receiptNumber']).toEqual({ from: null, to: 'B-1' });
    expect(plan.changes['comments']).toEqual({ from: null, to: 'hola' });
    expect(Object.keys(plan.changes).sort()).toEqual(['comments', 'receiptNumber', 'status']);
  });

  it('limpia campos de trazabilidad con null explícito', () => {
    const plan = buildPurchaseRequestUpdatePlan(
      makeRow({
        receiptNumber: 'B-1',
        purchaseOrderNumber: 'OC-1',
        comments: 'algo',
      }),
      {
        version: 1,
        receiptNumber: null,
        purchaseOrderNumber: null,
        comments: null,
      },
      NOW,
    );

    expect(plan.values.receiptNumber).toBeNull();
    expect(plan.values.purchaseOrderNumber).toBeNull();
    expect(plan.values.comments).toBeNull();
    expect(plan.changes['receiptNumber']).toEqual({ from: 'B-1', to: null });
    expect(plan.changes['purchaseOrderNumber']).toEqual({ from: 'OC-1', to: null });
    expect(plan.changes['comments']).toEqual({ from: 'algo', to: null });
  });
});
