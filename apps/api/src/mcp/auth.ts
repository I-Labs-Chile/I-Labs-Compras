import { createHash, randomBytes } from 'node:crypto';
import type { AuthInfo } from '@modelcontextprotocol/server';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { mcpTokens } from '../db/schema.js';

/**
 * Autenticación de tokens MCP.
 *
 * El token se entrega una sola vez al cliente (`cmp_` + 32 bytes en
 * base64url). En la base solo se guarda su SHA-256 hex, nunca el token en
 * claro. Este módulo no loguea tokens ni hashes bajo ningún concepto.
 */

const TOKEN_PREFIX = 'cmp_';
/** 32 bytes en base64url son 43 caracteres sin padding. */
const TOKEN_BODY_LENGTH = 43;
const TOKEN_PATTERN = new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{${TOKEN_BODY_LENGTH}}$`);

/** Allowlist de scopes válidos. Debe coincidir con el CHECK de `mcp_tokens`. */
export const MCP_READ_SCOPE = 'compras:read';
export const MCP_WRITE_SCOPE = 'compras:write';
const ALLOWED_SCOPES: ReadonlySet<string> = new Set([MCP_READ_SCOPE, MCP_WRITE_SCOPE]);

/** Throttle de actualización de `last_used_at`: una escritura por token/minuto. */
const LAST_USED_THROTTLE_MS = 60_000;

/** Datos extra que viajan en `AuthInfo.extra` hacia los handlers. */
type McpTokenMetadata = {
  tokenId: string;
  tokenName: string;
  /** IP del cliente, agregada por el middleware (nunca por `verifyMcpToken`). */
  ip?: string;
  /** User-Agent del cliente, agregado por el middleware. */
  userAgent?: string | null;
};

/**
 * `AuthInfo` del SDK enriquecido con los metadatos del token de Compras.
 * `clientId` y `extra.tokenId` son ambos el `id` de la fila en `mcp_tokens`.
 */
export type McpAuthInfo = AuthInfo & {
  expiresAt: number;
  extra: McpTokenMetadata;
};

/** Genera un token MCP nuevo: `cmp_` + 32 bytes random en base64url. */
export function generateMcpToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

/** Hash SHA-256 hex (64 caracteres) del token, tal como se guarda en DB. */
export function hashMcpToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function isValidMcpTokenFormat(raw: string): boolean {
  return TOKEN_PATTERN.test(raw);
}

/**
 * Extrae el token de un header `Authorization: Bearer <token>`.
 * Acepta solo ese esquema (case-insensitive), un único token y valida el
 * formato. Devuelve `null` ante cualquier otra cosa.
 */
export function extractBearerToken(header: string | undefined): string | null {
  if (header === undefined) {
    return null;
  }

  const match = /^Bearer[ \t]+(\S+)$/i.exec(header.trim());

  if (!match) {
    return null;
  }

  const token = match[1];

  if (token === undefined || !TOKEN_PATTERN.test(token)) {
    return null;
  }

  return token;
}

/**
 * Divide el string de scopes guardado (coma-separado), recorta espacios y
 * filtra la allowlist. Devuelve un array sin duplicados (posiblemente vacío).
 */
export function splitMcpScopes(value: string): string[] {
  const scopes = value
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => ALLOWED_SCOPES.has(scope));

  return [...new Set(scopes)];
}

/** `true` si el token autenticado incluye el scope pedido. */
export function hasMcpScope(auth: AuthInfo | undefined, scope: string): boolean {
  return auth !== undefined && auth.scopes.includes(scope);
}

/** Timestamp (ms) de la última actualización de `last_used_at` por token. */
const lastUsedAt = new Map<string, number>();

/**
 * Actualiza `last_used_at` como máximo una vez por minuto por token. Se
 * escribe después de autenticar y cualquier fallo se ignora: la telemetría
 * nunca debe bloquear una request válida.
 */
async function touchLastUsed(tokenId: string): Promise<void> {
  const now = Date.now();
  const previous = lastUsedAt.get(tokenId);

  if (previous !== undefined && now - previous < LAST_USED_THROTTLE_MS) {
    return;
  }

  lastUsedAt.set(tokenId, now);

  try {
    await getDb()
      .update(mcpTokens)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(mcpTokens.id, tokenId));
  } catch {
    // Fallo de telemetría: no bloquea la autenticación.
  }
}

/** Solo para tests: limpia el throttle en memoria. */
export function resetMcpLastUsedThrottle(): void {
  lastUsedAt.clear();
}

/**
 * Verifica un token contra `mcp_tokens`: no revocado y no vencido. Devuelve
 * `null` si no existe o es inválido. Los errores de base de datos se
 * propagan para que la request termine en un 500 genérico.
 */
export async function verifyMcpToken(raw: string): Promise<McpAuthInfo | null> {
  if (!TOKEN_PATTERN.test(raw)) {
    return null;
  }

  const now = new Date();
  const [row] = await getDb()
    .select()
    .from(mcpTokens)
    .where(
      and(
        eq(mcpTokens.tokenHash, hashMcpToken(raw)),
        isNull(mcpTokens.revokedAt),
        gt(mcpTokens.expiresAt, now),
      ),
    )
    .limit(1);

  if (!row) {
    return null;
  }

  const scopes = splitMcpScopes(row.scopes);

  if (scopes.length === 0) {
    return null;
  }

  await touchLastUsed(row.id);

  return {
    token: raw,
    clientId: row.id,
    scopes,
    expiresAt: Math.floor(row.expiresAt.getTime() / 1000),
    extra: { tokenId: row.id, tokenName: row.name },
  };
}
