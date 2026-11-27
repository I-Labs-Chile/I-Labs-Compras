import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import { createPool, type Pool } from 'mysql2/promise';
import { getEnv } from '../config/env.js';
import * as schema from './schema.js';

export type Database = MySql2Database<typeof schema>;

/** TTL de la caché de readiness: evita saturar MySQL con pings por request. */
const READY_CACHE_TTL_MS = 5_000;
/** Límite duro para adquirir conexión + ping en `/api/ready`. */
const PING_TIMEOUT_MS = 2_000;

interface ReadinessEntry {
  ok: boolean;
  expiresAt: number;
}

let pool: Pool | null = null;
let database: Database | null = null;
let readiness: ReadinessEntry | null = null;

/**
 * Pool perezoso: importar este módulo nunca abre conexiones. Si falta
 * `DATABASE_URL` el error aparece recién cuando se intenta usar la DB.
 */
export function getPool(): Pool {
  if (pool) {
    return pool;
  }

  const { DATABASE_URL } = getEnv();

  if (!DATABASE_URL) {
    throw new Error('DATABASE_URL no está configurada: la base de datos no está disponible.');
  }

  // El límite de adquisición + ping se aplica con `PING_TIMEOUT_MS` en `pingDb`.
  const options = {
    uri: DATABASE_URL,
    connectionLimit: 10,
    queueLimit: 5,
    connectTimeout: 2_000,
    waitForConnections: true,
    timezone: 'Z',
  };

  pool = createPool(options);

  return pool;
}

export function getDb(): Database {
  if (database) {
    return database;
  }

  database = drizzle(getPool(), { schema, mode: 'default' });

  return database;
}

export async function pingDb(): Promise<void> {
  const currentPool = getPool();
  let timer: NodeJS.Timeout | undefined;

  try {
    await Promise.race([
      (async () => {
        const connection = await currentPool.getConnection();

        try {
          await connection.ping();
        } finally {
          connection.release();
        }
      })(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('La base de datos no respondió a tiempo.'));
        }, PING_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * Readiness con caché de 5 s. Nunca lanza: devuelve `false` si MySQL no
 * responde para que `/api/ready` pueda responder 503 sin filtrar detalles.
 */
export async function pingDbCached(): Promise<boolean> {
  const now = Date.now();

  if (readiness && now < readiness.expiresAt) {
    return readiness.ok;
  }

  let ok = false;

  try {
    await pingDb();
    ok = true;
  } catch {
    // Sin detalle: la readiness solo necesita el booleano.
  }

  readiness = { ok, expiresAt: Date.now() + READY_CACHE_TTL_MS };

  return ok;
}

export async function closeDb(): Promise<void> {
  const current = pool;
  pool = null;
  database = null;
  readiness = null;

  if (current) {
    await current.end();
  }
}
