import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadLocalEnv } from '../config/load-env.js';
import { closeDb, getDb } from '../db/client.js';
import {
  purchaseRequestEvents,
  purchaseRequests,
  type NewPurchaseRequestRow,
} from '../db/schema.js';
import { scanOverdueRequests } from './overdue-service.js';

await loadLocalEnv();

const databaseUrl = process.env['DATABASE_URL'];
const adminUrl = process.env['DATABASE_ADMIN_URL'];
const hasDatabase = typeof databaseUrl === 'string' && databaseUrl.trim().length > 0;
const hasAdmin = hasDatabase && typeof adminUrl === 'string' && adminUrl.trim().length > 0;

const AUDIT_DELETE_TRIGGER = 'purchase_request_events_no_delete';

// Fechas reservadas para los tests (año 2098); el scanner global solo marca
// fechas anteriores a `todayIso`, así que estas filas no interfieren con datos
// reales. El aislamiento principal lo da `TEST_REQUESTER_ID`: cada corrida se
// acota a estas solicitudes y no depende de que no existan otras vencidas.
const TEST_TODAY = '2098-01-02';
const TEST_ESTIMATE = '2098-01-01';
const TEST_REQUESTER_ID = 'overdue-integration-user';

const createdRequestIds: string[] = [];

let adminPool: Pool | null = null;
let adminDatabaseName: string | null = databaseNameFromUrl(adminUrl);

function buildRequest(
  id: string,
  overrides: Partial<NewPurchaseRequestRow> = {},
): NewPurchaseRequestRow {
  return {
    id,
    requesterId: TEST_REQUESTER_ID,
    requesterEmail: 'overdue-integration@i-labs.cl',
    itemName: 'Artículo vencido de prueba',
    purpose: 'Validar el scanner de vencidas',
    project: 'CI-OVERDUE',
    estimatedTotal: '1000.00',
    currency: 'CLP',
    quantity: '1.000',
    unitId: 'un',
    urgency: 3,
    ...overrides,
  };
}

function newRequestId(): string {
  const id = randomUUID();
  createdRequestIds.push(id);

  return id;
}

function databaseNameFromUrl(url: string | undefined): string | null {
  if (!url) {
    return null;
  }

  try {
    const pathname = new URL(url).pathname.replace(/^\/+/, '');
    const name = pathname.split('/')[0];

    return name ? decodeURIComponent(name) : null;
  } catch {
    return null;
  }
}

function isSafeDestructiveDatabase(name: string | null): boolean {
  if (!name) {
    return false;
  }

  return name === 'compras' || name.toLowerCase().includes('test');
}

function destructiveTestsEnabled(): boolean {
  return (
    process.env['ALLOW_DESTRUCTIVE_DB_TESTS'] === '1' &&
    isSafeDestructiveDatabase(adminDatabaseName)
  );
}

interface TriggerDefinitionRow extends RowDataPacket {
  trigger_name: string;
  event_manipulation: string;
  action_timing: string;
  action_statement: string;
}

function normalizeSqlText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

async function captureTriggerDefinition(pool: Pool, name: string): Promise<TriggerDefinitionRow> {
  const [rows] = await pool.query<TriggerDefinitionRow[]>(
    `SELECT
       TRIGGER_NAME AS trigger_name,
       EVENT_MANIPULATION AS event_manipulation,
       ACTION_TIMING AS action_timing,
       ACTION_STATEMENT AS action_statement
     FROM information_schema.TRIGGERS
     WHERE TRIGGER_SCHEMA = DATABASE()
       AND TRIGGER_NAME = ?`,
    [name],
  );

  const row = rows[0];

  if (!row) {
    throw new Error(`No existe el trigger ${name}: no se puede capturar ni restaurar.`);
  }

  return row;
}

async function restoreTriggerDefinition(pool: Pool, trigger: TriggerDefinitionRow): Promise<void> {
  if (!/^[A-Za-z0-9_]+$/.test(trigger.trigger_name)) {
    throw new Error(`Nombre de trigger inválido: ${trigger.trigger_name}`);
  }

  const timing = trigger.action_timing.toUpperCase();
  const event = trigger.event_manipulation.toUpperCase();

  if (timing !== 'BEFORE' || (event !== 'UPDATE' && event !== 'DELETE')) {
    throw new Error(`Definición de trigger inesperada: ${timing} ${event}`);
  }

  await pool.query(
    `CREATE TRIGGER ${trigger.trigger_name} ${timing} ${event}
     ON purchase_request_events
     FOR EACH ROW ${trigger.action_statement}`,
  );

  const restored = await captureTriggerDefinition(pool, trigger.trigger_name);

  expect(restored.event_manipulation.toUpperCase()).toBe(event);
  expect(restored.action_timing.toUpperCase()).toBe(timing);
  expect(normalizeSqlText(restored.action_statement)).toBe(
    normalizeSqlText(trigger.action_statement),
  );
}

/**
 * Purga de auditoría para el cleanup: el trigger append-only bloquea DELETE
 * incluso para el admin, así que se captura y restaura su definición exacta.
 * Solo se ejecuta con ALLOW_DESTRUCTIVE_DB_TESTS=1 y una base segura.
 */
async function withAuditDeleteTriggerDropped<T>(
  pool: Pool,
  operation: () => Promise<T>,
): Promise<T> {
  if (!destructiveTestsEnabled()) {
    throw new Error(
      `Cleanup bloqueado: requiere ALLOW_DESTRUCTIVE_DB_TESTS=1 y una base compras/test (actual: ${adminDatabaseName ?? 'desconocida'}).`,
    );
  }

  const trigger = await captureTriggerDefinition(pool, AUDIT_DELETE_TRIGGER);
  await pool.query(`DROP TRIGGER ${AUDIT_DELETE_TRIGGER}`);

  try {
    return await operation();
  } finally {
    await restoreTriggerDefinition(pool, trigger);
  }
}

/** `changes` es json: mysql2 puede devolver un objeto o un string. */
function parseChanges(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);

      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Cambios ilegibles: se devuelve vacío para que el expect falle claro.
    }
  }

  return {};
}

describe.skipIf(!hasDatabase)('scanOverdueRequests (integración)', () => {
  beforeAll(async () => {
    if (hasAdmin && adminUrl) {
      adminPool = createPool({ uri: adminUrl, connectionLimit: 1 });

      const [rows] = await adminPool.query<RowDataPacket[]>('SELECT DATABASE() AS db');
      const actual = rows[0]?.['db'];

      if (typeof actual === 'string' && actual.length > 0) {
        adminDatabaseName = actual;
      }
    }
  });

  it('marca una vencida, registra evento system y conserva updated_at/version', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(
      buildRequest(id, {
        estimatedDeliveryDate: TEST_ESTIMATE,
        status: 'en_revision',
      }),
    );

    const [before] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(before).toBeDefined();

    const result = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(result.claimed).toBeGreaterThanOrEqual(1);
    expect(result.errors).toBe(0);

    const [after] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(after?.overdueNotifiedAt).not.toBeNull();
    expect(after?.version).toBe(before?.version);
    expect(after?.updatedAt.getTime()).toBe(before?.updatedAt.getTime());

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(1);

    const [event] = events;

    expect(event).toMatchObject({
      actorType: 'system',
      actorId: 'cron:overdue',
      action: 'overdue_notified',
      fromStatus: 'en_revision',
      toStatus: 'en_revision',
      ip: null,
      userAgent: null,
    });
    expect(parseChanges(event?.changes)).toMatchObject({
      estimatedDeliveryDate: TEST_ESTIMATE,
      daysOverdue: 1,
    });
  });

  it('es idempotente: una segunda ejecución no duplica el evento', async () => {
    const db = getDb();
    const id = newRequestId();

    await db
      .insert(purchaseRequests)
      .values(buildRequest(id, { estimatedDeliveryDate: TEST_ESTIMATE }));

    const first = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(first.claimed).toBeGreaterThanOrEqual(1);

    const second = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(second.claimed).toBe(0);
    expect(second.errors).toBe(0);

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(1);
  });

  it('dos ejecuciones concurrentes no duplican el evento', async () => {
    const db = getDb();
    const id = newRequestId();

    await db
      .insert(purchaseRequests)
      .values(buildRequest(id, { estimatedDeliveryDate: TEST_ESTIMATE }));

    const [first, second] = await Promise.all([
      scanOverdueRequests({ todayIso: TEST_TODAY, requesterId: TEST_REQUESTER_ID }),
      scanOverdueRequests({ todayIso: TEST_TODAY, requesterId: TEST_REQUESTER_ID }),
    ]);

    expect(first.errors).toBe(0);
    expect(second.errors).toBe(0);

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    // El lock + la condición `overdue_notified_at IS NULL` garantizan que la
    // fila se reclama una sola vez aunque ambas corridas la vean candidata.
    expect(events).toHaveLength(1);
  });

  it('no marca una solicitud completada', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(
      buildRequest(id, {
        estimatedDeliveryDate: TEST_ESTIMATE,
        status: 'completado',
        completedAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    );

    await scanOverdueRequests({ todayIso: TEST_TODAY, requesterId: TEST_REQUESTER_ID });

    const [row] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(row?.overdueNotifiedAt).toBeNull();

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(0);
  });

  it('dryRun no escribe la marca ni el evento', async () => {
    const db = getDb();
    const id = newRequestId();

    await db
      .insert(purchaseRequests)
      .values(buildRequest(id, { estimatedDeliveryDate: TEST_ESTIMATE }));

    const result = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      dryRun: true,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(result.claimed).toBeGreaterThanOrEqual(1);
    expect(result.skipped).toBe(0);
    expect(result.errors).toBe(0);

    const [row] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(row?.overdueNotifiedAt).toBeNull();

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(0);
  });

  it('no marca una fecha futura respecto de TEST_TODAY', async () => {
    const db = getDb();
    const id = newRequestId();

    await db
      .insert(purchaseRequests)
      .values(buildRequest(id, { estimatedDeliveryDate: '2098-01-03' }));

    const result = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(result.errors).toBe(0);

    const [row] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(row?.overdueNotifiedAt).toBeNull();

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(0);
  });

  it('no marca una solicitud sin fecha estimada', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(buildRequest(id, { estimatedDeliveryDate: null }));

    const result = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(result.errors).toBe(0);

    const [row] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(row?.overdueNotifiedAt).toBeNull();

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(0);
  });

  it('no re-marca ni duplica una solicitud ya notificada', async () => {
    const db = getDb();
    const id = newRequestId();
    const notifiedAt = new Date('2098-01-01T12:00:00.000Z');

    await db.insert(purchaseRequests).values(
      buildRequest(id, {
        estimatedDeliveryDate: TEST_ESTIMATE,
        overdueNotifiedAt: notifiedAt,
      }),
    );

    const result = await scanOverdueRequests({
      todayIso: TEST_TODAY,
      requesterId: TEST_REQUESTER_ID,
    });

    expect(result.claimed).toBe(0);
    expect(result.errors).toBe(0);

    const [row] = await db
      .select()
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1);

    expect(row?.overdueNotifiedAt?.getTime()).toBe(notifiedAt.getTime());

    const events = await db
      .select()
      .from(purchaseRequestEvents)
      .where(eq(purchaseRequestEvents.requestId, id));

    expect(events).toHaveLength(0);
  });

  afterAll(async () => {
    if (!hasDatabase) {
      return;
    }

    try {
      if (adminPool && destructiveTestsEnabled() && createdRequestIds.length > 0) {
        const placeholders = createdRequestIds.map(() => '?').join(', ');

        if (createdRequestIds.length > 0) {
          await withAuditDeleteTriggerDropped(adminPool, async () => {
            await adminPool!.query(
              `DELETE FROM purchase_request_events WHERE request_id IN (${placeholders})`,
              createdRequestIds,
            );
          });
        }

        await adminPool.query(
          `DELETE FROM purchase_requests WHERE id IN (${placeholders})`,
          createdRequestIds,
        );
      } else if (createdRequestIds.length > 0) {
        console.warn(
          '[overdue-service.test] cleanup omitido: requiere ALLOW_DESTRUCTIVE_DB_TESTS=1 y una base compras/test.',
        );
      }
    } finally {
      if (adminPool) {
        await adminPool.end();
        adminPool = null;
      }

      await closeDb();
    }
  });
});
