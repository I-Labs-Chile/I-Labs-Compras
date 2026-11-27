import { HealthResponseSchema, type HealthResponse } from '@ilabs/compras-shared';

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/health', {
    signal: signal ?? null,
    headers: { accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Health respondió con estado ${response.status}`);
  }

  const body: unknown = await response.json();

  return HealthResponseSchema.parse(body);
}
