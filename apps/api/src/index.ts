import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { closeDb } from './db/client.js';
import { registerWebApp, WEB_DIST_PATH } from './static.js';

// Valida el entorno al arrancar: en producción sin DATABASE_URL se falla acá.
getEnv();

const isProduction = process.env['NODE_ENV'] === 'production';

function readPort(value: string | undefined): number {
  const raw = value ?? '3000';
  const port = Number(raw);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT inválido: "${raw}". Usá un entero entre 1 y 65535.`);
  }

  return port;
}

function readHost(value: string | undefined): string {
  const host = value?.trim() ?? '0.0.0.0';

  if (host.length === 0 || host.length > 255) {
    throw new Error('HOST inválido: debe tener entre 1 y 255 caracteres.');
  }

  return host;
}

const port = readPort(process.env['PORT']);
const host = readHost(process.env['HOST']);

const app = createApp();

if (isProduction) {
  if (!existsSync(WEB_DIST_PATH)) {
    console.warn(
      `[static] No se encontró el build web en ${WEB_DIST_PATH}. Ejecutá "npm run build" antes de iniciar.`,
    );
  }

  registerWebApp(app);
}

const server = serve(
  {
    fetch: app.fetch,
    hostname: host,
    port,
  },
  (info) => {
    console.log(`[api] Compras escuchando en http://${info.address}:${info.port}`);
  },
);

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`[api] ${signal} recibido, cerrando servidor...`);

  const forceExit = setTimeout(() => {
    console.error('[api] El cierre tardó más de 10 s, saliendo a la fuerza.');
    process.exit(1);
  }, 10_000);

  forceExit.unref();

  server.close(async (error) => {
    try {
      await closeDb();
    } catch (dbError) {
      console.error('[api] Error al cerrar la base de datos:', dbError);
    } finally {
      clearTimeout(forceExit);
    }

    if (error) {
      console.error('[api] Error al cerrar el servidor:', error);
      process.exit(1);
    }

    console.log('[api] Servidor cerrado.');
    process.exit(0);
  });
}

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});

process.on('SIGINT', () => {
  shutdown('SIGINT');
});
