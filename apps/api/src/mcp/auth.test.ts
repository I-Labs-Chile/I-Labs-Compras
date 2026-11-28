import { describe, expect, it } from 'vitest';
import {
  extractBearerToken,
  generateMcpToken,
  hasMcpScope,
  hashMcpToken,
  isValidMcpTokenFormat,
  splitMcpScopes,
  verifyMcpToken,
} from './auth.js';

const TOKEN_PATTERN = /^cmp_[A-Za-z0-9_-]{43}$/;

describe('generateMcpToken', () => {
  it('genera un token con prefijo y 43 caracteres base64url', () => {
    const token = generateMcpToken();

    expect(TOKEN_PATTERN.test(token)).toBe(true);
    expect(isValidMcpTokenFormat(token)).toBe(true);
  });

  it('genera tokens distintos', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generateMcpToken()));

    expect(tokens.size).toBe(100);
  });
});

describe('hashMcpToken', () => {
  it('devuelve un SHA-256 hex determinista de 64 caracteres', () => {
    const token = generateMcpToken();
    const hash = hashMcpToken(token);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashMcpToken(token)).toBe(hash);
    expect(hash).not.toContain(token);
  });

  it('cambia si cambia el token', () => {
    expect(hashMcpToken(generateMcpToken())).not.toBe(hashMcpToken(generateMcpToken()));
  });
});

describe('extractBearerToken', () => {
  const token = generateMcpToken();

  it('acepta Bearer con el token válido en cualquier capitalización', () => {
    expect(extractBearerToken(`Bearer ${token}`)).toBe(token);
    expect(extractBearerToken(`bearer ${token}`)).toBe(token);
    expect(extractBearerToken(`BEARER ${token}`)).toBe(token);
  });

  it('rechaza header ausente, esquema incorrecto o token con formato inválido', () => {
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken('')).toBeNull();
    expect(extractBearerToken(`Basic ${token}`)).toBeNull();
    expect(extractBearerToken('Bearer')).toBeNull();
    expect(extractBearerToken('Bearer ')).toBeNull();
    expect(extractBearerToken('Bearer cmp_corto')).toBeNull();
    expect(extractBearerToken(`Bearer ${token} extra`)).toBeNull();
    expect(extractBearerToken(`Bearer ${token} ${token}`)).toBeNull();
  });
});

describe('splitMcpScopes', () => {
  it('separa, recorta y filtra la allowlist', () => {
    expect(splitMcpScopes('compras:read')).toEqual(['compras:read']);
    expect(splitMcpScopes('compras:read, compras:write')).toEqual([
      'compras:read',
      'compras:write',
    ]);
    expect(splitMcpScopes('compras:read,admin:all')).toEqual(['compras:read']);
    expect(splitMcpScopes('  ,  ')).toEqual([]);
  });

  it('elimina duplicados', () => {
    expect(splitMcpScopes('compras:read,compras:read')).toEqual(['compras:read']);
  });
});

describe('hasMcpScope', () => {
  it('evalúa scopes sobre un AuthInfo del SDK', () => {
    const auth = {
      token: generateMcpToken(),
      clientId: 'token-id',
      scopes: ['compras:read'],
    };

    expect(hasMcpScope(auth, 'compras:read')).toBe(true);
    expect(hasMcpScope(auth, 'compras:write')).toBe(false);
    expect(hasMcpScope(undefined, 'compras:read')).toBe(false);
  });
});

describe('verifyMcpToken', () => {
  it('rechaza tokens con formato inválido sin tocar la base', async () => {
    await expect(verifyMcpToken('no-es-un-token')).resolves.toBeNull();
    await expect(verifyMcpToken('cmp_')).resolves.toBeNull();
  });
});
