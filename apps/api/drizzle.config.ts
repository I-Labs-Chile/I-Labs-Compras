import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` no conecta, pero migrate/studio sí. Cargamos el .env
// de la raíz solo fuera de producción y sin credenciales hardcodeadas.
if (process.env['NODE_ENV'] !== 'production') {
  config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
}

const url = process.env['DATABASE_MIGRATION_URL'] ?? process.env['DATABASE_URL'];

if (!url) {
  throw new Error(
    'Configurá DATABASE_MIGRATION_URL (o DATABASE_URL) para drizzle-kit. No hay credenciales por defecto.',
  );
}

export default defineConfig({
  dialect: 'mysql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
