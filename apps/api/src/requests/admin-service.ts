import type {
  AdminRequestsBoardResponse,
  ListPurchaseRequestsResponse,
  PurchaseRequest,
  PurchaseStatus,
  UpdatePurchaseRequestInput,
  UpdatePurchaseRequestResponse,
} from '@ilabs/compras-shared';
import { and, asc, desc, eq, gte, isNull, lt, lte, or, type SQL } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { purchaseRequestEvents, purchaseRequests, units } from '../db/schema.js';
import { toPurchaseRequestDto } from './mapper.js';
import { encodeCursor } from './query.js';
import type { RequestCursor } from './service.js';
import { buildPurchaseRequestUpdatePlan } from './update-plan.js';

export interface AdminRequestFilters {
  urgency?: number;
  project?: string;
  createdFrom?: string;
  createdTo?: string;
  estimatedFrom?: string;
  estimatedTo?: string;
  status?: PurchaseStatus;
}

const PROJECTS_MAX = 200;

function startOfDayUtc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function dayAfterUtc(date: string): Date {
  const next = startOfDayUtc(date);
  next.setUTCDate(next.getUTCDate() + 1);

  return next;
}

/** Condiciones comunes a tablero y listas; el estado se agrega por endpoint. */
function buildFilterConditions(filters: AdminRequestFilters): SQL[] {
  const conditions: SQL[] = [];

  if (filters.urgency !== undefined) {
    conditions.push(eq(purchaseRequests.urgency, filters.urgency));
  }

  if (filters.project !== undefined) {
    conditions.push(eq(purchaseRequests.project, filters.project));
  }

  if (filters.createdFrom !== undefined) {
    conditions.push(gte(purchaseRequests.createdAt, startOfDayUtc(filters.createdFrom)));
  }

  if (filters.createdTo !== undefined) {
    conditions.push(lt(purchaseRequests.createdAt, dayAfterUtc(filters.createdTo)));
  }

  // `estimated_delivery_date` es `date` (string): se compara tal cual.
  if (filters.estimatedFrom !== undefined) {
    conditions.push(gte(purchaseRequests.estimatedDeliveryDate, filters.estimatedFrom));
  }

  if (filters.estimatedTo !== undefined) {
    conditions.push(lte(purchaseRequests.estimatedDeliveryDate, filters.estimatedTo));
  }

  return conditions;
}

function combineConditions(conditions: SQL[]): SQL | undefined {
  return conditions.length === 0 ? undefined : and(...conditions);
}

/** Paginación keyset `createdAt DESC, id DESC`, idéntica a la lista propia. */
function pushCursorCondition(conditions: SQL[], cursor: RequestCursor | null): void {
  if (!cursor) {
    return;
  }

  const condition = or(
    lt(purchaseRequests.createdAt, cursor.createdAt),
    and(eq(purchaseRequests.createdAt, cursor.createdAt), lt(purchaseRequests.id, cursor.id)),
  );

  if (condition) {
    conditions.push(condition);
  }
}

async function selectPage(
  conditions: SQL[],
  limit: number,
  cursor: RequestCursor | null,
): Promise<ListPurchaseRequestsResponse> {
  const allConditions = [...conditions];
  pushCursorCondition(allConditions, cursor);

  const rows = await getDb()
    .select({ request: purchaseRequests, unitLabel: units.label })
    .from(purchaseRequests)
    .innerJoin(units, eq(purchaseRequests.unitId, units.id))
    .where(combineConditions(allConditions))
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

/** Lista admin paginada: sin filtro de `requesterId`. */
export async function listAdminPurchaseRequests(
  filters: AdminRequestFilters,
  limit: number,
  cursor: RequestCursor | null,
): Promise<ListPurchaseRequestsResponse> {
  const conditions = buildFilterConditions(filters);

  if (filters.status !== undefined) {
    conditions.push(eq(purchaseRequests.status, filters.status));
  }

  return selectPage(conditions, limit, cursor);
}

/** Lista de cerradas: fuerza `completado` e ignora cualquier `status` entrante. */
export async function listClosedPurchaseRequests(
  filters: AdminRequestFilters,
  limit: number,
  cursor: RequestCursor | null,
): Promise<ListPurchaseRequestsResponse> {
  const conditions = buildFilterConditions(filters);

  conditions.push(eq(purchaseRequests.status, 'completado'));

  return selectPage(conditions, limit, cursor);
}

async function listBoardColumn(
  status: PurchaseStatus,
  filterConditions: SQL[],
  limit: number,
): Promise<PurchaseRequest[]> {
  const conditions = [...filterConditions, eq(purchaseRequests.status, status)];

  const rows = await getDb()
    .select({ request: purchaseRequests, unitLabel: units.label })
    .from(purchaseRequests)
    .innerJoin(units, eq(purchaseRequests.unitId, units.id))
    .where(combineConditions(conditions))
    .orderBy(desc(purchaseRequests.updatedAt), desc(purchaseRequests.id))
    .limit(limit);

  return rows.map((row) => toPurchaseRequestDto(row.request, row.unitLabel));
}

/** Tablero kanban: hasta `limitPerColumn` recientes por estado. */
export async function getKanbanBoard(
  filters: AdminRequestFilters,
  limitPerColumn: number,
): Promise<AdminRequestsBoardResponse> {
  const filterConditions = buildFilterConditions(filters);

  const [solicitado, enRevision, enTransito, completado, projects] = await Promise.all([
    listBoardColumn('solicitado', filterConditions, limitPerColumn),
    listBoardColumn('en_revision', filterConditions, limitPerColumn),
    listBoardColumn('en_transito', filterConditions, limitPerColumn),
    listBoardColumn('completado', filterConditions, limitPerColumn),
    listProjectNames(),
  ]);

  return {
    columns: {
      solicitado,
      en_revision: enRevision,
      en_transito: enTransito,
      completado,
    },
    projects,
    generatedAt: new Date().toISOString(),
  };
}

/** Proyectos distintos para poblar el filtro de la UI (máx. 200). */
export async function listProjectNames(): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ project: purchaseRequests.project })
    .from(purchaseRequests)
    .orderBy(asc(purchaseRequests.project))
    .limit(PROJECTS_MAX);

  return rows.map((row) => row.project);
}

// ---------------------------------------------------------------------------
// Actualización admin (concurrencia optimista + auditoría)
// ---------------------------------------------------------------------------

const USER_AGENT_MAX_LENGTH = 512;

/** Quién ejecuta la actualización: usuario humano o token de agente (MCP). */
export interface PurchaseRequestActor {
  type: 'user' | 'agent';
  id: string;
}

export interface UpdatePurchaseRequestContext {
  id: string;
  actor: PurchaseRequestActor;
  input: UpdatePurchaseRequestInput;
  ip: string | null;
  userAgent: string | null;
}

export type UpdatePurchaseRequestResult =
  | { kind: 'updated'; response: UpdatePurchaseRequestResponse }
  | { kind: 'unchanged'; response: UpdatePurchaseRequestResponse }
  | { kind: 'not_found' }
  | { kind: 'conflict'; currentVersion: number };

/**
 * Actualiza estado/trazabilidad con concurrencia optimista por `version`.
 * La lectura, el `UPDATE` condicional y el evento de auditoría viven en una
 * sola transacción; si la carrera deja `affectedRows !== 1` se devuelve un
 * sentinela de conflicto (sin escribir) y la versión actual se relee fuera de
 * la transacción.
 */
export async function updatePurchaseRequest(
  ctx: UpdatePurchaseRequestContext,
): Promise<UpdatePurchaseRequestResult> {
  const result = await getDb().transaction(async (tx): Promise<UpdatePurchaseRequestResult> => {
    const [row] = await tx
      .select({ request: purchaseRequests, unitLabel: units.label })
      .from(purchaseRequests)
      .innerJoin(units, eq(purchaseRequests.unitId, units.id))
      .where(eq(purchaseRequests.id, ctx.id))
      .limit(1);

    if (!row) {
      return { kind: 'not_found' };
    }

    if (row.request.version !== ctx.input.version) {
      return { kind: 'conflict', currentVersion: row.request.version };
    }

    const plan = buildPurchaseRequestUpdatePlan(row.request, ctx.input, new Date());

    if (!plan.changed) {
      return {
        kind: 'unchanged',
        response: { request: toPurchaseRequestDto(row.request, row.unitLabel) },
      };
    }

    const [updateResult] = await tx
      .update(purchaseRequests)
      .set({
        status: plan.values.status,
        estimatedDeliveryDate: plan.values.estimatedDeliveryDate,
        receiptNumber: plan.values.receiptNumber,
        purchaseOrderNumber: plan.values.purchaseOrderNumber,
        comments: plan.values.comments,
        completedAt: plan.values.completedAt,
        overdueNotifiedAt: plan.values.overdueNotifiedAt,
        updatedAt: plan.values.updatedAt,
        version: plan.values.version,
      })
      .where(
        and(
          eq(purchaseRequests.id, ctx.id),
          eq(purchaseRequests.version, row.request.version),
          // Carrera con el cron: si `overdue_notified_at` cambió entre la
          // lectura y el update (el cron marcó la fila), `affectedRows` será 0
          // y se devuelve conflicto sin pisar la marca ni duplicar el evento.
          row.request.overdueNotifiedAt === null
            ? isNull(purchaseRequests.overdueNotifiedAt)
            : eq(purchaseRequests.overdueNotifiedAt, row.request.overdueNotifiedAt),
        ),
      );

    if (!updateResult || updateResult.affectedRows !== 1) {
      return { kind: 'conflict', currentVersion: ctx.input.version };
    }

    await tx.insert(purchaseRequestEvents).values({
      requestId: ctx.id,
      actorType: ctx.actor.type,
      actorId: ctx.actor.id,
      action: plan.action,
      fromStatus: plan.fromStatus,
      toStatus: plan.toStatus,
      changes: plan.changes,
      ip: ctx.ip,
      userAgent: ctx.userAgent ? ctx.userAgent.slice(0, USER_AGENT_MAX_LENGTH) : null,
    });

    const [updated] = await tx
      .select({ request: purchaseRequests, unitLabel: units.label })
      .from(purchaseRequests)
      .innerJoin(units, eq(purchaseRequests.unitId, units.id))
      .where(eq(purchaseRequests.id, ctx.id))
      .limit(1);

    if (!updated) {
      throw new Error('No se pudo releer la solicitud actualizada.');
    }

    return {
      kind: 'updated',
      response: { request: toPurchaseRequestDto(updated.request, updated.unitLabel) },
    };
  });

  if (result.kind === 'conflict') {
    const [fresh] = await getDb()
      .select({ version: purchaseRequests.version })
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, ctx.id))
      .limit(1);

    return { kind: 'conflict', currentVersion: fresh?.version ?? ctx.input.version };
  }

  return result;
}

// ---------------------------------------------------------------------------
// Exportación de cerradas
// ---------------------------------------------------------------------------

export interface ClosedExportResult {
  items: PurchaseRequest[];
  truncated: boolean;
}

/**
 * Exporta solicitudes cerradas aplicando los mismos filtros que la lista.
 * Orden `completedAt DESC, id DESC`; los `completedAt` nulos quedan al final
 * por el ordenamiento de MySQL. Pide `maxRows + 1` para detectar truncamiento.
 */
export async function exportClosedRequests(
  filters: AdminRequestFilters,
  maxRows: number,
): Promise<ClosedExportResult> {
  const conditions = buildFilterConditions(filters);

  conditions.push(eq(purchaseRequests.status, 'completado'));

  const rows = await getDb()
    .select({ request: purchaseRequests, unitLabel: units.label })
    .from(purchaseRequests)
    .innerJoin(units, eq(purchaseRequests.unitId, units.id))
    .where(combineConditions(conditions))
    .orderBy(desc(purchaseRequests.completedAt), desc(purchaseRequests.id))
    .limit(maxRows + 1);

  const truncated = rows.length > maxRows;
  const page = truncated ? rows.slice(0, maxRows) : rows;

  return {
    items: page.map((row) => toPurchaseRequestDto(row.request, row.unitLabel)),
    truncated,
  };
}
