import type { MiddlewareHandler } from 'hono';
import { getAuth } from './index.js';

/** Subconjunto de usuario que la API expone; nunca incluye tokens. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

declare module 'hono' {
  interface ContextVariableMap {
    authUser: AuthenticatedUser;
  }
}

/** Lee la sesión desde las cabeceras de la request. */
export async function getSessionUser(headers: Headers): Promise<AuthenticatedUser | null> {
  const session = await getAuth().api.getSession({ headers });

  if (!session) {
    return null;
  }

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: typeof session.user.role === 'string' ? session.user.role : 'user',
  };
}

/** Exige sesión válida; responde 401 genérico sin filtrar detalles. */
export const requireAuth: MiddlewareHandler = async (c, next) => {
  const user = await getSessionUser(c.req.raw.headers);

  if (!user) {
    return c.json({ error: 'unauthorized' }, 401);
  }

  c.set('authUser', user);
  await next();
};

/** Exige sesión con rol admin; 401 sin sesión, 403 con rol insuficiente. */
export const requireAdmin: MiddlewareHandler = async (c, next) => {
  const user = await getSessionUser(c.req.raw.headers);

  if (!user) {
    return c.json({ error: 'unauthorized' }, 401);
  }

  if (user.role !== 'admin') {
    return c.json({ error: 'forbidden' }, 403);
  }

  c.set('authUser', user);
  await next();
};
