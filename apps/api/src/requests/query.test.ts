import { describe, expect, it } from 'vitest';
import {
  CURSOR_MAX_LENGTH,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  encodeCursor,
  isValidDateRange,
  parseCursor,
  parseIsoDate,
  parseLimit,
  parseProject,
  parseStatus,
  parseUrgency,
} from './query.js';

describe('parseLimit', () => {
  it('usa el default cuando no viene', () => {
    expect(parseLimit(undefined)).toBe(DEFAULT_PAGE_SIZE);
    expect(parseLimit(undefined, 7)).toBe(7);
  });

  it('usa el default con string vacío o solo espacios', () => {
    expect(parseLimit('')).toBe(DEFAULT_PAGE_SIZE);
    expect(parseLimit('   ')).toBe(DEFAULT_PAGE_SIZE);
    expect(parseLimit(' \t\n ')).toBe(DEFAULT_PAGE_SIZE);
    expect(parseLimit('', 7)).toBe(7);
  });

  it('acepta enteros dentro de 1..max', () => {
    expect(parseLimit('1')).toBe(1);
    expect(parseLimit('20')).toBe(20);
    expect(parseLimit(String(MAX_PAGE_SIZE))).toBe(MAX_PAGE_SIZE);
    expect(parseLimit('10', 20, 10)).toBe(10);
  });

  it('rechaza fuera de rango y valores no enteros', () => {
    for (const raw of ['0', String(MAX_PAGE_SIZE + 1), '1.5', 'abc', '-1', ' 5 ']) {
      expect(parseLimit(raw), raw).toBeNull();
    }
  });

  it('respeta un max personalizado', () => {
    expect(parseLimit('11', DEFAULT_PAGE_SIZE, 10)).toBeNull();
    expect(parseLimit('10', DEFAULT_PAGE_SIZE, 10)).toBe(10);
  });
});

describe('parseCursor', () => {
  it('devuelve null cuando no viene', () => {
    expect(parseCursor(undefined)).toBeNull();
  });

  it('decodifica un cursor válido', () => {
    const createdAt = new Date('2026-01-02T03:04:05.000Z');
    const raw = encodeCursor(createdAt, 'req-1');
    const result = parseCursor(raw);

    expect(result).not.toBeNull();
    expect(result).not.toBe('invalid');

    if (result !== null && result !== 'invalid') {
      expect(result.id).toBe('req-1');
      expect(result.createdAt.toISOString()).toBe(createdAt.toISOString());
    }
  });

  it('rechaza cursores vacíos o demasiado largos', () => {
    expect(parseCursor('')).toBe('invalid');
    expect(parseCursor('a'.repeat(CURSOR_MAX_LENGTH + 1))).toBe('invalid');
  });

  it('rechaza JSON inválido o con forma incorrecta', () => {
    for (const payload of [
      'no-es-json',
      'null',
      '[]',
      JSON.stringify({ createdAt: '2026-01-01T00:00:00.000Z' }),
      JSON.stringify({ createdAt: 'x', id: 'req-1' }),
      JSON.stringify({ createdAt: '2026-01-01T00:00:00.000Z', id: '' }),
      JSON.stringify({ createdAt: '2026-01-01T00:00:00.000Z', id: 'a'.repeat(37) }),
    ]) {
      const raw = Buffer.from(payload, 'utf8').toString('base64url');

      expect(parseCursor(raw), payload).toBe('invalid');
    }
  });
});

describe('parseIsoDate', () => {
  it('devuelve null cuando no viene', () => {
    expect(parseIsoDate(undefined)).toBeNull();
  });

  it('devuelve null con string vacío o solo espacios', () => {
    expect(parseIsoDate('')).toBeNull();
    expect(parseIsoDate('   ')).toBeNull();
    expect(parseIsoDate(' \t\n ')).toBeNull();
  });

  it('acepta fechas reales en YYYY-MM-DD', () => {
    expect(parseIsoDate('2026-01-31')).toBe('2026-01-31');
    expect(parseIsoDate('2024-02-29')).toBe('2024-02-29');
  });

  it('rechaza días y meses inexistentes', () => {
    for (const raw of ['2026-02-30', '2026-13-01', '2026-00-10', '2025-02-29']) {
      expect(parseIsoDate(raw), raw).toBe('invalid');
    }
  });

  it('rechaza formatos distintos', () => {
    for (const raw of ['2026-1-01', '01-01-2026', '2026/01/01', '2026-01-01T00:00:00Z']) {
      expect(parseIsoDate(raw), raw).toBe('invalid');
    }
  });
});

describe('parseUrgency', () => {
  it('devuelve null cuando no viene', () => {
    expect(parseUrgency(undefined)).toBeNull();
  });

  it('devuelve null con string vacío o solo espacios', () => {
    expect(parseUrgency('')).toBeNull();
    expect(parseUrgency('   ')).toBeNull();
    expect(parseUrgency(' \t\n ')).toBeNull();
  });

  it('acepta enteros 1..5', () => {
    expect(parseUrgency('1')).toBe(1);
    expect(parseUrgency('5')).toBe(5);
  });

  it('rechaza fuera de rango y no enteros', () => {
    for (const raw of ['0', '6', '1.5', 'abc']) {
      expect(parseUrgency(raw), raw).toBe('invalid');
    }
  });
});

describe('parseProject', () => {
  it('devuelve null cuando no viene', () => {
    expect(parseProject(undefined)).toBeNull();
  });

  it('recorta espacios y acepta hasta 120 caracteres', () => {
    expect(parseProject('  Operaciones  ')).toBe('Operaciones');
    expect(parseProject('a'.repeat(120))).toBe('a'.repeat(120));
  });

  it('devuelve null con string vacío o solo espacios', () => {
    expect(parseProject('')).toBeNull();
    expect(parseProject('   ')).toBeNull();
    expect(parseProject(' \t\n ')).toBeNull();
  });

  it('rechaza más de 120 caracteres', () => {
    expect(parseProject('a'.repeat(121))).toBe('invalid');
  });
});

describe('parseStatus', () => {
  it('devuelve null cuando no viene', () => {
    expect(parseStatus(undefined)).toBeNull();
  });

  it('devuelve null con string vacío o solo espacios', () => {
    expect(parseStatus('')).toBeNull();
    expect(parseStatus('   ')).toBeNull();
    expect(parseStatus(' \t\n ')).toBeNull();
  });

  it('acepta estados del dominio', () => {
    expect(parseStatus('solicitado')).toBe('solicitado');
    expect(parseStatus('completado')).toBe('completado');
  });

  it('rechaza estados desconocidos', () => {
    for (const raw of ['cerrado', 'SOLICITADO']) {
      expect(parseStatus(raw), raw).toBe('invalid');
    }
  });
});

describe('isValidDateRange', () => {
  it('es válido si falta un extremo', () => {
    expect(isValidDateRange(null, null)).toBe(true);
    expect(isValidDateRange('2026-01-01', null)).toBe(true);
    expect(isValidDateRange(null, '2026-01-01')).toBe(true);
  });

  it('acepta from <= to y rechaza from > to', () => {
    expect(isValidDateRange('2026-01-01', '2026-01-01')).toBe(true);
    expect(isValidDateRange('2026-01-01', '2026-02-01')).toBe(true);
    expect(isValidDateRange('2026-02-01', '2026-01-01')).toBe(false);
  });
});
