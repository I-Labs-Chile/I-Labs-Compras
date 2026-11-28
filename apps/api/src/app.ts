import { createRequire } from 'node:module';
import type { HealthResponse } from '@ilabs/compras-shared';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { registerAuthRoutes } from './auth/routes.js';
import { pingDbCached } from './db/client.js';
import { requestLogger } from './logger.js';
import { registerMcpRoutes } from './mcp/index.js';
import { registerAdminRequestRoutes } from './requests/admin-routes.js';
import { registerRequestRoutes } from './requests/routes.js';

const require = createRequire(import.meta.url);
const pkg: unknown = require('../package.json');

function readVersion(): string {
  if (
    typeof pkg === 'object' &&
    pkg !== null &&
    'version' in pkg &&
    typeof pkg.version === 'string' &&
    pkg.version.length > 0
  ) {
    return pkg.version;
  }

  return '0.0.0';
}

const serviceVersion = readVersion();

/**
 * Crea la app Hono sin abrir un puerto. El servidor HTTP y los archivos
 * estáticos se agregan en `index.ts` para poder testear la app aislada.
 */
export function createApp(): Hono {
  const app = new Hono();

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: [],
      },
      xFrameOptions: 'DENY',
      permissionsPolicy: {
        accelerometer: [],
        ambientLightSensor: [],
        autoplay: [],
        battery: [],
        bluetooth: [],
        camera: [],
        clipboardRead: [],
        clipboardWrite: [],
        displayCapture: [],
        encryptedMedia: [],
        fullscreen: [],
        gamepad: [],
        geolocation: [],
        gyroscope: [],
        hid: [],
        idleDetection: [],
        localFonts: [],
        magnetometer: [],
        microphone: [],
        midi: [],
        payment: [],
        pictureInPicture: [],
        publickeyCredentialsGet: [],
        screenWakeLock: [],
        serial: [],
        usb: [],
        webShare: [],
        xrSpatialTracking: [],
      },
    }),
  );
  app.use('*', requestLogger());

  app.get('/api/health', (c) => {
    const body: HealthResponse = {
      status: 'ok',
      service: 'compras',
      version: serviceVersion,
      timestamp: new Date().toISOString(),
    };

    return c.json(body);
  });

  app.get('/api/ready', async (c) => {
    const ready = await pingDbCached();

    // Respuesta genérica: nunca se expone host, usuario ni credenciales.
    return ready ? c.json({ status: 'ready' }, 200) : c.json({ status: 'unavailable' }, 503);
  });

  // Rutas de auth antes del fallback SPA (que se registra en index.ts).
  registerAuthRoutes(app);
  // Solicitudes y unidades: después de auth y antes del fallback SPA.
  registerRequestRoutes(app);
  // Lectura admin (tablero, lista y cerradas).
  registerAdminRequestRoutes(app);
  // Servidor MCP stateless (tokens por Bearer, tools de lectura).
  registerMcpRoutes(app);

  return app;
}
