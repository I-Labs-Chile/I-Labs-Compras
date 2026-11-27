import { z } from 'zod';

/**
 * Respuesta pública de `GET /api/health`.
 * El timestamp viaja en ISO 8601 UTC.
 */
export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('compras'),
  version: z.string().min(1),
  timestamp: z.iso.datetime(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
