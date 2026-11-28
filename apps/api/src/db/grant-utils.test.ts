import { describe, expect, it } from 'vitest';
import {
  affectsDatabase,
  affectsTable,
  isRuntimeDdlAllowed,
  normalizeGrantTarget,
  resolveExpectedDatabase,
} from './grant-utils.js';

describe('normalizeGrantTarget', () => {
  it('quita backticks y backslashes y pasa a minúsculas', () => {
    expect(normalizeGrantTarget('`MiBase\\_App`.*')).toBe('mibase_app.*');
  });
});

describe('affectsDatabase', () => {
  it('detecta un prefijo de Hostinger con guiones bajos escapados', () => {
    expect(affectsDatabase('`u602107752\\_app\\_compras`.*', 'u602107752_app_compras')).toBe(true);
  });

  it('detecta el grant global *.*', () => {
    expect(affectsDatabase('*.*', 'compras')).toBe(true);
  });

  it('ignora otra base', () => {
    expect(affectsDatabase('otra.*', 'compras')).toBe(false);
    expect(affectsDatabase('compras_otra.*', 'compras')).toBe(false);
  });

  it('acepta el nombre de la base sin comodín de tabla', () => {
    expect(affectsDatabase('`compras`', 'compras')).toBe(true);
  });
});

describe('affectsTable', () => {
  it('detecta la tabla puntual con backticks', () => {
    expect(
      affectsTable('`compras`.`purchase_request_events`', 'compras', 'purchase_request_events'),
    ).toBe(true);
  });

  it('detecta el comodín de todas las tablas de la base', () => {
    expect(affectsTable('`compras`.*', 'compras', 'purchase_request_events')).toBe(true);
  });

  it('detecta el grant global *.*', () => {
    expect(affectsTable('*.*', 'compras', 'purchase_request_events')).toBe(true);
  });

  it('ignora otra tabla u otra base', () => {
    expect(
      affectsTable('`compras`.`purchase_requests`', 'compras', 'purchase_request_events'),
    ).toBe(false);
    expect(
      affectsTable('`otra`.`purchase_request_events`', 'compras', 'purchase_request_events'),
    ).toBe(false);
  });
});

describe('isRuntimeDdlAllowed', () => {
  it('solo habilita la excepción con el valor exacto "1"', () => {
    expect(isRuntimeDdlAllowed('1')).toBe(true);
  });

  it('mantiene el gate fail-closed con "0", otros valores o undefined', () => {
    for (const value of ['0', 'true', 'yes', '', ' 1 ', undefined]) {
      expect(isRuntimeDdlAllowed(value), String(value)).toBe(false);
    }
  });
});

describe('resolveExpectedDatabase', () => {
  it('usa compras por default', () => {
    expect(resolveExpectedDatabase(undefined)).toBe('compras');
  });

  it('normaliza el override', () => {
    expect(resolveExpectedDatabase('  MiBase_01  ')).toBe('mibase_01');
  });

  it('rechaza nombres inválidos', () => {
    for (const invalid of ['', '   ', 'con-guion', 'con.punto', 'con espacio', 'a'.repeat(65)]) {
      expect(() => resolveExpectedDatabase(invalid), invalid).toThrow(/EXPECTED_DATABASE inválida/);
    }
  });
});
