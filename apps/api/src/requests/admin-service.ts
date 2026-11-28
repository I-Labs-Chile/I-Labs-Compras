import type {
  AdminRequestsBoardResponse,
  ListPurchaseRequestsResponse,
  PurchaseRequest,
  PurchaseStatus,
} from '@ilabs/compras-shared';
import { and, asc, desc, eq, gte, lt, lte, or, type SQL } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { purchaseRequests, units } from '../db/schema.js';
import { toPurchaseRequestDto } from './mapper.js';
import { encodeCursor } from './query.js';
import type { RequestCursor } from './service.js';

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
