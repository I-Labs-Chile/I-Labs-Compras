import { loadLocalEnv } from '../config/load-env.js';
import { closeDb } from '../db/client.js';
import { todayInTimeZone } from '../requests/overdue.js';
import {
  OVERDUE_SCAN_DEFAULT_LIMIT,
  OVERDUE_SCAN_MAX_LIMIT,
  scanOverdueRequests,
} from '../requests/overdue-service.js';

/**
 * Cron diario de vencidas.
 *
 * Uso:
 *   npm run cron:overdue -- [--dry-run] [--limit N]
 *
 * Pensado para un cron de Hostinger (sin workers persistentes): procesa a lo
 * sumo 500 solicitudes por corrida, marca `overdue_notified_at` y registra un
 * evento `overdue_notified` con actor `system`.
 */

class UsageError extends Error {}

interface CronOptions {
  dryRun: boolean;
  limit: number;
}

function printUsage(): void {
  console.log(
    [
      'Uso: npm run cron:overdue -- [--dry-run] [--limit N]',
      '',
      `  --dry-run    No escribe; informa cuántas solicitudes se marcarían.`,
      `  --limit N    Máximo de candidatos por corrida (1..${OVERDUE_SCAN_MAX_LIMIT}, default ${OVERDUE_SCAN_DEFAULT_LIMIT}).`,
    ].join('\n'),
  );
}

function parseLimit(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`--limit debe ser un entero entre 1 y ${OVERDUE_SCAN_MAX_LIMIT}.`);
  }

  const value = Number(raw);

  if (!Number.isInteger(value) || value < 1 || value > OVERDUE_SCAN_MAX_LIMIT) {
    throw new UsageError(`--limit debe ser un entero entre 1 y ${OVERDUE_SCAN_MAX_LIMIT}.`);
  }

  return value;
}

function parseArgs(argv: string[]): CronOptions {
  const options: CronOptions = {
    dryRun: false,
    limit: OVERDUE_SCAN_DEFAULT_LIMIT,
  };

  let index = 0;

  while (index < argv.length) {
    const arg = argv[index];

    if (arg === '--dry-run') {
      options.dryRun = true;
      index += 1;
      continue;
    }

    if (arg === '--limit') {
      const raw = argv[index + 1];

      if (raw === undefined) {
        throw new UsageError('Falta el valor de --limit.');
      }

      options.limit = parseLimit(raw);
      index += 2;
      continue;
    }

    throw new UsageError(`Argumento inesperado: "${arg ?? ''}".`);
  }

  return options;
}

async function main(argv: string[]): Promise<number> {
  const options = parseArgs(argv);
  const todayIso = todayInTimeZone(new Date());

  const result = await scanOverdueRequests({
    todayIso,
    dryRun: options.dryRun,
    limit: options.limit,
  });

  console.log(
    `[overdue] today=${todayIso} scanned=${result.scanned} claimed=${result.claimed} skipped=${result.skipped} errors=${result.errors} dryRun=${options.dryRun}`,
  );

  return result.errors > 0 ? 1 : 0;
}

await loadLocalEnv();

let exitCode = 1;

try {
  exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`[overdue] ${error.message}`);
    printUsage();
  } else {
    console.error(`[overdue] error: ${error instanceof Error ? error.message : String(error)}`);
  }
} finally {
  await closeDb().catch(() => {
    // El cierre de la DB no debe enmascarar el resultado del comando.
  });
}

process.exitCode = exitCode;
