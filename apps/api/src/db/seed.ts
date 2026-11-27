import { DEFAULT_UNITS } from '@ilabs/compras-shared';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import { createPool } from 'mysql2/promise';
import { getEnv } from '../config/env.js';
import { loadLocalEnv } from '../config/load-env.js';
import { units } from './schema.js';

await loadLocalEnv();

const { NODE_ENV, DATABASE_MIGRATION_URL, DATABASE_URL } = getEnv();

if (NODE_ENV === 'production' && !DATABASE_MIGRATION_URL) {
  throw new Error(
    'DATABASE_MIGRATION_URL es obligatoria para ejecutar el seed en producción (no se usa DATABASE_URL como fallback).',
  );
}

// El seed escribe en `units`, que el usuario de app solo puede leer.
const connectionUrl = DATABASE_MIGRATION_URL ?? DATABASE_URL;

if (!connectionUrl) {
  throw new Error('Configurá DATABASE_MIGRATION_URL o DATABASE_URL para ejecutar el seed.');
}

const pool = createPool({ uri: connectionUrl, connectionLimit: 1 });
const db = drizzle(pool);

try {
  await db
    .insert(units)
    .values(
      DEFAULT_UNITS.map((unit) => ({
        id: unit.id,
        label: unit.label,
        sortOrder: unit.sortOrder,
      })),
    )
    .onDuplicateKeyUpdate({
      set: {
        label: sql`VALUES(label)`,
        sortOrder: sql`VALUES(sort_order)`,
      },
    });

  console.log(`[db] ${DEFAULT_UNITS.length} unidades sincronizadas.`);
} finally {
  await pool.end();
}
