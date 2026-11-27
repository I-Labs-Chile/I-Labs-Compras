import { describe, expect, it } from 'vitest';
import { isEmailAllowed, normalizeEmail } from './email.js';

describe('normalizeEmail', () => {
  it('normaliza a minúsculas y recorta espacios', () => {
    expect(normalizeEmail('  User@I-Labs.CL ')).toBe('user@i-labs.cl');
  });

  it('rechaza emails de más de 254 caracteres', () => {
    const email = `${'a'.repeat(245)}@i-labs.cl`;

    expect(email.length).toBe(255);
    expect(normalizeEmail(email)).toBeNull();
  });

  it('acepta emails de hasta 254 caracteres', () => {
    const email = `${'a'.repeat(244)}@i-labs.cl`;

    expect(email.length).toBe(254);
    expect(normalizeEmail(email)).toBe(email);
  });
});

describe('isEmailAllowed', () => {
  it('rechaza un dominio externo aunque esté listado', () => {
    expect(isEmailAllowed('externo@gmail.com', ['externo@gmail.com'])).toBe(false);
  });

  it('con lista vacía permite cualquier correo del dominio corporativo', () => {
    expect(isEmailAllowed('persona@i-labs.cl', [])).toBe(true);
  });

  it('rechaza un correo del dominio que no está en la allowlist', () => {
    expect(isEmailAllowed('persona@i-labs.cl', ['otra@i-labs.cl'])).toBe(false);
  });

  it('permite un correo del dominio listado explícitamente', () => {
    expect(isEmailAllowed('persona@i-labs.cl', ['persona@i-labs.cl'])).toBe(true);
  });
});
