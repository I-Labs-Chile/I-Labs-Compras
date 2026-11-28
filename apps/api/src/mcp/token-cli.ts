import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { loadLocalEnv } from '../config/load-env.js';
import { closeDb, getDb } from '../db/client.js';
import { mcpTokens } from '../db/schema.js';
import { generateMcpToken, hashMcpToken } from './auth.js';
import {
  buildScopes,
  DAY_MS,
  parseCreatedBy,
  parseDays,
  parseName,
  parseUuid,
  UsageError,
} from './token-utils.js';

/**
 * CLI de administración de tokens MCP.
 *
 * Uso:
 *   npm run mcp:token -- create --name "Agente" --scopes compras:read \
 *     --days 90 --created-by admin@i-labs.cl
 *   npm run mcp:token -- list
 *   npm run mcp:token -- revoke --id <uuid>
 *
 * El token se imprime una sola vez al crearlo. Nunca se escribe en archivos,
 * logs ni en la base (solo su hash SHA-256).
 */

function printUsage(): void {
  console.log(
    [
      'Uso: npm run mcp:token -- <comando> [opciones]',
      '',
      '  create --name <1..120> --scopes compras:read[,compras:write] [--days 1..90] --created-by <email>',
      '  list',
      '  revoke --id <uuid>',
      '',
      'Notas:',
      '  - --days por defecto es 90.',
      '  - --created-by puede venir de la variable MCP_TOKEN_CREATED_BY.',
      '  - El token se muestra una sola vez al crearlo; guardalo vos.',
    ].join('\n'),
  );
}

interface ParsedArgs {
  command: string;
  flags: Map<string, string>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const command = argv[0];

  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    printUsage();
    return { command: 'help', flags: new Map() };
  }

  const flags = new Map<string, string>();
  let index = 1;

  while (index < argv.length) {
    const arg = argv[index];

    if (arg === undefined) {
      break;
    }

    if (!arg.startsWith('--') || arg.length === 2) {
      throw new UsageError(`Argumento inesperado: "${arg}".`);
    }

    const key = arg.slice(2);
    const value = argv[index + 1];

    if (value === undefined || value.startsWith('--')) {
      throw new UsageError(`Falta el valor de --${key}.`);
    }

    flags.set(key, value);
    index += 2;
  }

  return { command, flags };
}

function requireFlag(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);

  if (value === undefined) {
    throw new UsageError(`Falta --${name}.`);
  }

  return value;
}

async function runCreate(flags: Map<string, string>): Promise<void> {
  const name = parseName(requireFlag(flags, 'name'));
  const scopes = buildScopes(requireFlag(flags, 'scopes'));
  const days = parseDays(flags.get('days'));
  const createdBy = parseCreatedBy(flags.get('created-by') ?? process.env['MCP_TOKEN_CREATED_BY']);

  const token = generateMcpToken();
  const id = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * DAY_MS);

  await getDb()
    .insert(mcpTokens)
    .values({
      id,
      name,
      tokenHash: hashMcpToken(token),
      scopes,
      createdBy,
      expiresAt,
    });

  // Única salida del token en claro en todo el sistema.
  console.log('Token MCP creado. Guardalo ahora: no se volverá a mostrar.');
  console.log(`token: ${token}`);
  console.log(`id: ${id}`);
  console.log(`name: ${name}`);
  console.log(`scopes: ${scopes}`);
  console.log(`createdBy: ${createdBy}`);
  console.log(`expiresAt: ${expiresAt.toISOString()}`);
}

async function runList(): Promise<void> {
  const rows = await getDb()
    .select({
      id: mcpTokens.id,
      name: mcpTokens.name,
      scopes: mcpTokens.scopes,
      createdBy: mcpTokens.createdBy,
      expiresAt: mcpTokens.expiresAt,
      lastUsedAt: mcpTokens.lastUsedAt,
      revokedAt: mcpTokens.revokedAt,
      createdAt: mcpTokens.createdAt,
    })
    .from(mcpTokens)
    .orderBy(desc(mcpTokens.createdAt));

  if (rows.length === 0) {
    console.log('No hay tokens MCP.');
    return;
  }

  const now = Date.now();

  for (const row of rows) {
    const estado = row.revokedAt
      ? `revocado ${row.revokedAt.toISOString()}`
      : row.expiresAt.getTime() <= now
        ? `vencido ${row.expiresAt.toISOString()}`
        : `activo hasta ${row.expiresAt.toISOString()}`;

    console.log(
      [
        `id=${row.id}`,
        `name="${row.name}"`,
        `scopes=${row.scopes}`,
        `estado=${estado}`,
        `createdBy=${row.createdBy}`,
        `createdAt=${row.createdAt.toISOString()}`,
        `lastUsedAt=${row.lastUsedAt === null ? 'nunca' : row.lastUsedAt.toISOString()}`,
      ].join(' '),
    );
  }
}

async function runRevoke(flags: Map<string, string>): Promise<void> {
  const id = parseUuid(requireFlag(flags, 'id'));

  const [result] = await getDb()
    .update(mcpTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(mcpTokens.id, id), isNull(mcpTokens.revokedAt)));

  if (!result || result.affectedRows === 0) {
    console.log(`No se encontró un token activo con id ${id}.`);
    return;
  }

  console.log(`Token ${id} revocado.`);
}

async function main(argv: string[]): Promise<void> {
  const { command, flags } = parseArgs(argv);

  switch (command) {
    case 'help':
      return;
    case 'create':
      await runCreate(flags);
      return;
    case 'list':
      await runList();
      return;
    case 'revoke':
      await runRevoke(flags);
      return;
    default:
      throw new UsageError(`Comando desconocido: "${command}".`);
  }
}

await loadLocalEnv();

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(error.message);
    printUsage();
  } else {
    console.error(
      `Error al ejecutar el comando MCP: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  process.exitCode = 1;
} finally {
  await closeDb().catch(() => {
    // El cierre de la DB no debe enmascarar el resultado del comando.
  });
}
