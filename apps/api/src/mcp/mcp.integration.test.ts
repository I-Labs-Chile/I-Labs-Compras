import { randomUUID } from 'node:crypto';
import { createPool, type Pool } from 'mysql2/promise';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadLocalEnv } from '../config/load-env.js';
import { closeDb, getDb } from '../db/client.js';
import { mcpTokens } from '../db/schema.js';
import { generateMcpToken, hashMcpToken } from './auth.js';
import { resetMcpRateLimit } from './rate-limit.js';

// Entorno determinista: secreto dummy, Origin confiable local y allowlists
// vacías. `loadLocalEnv` no pisa variables ya definidas.
process.env['BETTER_AUTH_SECRET'] = '0123456789abcdef0123456789abcdef';
process.env['BETTER_AUTH_URL'] = 'http://localhost:3000';
process.env['TRUSTED_ORIGINS'] = 'http://localhost:3000';
process.env['TRUSTED_PROXIES'] = '127.0.0.1,::1';
process.env['ALLOWED_EMAILS'] = '';
process.env['ADMIN_EMAILS'] = '';

await loadLocalEnv();

const databaseUrl = process.env['DATABASE_URL'];
const adminUrl = process.env['DATABASE_ADMIN_URL'];
const hasDatabase = typeof databaseUrl === 'string' && databaseUrl.trim().length > 0;
const hasAdmin = hasDatabase && typeof adminUrl === 'string' && adminUrl.trim().length > 0;

const MCP_PROTOCOL_VERSION = '2026-07-28';
const TEST_CREATED_BY = 'mcp-test@i-labs.cl';
const DAY_MS = 24 * 60 * 60 * 1000;

const PROTOCOL_VERSION_META_KEY = 'io.modelcontextprotocol/protocolVersion';
const CLIENT_CAPABILITIES_META_KEY = 'io.modelcontextprotocol/clientCapabilities';

const app = createApp();
let adminPool: Pool | null = null;

let readToken = '';
let writeToken = '';
let writeOnlyToken = '';
let expiredToken = '';
let revokedToken = '';

const tokenIds: string[] = [];

interface JsonRpcToolResult {
  result?: {
    tools?: { name: string }[];
    content?: { type: string; text: string }[];
    structuredContent?: { items?: unknown[] };
    isError?: boolean;
  };
  error?: { code?: number; message?: string };
}

async function insertToken(
  name: string,
  scopes: string,
  options: { createdAt?: Date; expiresAt: Date; revokedAt?: Date },
): Promise<string> {
  const raw = generateMcpToken();
  const id = randomUUID();

  await getDb()
    .insert(mcpTokens)
    .values({
      id,
      name,
      tokenHash: hashMcpToken(raw),
      scopes,
      createdBy: TEST_CREATED_BY,
      expiresAt: options.expiresAt,
      ...(options.createdAt !== undefined && { createdAt: options.createdAt }),
      ...(options.revokedAt !== undefined && { revokedAt: options.revokedAt }),
    });

  tokenIds.push(id);

  return raw;
}

interface McpRequestOptions {
  token?: string;
  origin?: string;
  ip: string;
  method: string;
  mcpName?: string;
  params?: Record<string, unknown>;
  id?: number;
}

function envelope(): Record<string, unknown> {
  return {
    [PROTOCOL_VERSION_META_KEY]: MCP_PROTOCOL_VERSION,
    [CLIENT_CAPABILITIES_META_KEY]: {},
  };
}

async function mcpRequest(options: McpRequestOptions): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
    'mcp-protocol-version': MCP_PROTOCOL_VERSION,
    'mcp-method': options.method,
    'x-forwarded-for': options.ip,
  };

  if (options.token !== undefined) {
    headers['authorization'] = `Bearer ${options.token}`;
  }

  if (options.origin !== undefined) {
    headers['origin'] = options.origin;
  }

  if (options.mcpName !== undefined) {
    headers['mcp-name'] = options.mcpName;
  }

  return app.request('/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: options.id ?? 1,
      method: options.method,
      params: { ...(options.params ?? {}), _meta: envelope() },
    }),
  });
}

function listTools(token: string, ip: string): Promise<Response> {
  return mcpRequest({ token, ip, method: 'tools/list', id: 1 });
}

function callTool(
  token: string,
  toolName: string,
  args: Record<string, unknown>,
  ip: string,
  id = 2,
): Promise<Response> {
  return mcpRequest({
    token,
    ip,
    method: 'tools/call',
    mcpName: toolName,
    params: { name: toolName, arguments: args },
    id,
  });
}

async function readJson(response: Response): Promise<JsonRpcToolResult> {
  return (await response.json()) as JsonRpcToolResult;
}

async function cleanupTokens(): Promise<void> {
  if (!adminPool || tokenIds.length === 0) {
    return;
  }

  const placeholders = tokenIds.map(() => '?').join(', ');

  await adminPool.query(`DELETE FROM mcp_tokens WHERE id IN (${placeholders})`, tokenIds);
  tokenIds.length = 0;
}

describe.skipIf(!hasDatabase || !hasAdmin)('MCP /mcp (integración)', () => {
  beforeAll(async () => {
    if (hasAdmin && adminUrl) {
      adminPool = createPool({ uri: adminUrl, connectionLimit: 1 });
    }

    const now = Date.now();

    readToken = await insertToken('mcp-test-read', 'compras:read', {
      expiresAt: new Date(now + DAY_MS),
    });
    writeToken = await insertToken('mcp-test-write', 'compras:read,compras:write', {
      expiresAt: new Date(now + DAY_MS),
    });
    writeOnlyToken = await insertToken('mcp-test-write-only', 'compras:write', {
      expiresAt: new Date(now + DAY_MS),
    });
    expiredToken = await insertToken('mcp-test-expired', 'compras:read', {
      createdAt: new Date(now - 10 * DAY_MS),
      expiresAt: new Date(now - 5 * DAY_MS),
    });
    revokedToken = await insertToken('mcp-test-revoked', 'compras:read', {
      expiresAt: new Date(now + DAY_MS),
      revokedAt: new Date(now - 1_000),
    });
  });

  afterAll(async () => {
    try {
      await cleanupTokens();
    } finally {
      if (adminPool) {
        await adminPool.end();
        adminPool = null;
      }

      await closeDb();
    }
  });

  beforeEach(() => {
    resetMcpRateLimit();
  });

  it('GET /mcp sin token responde 401 con Cache-Control no-store', async () => {
    const response = await app.request('/mcp');

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('tools/list con token read devuelve las tools y no-store', async () => {
    const response = await listTools(readToken, '10.20.0.1');

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');

    const body = await readJson(response);
    const names = (body.result?.tools ?? []).map((tool) => tool.name);

    expect(names).toEqual(
      expect.arrayContaining([
        'compras_list_requests',
        'compras_get_request',
        'compras_list_units',
        'compras_update_request',
      ]),
    );
  });

  it('tools/call compras_list_units con token read devuelve items', async () => {
    const response = await callTool(readToken, 'compras_list_units', {}, '10.20.0.2');

    expect(response.status).toBe(200);

    const body = await readJson(response);

    expect(body.result?.isError).not.toBe(true);
    expect(Array.isArray(body.result?.structuredContent?.items)).toBe(true);
  });

  it('tools/call compras_list_units con token write-only falla por scope', async () => {
    const response = await callTool(writeOnlyToken, 'compras_list_units', {}, '10.20.0.3');

    expect(response.status).toBe(200);

    const body = await readJson(response);

    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain('Permiso insuficiente');
  });

  it('compras_list_requests con cursor inválido devuelve tool error', async () => {
    const response = await callTool(
      readToken,
      'compras_list_requests',
      { cursor: 'no-es-cursor' },
      '10.20.0.4',
    );

    expect(response.status).toBe(200);

    const body = await readJson(response);

    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain('Cursor inválido');
  });

  it('compras_get_request con UUID inexistente devuelve tool error', async () => {
    const response = await callTool(
      readToken,
      'compras_get_request',
      { id: '00000000-0000-0000-0000-000000000000' },
      '10.20.0.5',
    );

    expect(response.status).toBe(200);

    const body = await readJson(response);

    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain('no encontrada');
  });

  it('compras_update_request con UUID inexistente devuelve tool error sin escribir', async () => {
    const response = await callTool(
      writeToken,
      'compras_update_request',
      {
        id: '00000000-0000-0000-0000-000000000000',
        version: 1,
        status: 'en_revision',
      },
      '10.20.0.10',
    );

    expect(response.status).toBe(200);

    const body = await readJson(response);

    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain('no encontrada');
  });

  it('compras_update_request con token write-only falla por scope sin escribir', async () => {
    const response = await callTool(
      writeOnlyToken,
      'compras_update_request',
      {
        id: '00000000-0000-0000-0000-000000000000',
        version: 1,
        status: 'en_revision',
      },
      '10.20.0.11',
    );

    expect(response.status).toBe(200);

    const body = await readJson(response);

    expect(body.result?.isError).toBe(true);
    expect(body.result?.content?.[0]?.text).toContain('Permiso insuficiente');
    expect(body.result?.content?.[0]?.text).toContain('compras:write y compras:read');
  });

  it('rechaza un token vencido con 401', async () => {
    const response = await listTools(expiredToken, '10.20.0.6');

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('rechaza un token revocado con 401', async () => {
    const response = await listTools(revokedToken, '10.20.0.7');

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('rechaza un Origin no confiable con 403', async () => {
    const response = await mcpRequest({
      token: readToken,
      origin: 'http://evil.example',
      ip: '10.20.0.8',
      method: 'tools/list',
    });

    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('permite Origin ausente con token read', async () => {
    const response = await listTools(readToken, '10.20.0.9');

    expect(response.status).toBe(200);
  });
});
