import { createPool, type RowDataPacket } from 'mysql2/promise';
import { getEnv } from '../config/env.js';
import { loadLocalEnv } from '../config/load-env.js';
import {
  affectsDatabase,
  affectsTable,
  isRuntimeDdlAllowed,
  resolveExpectedDatabase,
} from './grant-utils.js';

/**
 * Verificación obligatoria de seguridad de la base de datos (fail-closed).
 *
 * Control primario: `purchase_request_events` debe ser append-only por
 * triggers. El verificador falla (exit 1) si falta algún trigger, si su
 * evento/timing/cuerpo no es el esperado, si el runtime conserva privilegios
 * DDL, o si la base no es `compras` / las conexiones apuntan a bases distintas.
 *
 * ¿Por qué DDL es fatal? Los triggers bloquean DML fila a fila, pero un
 * runtime con `DROP`/`TRIGGER`/`ALL PRIVILEGES` puede hacer `TRUNCATE` o
 * `DROP TRIGGER` y romper append-only. Por eso `db:grants` (o provisioning
 * equivalente del panel) es obligatorio antes del deploy.
 *
 * Excepción explícita: si `ALLOW_RUNTIME_DDL=1`, el DDL del runtime deja de
 * ser fatal y pasa a ser una advertencia fuerte. Es un escape aceptado para
 * un one-off de Hostinger shared donde no se puede crear un usuario DML-only.
 * El flag NO salta los chequeos de triggers, nombre de base ni URLs: solo
 * convierte el DDL en advertencia.
 *
 * Se usan dos conexiones:
 *   - migrador/admin (`DATABASE_MIGRATION_URL` o `DATABASE_ADMIN_URL`): lee
 *     `information_schema.TRIGGERS` con `ACTION_STATEMENT` y valida triggers.
 *   - runtime (`DATABASE_URL`): `SHOW GRANTS` + `DATABASE()` para verificar
 *     que no tenga DDL y que apunte a la misma base.
 */

await loadLocalEnv();

const REQUIRED_DATABASE = resolveExpectedDatabase(process.env['EXPECTED_DATABASE']);
const ALLOW_RUNTIME_DDL = isRuntimeDdlAllowed(process.env['ALLOW_RUNTIME_DDL']);

const REQUIRED_TRIGGERS = {
  purchase_request_events_no_update: 'UPDATE',
  purchase_request_events_no_delete: 'DELETE',
} as const;

type RequiredTrigger = keyof typeof REQUIRED_TRIGGERS;

interface TriggerRow extends RowDataPacket {
  trigger_name: string;
  event_manipulation: string;
  action_timing: string;
  action_statement: string;
}

interface DatabaseRow extends RowDataPacket {
  db: string | null;
}

interface GrantRow extends RowDataPacket {
  [key: string]: unknown;
}

const DDL_PRIVILEGES = new Set([
  'ALL PRIVILEGES',
  'CREATE',
  'ALTER',
  'DROP',
  'INDEX',
  'REFERENCES',
  'TRIGGER',
]);

const WRITE_PRIVILEGES = new Set(['ALL PRIVILEGES', 'UPDATE', 'DELETE']);

function normalizeSql(statement: string): string {
  return statement.replace(/\s+/g, ' ').trim().toUpperCase();
}

function parseGrant(line: string): { privileges: string[]; target: string } | null {
  // Formato: GRANT <priv>[, <priv>...] ON <target> TO <user> [WITH GRANT OPTION]
  const match = /^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+/i.exec(line.trim());

  if (!match) {
    return null;
  }

  const privileges = (match[1] ?? '')
    .split(',')
    .map((privilege) => privilege.trim().toUpperCase())
    .filter((privilege) => privilege.length > 0);
  const target = (match[2] ?? '').trim();

  return { privileges, target };
}

async function main(): Promise<void> {
  const { DATABASE_URL, DATABASE_MIGRATION_URL } = getEnv();
  // `DATABASE_ADMIN_URL` es un secreto de shell one-off: no vive en env.ts.
  const adminUrl = DATABASE_MIGRATION_URL ?? process.env['DATABASE_ADMIN_URL'];

  if (!adminUrl) {
    throw new Error(
      'db:verify-security necesita DATABASE_MIGRATION_URL o DATABASE_ADMIN_URL para leer information_schema.TRIGGERS: el usuario runtime (compras_app) no tiene privilegio TRIGGER y no puede verlos.',
    );
  }

  if (!DATABASE_URL) {
    throw new Error(
      'DATABASE_URL no está configurada: se necesita la conexión runtime para revisar grants y la base seleccionada.',
    );
  }

  const adminPool = createPool({ uri: adminUrl, connectionLimit: 1 });
  const runtimePool = createPool({ uri: DATABASE_URL, connectionLimit: 1 });

  try {
    const errors: string[] = [];

    // 1. Bases de datos: admin/migrador y runtime deben coincidir y ser compras.
    const [adminDatabaseRows] = await adminPool.query<DatabaseRow[]>('SELECT DATABASE() AS db');
    const [runtimeDatabaseRows] = await runtimePool.query<DatabaseRow[]>('SELECT DATABASE() AS db');
    const adminDatabase = adminDatabaseRows[0]?.db ?? null;
    const runtimeDatabase = runtimeDatabaseRows[0]?.db ?? null;

    if (!adminDatabase) {
      errors.push('La conexión de migrador/admin no tiene una base de datos seleccionada.');
    } else if (adminDatabase.toLowerCase() !== REQUIRED_DATABASE) {
      errors.push(
        `La conexión de migrador/admin apunta a "${adminDatabase}"; se exige "${REQUIRED_DATABASE}".`,
      );
    }

    if (!runtimeDatabase) {
      errors.push('La conexión runtime no tiene una base de datos seleccionada.');
    } else if (runtimeDatabase.toLowerCase() !== REQUIRED_DATABASE) {
      errors.push(
        `La conexión runtime apunta a "${runtimeDatabase}"; se exige "${REQUIRED_DATABASE}".`,
      );
    }

    if (adminDatabase && runtimeDatabase && adminDatabase !== runtimeDatabase) {
      errors.push(
        `Las conexiones apuntan a bases distintas (admin="${adminDatabase}", runtime="${runtimeDatabase}").`,
      );
    }

    // 2. Triggers append-only: nombre, evento, timing y cuerpo.
    const [triggerRows] = await adminPool.query<TriggerRow[]>(
      `SELECT
         TRIGGER_NAME AS trigger_name,
         EVENT_MANIPULATION AS event_manipulation,
         ACTION_TIMING AS action_timing,
         ACTION_STATEMENT AS action_statement
       FROM information_schema.TRIGGERS
       WHERE TRIGGER_SCHEMA = DATABASE()
         AND EVENT_OBJECT_TABLE = 'purchase_request_events'`,
    );

    const foundTriggers = new Map<string, TriggerRow>(
      triggerRows.map((row) => [row.trigger_name, row]),
    );

    for (const [name, expectedEvent] of Object.entries(REQUIRED_TRIGGERS) as [
      RequiredTrigger,
      string,
    ][]) {
      const row = foundTriggers.get(name);

      if (!row) {
        errors.push(`${name} (faltante)`);
        continue;
      }

      if (
        row.event_manipulation.toUpperCase() !== expectedEvent ||
        row.action_timing.toUpperCase() !== 'BEFORE'
      ) {
        errors.push(
          `${name} (esperado BEFORE ${expectedEvent}, encontrado ${row.action_timing} ${row.event_manipulation})`,
        );
        continue;
      }

      if (!normalizeSql(row.action_statement).includes("SIGNAL SQLSTATE '45000'")) {
        errors.push(
          `${name} (cuerpo sin SIGNAL SQLSTATE '45000': ${normalizeSql(row.action_statement)})`,
        );
      }
    }

    // 3. Grants del runtime: DDL es fatal; UPDATE/DELETE de auditoría advierte.
    const [grantRows] = await runtimePool.query<GrantRow[]>('SHOW GRANTS FOR CURRENT_USER()');
    const grants = grantRows.flatMap((row) =>
      Object.values(row).filter((value): value is string => typeof value === 'string'),
    );

    const ddlGrants: string[] = [];
    const eventWriteGrants: string[] = [];

    for (const line of grants) {
      const parsed = parseGrant(line);

      if (!parsed) {
        continue;
      }

      const { privileges, target } = parsed;
      const database = runtimeDatabase ?? REQUIRED_DATABASE;

      if (
        affectsDatabase(target, database) &&
        privileges.some((privilege) => DDL_PRIVILEGES.has(privilege))
      ) {
        ddlGrants.push(line);
      }

      if (
        affectsTable(target, database, 'purchase_request_events') &&
        privileges.some((privilege) => WRITE_PRIVILEGES.has(privilege))
      ) {
        eventWriteGrants.push(line);
      }
    }

    if (ddlGrants.length > 0 && !ALLOW_RUNTIME_DDL) {
      errors.push(
        'El runtime conserva privilegios DDL: puede TRUNCATE o DROP TRIGGER y romper append-only.',
      );

      for (const line of ddlGrants) {
        errors.push(`  grant DDL: ${line}`);
      }
    }

    if (ddlGrants.length > 0 && ALLOW_RUNTIME_DDL) {
      console.warn(
        '[db:verify-security] EXCEPCIÓN ACEPTADA: runtime con DDL (ALLOW_RUNTIME_DDL=1).',
      );
      console.warn(
        '  Los triggers append-only siguen activos, pero el runtime podría dropearlos o hacer TRUNCATE.',
      );

      for (const line of ddlGrants) {
        console.warn(`  - grant DDL: ${line}`);
      }

      console.warn(
        '  Excepción one-off de Hostinger shared: nunca en CI ni en el entorno persistente de la app.',
      );
    }

    if (eventWriteGrants.length > 0) {
      if (ddlGrants.length === 0) {
        // Sin DDL el trigger sigue bloqueando DML fila a fila; se advierte.
        console.warn(
          '[db:verify-security] ADVERTENCIA: el runtime conserva UPDATE/DELETE sobre purchase_request_events:',
        );

        for (const line of eventWriteGrants) {
          console.warn(`  - ${line}`);
        }

        console.warn(
          '  Los triggers bloquean la auditoría fila a fila; aun así, db:grants debería revocarlos.',
        );
      } else {
        console.warn(
          '[db:verify-security] ADVERTENCIA: con DDL habilitado, el runtime también puede UPDATE/DELETE sobre purchase_request_events:',
        );

        for (const line of eventWriteGrants) {
          console.warn(`  - ${line}`);
        }

        console.warn(
          '  Solo los triggers bloquean la auditoría fila a fila; el runtime podría dropearlos.',
        );
      }
    } else if (ddlGrants.length === 0) {
      console.log(
        '[db:verify-security] Grants del runtime acotados (sin DDL ni escritura de auditoría).',
      );
    }

    if (errors.length > 0) {
      console.error(
        '[db:verify-security] FAIL-CLOSED: la base no cumple el gate de seguridad del Slice 2:',
      );

      for (const detail of errors) {
        console.error(`  - ${detail}`);
      }

      console.error(
        '  Aplicá db:migrate (triggers) y db:grants / provisioning equivalente (runtime sin DDL). El deploy queda bloqueado.',
      );
      process.exitCode = 1;
      return;
    }

    console.log(
      `[db:verify-security] Triggers append-only OK (${Object.keys(REQUIRED_TRIGGERS).join(', ')}; cuerpo SIGNAL SQLSTATE '45000').`,
    );
    console.log('[db:verify-security] OK');
  } finally {
    await Promise.all([adminPool.end(), runtimePool.end()]);
  }
}

try {
  await main();
} catch (error) {
  console.error(
    `[db:verify-security] Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
