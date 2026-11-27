import { beforeEach, describe, expect, it, vi } from 'vitest';

const { pingDbCached } = vi.hoisted(() => ({ pingDbCached: vi.fn() }));

vi.mock('./db/client.js', () => ({ pingDbCached }));

import { createApp } from './app.js';

describe('GET /api/ready', () => {
  beforeEach(() => {
    pingDbCached.mockReset();
  });

  it('responde 200 cuando la base responde', async () => {
    pingDbCached.mockResolvedValue(true);

    const response = await createApp().request('/api/ready');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: 'ready' });
  });

  it('responde 503 cuando la base no responde', async () => {
    pingDbCached.mockResolvedValue(false);

    const response = await createApp().request('/api/ready');

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: 'unavailable' });
  });
});
