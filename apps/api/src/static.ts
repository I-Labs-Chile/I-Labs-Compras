import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';

/** `apps/web/dist`, resuelto desde `apps/api/src` o `apps/api/dist`. */
export const WEB_DIST_PATH = fileURLToPath(new URL('../../web/dist', import.meta.url));

const API_PREFIX = '/api';
const MCP_PREFIX = '/mcp';

function isReservedPath(path: string): boolean {
  return (
    path === API_PREFIX ||
    path.startsWith(`${API_PREFIX}/`) ||
    path === MCP_PREFIX ||
    path.startsWith(`${MCP_PREFIX}/`)
  );
}

/**
 * Decodifica percent-encoding repetido y normaliza el path antes de decidir
 * si es una ruta reservada. Devuelve null para paths inválidos o traversal.
 */
export function normalizeRequestPath(pathname: string): string | null {
  let decoded = pathname;

  for (let i = 0; i < 3; i += 1) {
    let next: string;

    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }

    if (next === decoded) {
      break;
    }

    decoded = next;
  }

  if (decoded.includes('\\') || decoded.includes('\0')) {
    return null;
  }

  const collapsed = decoded.replace(/\/{2,}/g, '/');
  const withLeadingSlash = collapsed.startsWith('/') ? collapsed : `/${collapsed}`;
  const segments = withLeadingSlash.split('/');

  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return null;
  }

  return posix.normalize(withLeadingSlash);
}

/** Rutas con extensión se sirven como archivo o devuelven 404, nunca la SPA. */
function looksLikeFile(pathname: string): boolean {
  const lastSegment = pathname.split('/').at(-1) ?? '';

  return lastSegment.includes('.');
}

/**
 * Sirve el build de Vite en producción y hace fallback a `index.html` para
 * las rutas del router. `/api/*` y `/mcp` quedan fuera del fallback para que
 * respondan 404 en vez de devolver HTML; las rutas con extensión tampoco
 * caen en la SPA.
 */
export function registerWebApp(app: Hono): void {
  app.get('*', async (c, next) => {
    const pathname = normalizeRequestPath(c.req.path);

    if (pathname === null || isReservedPath(pathname)) {
      return c.notFound();
    }

    return serveStatic({ root: WEB_DIST_PATH })(c, next);
  });

  app.get('*', async (c, next) => {
    const pathname = normalizeRequestPath(c.req.path);

    if (pathname === null || isReservedPath(pathname) || looksLikeFile(pathname)) {
      return c.notFound();
    }

    return serveStatic({ root: WEB_DIST_PATH, path: 'index.html' })(c, next);
  });
}
