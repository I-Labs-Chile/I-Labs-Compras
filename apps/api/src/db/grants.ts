import { createPool, type RowDataPacket } from 'mysql2/promise';
import { loadLocalEnv } from '../config/load-env.js';

/**
 * Hardening obligatorio antes del deploy; sin DDL en runtime. Ajusta los
 * privilegios del usuario runtime `compras_app`.
 *
 * Se ejecuta **solo** en un shell one-off de mantenimiento con un
 * administrador de MySQL (`DATABASE_ADMIN_URL`, típicamente root). No forma
 * parte del entorno persistente de `npm start` y no se lee desde `env.ts`.
 *
 * Si Hostinger no permite un administrador global, el deploy puede omitir este
 * paso: la inmutabilidad de la auditoría la garantizan los triggers de la
 * migración `0002_audit_append_only` y `db:verify-security` lo verifica.
 *
 * El script no usa `scripts/db-grants.sql` como fuente de verdad: descubre los
 * hosts reales del usuario en `mysql.user` y aplica los grants por tabla.
 */

await loadLocalEnv();

const APP_USER = process.env['DATABASE_APP_USER']?.trim() || 'compras_app';
const APP_USER_PATTERN = /^[A-Za-z0-9_]{1,32}$/;

const TABLE_GRANTS: { table: string; privileges: string[] }[] = [
  { table: 'purchase_requests', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  { table: 'units', privileges: ['SELECT'] },
  { table: 'mcp_tokens', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  // Sin DELETE: la purga de claves vencidas la hace el migrador/administrador.
  { table: 'idempotency_keys', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  // Auditoría append-only: el runtime solo puede leer e insertar.
  { table: 'purchase_request_events', privileges: ['SELECT', 'INSERT'] },
  // Better Auth: usuarios y cuentas no se borran desde el runtime.
  { table: 'user', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  { table: 'account', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  // Sesiones y verificaciones (OTP) se crean, actualizan y purgan.
  { table: 'session', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  { table: 'verification', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
];

interface HostRow extends RowDataPacket {
  host: string;
}

interface DatabaseRow extends RowDataPacket {
  db: string | null;
}

function quoteIdentifier(identifier: string): string {
  return `\`${identifier.replace(/`/g, '``')}\``;
}

async function main(): Promise<void> {
  if (!APP_USER_PATTERN.test(APP_USER)) {
    throw new Error(
      `DATABASE_APP_USER inválido: "${APP_USER}". Debe matchear ^[A-Za-z0-9_]{1,32}$ (sin guiones, puntos ni espacios).`,
    );
  }

  const adminUrl = process.env['DATABASE_ADMIN_URL'];

  if (!adminUrl) {
    throw new Error(
      'DATABASE_ADMIN_URL es obligatoria para aplicar permisos: db:grants se ejecuta con el usuario administrador de MySQL (root), no con el migrador ni con el runtime. Omití db:grants si no hay admin; la auditoría sigue protegida por triggers.',
    );
  }

  const pool = createPool({ uri: adminUrl, connectionLimit: 1 });

  try {
    const [databaseRows] = await pool.query<DatabaseRow[]>('SELECT DATABASE() AS db');
    const databaseName = databaseRows[0]?.db ?? null;

    if (!databaseName) {
      throw new Error('La conexión de administración no tiene una base de datos seleccionada.');
    }

    const [hostRows] = await pool.query<HostRow[]>('SELECT host FROM mysql.user WHERE user = ?', [
      APP_USER,
    ]);

    if (hostRows.length === 0) {
      throw new Error(
        `No existe el usuario '${APP_USER}' en mysql.user. Creá el usuario runtime antes de ejecutar db:grants.`,
      );
    }

    const hosts = [...new Set(hostRows.map((row) => row.host))];
    const quotedDatabase = quoteIdentifier(databaseName);

    for (const host of hosts) {
      // El host viene de mysql.user, pero igual se escapa como literal SQL.
      const account = `'${APP_USER}'@${pool.escape(host)}`;

      // REVOKE ALL sin ON revoca privilegios globales, de base y de tabla.
      await pool.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${account}`);

      for (const { table, privileges } of TABLE_GRANTS) {
        await pool.query(
          `GRANT ${privileges.join(', ')} ON ${quotedDatabase}.${quoteIdentifier(table)} TO ${account}`,
        );
      }

      console.log(`[db:grants] Privilegios de ${APP_USER}@${host} aplicados.`);
    }

    console.log(
      `[db:grants] OK: ${APP_USER} tiene ${TABLE_GRANTS.length} grants por tabla en ${databaseName} (sin DDL ni DELETE en auditoría).`,
    );
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  console.error(`[db:grants] Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
