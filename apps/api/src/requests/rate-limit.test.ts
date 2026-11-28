import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  consumeAdminReadRateLimit,
  consumeCreateRequestRateLimit,
  resetAdminReadRateLimit,
  resetCreateRequestRateLimit,
} from './rate-limit.js';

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

describe('rate limit de lectura admin', () => {
  beforeEach(() => {
    resetAdminReadRateLimit();
  });

  afterEach(() => {
    resetAdminReadRateLimit();
  });

  it('permite 120 lecturas de board en la ventana y bloquea la 121', () => {
    for (let index = 0; index < 120; index += 1) {
      const decision = consumeAdminReadRateLimit('admin-1', 'board');

      expect(decision.allowed, `intento ${index + 1}`).toBe(true);
      expect(decision.retryAfterSeconds).toBe(0);
    }

    const blocked = consumeAdminReadRateLimit('admin-1', 'board');

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('permite 5 exportaciones CSV y bloquea la 6', () => {
    for (let index = 0; index < 5; index += 1) {
      expect(consumeAdminReadRateLimit('admin-1', 'csv').allowed, `intento ${index + 1}`).toBe(
        true,
      );
    }

    const blocked = consumeAdminReadRateLimit('admin-1', 'csv');

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('permite 60 escrituras y bloquea la 61', () => {
    for (let index = 0; index < 60; index += 1) {
      const decision = consumeAdminReadRateLimit('admin-1', 'write');

      expect(decision.allowed, `intento ${index + 1}`).toBe(true);
      expect(decision.retryAfterSeconds).toBe(0);
    }

    const blocked = consumeAdminReadRateLimit('admin-1', 'write');

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('las escrituras no comparten cupo con las lecturas', () => {
    for (let index = 0; index < 60; index += 1) {
      consumeAdminReadRateLimit('admin-1', 'write');
    }

    expect(consumeAdminReadRateLimit('admin-1', 'write').allowed).toBe(false);
    expect(consumeAdminReadRateLimit('admin-1', 'list').allowed).toBe(true);
    expect(consumeAdminReadRateLimit('admin-1', 'board').allowed).toBe(true);
  });

  it('los cupos son por usuario', () => {
    for (let index = 0; index < 120; index += 1) {
      consumeAdminReadRateLimit('admin-1', 'list');
    }

    expect(consumeAdminReadRateLimit('admin-1', 'list').allowed).toBe(false);
    expect(consumeAdminReadRateLimit('admin-2', 'list').allowed).toBe(true);
  });

  it('los cupos son por kind', () => {
    for (let index = 0; index < 120; index += 1) {
      consumeAdminReadRateLimit('admin-1', 'board');
    }

    expect(consumeAdminReadRateLimit('admin-1', 'board').allowed).toBe(false);
    expect(consumeAdminReadRateLimit('admin-1', 'closed').allowed).toBe(true);
    expect(consumeAdminReadRateLimit('admin-1', 'csv').allowed).toBe(true);
  });

  it('reset limpia el estado entre tests', () => {
    for (let index = 0; index < 120; index += 1) {
      consumeAdminReadRateLimit('admin-1', 'board');
    }

    expect(consumeAdminReadRateLimit('admin-1', 'board').allowed).toBe(false);

    resetAdminReadRateLimit();

    expect(consumeAdminReadRateLimit('admin-1', 'board').allowed).toBe(true);
  });
});
