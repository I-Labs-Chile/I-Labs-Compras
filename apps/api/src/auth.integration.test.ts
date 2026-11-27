import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { getAuth } from './auth/index.js';
import { resetRequestOtpRateLimit } from './auth/rate-limit.js';
import { loadLocalEnv } from './config/load-env.js';
import { closeDb, getPool } from './db/client.js';

// Entorno determinista del test de auth: secreto dummy, admin local, sin
// allowlist restrictiva y Origin/proxies fijos (también en CI). `loadLocalEnv`
// no pisa variables ya definidas, así que estos valores ganan sobre `.env`.
process.env['BETTER_AUTH_SECRET'] = '0123456789abcdef0123456789abcdef';
process.env['ADMIN_EMAILS'] = 'admin@i-labs.cl';
process.env['ALLOWED_EMAILS'] = '';
process.env['BETTER_AUTH_URL'] = 'http://localhost:3000';
process.env['TRUSTED_ORIGINS'] = 'http://localhost:3000';
process.env['TRUSTED_PROXIES'] = '127.0.0.1,::1';

await loadLocalEnv();

const TRUSTED_ORIGIN = 'http://localhost:3000';
const databaseUrl = process.env['DATABASE_URL'];
const adminUrl = process.env['DATABASE_ADMIN_URL'];
const hasDatabase = typeof databaseUrl === 'string' && databaseUrl.trim().length > 0;
const hasAdmin = hasDatabase && typeof adminUrl === 'string' && adminUrl.trim().length > 0;

const TEST_EMAILS = [
  'user@i-labs.cl',
  'admin@i-labs.cl',
  'wrong-otp@i-labs.cl',
  'signout@i-labs.cl',
  'replay@i-labs.cl',
  'hashed@i-labs.cl',
  'ratelimit@i-labs.cl',
  'ratelimit-email@i-labs.cl',
  'intruder@gmail.com',
];

const OTP_POLL_INTERVAL_MS = 50;
const OTP_POLL_TIMEOUT_MS = 3_000;

const app = createApp();
let adminPool: Pool | null = null;

async function postJson(
  path: string,
  body: unknown,
  origin: string | null = TRUSTED_ORIGIN,
  cookie?: string,
  ip?: string,
): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };

  if (origin !== null) {
    headers['origin'] = origin;
  }

  if (cookie) {
    headers['cookie'] = cookie;
  }

  if (ip) {
    // IPs distintas por caso aíslan el rate limit de Better Auth.
    headers['x-forwarded-for'] = ip;
  }

  return app.request(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function sessionCookies(response: Response): string[] {
  return response.headers
    .getSetCookie()
    .filter((cookie) => cookie.toLowerCase().includes('session_token='));
}

function cookieHeader(setCookies: string[]): string {
  return setCookies.map((cookie) => cookie.split(';')[0]).join('; ');
}

async function scalar(sql: string, params: unknown[] = []): Promise<number> {
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);

  return Number(rows[0]?.['c'] ?? 0);
}

async function countVerifications(): Promise<number> {
  return scalar('SELECT COUNT(*) AS c FROM verification');
}

async function countUsersByEmail(email: string): Promise<number> {
  return scalar('SELECT COUNT(*) AS c FROM user WHERE email = ?', [email]);
}

interface VerificationIdentifierRow extends RowDataPacket {
  identifier: string;
}

async function latestVerificationIdentifier(): Promise<string | null> {
  const [rows] = await getPool().query<VerificationIdentifierRow[]>(
    'SELECT identifier FROM verification ORDER BY created_at DESC, id DESC LIMIT 1',
  );

  return rows[0]?.identifier ?? null;
}

async function cleanupTestData(): Promise<void> {
  if (!adminPool) {
    return;
  }

  const placeholders = TEST_EMAILS.map(() => '?').join(', ');

  // Verificación no tiene FK al usuario: se limpia aparte.
  await adminPool.query('DELETE FROM verification');
  await adminPool.query(
    `DELETE FROM session WHERE user_id IN (SELECT id FROM user WHERE email IN (${placeholders}))`,
    TEST_EMAILS,
  );
  await adminPool.query(
    `DELETE FROM account WHERE user_id IN (SELECT id FROM user WHERE email IN (${placeholders}))`,
    TEST_EMAILS,
  );
  await adminPool.query(`DELETE FROM user WHERE email IN (${placeholders})`, TEST_EMAILS);
}

async function requestOtp(email: string, ip?: string): Promise<Response> {
  return postJson('/api/request-otp', { email }, TRUSTED_ORIGIN, undefined, ip);
}

/**
 * El wrapper `/api/request-otp` responde 200 antes de que el envío
 * fire-and-forget termine de persistir el OTP. Se pollea hasta 3 s para no
 * asumir que la fila de `verification` ya existe.
 */
async function obtainOtp(email: string): Promise<string> {
  const deadline = Date.now() + OTP_POLL_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      const result = await getAuth().api.getVerificationOTP({
        query: { email, type: 'sign-in' },
      });

      if (result.otp) {
        return result.otp;
      }
    } catch {
      // La fila todavía no existe o el envío en segundo plano no terminó.
    }

    await new Promise((resolve) => setTimeout(resolve, OTP_POLL_INTERVAL_MS));
  }

  throw new Error('No se pudo obtener el OTP de verificación en 3 s.');
}

async function signIn(
  email: string,
  ip: string,
): Promise<{ response: Response; cookies: string[] }> {
  const response = await requestOtp(email, ip);

  expect(response.status).toBe(200);

  const otp = await obtainOtp(email);
  const signInResponse = await postJson(
    '/api/auth/sign-in/email-otp',
    { email, otp },
    TRUSTED_ORIGIN,
    undefined,
    ip,
  );

  return { response: signInResponse, cookies: sessionCookies(signInResponse) };
}

describe.skipIf(!hasDatabase)('auth email OTP (integración)', () => {
  beforeAll(async () => {
    if (hasAdmin && adminUrl) {
      adminPool = createPool({ uri: adminUrl, connectionLimit: 1 });
    }

    resetRequestOtpRateLimit();
    await cleanupTestData();
  });

  afterAll(async () => {
    try {
      await cleanupTestData();
    } finally {
      if (adminPool) {
        await adminPool.end();
        adminPool = null;
      }

      await closeDb();
    }
  });

  it('flujo completo: request-otp -> OTP -> sesión -> /api/me', async () => {
    const email = 'user@i-labs.cl';

    const otpResponse = await requestOtp(email, '10.0.0.1');

    expect(otpResponse.status).toBe(200);
    await expect(otpResponse.json()).resolves.toEqual({ ok: true });

    const otp = await obtainOtp(email);

    expect(otp).toMatch(/^\d{6}$/);

    const signInResponse = await postJson(
      '/api/auth/sign-in/email-otp',
      { email, otp },
      TRUSTED_ORIGIN,
      undefined,
      '10.0.0.1',
    );

    expect(signInResponse.status).toBe(200);

    const cookies = sessionCookies(signInResponse);

    expect(cookies.length).toBeGreaterThan(0);

    for (const cookie of cookies) {
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
    }

    const meResponse = await app.request('/api/me', {
      headers: { cookie: cookieHeader(cookies) },
    });

    expect(meResponse.status).toBe(200);

    const body: unknown = await meResponse.json();

    expect(body).toMatchObject({
      user: { email, role: 'user' },
    });

    const user = (body as { user: Record<string, unknown> }).user;

    expect(Object.keys(user).sort()).toEqual(['email', 'id', 'name', 'role']);
    expect(typeof user['id']).toBe('string');
    expect(typeof user['name']).toBe('string');
  });

  it('asigna role admin a ADMIN_EMAILS', async () => {
    const email = 'admin@i-labs.cl';
    const { response, cookies } = await signIn(email, '10.0.0.2');

    expect(response.status).toBe(200);
    expect(cookies.length).toBeGreaterThan(0);

    const meResponse = await app.request('/api/me', {
      headers: { cookie: cookieHeader(cookies) },
    });

    expect(meResponse.status).toBe(200);
    await expect(meResponse.json()).resolves.toMatchObject({ user: { email, role: 'admin' } });
  });

  it('no crea verification ni usuario para un dominio externo', async () => {
    const email = 'intruder@gmail.com';
    const verificationsBefore = await countVerifications();

    const response = await requestOtp(email, '10.0.0.3');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(await countVerifications()).toBe(verificationsBefore);
    expect(await countUsersByEmail(email)).toBe(0);
  });

  it('bloquea el envío OTP directo de Better Auth sin crear verification', async () => {
    const email = 'user@i-labs.cl';
    const verificationsBefore = await countVerifications();

    const direct = await postJson(
      '/api/auth/email-otp/send-verification-otp',
      { email, type: 'sign-in' },
      TRUSTED_ORIGIN,
      undefined,
      '10.0.0.9',
    );

    expect([403, 404]).toContain(direct.status);
    await expect(direct.json()).resolves.toEqual({ error: 'not_found' });
    expect(await countVerifications()).toBe(verificationsBefore);

    // Variantes de path (slash final, mayúsculas) y de método tampoco emiten.
    for (const [path, method] of [
      ['/api/auth/email-otp/send-verification-otp/', 'POST'],
      ['/api/auth/EMAIL-OTP/send-verification-otp', 'POST'],
      ['/api/auth/email-otp/send-verification-otp', 'GET'],
    ] as const) {
      const response = await app.request(path, {
        method,
        headers: { 'content-type': 'application/json', origin: TRUSTED_ORIGIN },
        ...(method === 'POST' ? { body: JSON.stringify({ email, type: 'sign-in' }) } : {}),
      });

      expect([403, 404]).toContain(response.status);
    }

    // Sin filas nuevas en `verification` no hubo OTP que enviar.
    expect(await countVerifications()).toBe(verificationsBefore);
  });

  it('bloquea tras 3 intentos de OTP incorrecto', async () => {
    const email = 'wrong-otp@i-labs.cl';

    await requestOtp(email, '10.0.0.4');
    const otp = await obtainOtp(email);
    const wrongOtp = otp === '000000' ? '111111' : '000000';

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await postJson(
        '/api/auth/sign-in/email-otp',
        { email, otp: wrongOtp },
        TRUSTED_ORIGIN,
        undefined,
        '10.0.0.4',
      );

      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }

    const blocked = await postJson(
      '/api/auth/sign-in/email-otp',
      { email, otp: wrongOtp },
      TRUSTED_ORIGIN,
      undefined,
      '10.0.0.4',
    );

    // Puede ser 403 (TOO_MANY_ATTEMPTS) o 429 (rate limit del handler).
    expect([403, 429]).toContain(blocked.status);
  });

  it('rechaza login con Origin ajeno antes de validar el OTP (CSRF)', async () => {
    const response = await postJson(
      '/api/auth/sign-in/email-otp',
      { email: 'user@i-labs.cl', otp: '000000' },
      'http://evil.example',
      undefined,
      '10.0.1.1',
    );

    expect(response.status).toBe(403);
  });

  it('responde 404 para endpoints de Better Auth deshabilitados', async () => {
    const response = await postJson(
      '/api/auth/update-user',
      {},
      TRUSTED_ORIGIN,
      undefined,
      '10.0.1.2',
    );

    expect(response.status).toBe(404);
  });

  it('persiste el identifier del OTP hasheado (SHA-256 base64url)', async () => {
    const email = 'hashed@i-labs.cl';
    const response = await requestOtp(email, '10.0.1.3');

    expect(response.status).toBe(200);
    await obtainOtp(email);

    const identifier = await latestVerificationIdentifier();

    expect(identifier).not.toBeNull();
    expect(identifier).not.toContain(email);
    expect(identifier).not.toContain('@');
    expect(identifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('rechaza reutilizar un OTP ya consumido (replay)', async () => {
    const email = 'replay@i-labs.cl';
    const response = await requestOtp(email, '10.0.1.4');

    expect(response.status).toBe(200);

    const otp = await obtainOtp(email);
    const signInResponse = await postJson(
      '/api/auth/sign-in/email-otp',
      { email, otp },
      TRUSTED_ORIGIN,
      undefined,
      '10.0.1.4',
    );

    expect(signInResponse.status).toBe(200);

    const replay = await postJson(
      '/api/auth/sign-in/email-otp',
      { email, otp },
      TRUSTED_ORIGIN,
      undefined,
      '10.0.1.4',
    );

    expect([400, 403]).toContain(replay.status);
  });

  it('rate limit 3/15 min por email aunque cambie la IP', async () => {
    resetRequestOtpRateLimit();

    const email = 'ratelimit-email@i-labs.cl';

    for (const ip of ['10.1.0.1', '10.1.0.2', '10.1.0.3']) {
      const response = await requestOtp(email, ip);

      expect(response.status).toBe(200);
    }

    const blocked = await requestOtp(email, '10.1.0.4');

    expect(blocked.status).toBe(429);

    const retryAfter = Number(blocked.headers.get('retry-after'));

    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
  });

  it('rechaza Origin ausente o ajeno con 403', async () => {
    expect(
      (await postJson('/api/request-otp', { email: 'user@i-labs.cl' }, null, undefined, '10.0.0.5'))
        .status,
    ).toBe(403);
    expect(
      (
        await postJson(
          '/api/request-otp',
          { email: 'user@i-labs.cl' },
          'http://evil.example',
          undefined,
          '10.0.0.5',
        )
      ).status,
    ).toBe(403);
  });

  it('GET /api/me sin cookie responde 401', async () => {
    const response = await app.request('/api/me');

    expect(response.status).toBe(401);
  });

  it('sign-out invalida la sesión', async () => {
    const email = 'signout@i-labs.cl';
    const { cookies } = await signIn(email, '10.0.0.7');

    expect(cookies.length).toBeGreaterThan(0);

    const header = cookieHeader(cookies);
    const signOutResponse = await postJson(
      '/api/auth/sign-out',
      {},
      TRUSTED_ORIGIN,
      header,
      '10.0.0.7',
    );

    expect(signOutResponse.status).toBe(200);

    const meResponse = await app.request('/api/me', { headers: { cookie: header } });

    expect(meResponse.status).toBe(401);
  });

  it('rate limit 3/15 min por email con Retry-After', async () => {
    resetRequestOtpRateLimit();

    const email = 'ratelimit@i-labs.cl';

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await requestOtp(email, '10.0.0.8');

      expect(response.status).toBe(200);
    }

    const blocked = await requestOtp(email, '10.0.0.8');

    expect(blocked.status).toBe(429);

    const retryAfter = Number(blocked.headers.get('retry-after'));

    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);
  });
});
