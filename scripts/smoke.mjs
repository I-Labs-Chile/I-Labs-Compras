import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiEntry = path.join(rootDir, 'apps/api/dist/index.js');
const port = 3111;
const baseUrl = `http://127.0.0.1:${port}`;
const host = '127.0.0.1';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function rawRequest(pathname) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host,
        port,
        method: 'GET',
        path: pathname,
        headers: { connection: 'close' },
      },
      (res) => {
        const chunks = [];

        res.on('data', (chunk) => {
          chunks.push(chunk);
        });

        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );

    req.on('error', reject);
    req.end();
  });
}

async function waitForReady() {
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(1_000),
      });

      if (response.status === 200) {
        return;
      }
    } catch {
      // Todavía no está listo.
    }

    await sleep(250);
  }

  throw new Error('La API no respondió /api/health en 15 s');
}

function checkCsp(headers) {
  const csp = headers.get?.('content-security-policy') ?? headers['content-security-policy'] ?? '';
  const permissionsPolicy =
    headers.get?.('permissions-policy') ?? headers['permissions-policy'] ?? '';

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
    assert(csp.includes(directive), `CSP sin directiva: ${directive}`);
  }

  assert(!csp.includes('unsafe-inline'), 'CSP no debe permitir unsafe-inline');

  for (const directive of [
    'camera=()',
    'microphone=()',
    'geolocation=()',
    'payment=()',
    'usb=()',
  ]) {
    assert(permissionsPolicy.includes(directive), `Permissions-Policy sin ${directive}`);
  }

  assert(!permissionsPolicy.includes('*'), 'Permissions-Policy no debe permitir *');
  assert(
    (headers.get?.('x-frame-options') ?? headers['x-frame-options']) === 'DENY',
    'X-Frame-Options debe ser DENY',
  );
}

async function checkHealth() {
  const response = await fetch(`${baseUrl}/api/health`);
  assert(response.status === 200, `GET /api/health devolvió ${response.status}`);
  assert(
    (response.headers.get('content-type') ?? '').includes('application/json'),
    'GET /api/health no devolvió JSON',
  );

  const body = await response.json();
  assert(body.status === 'ok', 'Health status distinto de ok');
  assert(body.service === 'compras', 'Health service distinto de compras');
  assert(typeof body.version === 'string' && body.version.length > 0, 'Health sin version');
  assert(
    typeof body.timestamp === 'string' && !Number.isNaN(Date.parse(body.timestamp)),
    'Health con timestamp inválido',
  );

  checkCsp(response.headers);
}

async function checkSpa() {
  const response = await fetch(`${baseUrl}/compras`);
  assert(response.status === 200, `GET /compras devolvió ${response.status}`);
  assert(
    (response.headers.get('content-type') ?? '').includes('text/html'),
    'GET /compras no devolvió HTML',
  );

  const html = await response.text();
  assert(html.includes('id="root"'), 'El HTML de la SPA no tiene #root');
  assert(html.includes('src="/theme-boot.js"'), 'El HTML no referencia el script externo de tema');
  assert(!html.includes("localStorage.getItem('il-theme')"), 'El HTML todavía tiene script inline');
}

async function checkReservedPaths() {
  for (const pathname of ['/api/desconocida']) {
    const response = await fetch(`${baseUrl}${pathname}`);
    assert(response.status === 404, `${pathname} devolvió ${response.status}`);
    assert(
      !(response.headers.get('content-type') ?? '').includes('text/html'),
      `${pathname} devolvió HTML de SPA`,
    );

    const body = await response.text();
    assert(!body.includes('id="root"'), `${pathname} devolvió la SPA`);
  }
}

async function checkMcp() {
  const response = await fetch(`${baseUrl}/mcp`);
  assert(response.status === 401, `GET /mcp sin token devolvió ${response.status}`);
  assert(
    response.headers.get('www-authenticate') === 'Bearer realm="compras"',
    'GET /mcp sin token no devolvió WWW-Authenticate correcto',
  );
  assert(
    response.headers.get('cache-control') === 'no-store',
    'GET /mcp sin token no devolvió Cache-Control: no-store',
  );

  const contentType = response.headers.get('content-type') ?? '';
  assert(contentType.includes('application/json'), 'GET /mcp sin token no devolvió JSON');

  const body = await response.text();
  assert(!body.includes('id="root"'), 'GET /mcp sin token devolvió la SPA');
  assert(body.includes('unauthorized'), 'GET /mcp sin token no devolvió unauthorized');
}

async function checkTraversal() {
  for (const pathname of ['/../package.json', '/%2e%2e/package.json']) {
    const response = await rawRequest(pathname);

    assert(response.status === 404, `Traversal ${pathname} devolvió ${response.status}`);
    assert(
      !String(response.headers['content-type'] ?? '').includes('application/json'),
      `Traversal ${pathname} devolvió JSON`,
    );
    assert(
      !response.body.includes('"name": "i-labs-compras"'),
      `Traversal ${pathname} devolvió el package.json raíz`,
    );
    assert(
      !response.body.includes('"private": true'),
      `Traversal ${pathname} devolvió contenido de package.json`,
    );
    assert(!response.body.includes('id="root"'), `Traversal ${pathname} cayó en la SPA`);
  }
}

let child = null;
let logs = '';

async function stopChild() {
  if (!child || child.exitCode !== null) {
    return;
  }

  child.kill('SIGTERM');
  const exited = await Promise.race([
    once(child, 'exit').then(() => true),
    sleep(3_000).then(() => false),
  ]);

  if (!exited && child.exitCode === null) {
    child.kill('SIGKILL');
  }
}

async function main() {
  assert(existsSync(apiEntry), `No existe ${apiEntry}. Ejecutá npm run build primero.`);

  child = spawn(process.execPath, [apiEntry], {
    cwd: rootDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: host,
      PORT: String(port),
      // Dummy local: el arranque en producción exige DATABASE_URL, pero el
      // smoke solo golpea health/SPA y nunca consulta la base.
      DATABASE_URL: 'mysql://smoke:smoke_local@127.0.0.1:3307/compras',
      // Auth/SMTP dummy: el parseo de entorno en producción los exige, pero
      // `getAuth()` es lazy y el smoke nunca lo invoca ni monta /api/auth.
      BETTER_AUTH_SECRET: '0123456789abcdef0123456789abcdef',
      // Dummies con https y dominio no-localhost: el arranque en producción
      // valida el contrato de BETTER_AUTH_URL/TRUSTED_ORIGINS. No hay auth real.
      BETTER_AUTH_URL: 'https://compras.local.test',
      TRUSTED_ORIGINS: 'https://compras.local.test',
      TRUSTED_PROXIES: '127.0.0.1',
      SMTP_HOST: 'smtp.invalid',
      SMTP_USER: 'smoke',
      SMTP_PASSWORD: 'smoke',
      SMTP_FROM: 'smoke@i-labs.cl',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.on('error', (error) => {
    logs += `[spawn error] ${error.message}\n`;
  });

  try {
    await waitForReady();
    await checkHealth();
    await checkSpa();
    await checkReservedPaths();
    await checkMcp();
    await checkTraversal();
    console.log('Smoke OK: health, CSP, SPA, rutas reservadas, MCP sin token y traversal.');
  } catch (error) {
    if (logs.length > 0) {
      console.error('--- salida de la API ---');
      console.error(logs.trim());
      console.error('--- fin de la salida ---');
    }

    throw error;
  } finally {
    await stopChild();
  }
}

main().catch((error) => {
  console.error(`Smoke FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
