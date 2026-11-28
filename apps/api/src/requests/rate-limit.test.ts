import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { consumeCreateRequestRateLimit, resetCreateRequestRateLimit } from './rate-limit.js';

describe('rate limit de creación de solicitudes', () => {
  beforeEach(() => {
    resetCreateRequestRateLimit();
  });

  afterEach(() => {
    resetCreateRequestRateLimit();
  });

  it('permite 30 creaciones en la ventana', () => {
    for (let index = 0; index < 30; index += 1) {
      const decision = consumeCreateRequestRateLimit('user-1');

      expect(decision.allowed, `intento ${index + 1}`).toBe(true);
      expect(decision.retryAfterSeconds).toBe(0);
    }
  });

  it('bloquea la creación 31 con Retry-After', () => {
    for (let index = 0; index < 30; index += 1) {
      consumeCreateRequestRateLimit('user-1');
    }

    const decision = consumeCreateRequestRateLimit('user-1');

    expect(decision.allowed).toBe(false);
    expect(decision.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('los cupos son por usuario', () => {
    for (let index = 0; index < 30; index += 1) {
      consumeCreateRequestRateLimit('user-1');
    }

    expect(consumeCreateRequestRateLimit('user-1').allowed).toBe(false);
    expect(consumeCreateRequestRateLimit('user-2').allowed).toBe(true);
  });

  it('reset limpia el estado entre tests', () => {
    for (let index = 0; index < 30; index += 1) {
      consumeCreateRequestRateLimit('user-1');
    }

    expect(consumeCreateRequestRateLimit('user-1').allowed).toBe(false);

    resetCreateRequestRateLimit();

    expect(consumeCreateRequestRateLimit('user-1').allowed).toBe(true);
  });
});
