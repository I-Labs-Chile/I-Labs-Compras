import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import { createPool } from 'mysql2/promise';
import { getEnv } from '../config/env.js';
import { loadLocalEnv } from '../config/load-env.js';

await loadLocalEnv();

const { NODE_ENV, DATABASE_MIGRATION_URL, DATABASE_URL } = getEnv();

if (NODE_ENV === 'production' && !DATABASE_MIGRATION_URL) {
  throw new Error(
    'DATABASE_MIGRATION_URL es obligatoria para migrar en producción (no se usa DATABASE_URL como fallback).',
  );
}

const connectionUrl = DATABASE_MIGRATION_URL ?? DATABASE_URL;

if (!connectionUrl) {
  throw new Error('Configurá DATABASE_MIGRATION_URL o DATABASE_URL para ejecutar las migraciones.');
}

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
const pool = createPool({ uri: connectionUrl, connectionLimit: 1 });
const db = drizzle(pool);

try {
  await migrate(db, { migrationsFolder });
  console.log('[db] Migraciones aplicadas.');
} finally {
  await pool.end();
}
