import { PurchaseRequestSchema, type PurchaseRequest } from '@ilabs/compras-shared';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpAuthInfo } from '../auth.js';
import { resetMcpRateLimit } from '../rate-limit.js';
import { registerRequestTools } from './requests.js';

const mocks = vi.hoisted(() => ({
  updatePurchaseRequest: vi.fn(),
  getPurchaseRequestDetailForAdmin: vi.fn(),
  listActiveUnits: vi.fn(),
  listAdminPurchaseRequests: vi.fn(),
}));

vi.mock('../../requests/admin-service.js', () => ({
  updatePurchaseRequest: mocks.updatePurchaseRequest,
  listAdminPurchaseRequests: mocks.listAdminPurchaseRequests,
}));

vi.mock('../../requests/service.js', () => ({
  getPurchaseRequestDetailForAdmin: mocks.getPurchaseRequestDetailForAdmin,
  listActiveUnits: mocks.listActiveUnits,
}));

const REQUEST_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const TOKEN_ID = 'token-1';
const CLIENT_IP = '10.0.0.5';
const USER_AGENT = 'vitest-agent';

function makeRequest(): PurchaseRequest {
  return PurchaseRequestSchema.parse({
    id: REQUEST_ID,
    requesterEmail: 'user@example.com',
    itemName: 'Monitor',
    purchaseUrl: null,
    purpose: 'Reposición',
    project: 'Proyecto X',
    estimatedTotal: '100.00',
    currency: 'CLP',
    quantity: '1.000',
    unitId: 'unit-1',
    unitLabel: 'Unidad',
    urgency: 3,
    status: 'solicitado',
    estimatedDeliveryDate: null,
    receiptNumber: null,
    purchaseOrderNumber: null,
    comments: null,
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
  });
}

function makeAuth(scopes: string[], extra: Record<string, unknown> = {}): McpAuthInfo {
  return {
    token: 'cmp_test',
    clientId: TOKEN_ID,
    scopes,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    extra: { tokenId: TOKEN_ID, tokenName: 'test', ip: CLIENT_IP, userAgent: USER_AGENT, ...extra },
  } as unknown as McpAuthInfo;
}

type ToolHandler = (input: Record<string, unknown>) => Promise<CallToolResult>;

interface Captured {
  config: Record<string, unknown>;
  handler: ToolHandler;
}

function createFakeServer(): { server: McpServer; tools: Map<string, Captured> } {
  const tools = new Map<string, Captured>();

  const server = {
    registerTool(name: string, config: Record<string, unknown>, handler: ToolHandler) {
      tools.set(name, { config, handler });

      return {};
    },
  } as unknown as McpServer;

  return { server, tools };
}

function register(auth: McpAuthInfo | undefined): ToolHandler {
  const { server, tools } = createFakeServer();

  registerRequestTools(server, auth);

  const tool = tools.get('compras_update_request');

  if (!tool) {
    throw new Error('compras_update_request no registrada');
  }

  return tool.handler;
}

function textOf(result: CallToolResult): string {
  return result.content[0]?.type === 'text' ? result.content[0].text : '';
}

describe('compras_update_request', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMcpRateLimit();
    mocks.updatePurchaseRequest.mockResolvedValue({
      kind: 'updated',
      response: { request: makeRequest() },
    });
  });

  it('rechaza un token sin scope compras:write sin llamar al service', async () => {
    const handler = register(makeAuth(['compras:read']));

    const result = await handler({ id: REQUEST_ID, version: 1, status: 'en_revision' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Permiso insuficiente');
    expect(textOf(result)).toContain('compras:write');
    expect(mocks.updatePurchaseRequest).not.toHaveBeenCalled();
  });

  it('rechaza un token write-only sin scope compras:read sin llamar al service', async () => {
    const handler = register(makeAuth(['compras:write']));

    const result = await handler({ id: REQUEST_ID, version: 1, status: 'en_revision' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Permiso insuficiente');
    expect(textOf(result)).toContain('compras:write y compras:read');
    expect(mocks.updatePurchaseRequest).not.toHaveBeenCalled();
  });

  it('bloquea la escritura 31 dentro de la ventana y no llama al service', async () => {
    const handler = register(makeAuth(['compras:read', 'compras:write']));
    const input = { id: REQUEST_ID, version: 1, status: 'en_revision' };

    for (let index = 0; index < 30; index += 1) {
      const allowed = await handler(input);

      expect(allowed.isError).not.toBe(true);
    }

    expect(mocks.updatePurchaseRequest).toHaveBeenCalledTimes(30);

    const blocked = await handler(input);

    expect(blocked.isError).toBe(true);
    expect(textOf(blocked)).toContain('Demasiadas escrituras');
    expect(mocks.updatePurchaseRequest).toHaveBeenCalledTimes(30);
  });

  it('actualiza con actor agent, IP y User-Agent del token', async () => {
    const handler = register(makeAuth(['compras:read', 'compras:write']));

    const result = await handler({ id: REQUEST_ID, version: 1, status: 'en_revision' });

    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toEqual({ request: makeRequest() });
    expect(mocks.updatePurchaseRequest).toHaveBeenCalledTimes(1);
    expect(mocks.updatePurchaseRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        id: REQUEST_ID,
        actor: { type: 'agent', id: TOKEN_ID },
        ip: CLIENT_IP,
        userAgent: USER_AGENT,
        input: expect.objectContaining({ version: 1, status: 'en_revision' }),
      }),
    );
  });

  it('devuelve tool error cuando la solicitud no existe', async () => {
    mocks.updatePurchaseRequest.mockResolvedValue({ kind: 'not_found' });
    const handler = register(makeAuth(['compras:read', 'compras:write']));

    const result = await handler({ id: REQUEST_ID, version: 1, status: 'en_revision' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('no encontrada');
  });

  it('devuelve la versión actual ante un conflicto', async () => {
    mocks.updatePurchaseRequest.mockResolvedValue({ kind: 'conflict', currentVersion: 5 });
    const handler = register(makeAuth(['compras:read', 'compras:write']));

    const result = await handler({ id: REQUEST_ID, version: 1, status: 'en_revision' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Conflicto de versión');
    expect(textOf(result)).toContain('Versión actual: 5');
  });

  it('rechaza comments fuera de largo sin llamar al service', async () => {
    const handler = register(makeAuth(['compras:read', 'compras:write']));

    const result = await handler({
      id: REQUEST_ID,
      version: 1,
      comments: 'a'.repeat(2001),
    });

    expect(result.isError).toBe(true);
    expect(mocks.updatePurchaseRequest).not.toHaveBeenCalled();
  });

  it('rechaza una fecha inválida sin llamar al service', async () => {
    const handler = register(makeAuth(['compras:read', 'compras:write']));

    const result = await handler({
      id: REQUEST_ID,
      version: 1,
      estimatedDeliveryDate: '2026-02-30',
    });

    expect(result.isError).toBe(true);
    expect(mocks.updatePurchaseRequest).not.toHaveBeenCalled();
  });

  it('convierte estimatedDeliveryDate vacío a null antes de llamar al service', async () => {
    const handler = register(makeAuth(['compras:read', 'compras:write']));

    const result = await handler({
      id: REQUEST_ID,
      version: 1,
      estimatedDeliveryDate: '',
    });

    expect(result.isError).not.toBe(true);
    expect(mocks.updatePurchaseRequest).toHaveBeenCalledTimes(1);
    expect(mocks.updatePurchaseRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ estimatedDeliveryDate: null }),
      }),
    );
  });
});
