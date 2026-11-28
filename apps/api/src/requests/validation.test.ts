import { CreatePurchaseRequestSchema } from '@ilabs/compras-shared';
import { describe, expect, it } from 'vitest';

const BASE = {
  itemName: 'Notebook',
  purpose: 'Reemplazo de equipo para diseño',
  project: 'Operaciones',
  estimatedTotal: 899_990,
  currency: 'CLP',
  quantity: 1,
  unitId: 'un',
  urgency: 3,
} as const;

function parse(
  overrides: Record<string, unknown> = {},
): ReturnType<typeof CreatePurchaseRequestSchema.safeParse> {
  return CreatePurchaseRequestSchema.safeParse({ ...BASE, ...overrides });
}

describe('CreatePurchaseRequestSchema', () => {
  it('acepta un caso válido sin URL', () => {
    const result = parse();

    expect(result.success).toBe(true);
  });

  it('acepta http/https y recorta espacios', () => {
    for (const purchaseUrl of [
      'http://example.com/producto',
      'https://example.com/producto?x=1',
      '  https://example.com/producto  ',
    ]) {
      const result = parse({ purchaseUrl });

      expect(result.success, purchaseUrl).toBe(true);

      if (result.success) {
        expect(result.data.purchaseUrl).toBe(purchaseUrl.trim());
      }
    }
  });

  it('rechaza esquemas distintos de http(s)', () => {
    for (const purchaseUrl of [
      'javascript:alert(1)',
      'ftp://example.com/file.zip',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
    ]) {
      expect(parse({ purchaseUrl }).success, purchaseUrl).toBe(false);
    }
  });

  it('rechaza URL con usuario o password embebidos', () => {
    for (const purchaseUrl of [
      'https://user:pass@example.com/x',
      'https://user@example.com/x',
      'http://:pass@example.com/x',
    ]) {
      expect(parse({ purchaseUrl }).success, purchaseUrl).toBe(false);
    }
  });

  it('normaliza purchaseUrl vacío a undefined', () => {
    for (const purchaseUrl of ['', '   ']) {
      const result = parse({ purchaseUrl });

      expect(result.success).toBe(true);

      if (result.success) {
        expect(result.data.purchaseUrl).toBeUndefined();
      }
    }
  });

  it('rechaza urgencia fuera de 1..5', () => {
    expect(parse({ urgency: 0 }).success).toBe(false);
    expect(parse({ urgency: 6 }).success).toBe(false);
  });

  it('acepta los límites de urgencia', () => {
    expect(parse({ urgency: 1 }).success).toBe(true);
    expect(parse({ urgency: 5 }).success).toBe(true);
  });

  it('rechaza cantidad cero o negativa', () => {
    expect(parse({ quantity: 0 }).success).toBe(false);
    expect(parse({ quantity: -1 }).success).toBe(false);
    expect(parse({ quantity: 0.001 }).success).toBe(true);
  });

  it('rechaza cantidades con más de 3 decimales', () => {
    for (const quantity of [0.0001, 0.0004, 0.0005, 1.2345]) {
      expect(parse({ quantity }).success, String(quantity)).toBe(false);
    }
  });

  it('acepta cantidades positivas con hasta 3 decimales', () => {
    for (const quantity of [0.001, 1.234]) {
      expect(parse({ quantity }).success, String(quantity)).toBe(true);
    }
  });

  it('rechaza montos estimados con más de 2 decimales', () => {
    for (const estimatedTotal of [0.001, 10.999]) {
      expect(parse({ estimatedTotal }).success, String(estimatedTotal)).toBe(false);
    }
  });

  it('acepta montos estimados con hasta 2 decimales', () => {
    for (const estimatedTotal of [0, 0.01]) {
      expect(parse({ estimatedTotal }).success, String(estimatedTotal)).toBe(true);
    }
  });

  it('rechaza campos desconocidos (strict)', () => {
    expect(parse({ status: 'solicitado' }).success).toBe(false);
    expect(parse({ requesterId: 'otro' }).success).toBe(false);
    expect(parse({ version: 1 }).success).toBe(false);
  });
});
