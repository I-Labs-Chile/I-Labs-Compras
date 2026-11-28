import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  consumeMcpIpRateLimit,
  consumeMcpRequestRateLimit,
  consumeMcpWriteRateLimit,
  resetMcpRateLimit,
} from './rate-limit.js';

describe('rate limit de requests MCP', () => {
  beforeEach(() => {
    resetMcpRateLimit();
  });

  afterEach(() => {
    resetMcpRateLimit();
  });

  it('permite 120 requests y bloquea la 121 con Retry-After', () => {
    for (let index = 0; index < 120; index += 1) {
      const decision = consumeMcpRequestRateLimit('token-1');

      expect(decision.allowed, `intento ${index + 1}`).toBe(true);
      expect(decision.retryAfterSeconds).toBe(0);
    }

    const blocked = consumeMcpRequestRateLimit('token-1');

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('el cupo es por token', () => {
    for (let index = 0; index < 120; index += 1) {
      consumeMcpRequestRateLimit('token-1');
    }

    expect(consumeMcpRequestRateLimit('token-1').allowed).toBe(false);
    expect(consumeMcpRequestRateLimit('token-2').allowed).toBe(true);
  });
});

describe('rate limit de escrituras MCP', () => {
  beforeEach(() => {
    resetMcpRateLimit();
  });

  afterEach(() => {
    resetMcpRateLimit();
  });

  it('permite 30 escrituras y bloquea la 31', () => {
    for (let index = 0; index < 30; index += 1) {
      const decision = consumeMcpWriteRateLimit('token-1');

      expect(decision.allowed, `intento ${index + 1}`).toBe(true);
      expect(decision.retryAfterSeconds).toBe(0);
    }

    const blocked = consumeMcpWriteRateLimit('token-1');

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('el cupo de escritura es independiente del de requests', () => {
    for (let index = 0; index < 120; index += 1) {
      consumeMcpRequestRateLimit('token-1');
    }

    expect(consumeMcpRequestRateLimit('token-1').allowed).toBe(false);
    expect(consumeMcpWriteRateLimit('token-1').allowed).toBe(true);
  });

  it('el cupo de escritura es por token', () => {
    for (let index = 0; index < 30; index += 1) {
      consumeMcpWriteRateLimit('token-1');
    }

    expect(consumeMcpWriteRateLimit('token-1').allowed).toBe(false);
    expect(consumeMcpWriteRateLimit('token-2').allowed).toBe(true);
  });
});

describe('resetMcpRateLimit', () => {
  it('limpia request, write e IP', () => {
    for (let index = 0; index < 120; index += 1) {
      consumeMcpRequestRateLimit('token-1');
    }

    for (let index = 0; index < 30; index += 1) {
      consumeMcpWriteRateLimit('token-1');
    }

    for (let index = 0; index < 300; index += 1) {
      consumeMcpIpRateLimit('203.0.113.7');
    }

    expect(consumeMcpRequestRateLimit('token-1').allowed).toBe(false);
    expect(consumeMcpWriteRateLimit('token-1').allowed).toBe(false);
    expect(consumeMcpIpRateLimit('203.0.113.7').allowed).toBe(false);

    resetMcpRateLimit();

    expect(consumeMcpRequestRateLimit('token-1').allowed).toBe(true);
    expect(consumeMcpWriteRateLimit('token-1').allowed).toBe(true);
    expect(consumeMcpIpRateLimit('203.0.113.7').allowed).toBe(true);
  });
});

describe('rate limit por IP de MCP', () => {
  beforeEach(() => {
    resetMcpRateLimit();
  });

  afterEach(() => {
    resetMcpRateLimit();
  });

  it('permite 300 requests y bloquea la 301 con Retry-After', () => {
    for (let index = 0; index < 300; index += 1) {
      const decision = consumeMcpIpRateLimit('203.0.113.7');

      expect(decision.allowed, `intento ${index + 1}`).toBe(true);
      expect(decision.retryAfterSeconds).toBe(0);
    }

    const blocked = consumeMcpIpRateLimit('203.0.113.7');

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('el cupo es por IP', () => {
    for (let index = 0; index < 300; index += 1) {
      consumeMcpIpRateLimit('203.0.113.7');
    }

    expect(consumeMcpIpRateLimit('203.0.113.7').allowed).toBe(false);
    expect(consumeMcpIpRateLimit('203.0.113.8').allowed).toBe(true);
  });

  it('el bucket de IP es independiente del de token', () => {
    for (let index = 0; index < 300; index += 1) {
      consumeMcpIpRateLimit('203.0.113.7');
    }

    expect(consumeMcpIpRateLimit('203.0.113.7').allowed).toBe(false);
    expect(consumeMcpRequestRateLimit('token-1').allowed).toBe(true);

    for (let index = 0; index < 120; index += 1) {
      consumeMcpRequestRateLimit('token-2');
    }

    expect(consumeMcpRequestRateLimit('token-2').allowed).toBe(false);
    expect(consumeMcpIpRateLimit('203.0.113.9').allowed).toBe(true);
  });
});
