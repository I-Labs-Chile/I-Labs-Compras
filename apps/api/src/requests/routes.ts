import {
  CreatePurchaseRequestSchema,
  type CreatePurchaseRequestResponse,
} from '@ilabs/compras-shared';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getClientIp } from '../auth/client-ip.js';
import { requireAuth } from '../auth/middleware.js';
import { requireTrustedOrigin } from '../http/origin.js';
import { consumeCreateRequestRateLimit } from './rate-limit.js';
import {
  createPurchaseRequest,
  findActiveUnit,
  findIdempotentResponse,
  getPurchaseRequestDetail,
  hashIdempotencyKey,
  listActiveUnits,
  listPurchaseRequests,
  type RequestCursor,
} from './service.js';

const CREATE_BODY_LIMIT_BYTES = 32 * 1024;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_MAX_LENGTH = 512;

function parseLimit(raw: string | undefined): number | null {
  if (raw === undefined) {
    return DEFAULT_PAGE_SIZE;
  }

  if (!/^\d+$/.test(raw)) {
    return null;
  }

  const value = Number(raw);

  return value >= 1 && value <= MAX_PAGE_SIZE ? value : null;
}

function parseCursor(raw: string | undefined): RequestCursor | null | 'invalid' {
  if (raw === undefined) {
    return null;
  }

  if (raw.length === 0 || raw.length > CURSOR_MAX_LENGTH) {
    return 'invalid';
  }

  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const value: unknown = JSON.parse(decoded);

    if (typeof value !== 'object' || value === null) {
      return 'invalid';
    }

    const record = value as { createdAt?: unknown; id?: unknown };

    if (typeof record.createdAt !== 'string' || typeof record.id !== 'string') {
      return 'invalid';
    }

    const createdAt = new Date(record.createdAt);

    if (Number.isNaN(createdAt.getTime()) || record.id.length === 0 || record.id.length > 36) {
      return 'invalid';
    }

    return { createdAt, id: record.id };
  } catch {
    return 'invalid';
  }
}

export function registerRequestRoutes(app: Hono): void {
  app.post(
    '/api/requests',
    bodyLimit({
      maxSize: CREATE_BODY_LIMIT_BYTES,
      onError: (c) => c.json({ error: 'payload_too_large' }, 413),
    }),
    requireTrustedOrigin,
    requireAuth,
    async (c, next) => {
      const user = c.get('authUser');
      const decision = consumeCreateRequestRateLimit(user.id);

      if (!decision.allowed) {
        c.header('Retry-After', String(decision.retryAfterSeconds));

        return c.json({ error: 'rate_limited' }, 429);
      }

      await next();
    },
    async (c) => {
      const user = c.get('authUser');
      const rawKey = c.req.header('idempotency-key');
      let keyHash: string | null = null;

      if (rawKey !== undefined) {
        if (!IDEMPOTENCY_KEY_PATTERN.test(rawKey)) {
          return c.json(
            {
              error: 'invalid_request',
              fields: { idempotencyKey: ['Debe tener 8..128 caracteres [A-Za-z0-9._:-].'] },
            },
            400,
          );
        }

        keyHash = hashIdempotencyKey(rawKey);

        try {
          const existing = await findIdempotentResponse(user.id, keyHash);

          if (existing.kind === 'found') {
            c.header('Idempotency-Replayed', 'true');

            return c.json(existing.response, 201);
          }

          if (existing.kind === 'expired') {
            return c.json({ error: 'conflict' }, 409);
          }
        } catch {
          return c.json({ error: 'internal' }, 500);
        }
      }

      let payload: unknown;

      try {
        payload = await c.req.json();
      } catch {
        return c.json({ error: 'invalid_request', fields: {} }, 400);
      }

      const parsed = CreatePurchaseRequestSchema.safeParse(payload);

      if (!parsed.success) {
        return c.json(
          { error: 'invalid_request', fields: parsed.error.flatten().fieldErrors },
          400,
        );
      }

      try {
        const unit = await findActiveUnit(parsed.data.unitId);

        if (!unit) {
          return c.json(
            { error: 'invalid_request', fields: { unitId: ['Unidad inexistente o inactiva.'] } },
            400,
          );
        }

        const result = await createPurchaseRequest({
          user,
          input: parsed.data,
          unitLabel: unit.label,
          keyHash,
          ip: getClientIp(c),
          userAgent: c.req.header('user-agent') ?? null,
        });

        if (result.kind === 'conflict') {
          return c.json({ error: 'conflict' }, 409);
        }

        if (result.kind === 'replayed') {
          c.header('Idempotency-Replayed', 'true');
        }

        const body: CreatePurchaseRequestResponse = result.response;

        return c.json(body, 201);
      } catch {
        // Sin stack, SQL ni detalles: solo el hecho del fallo.
        return c.json({ error: 'internal' }, 500);
      }
    },
  );

  app.get('/api/requests', requireAuth, async (c) => {
    const user = c.get('authUser');
    const limit = parseLimit(c.req.query('limit'));
    const cursor = parseCursor(c.req.query('cursor'));

    if (limit === null) {
      return c.json(
        { error: 'invalid_request', fields: { limit: ['Debe ser un entero entre 1 y 50.'] } },
        400,
      );
    }

    if (cursor === 'invalid') {
      return c.json({ error: 'invalid_request', fields: { cursor: ['Cursor inválido.'] } }, 400);
    }

    try {
      const body = await listPurchaseRequests(user.id, limit, cursor);

      return c.json(body);
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.get('/api/requests/:id', requireAuth, async (c) => {
    const id = c.req.param('id');

    if (!UUID_PATTERN.test(id)) {
      return c.json({ error: 'not_found' }, 404);
    }

    try {
      const body = await getPurchaseRequestDetail(id, c.get('authUser'));

      if (!body) {
        return c.json({ error: 'not_found' }, 404);
      }

      return c.json(body);
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.get('/api/units', requireAuth, async (c) => {
    try {
      const body = await listActiveUnits();

      return c.json(body);
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });
}
