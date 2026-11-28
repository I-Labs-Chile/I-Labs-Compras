import { UpdatePurchaseRequestSchema } from '@ilabs/compras-shared';
import { describe, expect, it } from 'vitest';

function parse(value: unknown): ReturnType<typeof UpdatePurchaseRequestSchema.safeParse> {
  return UpdatePurchaseRequestSchema.safeParse(value);
}

describe('UpdatePurchaseRequestSchema', () => {
  it('acepta un cambio de estado', () => {
    expect(parse({ version: 1, status: 'en_revision' }).success).toBe(true);
  });

  it('rechaza un estado desconocido', () => {
    expect(parse({ version: 1, status: 'cancelado' }).success).toBe(false);
  });

  it('exige al menos un campo además de version', () => {
    expect(parse({ version: 1 }).success).toBe(false);
    expect(parse({ version: 1, status: undefined }).success).toBe(false);
  });

  it('cuenta los campos enviados como null como un cambio válido', () => {
    for (const field of [
      'estimatedDeliveryDate',
      'receiptNumber',
      'purchaseOrderNumber',
      'comments',
    ] as const) {
      expect(parse({ version: 1, [field]: null }).success, field).toBe(true);
    }
  });

  it('rechaza version inválida o ausente', () => {
    expect(parse({ status: 'solicitado' }).success).toBe(false);

    for (const version of [0, -1, 1.5, '1']) {
      expect(parse({ version, status: 'solicitado' }).success, String(version)).toBe(false);
    }
  });

  it('acepta los campos de trazabilidad y recorta espacios', () => {
    const result = parse({
      version: 1,
      receiptNumber: '  B-1  ',
      purchaseOrderNumber: '  OC-9 ',
      comments: '  hola  ',
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.receiptNumber).toBe('B-1');
      expect(result.data.purchaseOrderNumber).toBe('OC-9');
      expect(result.data.comments).toBe('hola');
    }
  });

  it('convierte strings vacíos o solo espacios en null', () => {
    const result = parse({
      version: 1,
      estimatedDeliveryDate: '   ',
      receiptNumber: '',
      purchaseOrderNumber: ' ',
      comments: '\t',
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.estimatedDeliveryDate).toBeNull();
      expect(result.data.receiptNumber).toBeNull();
      expect(result.data.purchaseOrderNumber).toBeNull();
      expect(result.data.comments).toBeNull();
    }
  });

  it('acepta una fecha ISO válida y null', () => {
    expect(parse({ version: 1, estimatedDeliveryDate: '2026-01-10' }).success).toBe(true);
    expect(parse({ version: 1, estimatedDeliveryDate: null }).success).toBe(true);
  });

  it('rechaza fechas inválidas', () => {
    for (const estimatedDeliveryDate of [
      '2026-02-30',
      '2026-13-01',
      '2026-1-1',
      'not-a-date',
      20260110,
    ]) {
      expect(
        parse({ version: 1, estimatedDeliveryDate }).success,
        String(estimatedDeliveryDate),
      ).toBe(false);
    }
  });

  it('respeta los largos máximos de trazabilidad', () => {
    expect(parse({ version: 1, receiptNumber: 'a'.repeat(64) }).success).toBe(true);
    expect(parse({ version: 1, receiptNumber: 'a'.repeat(65) }).success).toBe(false);
    expect(parse({ version: 1, purchaseOrderNumber: 'a'.repeat(64) }).success).toBe(true);
    expect(parse({ version: 1, purchaseOrderNumber: 'a'.repeat(65) }).success).toBe(false);
    expect(parse({ version: 1, comments: 'a'.repeat(2000) }).success).toBe(true);
    expect(parse({ version: 1, comments: 'a'.repeat(2001) }).success).toBe(false);
  });

  it('mide el largo después de recortar espacios', () => {
    expect(parse({ version: 1, receiptNumber: `  ${'a'.repeat(64)}  ` }).success).toBe(true);
  });

  it('rechaza campos desconocidos (strict)', () => {
    expect(parse({ version: 1, status: 'solicitado', requesterId: 'otro' }).success).toBe(false);
    expect(parse({ version: 1, status: 'solicitado', id: 'x' }).success).toBe(false);
    expect(parse({ version: 1, status: 'solicitado', updatedAt: '2026-01-01' }).success).toBe(
      false,
    );
  });
});
