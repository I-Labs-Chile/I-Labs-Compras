import { HealthResponseSchema } from '@ilabs/compras-shared';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { normalizeRequestPath, registerWebApp } from './static.js';

describe('GET /api/health', () => {
  it('responde el contrato compartido', async () => {
    const app = createApp();
    const response = await app.request('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');

    const body: unknown = await response.json();
    const parsed = HealthResponseSchema.parse(body);

    expect(parsed.service).toBe('compras');
    expect(parsed.status).toBe('ok');
    expect(Number.isNaN(Date.parse(parsed.timestamp))).toBe(false);
  });

  it('incluye cabeceras de seguridad', async () => {
    const app = createApp();
    const response = await app.request('/api/health');

    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
  });

  it('incluye CSP estricta y Permissions-Policy restrictiva', async () => {
    const app = createApp();
    const response = await app.request('/api/health');

    const csp = response.headers.get('content-security-policy') ?? '';

    for (const directive of [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      'upgrade-insecure-requests',
    ]) {
      expect(csp).toContain(directive);
    }

    expect(csp).not.toContain('unsafe-inline');

    const permissionsPolicy = response.headers.get('permissions-policy') ?? '';

    for (const directive of [
      'camera=()',
      'microphone=()',
      'geolocation=()',
      'payment=()',
      'usb=()',
    ]) {
      expect(permissionsPolicy).toContain(directive);
    }

    expect(permissionsPolicy).not.toContain('*');
  });
});

describe('logger', () => {
  it('no registra query strings ni datos sensibles', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((message?: unknown) => {
      lines.push(String(message));
    });

    try {
      const app = createApp();
      await app.request('/api/health?token=secreto&email=x@i-labs.cl');
    } finally {
      spy.mockRestore();
    }

    const output = lines.join('\n');

    expect(output).toContain('GET /api/health');
    expect(output).not.toContain('secreto');
    expect(output).not.toContain('x@i-labs.cl');
    expect(output).not.toContain('token=');
  });
});

describe('rutas reservadas del servidor', () => {
  it('no captura /api/* desconocidas con la SPA', async () => {
    const app = createApp();
    registerWebApp(app);

    const response = await app.request('/api/desconocida');

    expect(response.status).toBe(404);
  });

  it('/mcp responde 401 sin token y no cae en la SPA', async () => {
    const app = createApp();
    registerWebApp(app);

    const response = await app.request('/mcp');

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer realm="compras"');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');

    const body = await response.text();

    expect(body).not.toContain('id="root"');
  });

  it('no captura variantes percent-encoded de /api', async () => {
    const app = createApp();
    registerWebApp(app);

    const response = await app.request('/%61pi/desconocida');

    expect(response.status).toBe(404);
  });
});

describe('normalizeRequestPath', () => {
  it('decodifica variantes percent-encoded de rutas reservadas', () => {
    expect(normalizeRequestPath('/%61pi/health')).toBe('/api/health');
    expect(normalizeRequestPath('/%6d%63%70')).toBe('/mcp');
  });

  it('rechaza traversal simple, percent-encoded y doblemente codificado', () => {
    expect(normalizeRequestPath('/../package.json')).toBeNull();
    expect(normalizeRequestPath('/%2e%2e/package.json')).toBeNull();
    expect(normalizeRequestPath('/%252e%252e/package.json')).toBeNull();
    expect(normalizeRequestPath('/..%5cpackage.json')).toBeNull();
  });
});
