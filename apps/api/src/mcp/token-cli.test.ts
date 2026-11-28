import { describe, expect, it } from 'vitest';
import {
  buildScopes,
  parseCreatedBy,
  parseDays,
  parseName,
  parseUuid,
  UsageError,
} from './token-utils.js';

describe('buildScopes', () => {
  it('acepta scopes individuales y los devuelve canónicos', () => {
    expect(buildScopes('compras:read')).toBe('compras:read');
    expect(buildScopes('compras:write')).toBe('compras:write');
  });

  it('normaliza read+write en el orden del CHECK de la tabla', () => {
    expect(buildScopes('compras:write,compras:read')).toBe('compras:read,compras:write');
    expect(buildScopes(' compras:read , compras:write ')).toBe('compras:read,compras:write');
    expect(buildScopes('compras:read,compras:read')).toBe('compras:read');
  });

  it('rechaza scopes fuera de la allowlist', () => {
    expect(() => buildScopes('compras:admin')).toThrow(UsageError);
    expect(() => buildScopes('compras:read,compras:admin')).toThrow(UsageError);
  });

  it('rechaza un valor vacío o solo comas/espacios', () => {
    expect(() => buildScopes('')).toThrow(UsageError);
    expect(() => buildScopes(' , , ')).toThrow(UsageError);
  });
});

describe('parseDays', () => {
  it('acepta los límites y el default', () => {
    expect(parseDays('1')).toBe(1);
    expect(parseDays('90')).toBe(90);
    expect(parseDays(undefined)).toBe(90);
  });

  it('rechaza valores fuera de rango o no numéricos', () => {
    expect(() => parseDays('0')).toThrow(UsageError);
    expect(() => parseDays('91')).toThrow(UsageError);
    expect(() => parseDays('abc')).toThrow(UsageError);
    expect(() => parseDays('1.5')).toThrow(UsageError);
    expect(() => parseDays('-1')).toThrow(UsageError);
  });
});

describe('parseName', () => {
  it('acepta nombres de 1 y 120 caracteres y recorta espacios', () => {
    expect(parseName('a')).toBe('a');
    expect(parseName('a'.repeat(120))).toBe('a'.repeat(120));
    expect(parseName('  Agente  ')).toBe('Agente');
  });

  it('rechaza vacío, solo espacios y más de 120 caracteres', () => {
    expect(() => parseName('')).toThrow(UsageError);
    expect(() => parseName('   ')).toThrow(UsageError);
    expect(() => parseName('a'.repeat(121))).toThrow(UsageError);
  });
});

describe('parseCreatedBy', () => {
  it('acepta un email válido y recorta espacios', () => {
    expect(parseCreatedBy('admin@i-labs.cl')).toBe('admin@i-labs.cl');
    expect(parseCreatedBy('  admin@i-labs.cl  ')).toBe('admin@i-labs.cl');
  });

  it('acepta exactamente 255 caracteres y rechaza 256', () => {
    const atMax = `${'a'.repeat(250)}@x.cl`;

    expect(atMax).toHaveLength(255);
    expect(parseCreatedBy(atMax)).toBe(atMax);
    expect(() => parseCreatedBy(`${'a'.repeat(251)}@x.cl`)).toThrow(UsageError);
  });

  it('rechaza vacío, undefined y formatos inválidos', () => {
    expect(() => parseCreatedBy(undefined)).toThrow(UsageError);
    expect(() => parseCreatedBy('')).toThrow(UsageError);
    expect(() => parseCreatedBy('no-es-email')).toThrow(UsageError);
    expect(() => parseCreatedBy('a@b')).toThrow(UsageError);
  });
});

describe('parseUuid', () => {
  it('acepta un UUID válido independientemente del casing', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';

    expect(parseUuid(uuid)).toBe(uuid);
    expect(parseUuid(uuid.toUpperCase())).toBe(uuid.toUpperCase());
  });

  it('rechaza formatos inválidos', () => {
    expect(() => parseUuid('no-es-uuid')).toThrow(UsageError);
    expect(() => parseUuid('')).toThrow(UsageError);
    expect(() => parseUuid('123e4567e89b12d3a456426614174000')).toThrow(UsageError);
  });
});
