import { createHash, randomUUID } from 'node:crypto';
import {
  CreatePurchaseRequestResponseSchema,
  type CreatePurchaseRequestInput,
  type CreatePurchaseRequestResponse,
  type GetPurchaseRequestResponse,
  type ListPurchaseRequestsResponse,
  type UnitsResponse,
} from '@ilabs/compras-shared';
import { and, asc, desc, eq, lt, or } from 'drizzle-orm';
import type { AuthenticatedUser } from '../auth/middleware.js';
import { getDb } from '../db/client.js';
import {
  idempotencyKeys,
  purchaseRequestEvents,
  purchaseRequests,
  units,
  type PurchaseRequestRow,
} from '../db/schema.js';
import { toPurchaseRequestDto, toPurchaseRequestEventDto } from './mapper.js';
import { encodeCursor } from './query.js';

const IDEMPOTENCY_OPERATION = 'create_purchase_request';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const USER_AGENT_MAX_LENGTH = 512;
const EVENTS_MAX = 100;

export interface ActiveUnit {
  id: string;
  label: string;
}

export interface RequestCursor {
  createdAt: Date;
  id: string;
}

export type IdempotencyLookup =
  | { kind: 'none' }
  | { kind: 'expired' }
  | { kind: 'found'; response: CreatePurchaseRequestResponse };

export interface CreatePurchaseRequestContext {
  user: AuthenticatedUser;
  input: CreatePurchaseRequestInput;
  unitLabel: string;
  /** SHA-256 hex de la `Idempotency-Key`, o null si no vino. */
  keyHash: string | null;
  ip: string;
  userAgent: string | null;
}

export type CreatePurchaseRequestResult =
  | { kind: 'created'; response: CreatePurchaseRequestResponse }
  | { kind: 'replayed'; response: CreatePurchaseRequestResponse }
  | { kind: 'conflict' };

/** Hash determinista de la key; la columna guarda 64 chars ascii_bin. */
export function hashIdempotencyKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

function parseStoredResponse(value: unknown): CreatePurchaseRequestResponse {
  const candidate =
    typeof value === 'string'
      ? (() => {
          try {
            return JSON.parse(value) as unknown;
          } catch {
            return null;
          }
        })()
      : value;
  const parsed = CreatePurchaseRequestResponseSchema.safeParse(candidate);

  if (!parsed.success) {
    // Dato corrupto: falla cerrado en vez de devolver una respuesta inválida.
    throw new Error('Respuesta de idempotencia inválida.');
  }

  return parsed.data;
}

function isDuplicateKeyError(error: unknown): boolean {
  // Drizzle envuelve el error nativo en `DrizzleQueryError`; el código vive
  // en la cadena de `cause`.
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== 'object' || current === null) {
      break;
    }

    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };

    if (candidate.code === 'ER_DUP_ENTRY' || candidate.errno === 1062) {
      return true;
    }

    current = candidate.cause;
  }

  return false;
}

function formatEstimatedTotal(value: number): string {
  return value.toFixed(2);
}

function formatQuantity(value: number): string {
  return value.toFixed(3);
}

export async function findActiveUnit(unitId: string): Promise<ActiveUnit | null> {
  const [row] = await getDb()
    .select({ id: units.id, label: units.label })
    .from(units)
    .where(and(eq(units.id, unitId), eq(units.active, true)))
    .limit(1);

  return row ?? null;
}

export async function findIdempotentResponse(
  actorId: string,
  keyHash: string,
  now: Date = new Date(),
): Promise<IdempotencyLookup> {
  const [row] = await getDb()
    .select({ response: idempotencyKeys.response, expiresAt: idempotencyKeys.expiresAt })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.actorType, 'user'),
        eq(idempotencyKeys.actorId, actorId),
        eq(idempotencyKeys.operation, IDEMPOTENCY_OPERATION),
        eq(idempotencyKeys.key, keyHash),
      ),
    )
    .limit(1);

  if (!row) {
    return { kind: 'none' };
  }

  if (row.expiresAt.getTime() <= now.getTime()) {
    return { kind: 'expired' };
  }

  return { kind: 'found', response: parseStoredResponse(row.response) };
}

/**
 * Crea solicitud, evento y (si aplica) clave de idempotencia en una sola
 * transacción. Ante una carrera de unique en idempotencia, relee y replay.
 */
export async function createPurchaseRequest(
  ctx: CreatePurchaseRequestContext,
): Promise<CreatePurchaseRequestResult> {
  const now = new Date();
  const requestId = randomUUID();
  const row: PurchaseRequestRow = {
    id: requestId,
    requesterId: ctx.user.id,
    requesterEmail: ctx.user.email,
    itemName: ctx.input.itemName,
    purchaseUrl: ctx.input.purchaseUrl ?? null,
    purpose: ctx.input.purpose,
    project: ctx.input.project,
    estimatedTotal: formatEstimatedTotal(ctx.input.estimatedTotal),
    currency: ctx.input.currency,
    quantity: formatQuantity(ctx.input.quantity),
    unitId: ctx.input.unitId,
    urgency: ctx.input.urgency,
    status: 'solicitado',
    estimatedDeliveryDate: null,
    receiptNumber: null,
    purchaseOrderNumber: null,
    comments: null,
    overdueNotifiedAt: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
  const response: CreatePurchaseRequestResponse = {
    request: toPurchaseRequestDto(row, ctx.unitLabel),
  };

  try {
    await getDb().transaction(async (tx) => {
      await tx.insert(purchaseRequests).values(row);

      await tx.insert(purchaseRequestEvents).values({
        requestId,
        actorType: 'user',
        actorId: ctx.user.email,
        action: 'created',
        fromStatus: null,
        toStatus: 'solicitado',
        changes: { after: response.request },
        ip: ctx.ip,
        userAgent: ctx.userAgent ? ctx.userAgent.slice(0, USER_AGENT_MAX_LENGTH) : null,
      });

      if (ctx.keyHash) {
        await tx.insert(idempotencyKeys).values({
          id: randomUUID(),
          actorType: 'user',
          actorId: ctx.user.id,
          operation: IDEMPOTENCY_OPERATION,
          key: ctx.keyHash,
          requestId,
          response,
          expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
        });
      }
    });

    return { kind: 'created', response };
  } catch (error) {
    if (ctx.keyHash && isDuplicateKeyError(error)) {
      const lookup = await findIdempotentResponse(ctx.user.id, ctx.keyHash);

      if (lookup.kind === 'found') {
        return { kind: 'replayed', response: lookup.response };
      }

      if (lookup.kind === 'expired') {
        return { kind: 'conflict' };
      }
    }

    throw error;
  }
}

export async function listPurchaseRequests(
  requesterId: string,
  limit: number,
  cursor: RequestCursor | null,
): Promise<ListPurchaseRequestsResponse> {
  const cursorCondition = cursor
    ? or(
        lt(purchaseRequests.createdAt, cursor.createdAt),
        and(eq(purchaseRequests.createdAt, cursor.createdAt), lt(purchaseRequests.id, cursor.id)),
      )
    : undefined;
  const where = cursorCondition
    ? and(eq(purchaseRequests.requesterId, requesterId), cursorCondition)
    : eq(purchaseRequests.requesterId, requesterId);

  const rows = await getDb()
    .select({ request: purchaseRequests, unitLabel: units.label })
    .from(purchaseRequests)
    .innerJoin(units, eq(purchaseRequests.unitId, units.id))
    .where(where)
    .orderBy(desc(purchaseRequests.createdAt), desc(purchaseRequests.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > limit && last ? encodeCursor(last.request.createdAt, last.request.id) : null;

  return {
    items: page.map((row) => toPurchaseRequestDto(row.request, row.unitLabel)),
    nextCursor,
  };
}

export async function getPurchaseRequestDetail(
  id: string,
  viewer: AuthenticatedUser,
): Promise<GetPurchaseRequestResponse | null> {
  const db = getDb();
  const [row] = await db
    .select({ request: purchaseRequests, unitLabel: units.label })
    .from(purchaseRequests)
    .innerJoin(units, eq(purchaseRequests.unitId, units.id))
    .where(eq(purchaseRequests.id, id))
    .limit(1);

  if (!row) {
    return null;
  }

  // Visibilidad: dueño o admin. Cualquier otro caso es un 404 genérico.
  if (row.request.requesterId !== viewer.id && viewer.role !== 'admin') {
    return null;
  }

  const events = await db
    .select()
    .from(purchaseRequestEvents)
    .where(eq(purchaseRequestEvents.requestId, id))
    .orderBy(asc(purchaseRequestEvents.createdAt), asc(purchaseRequestEvents.id))
    .limit(EVENTS_MAX);

  return {
    request: toPurchaseRequestDto(row.request, row.unitLabel),
    events: events.map(toPurchaseRequestEventDto),
  };
}

/**
 * Detalle para agentes admin (MCP): igual que `getPurchaseRequestDetail`
 * pero sin chequeo de dueño. El control de acceso lo hace el scope
 * `compras:read` del token antes de llamar a esta función.
 */
export async function getPurchaseRequestDetailForAdmin(
  id: string,
): Promise<GetPurchaseRequestResponse | null> {
  const db = getDb();
  const [row] = await db
    .select({ request: purchaseRequests, unitLabel: units.label })
    .from(purchaseRequests)
    .innerJoin(units, eq(purchaseRequests.unitId, units.id))
    .where(eq(purchaseRequests.id, id))
    .limit(1);

  if (!row) {
    return null;
  }

  const events = await db
    .select()
    .from(purchaseRequestEvents)
    .where(eq(purchaseRequestEvents.requestId, id))
    .orderBy(asc(purchaseRequestEvents.createdAt), asc(purchaseRequestEvents.id))
    .limit(EVENTS_MAX);

  return {
    request: toPurchaseRequestDto(row.request, row.unitLabel),
    events: events.map(toPurchaseRequestEventDto),
  };
}

export async function listActiveUnits(): Promise<UnitsResponse> {
  const rows = await getDb()
    .select({ id: units.id, label: units.label, sortOrder: units.sortOrder })
    .from(units)
    .where(eq(units.active, true))
    .orderBy(asc(units.sortOrder), asc(units.label));

  return { items: rows };
}
