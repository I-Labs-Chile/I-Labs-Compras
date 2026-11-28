import { describe, expect, it } from 'vitest';
import { daysOverdue, isOverdueDate, todayInTimeZone } from './overdue.js';

describe('todayInTimeZone', () => {
  it('usa el día local de Santiago durante horario de verano (UTC-3)', () => {
    // 02:30Z sigue siendo el día anterior en Santiago; a las 03:00Z cambia.
    expect(todayInTimeZone(new Date('2026-01-16T02:30:00.000Z'))).toBe('2026-01-15');
    expect(todayInTimeZone(new Date('2026-01-16T03:30:00.000Z'))).toBe('2026-01-16');
  });

  it('usa el día local de Santiago fuera de horario de verano (UTC-4)', () => {
    expect(todayInTimeZone(new Date('2026-06-16T03:30:00.000Z'))).toBe('2026-06-15');
    expect(todayInTimeZone(new Date('2026-06-16T04:30:00.000Z'))).toBe('2026-06-16');
  });

  it('respeta una zona horaria explícita', () => {
    expect(todayInTimeZone(new Date('2026-01-16T02:30:00.000Z'), 'UTC')).toBe('2026-01-16');
  });

  it('lanza con una fecha inválida', () => {
    expect(() => todayInTimeZone(new Date('invalid'))).toThrow();
  });
});

describe('daysOverdue', () => {
  it('devuelve 0 cuando la fecha estimada es hoy', () => {
    expect(daysOverdue('2026-11-28', '2026-11-28')).toBe(0);
  });

  it('devuelve la diferencia real cuando ya pasó', () => {
    expect(daysOverdue('2026-11-28', '2026-11-27')).toBe(1);
    expect(daysOverdue('2026-11-28', '2026-11-21')).toBe(7);
  });

  it('devuelve negativo cuando la fecha es futura', () => {
    expect(daysOverdue('2026-11-28', '2026-12-01')).toBe(-3);
  });

  it('cruza correctamente el cambio de año', () => {
    expect(daysOverdue('2026-01-01', '2025-12-31')).toBe(1);
  });

  it('lanza con formato inválido o un día inexistente', () => {
    expect(() => daysOverdue('2026/11/28', '2026-11-27')).toThrow();
    expect(() => daysOverdue('2026-11-28', '2026-02-30')).toThrow();
    expect(() => daysOverdue('2026-13-01', '2026-11-27')).toThrow();
  });
});

describe('isOverdueDate', () => {
  it('nunca marca una solicitud completada, aunque la fecha haya pasado', () => {
    expect(isOverdueDate('2026-11-27', '2026-11-28', 'completado')).toBe(false);
  });

  it('no marca una solicitud sin fecha estimada', () => {
    expect(isOverdueDate(null, '2026-11-28', 'solicitado')).toBe(false);
  });

  it('no marca una solicitud que vence hoy', () => {
    expect(isOverdueDate('2026-11-28', '2026-11-28', 'solicitado')).toBe(false);
  });

  it('marca una solicitud vencida ayer', () => {
    expect(isOverdueDate('2026-11-27', '2026-11-28', 'solicitado')).toBe(true);
    expect(isOverdueDate('2026-11-27', '2026-11-28', 'en_revision')).toBe(true);
    expect(isOverdueDate('2026-11-27', '2026-11-28', 'en_transito')).toBe(true);
  });

  it('no marca una fecha futura', () => {
    expect(isOverdueDate('2026-11-29', '2026-11-28', 'solicitado')).toBe(false);
  });

  it('lanza con fechas inválidas', () => {
    expect(() => isOverdueDate('2026-11-27', '2026-11-28', 'completado')).not.toThrow();
    expect(() => isOverdueDate('2026-13-01', '2026-11-28', 'solicitado')).toThrow();
    expect(() => isOverdueDate('2026-11-27', 'inválida', 'solicitado')).toThrow();
  });
});
