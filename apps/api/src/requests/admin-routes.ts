import {
  UpdatePurchaseRequestSchema,
  type AdminRequestsBoardResponse,
  type ListPurchaseRequestsResponse,
} from '@ilabs/compras-shared';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getClientIp } from '../auth/client-ip.js';
import { requireAdmin } from '../auth/middleware.js';
import { requireTrustedOrigin } from '../http/origin.js';
import {
  exportClosedRequests,
  getKanbanBoard,
  listAdminPurchaseRequests,
  listClosedPurchaseRequests,
  updatePurchaseRequest,
  type AdminRequestFilters,
} from './admin-service.js';
import { buildClosedRequestsCsv } from './csv.js';
import {
  DEFAULT_PAGE_SIZE,
  isValidDateRange,
  parseCursor,
  parseIsoDate,
  parseLimit,
  parseProject,
  parseStatus,
  parseUrgency,
} from './query.js';
import { consumeAdminReadRateLimit, type AdminRateLimitKind } from './rate-limit.js';
import type { RequestCursor } from './service.js';

interface FieldErrors {
  limit?: string[];
  limitPerColumn?: string[];
  cursor?: string[];
  status?: string[];
  urgency?: string[];
  project?: string[];
  createdFrom?: string[];
  createdTo?: string[];
  estimatedFrom?: string[];
  estimatedTo?: string[];
}

const LIMIT_MESSAGE = 'Debe ser un entero entre 1 y 50.';
const CURSOR_MESSAGE = 'Cursor inválido.';
const STATUS_MESSAGE = 'Debe ser un estado válido.';
const URGENCY_MESSAGE = 'Debe ser un entero entre 1 y 5.';
const PROJECT_MESSAGE = 'Debe ser un texto no vacío de hasta 120 caracteres.';
const DATE_MESSAGE = 'Debe ser una fecha válida en formato YYYY-MM-DD.';
const RANGE_MESSAGE = 'Debe ser mayor o igual a la fecha desde.';

const PATCH_BODY_LIMIT_BYTES = 16 * 1024;
const CSV_MAX_ROWS = 5_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildAdminFilters(c: Context): {
  filters: AdminRequestFilters;
  fields: FieldErrors;
} {
  const fields: FieldErrors = {};
  const filters: AdminRequestFilters = {};

  const urgency = parseUrgency(c.req.query('urgency'));
  if (urgency === 'invalid') {
    fields.urgency = [URGENCY_MESSAGE];
  } else if (urgency !== null) {
    filters.urgency = urgency;
  }

  const project = parseProject(c.req.query('project'));
  if (project === 'invalid') {
    fields.project = [PROJECT_MESSAGE];
  } else if (project !== null) {
    filters.project = project;
  }

  const createdFrom = parseIsoDate(c.req.query('createdFrom'));
  if (createdFrom === 'invalid') {
    fields.createdFrom = [DATE_MESSAGE];
  } else if (createdFrom !== null) {
    filters.createdFrom = createdFrom;
  }

  const createdTo = parseIsoDate(c.req.query('createdTo'));
  if (createdTo === 'invalid') {
    fields.createdTo = [DATE_MESSAGE];
  } else if (createdTo !== null) {
    filters.createdTo = createdTo;
  }

  if (
    filters.createdFrom !== undefined &&
    filters.createdTo !== undefined &&
    !isValidDateRange(filters.createdFrom, filters.createdTo)
  ) {
    fields.createdTo = [RANGE_MESSAGE];
  }

  const estimatedFrom = parseIsoDate(c.req.query('estimatedFrom'));
  if (estimatedFrom === 'invalid') {
    fields.estimatedFrom = [DATE_MESSAGE];
  } else if (estimatedFrom !== null) {
    filters.estimatedFrom = estimatedFrom;
  }

  const estimatedTo = parseIsoDate(c.req.query('estimatedTo'));
  if (estimatedTo === 'invalid') {
    fields.estimatedTo = [DATE_MESSAGE];
  } else if (estimatedTo !== null) {
    filters.estimatedTo = estimatedTo;
  }

  if (
    filters.estimatedFrom !== undefined &&
    filters.estimatedTo !== undefined &&
    !isValidDateRange(filters.estimatedFrom, filters.estimatedTo)
  ) {
    fields.estimatedTo = [RANGE_MESSAGE];
  }

  return { filters, fields };
}

function adminRateLimit(kind: AdminRateLimitKind): MiddlewareHandler {
  return async (c, next) => {
    const decision = consumeAdminReadRateLimit(c.get('authUser').id, kind);

    if (!decision.allowed) {
      c.header('Retry-After', String(decision.retryAfterSeconds));

      return c.json({ error: 'rate_limited' }, 429);
    }

    await next();
  };
}

export function registerAdminRequestRoutes(app: Hono): void {
  const noStore: MiddlewareHandler = async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  };

  app.use('/api/admin/requests', noStore);
  app.use('/api/admin/requests/*', noStore);

  app.get('/api/admin/requests/board', requireAdmin, adminRateLimit('board'), async (c) => {
    const fields: FieldErrors = {};
    const rawLimitPerColumn = parseLimit(c.req.query('limitPerColumn'));

    if (rawLimitPerColumn === null) {
      fields.limitPerColumn = [LIMIT_MESSAGE];
    }

    const parsed = buildAdminFilters(c);
    Object.assign(fields, parsed.fields);

    if (Object.keys(fields).length > 0) {
      return c.json({ error: 'invalid_request', fields }, 400);
    }

    // El fallback solo mantiene el tipo: el `null` ya se tradujo en error.
    const limitPerColumn = rawLimitPerColumn ?? DEFAULT_PAGE_SIZE;

    try {
      const body: AdminRequestsBoardResponse = await getKanbanBoard(parsed.filters, limitPerColumn);

      return c.json(body);
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.get('/api/admin/requests', requireAdmin, adminRateLimit('list'), async (c) => {
    const fields: FieldErrors = {};
    const rawLimit = parseLimit(c.req.query('limit'));

    if (rawLimit === null) {
      fields.limit = [LIMIT_MESSAGE];
    }

    const cursorResult = parseCursor(c.req.query('cursor'));

    if (cursorResult === 'invalid') {
      fields.cursor = [CURSOR_MESSAGE];
    }

    const statusResult = parseStatus(c.req.query('status'));

    if (statusResult === 'invalid') {
      fields.status = [STATUS_MESSAGE];
    }

    const parsed = buildAdminFilters(c);
    Object.assign(fields, parsed.fields);

    if (Object.keys(fields).length > 0) {
      return c.json({ error: 'invalid_request', fields }, 400);
    }

    // El fallback solo mantiene el tipo: un `null` ya agregó el error.
    const limit = rawLimit ?? DEFAULT_PAGE_SIZE;
    const cursor: RequestCursor | null = cursorResult === 'invalid' ? null : cursorResult;

    if (statusResult !== null && statusResult !== 'invalid') {
      parsed.filters.status = statusResult;
    }

    try {
      const body: ListPurchaseRequestsResponse = await listAdminPurchaseRequests(
        parsed.filters,
        limit,
        cursor,
      );

      return c.json(body);
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.get('/api/admin/requests/closed', requireAdmin, adminRateLimit('closed'), async (c) => {
    const fields: FieldErrors = {};
    const rawLimit = parseLimit(c.req.query('limit'));

    if (rawLimit === null) {
      fields.limit = [LIMIT_MESSAGE];
    }

    const cursorResult = parseCursor(c.req.query('cursor'));

    if (cursorResult === 'invalid') {
      fields.cursor = [CURSOR_MESSAGE];
    }

    // `status` se ignora a propósito: este endpoint siempre lista cerradas.
    const parsed = buildAdminFilters(c);
    Object.assign(fields, parsed.fields);

    if (Object.keys(fields).length > 0) {
      return c.json({ error: 'invalid_request', fields }, 400);
    }

    // El fallback solo mantiene el tipo: un `null` ya agregó el error.
    const limit = rawLimit ?? DEFAULT_PAGE_SIZE;
    const cursor: RequestCursor | null = cursorResult === 'invalid' ? null : cursorResult;

    try {
      const body: ListPurchaseRequestsResponse = await listClosedPurchaseRequests(
        parsed.filters,
        limit,
        cursor,
      );

      return c.json(body);
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.get('/api/admin/requests/closed.csv', requireAdmin, adminRateLimit('csv'), async (c) => {
    const fields: FieldErrors = {};

    // Mismos filtros que `/closed`; `status`, `limit` y `cursor` no aplican.
    const parsed = buildAdminFilters(c);
    Object.assign(fields, parsed.fields);

    if (Object.keys(fields).length > 0) {
      return c.json({ error: 'invalid_request', fields }, 400);
    }

    try {
      const result = await exportClosedRequests(parsed.filters, CSV_MAX_ROWS);

      if (result.truncated) {
        return c.json({ error: 'export_too_large' }, 413);
      }

      const today = new Date().toISOString().slice(0, 10);
      const csv = buildClosedRequestsCsv(result.items);

      return c.body(csv, 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="compras-cerradas-${today}.csv"`,
        'Cache-Control': 'no-store',
      });
    } catch {
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.patch(
    '/api/admin/requests/:id',
    bodyLimit({
      maxSize: PATCH_BODY_LIMIT_BYTES,
      onError: (c) => c.json({ error: 'payload_too_large' }, 413),
    }),
    requireTrustedOrigin,
    requireAdmin,
    adminRateLimit('write'),
    async (c) => {
      const id = c.req.param('id');

      if (!UUID_PATTERN.test(id)) {
        return c.json({ error: 'not_found' }, 404);
      }

      let payload: unknown;

      try {
        payload = await c.req.json();
      } catch {
        return c.json({ error: 'invalid_request', fields: {} }, 400);
      }

      const parsed = UpdatePurchaseRequestSchema.safeParse(payload);

      if (!parsed.success) {
        const flattened = parsed.error.flatten();
        const formError = flattened.formErrors.at(0);

        return c.json(
          {
            error: 'invalid_request',
            fields: flattened.fieldErrors,
            ...(formError !== undefined ? { message: formError } : {}),
          },
          400,
        );
      }

      try {
        const result = await updatePurchaseRequest({
          id,
          actor: { type: 'user', id: c.get('authUser').email },
          input: parsed.data,
          ip: getClientIp(c),
          userAgent: c.req.header('user-agent') ?? null,
        });

        if (result.kind === 'not_found') {
          return c.json({ error: 'not_found' }, 404);
        }

        if (result.kind === 'conflict') {
          return c.json({ error: 'conflict', currentVersion: result.currentVersion }, 409);
        }

        return c.json(result.response);
      } catch {
        return c.json({ error: 'internal' }, 500);
      }
    },
  );
}
