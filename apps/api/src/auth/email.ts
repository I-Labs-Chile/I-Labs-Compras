/** Dominio corporativo habilitado para iniciar sesión. */
export const COMPANY_DOMAIN = 'i-labs.cl';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Normaliza a minúsculas y valida formato/longitud. Devuelve null si no es email. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const email = value.trim().toLowerCase();

  // Alineado a `user.email varchar(255)` (límite práctico de 254 caracteres).
  if (email.length === 0 || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return null;
  }

  return email;
}

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');

  return at > 0 ? email.slice(at + 1) : null;
}

export function localPart(email: string): string {
  const at = email.lastIndexOf('@');

  return at > 0 ? email.slice(0, at) : email;
}

/** Solo correos exactamente del dominio corporativo (no subdominios). */
export function isCompanyEmail(email: string): boolean {
  return emailDomain(email) === COMPANY_DOMAIN;
}

/**
 * Allowlist efectiva de login: solo correos del dominio corporativo y, si la
 * lista no está vacía, únicamente los explícitamente habilitados. La lista se
 * asume normalizada (minúsculas) por `parseEmailList` en `env.ts`.
 */
export function isEmailAllowed(email: string, allowedEmails: readonly string[]): boolean {
  return isCompanyEmail(email) && (allowedEmails.length === 0 || allowedEmails.includes(email));
}
