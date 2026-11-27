import { randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_UNITS, type Currency } from '@ilabs/compras-shared';
import { eq, sql } from 'drizzle-orm';
import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadLocalEnv } from '../config/load-env.js';
import { closeDb, getDb, getPool } from './client.js';
import {
  idempotencyKeys,
  mcpTokens,
  purchaseRequestEvents,
  purchaseRequests,
  units,
  type NewPurchaseRequestRow,
} from './schema.js';

await loadLocalEnv();

const databaseUrl = process.env['DATABASE_URL'];
const hasDatabase = typeof databaseUrl === 'string' && databaseUrl.trim().length > 0;

// El usuario runtime es append-only y no tiene DELETE. La limpieza de tests
// (y las pruebas de admin) exigen un administrador real: no hay fallback a
// DATABASE_URL ni al migrador.
const adminUrl = process.env['DATABASE_ADMIN_URL'];
const hasAdmin = hasDatabase && typeof adminUrl === 'string' && adminUrl.trim().length > 0;

const createdRequestIds: string[] = [];
const createdTokenIds: string[] = [];

let adminPool: Pool | null = null;
// Se refresca en `beforeAll` con `SELECT DATABASE()`; el parseo de la URL es
// solo un fallback para decidir si la DB es segura para tests destructivos.
let adminDatabaseName: string | null = databaseNameFromUrl(adminUrl);

const AUDIT_UPDATE_TRIGGER = 'purchase_request_events_no_update';
const AUDIT_DELETE_TRIGGER = 'purchase_request_events_no_delete';

function buildRequest(
  id: string,
  overrides: Partial<NewPurchaseRequestRow> = {},
): NewPurchaseRequestRow {
  return {
    id,
    requesterId: 'integration-test-user',
    requesterEmail: 'integration@i-labs.cl',
    itemName: 'Artículo de prueba',
    purpose: 'Validar esquema y constraints',
    project: 'CI',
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

function newTokenHash(): string {
  return randomBytes(32).toString('hex');
}

async function insertEvent(requestId: string): Promise<void> {
  await getDb().insert(purchaseRequestEvents).values({
    requestId,
    actorType: 'system',
    actorId: 'integration-test',
    action: 'created',
    changes: {},
  });
}

interface MysqlErrorDetails {
  code?: string | undefined;
  errno?: number | undefined;
}

function mysqlErrorOf(error: unknown): MysqlErrorDetails {
  // Drizzle envuelve el error de mysql2 en `DrizzleQueryError`; el código
  // nativo (`ER_*`/`errno`) vive en la cadena de `cause`.
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== 'object' || current === null) {
      break;
    }

    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };

    if (typeof candidate.code === 'string' || typeof candidate.errno === 'number') {
      return {
        code: typeof candidate.code === 'string' ? candidate.code : undefined,
        errno: typeof candidate.errno === 'number' ? candidate.errno : undefined,
      };
    }

    current = candidate.cause;
  }

  return { code: undefined, errno: undefined };
}

/**
 * Ejecuta una operación que debe fallar con alguno de los códigos MySQL
 * esperados. Acepta por nombre (`ER_*`) o por número (`errno`).
 */
async function expectMysqlError(
  operation: () => Promise<unknown>,
  expected: MysqlErrorDetails[],
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    const { code, errno } = mysqlErrorOf(error);
    const matches = expected.some(
      (candidate) =>
        (candidate.code !== undefined && candidate.code === code) ||
        (candidate.errno !== undefined && candidate.errno === errno),
    );

    expect(matches, `Error MySQL inesperado: code=${String(code)} errno=${String(errno)}`).toBe(
      true,
    );

    return;
  }

  throw new Error('Se esperaba un error de MySQL, pero la operación tuvo éxito.');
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

function normalizeSqlText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeSecuritySql(value: string): string {
  return normalizeSqlText(value).toUpperCase();
}

function destructiveTestsEnabled(): boolean {
  return (
    process.env['ALLOW_DESTRUCTIVE_DB_TESTS'] === '1' &&
    isSafeDestructiveDatabase(adminDatabaseName)
  );
}

function assertDestructiveTestsAllowed(): void {
  if (!destructiveTestsEnabled()) {
    throw new Error(
      `withAuditDeleteTriggerDropped bloqueado: requiere ALLOW_DESTRUCTIVE_DB_TESTS=1 y una base compras/test (actual: ${adminDatabaseName ?? 'desconocida'}).`,
    );
  }
}

interface TriggerDefinitionRow extends RowDataPacket {
  trigger_name: string;
  event_manipulation: string;
  action_timing: string;
  action_statement: string;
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
 * La purga de auditoría exige un procedimiento explícito: el trigger
 * `purchase_request_events_no_delete` bloquea DELETE incluso para el admin.
 *
 * Guardas fail-safe:
 *   - exige `ALLOW_DESTRUCTIVE_DB_TESTS=1` y una base `compras`/test;
 *   - captura la definición real del trigger (`ACTION_STATEMENT`) antes de
 *     dropearlo y la recrea exactamente en `finally`;
 *   - verifica nombre, evento, timing y cuerpo después de restaurar.
 *
 * En producción este mismo patrón (drop temporal + job admin) debe usarse solo
 * desde un procedimiento de mantenimiento auditado, nunca desde el runtime.
 */
async function withAuditDeleteTriggerDropped<T>(
  pool: Pool,
  operation: () => Promise<T>,
): Promise<T> {
  assertDestructiveTestsAllowed();

  const trigger = await captureTriggerDefinition(pool, AUDIT_DELETE_TRIGGER);
  await pool.query(`DROP TRIGGER ${AUDIT_DELETE_TRIGGER}`);

  try {
    return await operation();
  } finally {
    await restoreTriggerDefinition(pool, trigger);
  }
}

describe.skipIf(!hasDatabase)('integración MySQL', () => {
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

  it('tiene las unidades del seed, incluida n/a y 100to', async () => {
    const db = getDb();
    const rows = await db.select({ id: units.id }).from(units);
    const ids = new Set(rows.map((row) => row.id));

    for (const unit of DEFAULT_UNITS) {
      expect(ids.has(unit.id), `Falta la unidad ${unit.id}`).toBe(true);
    }

    expect(ids.has('n/a')).toBe(true);
    expect(ids.has('100to')).toBe(true);
  });

  it('inserta una solicitud válida con status solicitado y version 1', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(buildRequest(id));

    const [row] = await db.select().from(purchaseRequests).where(eq(purchaseRequests.id, id));

    expect(row).toBeDefined();
    expect(row?.status).toBe('solicitado');
    expect(row?.version).toBe(1);
  });

  it('rechaza urgencia fuera del rango 1..5', async () => {
    const db = getDb();

    for (const urgency of [0, 6]) {
      const id = newRequestId();

      await expect(
        db.insert(purchaseRequests).values(buildRequest(id, { urgency })),
      ).rejects.toThrow();
    }
  });

  it('rechaza cantidad cero o negativa por check', async () => {
    const db = getDb();

    for (const quantity of ['0', '-1']) {
      const id = newRequestId();

      await expect(
        db.insert(purchaseRequests).values(buildRequest(id, { quantity })),
      ).rejects.toThrow();
    }
  });

  it('rechaza valor estimado negativo por check', async () => {
    const db = getDb();
    const id = newRequestId();

    await expect(
      db.insert(purchaseRequests).values(buildRequest(id, { estimatedTotal: '-1.00' })),
    ).rejects.toThrow();
  });

  it('rechaza una moneda fuera del enum', async () => {
    const db = getDb();
    const id = newRequestId();

    await expect(
      db.insert(purchaseRequests).values(buildRequest(id, { currency: 'XXX' as Currency })),
    ).rejects.toThrow();
  });

  it('no colisiona la misma key de idempotencia con distinto actor_id', async () => {
    const db = getDb();
    const requestId = newRequestId();
    const key = `idem-${randomUUID()}`;

    await db.insert(purchaseRequests).values(buildRequest(requestId));

    const base = {
      operation: 'create_purchase_request',
      key,
      requestId,
      response: { ok: true },
      expiresAt: new Date(Date.now() + 60_000),
    };

    await db.insert(idempotencyKeys).values({
      ...base,
      id: randomUUID(),
      actorType: 'user',
      actorId: 'actor-a',
    });
    await db.insert(idempotencyKeys).values({
      ...base,
      id: randomUUID(),
      actorType: 'user',
      actorId: 'actor-b',
    });

    const rows = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key));

    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.actorId))).toEqual(new Set(['actor-a', 'actor-b']));
  });

  it('rechaza duplicado de actor_type/actor_id/operation/key', async () => {
    const db = getDb();
    const requestId = newRequestId();
    const key = `idem-${randomUUID()}`;

    await db.insert(purchaseRequests).values(buildRequest(requestId));

    const values = {
      actorType: 'user' as const,
      actorId: 'actor-a',
      operation: 'create_purchase_request',
      key,
      requestId,
      response: { ok: true },
      expiresAt: new Date(Date.now() + 60_000),
    };

    await db.insert(idempotencyKeys).values({ ...values, id: randomUUID() });

    await expect(
      db.insert(idempotencyKeys).values({ ...values, id: randomUUID() }),
    ).rejects.toThrow();
  });

  it('SHOW TRIGGERS lista ambos triggers con evento, timing y cuerpo append-only', async () => {
    if (!adminPool) {
      throw new Error('Falta DATABASE_ADMIN_URL para inspeccionar los triggers.');
    }

    const [rows] = await adminPool.query<RowDataPacket[]>('SHOW TRIGGERS');
    const expected = {
      [AUDIT_UPDATE_TRIGGER]: 'UPDATE',
      [AUDIT_DELETE_TRIGGER]: 'DELETE',
    } as const;

    for (const [name, event] of Object.entries(expected)) {
      const row = rows.find(
        (candidate) => String((candidate as Record<string, unknown>)['Trigger'] ?? '') === name,
      );

      expect(row, `Falta el trigger ${name}`).toBeDefined();

      const record = row as Record<string, unknown>;

      expect(String(record['Event'] ?? '').toUpperCase()).toBe(event);
      expect(String(record['Timing'] ?? '').toUpperCase()).toBe('BEFORE');
      expect(normalizeSecuritySql(String(record['Statement'] ?? ''))).toContain(
        "SIGNAL SQLSTATE '45000'",
      );
    }
  });

  it('el runtime no puede DELETE en purchase_request_events', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(buildRequest(id));
    await insertEvent(id);

    // 1142 si el runtime no tiene DELETE; 1644 si conserva el grant y lo frena
    // el trigger. Ambos son resultados seguros.
    await expectMysqlError(
      () => db.execute(sql`DELETE FROM purchase_request_events WHERE request_id = ${id}`),
      [
        { code: 'ER_TABLEACCESS_DENIED_ERROR', errno: 1142 },
        { code: 'ER_SIGNAL_EXCEPTION', errno: 1644 },
      ],
    );
  });

  it('el runtime no puede UPDATE en purchase_request_events', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(buildRequest(id));
    await insertEvent(id);

    await expectMysqlError(
      () =>
        db.execute(
          sql`UPDATE purchase_request_events SET action = 'tampered' WHERE request_id = ${id}`,
        ),
      [
        { code: 'ER_TABLEACCESS_DENIED_ERROR', errno: 1142 },
        { code: 'ER_SIGNAL_EXCEPTION', errno: 1644 },
      ],
    );
  });

  it('el runtime no puede DELETE en purchase_requests', async () => {
    const db = getDb();
    const id = newRequestId();

    await db.insert(purchaseRequests).values(buildRequest(id));

    await expectMysqlError(
      () => db.execute(sql`DELETE FROM purchase_requests WHERE id = ${id}`),
      [{ code: 'ER_TABLEACCESS_DENIED_ERROR', errno: 1142 }],
    );
  });

  it('el runtime no puede TRUNCATE purchase_request_events (sin DDL)', async () => {
    // TRUNCATE exige DROP. Sin DDL el runtime no puede vaciar la auditoría.
    // Si este test falla porque TRUNCATE tuvo éxito, verify-security también
    // fallaría y el gate estaría roto.
    await expectMysqlError(
      () => getPool().query('TRUNCATE TABLE purchase_request_events'),
      [{ code: 'ER_TABLEACCESS_DENIED_ERROR', errno: 1142 }],
    );
  });

  it.skipIf(!hasAdmin)('el runtime no puede DROP TRIGGER (sin DDL)', async () => {
    if (!adminPool) {
      throw new Error('Falta DATABASE_ADMIN_URL para capturar/restaurar el trigger.');
    }

    // Capturamos la definición real para poder restaurarla si el runtime
    // tuviera DDL y el DROP llegara a ejecutarse. En el estado correcto el
    // DROP se rechaza con 1142 y el trigger queda intacto.
    const trigger = await captureTriggerDefinition(adminPool, AUDIT_UPDATE_TRIGGER);

    try {
      await expectMysqlError(
        () => getPool().query(`DROP TRIGGER ${AUDIT_UPDATE_TRIGGER}`),
        [{ code: 'ER_TABLEACCESS_DENIED_ERROR', errno: 1142 }],
      );
    } finally {
      const [existing] = await adminPool.query<RowDataPacket[]>(
        `SELECT TRIGGER_NAME
         FROM information_schema.TRIGGERS
         WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = ?`,
        [AUDIT_UPDATE_TRIGGER],
      );

      if (existing.length === 0) {
        // Solo ocurre si el runtime tenía DDL: restauramos para no romper la
        // suite; el test igual falla por el expectMysqlError de arriba.
        await restoreTriggerDefinition(adminPool, trigger);
      }
    }
  });

  it.skipIf(!hasAdmin)(
    'el admin no puede UPDATE en purchase_request_events (trigger 1644)',
    async () => {
      if (!adminPool) {
        throw new Error('Falta DATABASE_ADMIN_URL para la prueba de admin.');
      }

      const id = newRequestId();

      await getDb().insert(purchaseRequests).values(buildRequest(id));
      await insertEvent(id);

      await expectMysqlError(
        () =>
          adminPool!.query('UPDATE purchase_request_events SET action = ? WHERE request_id = ?', [
            'tampered',
            id,
          ]),
        [{ code: 'ER_SIGNAL_EXCEPTION', errno: 1644 }],
      );
    },
  );

  it.skipIf(!hasAdmin)(
    'el admin no puede DELETE en purchase_request_events (trigger 1644)',
    async () => {
      if (!adminPool) {
        throw new Error('Falta DATABASE_ADMIN_URL para la prueba de admin.');
      }

      const id = newRequestId();

      await getDb().insert(purchaseRequests).values(buildRequest(id));
      await insertEvent(id);

      await expectMysqlError(
        () => adminPool!.query('DELETE FROM purchase_request_events WHERE request_id = ?', [id]),
        [{ code: 'ER_SIGNAL_EXCEPTION', errno: 1644 }],
      );
    },
  );

  it.skipIf(!hasAdmin)(
    'el admin no puede borrar una solicitud con eventos por ON DELETE RESTRICT (1451)',
    async () => {
      if (!adminPool) {
        throw new Error('Falta DATABASE_ADMIN_URL para la prueba de admin.');
      }

      const id = newRequestId();

      await getDb().insert(purchaseRequests).values(buildRequest(id));
      await insertEvent(id);

      await expectMysqlError(
        () => adminPool!.query('DELETE FROM purchase_requests WHERE id = ?', [id]),
        [{ code: 'ER_ROW_IS_REFERENCED_2', errno: 1451 }],
      );
    },
  );

  it('rechaza scopes con distinta capitalización por colación ascii_bin', async () => {
    const db = getDb();
    const [collationRows] = await getPool().query<RowDataPacket[]>(
      `SELECT COLLATION_NAME AS collation_name
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'mcp_tokens'
         AND COLUMN_NAME = 'scopes'`,
    );

    expect(collationRows[0]?.['collation_name']).toBe('ascii_bin');

    const tokenId = randomUUID();
    createdTokenIds.push(tokenId);

    await db.insert(mcpTokens).values({
      id: tokenId,
      name: 'scope-case-test',
      tokenHash: newTokenHash(),
      scopes: 'compras:read',
      createdBy: 'integration-test',
      expiresAt: new Date(Date.now() + 60_000),
    });

    // La comparación es case-sensitive: una variante en mayúsculas no matchea.
    const rows = await db
      .select({ id: mcpTokens.id })
      .from(mcpTokens)
      .where(eq(mcpTokens.scopes, 'COMPRAS:READ'));

    expect(rows).toHaveLength(0);

    // El CHECK de allowlist usa la misma colación: la variante se rechaza.
    await expect(
      db.insert(mcpTokens).values({
        id: randomUUID(),
        name: 'scope-case-test-upper',
        tokenHash: newTokenHash(),
        scopes: 'COMPRAS:READ',
        createdBy: 'integration-test',
        expiresAt: new Date(Date.now() + 60_000),
      }),
    ).rejects.toThrow();
  });

  afterAll(async () => {
    if (!hasDatabase) {
      return;
    }

    try {
      if (hasAdmin && adminPool) {
        if (createdTokenIds.length > 0) {
          const tokenPlaceholders = createdTokenIds.map(() => '?').join(', ');
          await adminPool.query(
            `DELETE FROM mcp_tokens WHERE id IN (${tokenPlaceholders})`,
            createdTokenIds,
          );
        }

        if (createdRequestIds.length > 0) {
          const placeholders = createdRequestIds.map(() => '?').join(', ');

          await adminPool.query(
            `DELETE FROM idempotency_keys WHERE request_id IN (${placeholders})`,
            createdRequestIds,
          );

          if (destructiveTestsEnabled()) {
            // La auditoría solo se puede purgar con el trigger de DELETE
            // dropeado (capturado y restaurado exactamente por el helper).
            await withAuditDeleteTriggerDropped(adminPool, async () => {
              await adminPool!.query(
                `DELETE FROM purchase_request_events WHERE request_id IN (${placeholders})`,
                createdRequestIds,
              );
            });

            await adminPool.query(
              `DELETE FROM purchase_requests WHERE id IN (${placeholders})`,
              createdRequestIds,
            );
          } else {
            // Sin permiso explícito no se dropea el trigger: se omiten las
            // solicitudes/eventos y se avisa. La DB de test no queda limpia.
            console.warn(
              '[db.integration.test] ALLOW_DESTRUCTIVE_DB_TESTS!=1 o base no segura: se omiten DELETE de auditoría/solicitudes.',
            );
          }
        }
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
