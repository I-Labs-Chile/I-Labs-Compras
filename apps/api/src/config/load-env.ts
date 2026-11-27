import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * Carga `.env` para scripts locales (migrate/grants/seed) y tests de
 * integración. Solo se lee la raíz del proyecto y nunca en producción, para
 * que un `.env` plantado no sobrescriba las variables del panel.
 * Si no hay archivo no hace nada; el import de `dotenv` es dinámico para que
 * producción pueda correr sin esa dependencia de desarrollo.
 */
export async function loadLocalEnv(): Promise<void> {
  if (process.env['NODE_ENV'] === 'production') {
    return;
  }

  const envPath = resolve(PROJECT_ROOT, '.env');

  if (!existsSync(envPath)) {
    return;
  }

  const { config } = await import('dotenv');
  config({ path: envPath, quiet: true });
}
