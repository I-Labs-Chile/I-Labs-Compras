import { inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool } from 'mysql2/promise';
import { getEnv } from '../config/env.js';
import { loadLocalEnv } from '../config/load-env.js';
import { user } from './schema.js';

await loadLocalEnv();

// `getEnv()` ya normaliza `ADMIN_EMAILS` a minúsculas, sin duplicados y con
// validación de formato; el script solo promueve, nunca degrada roles.
const { DATABASE_MIGRATION_URL, DATABASE_URL, ADMIN_EMAILS } = getEnv();
const adminEmails = ADMIN_EMAILS.map((email) => email.trim().toLowerCase());

if (adminEmails.length === 0) {
  console.log('[db] ADMIN_EMAILS está vacío: no hay admins para sincronizar.');
} else {
  // Es DML (UPDATE): se usa la conexión de migración si existe. A diferencia
  // de migrate/seed no hay guard de producción porque el fallback a
  // DATABASE_URL es parte del contrato de este script.
  const connectionUrl = DATABASE_MIGRATION_URL ?? DATABASE_URL;

  if (!connectionUrl) {
    throw new Error('Configurá DATABASE_MIGRATION_URL o DATABASE_URL para sincronizar los admins.');
  }

  const pool = createPool({ uri: connectionUrl, connectionLimit: 1 });
  const db = drizzle(pool);

  try {
    const [result] = await db
      .update(user)
      .set({ role: 'admin' })
      .where(inArray(user.email, adminEmails));

    const affected = result?.affectedRows ?? 0;

    // Sin emails ni nombres: sólo el conteo configurado y las filas tocadas.
    console.log(
      `[db] Admins sincronizados: ${adminEmails.length} configurados, ${affected} filas actualizadas.`,
    );
  } finally {
    await pool.end();
  }
}
