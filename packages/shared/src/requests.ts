import { z } from 'zod';
import { CURRENCIES, PURCHASE_STATUSES, URGENCY_MAX, URGENCY_MIN } from './domain.js';

const REQUEST_ACTOR_TYPES = ['user', 'agent', 'system'] as const;

/**
 * Verifica que el valor no tenga más decimales que los permitidos. Se usa para
 * alinear la validación con el redondeo (`toFixed`) que aplica el servidor: un
 * valor con más decimales se truncaría silenciosamente (p. ej. `0.0004` → `0`)
 * y violaría las restricciones de la base de datos.
 */
function hasAtMostDecimals(value: number, decimals: number): boolean {
  return Number(value.toFixed(decimals)) === value;
}

/**
 * URL de compra: solo http(s), sin credenciales embebidas. El `preprocess`
 * convierte el string vacío (o solo espacios) en `undefined` para que el
 * formulario pueda enviar el campo sin valor.
 */
const PurchaseUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);

      return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        url.username === '' &&
        url.password === ''
      );
    } catch {
      return false;
    }
  }, 'Debe ser una URL http(s) válida sin credenciales.');

/**
 * Contrato de creación. Los campos de trazabilidad (`id`, `requesterId`,
 * `status`, `version`, fechas) los fija el servidor y por eso no se aceptan:
 * `.strict()` rechaza cualquier campo desconocido.
 */
export const CreatePurchaseRequestSchema = z
  .object({
    itemName: z.string().trim().min(1).max(200),
    purchaseUrl: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      PurchaseUrlSchema.optional(),
    ),
    purpose: z.string().trim().min(1).max(2000),
    project: z.string().trim().min(1).max(120),
    estimatedTotal: z
      .number()
      .finite()
      .min(0)
      .max(999_999_999_999.99)
      .refine((value) => hasAtMostDecimals(value, 2), 'Máximo 2 decimales.'),
    currency: z.enum(CURRENCIES),
    quantity: z
      .number()
      .finite()
      .gt(0)
      .max(999_999_999.999)
      .refine((value) => hasAtMostDecimals(value, 3), 'Máximo 3 decimales.'),
    unitId: z.string().trim().min(1).max(32),
    urgency: z.number().int().min(URGENCY_MIN).max(URGENCY_MAX),
  })
  .strict();

export const PurchaseRequestSchema = z.object({
  id: z.string().min(1),
  requesterEmail: z.string().min(1),
  itemName: z.string(),
  purchaseUrl: z.string().nullable(),
  purpose: z.string(),
  project: z.string(),
  estimatedTotal: z.string(),
  currency: z.enum(CURRENCIES),
  quantity: z.string(),
  unitId: z.string(),
  unitLabel: z.string(),
  urgency: z.number().int(),
  status: z.enum(PURCHASE_STATUSES),
  estimatedDeliveryDate: z.iso.date().nullable(),
  receiptNumber: z.string().nullable(),
  purchaseOrderNumber: z.string().nullable(),
  comments: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const PurchaseRequestEventSchema = z.object({
  id: z.number().int(),
  action: z.string(),
  actorType: z.enum(REQUEST_ACTOR_TYPES),
  fromStatus: z.enum(PURCHASE_STATUSES).nullable(),
  toStatus: z.enum(PURCHASE_STATUSES).nullable(),
  changes: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});

export const CreatePurchaseRequestResponseSchema = z.object({
  request: PurchaseRequestSchema,
});

export const ListPurchaseRequestsResponseSchema = z.object({
  items: z.array(PurchaseRequestSchema),
  nextCursor: z.string().nullable(),
});

export const GetPurchaseRequestResponseSchema = z.object({
  request: PurchaseRequestSchema,
  events: z.array(PurchaseRequestEventSchema),
});

/**
 * Tablero kanban del panel admin: cada columna trae las solicitudes más
 * recientes del estado y `projects` alimenta el filtro de la UI.
 */
export const AdminRequestsBoardResponseSchema = z.object({
  columns: z.object({
    solicitado: z.array(PurchaseRequestSchema),
    en_revision: z.array(PurchaseRequestSchema),
    en_transito: z.array(PurchaseRequestSchema),
    completado: z.array(PurchaseRequestSchema),
  }),
  projects: z.array(z.string()),
  generatedAt: z.iso.datetime(),
});

export const UnitsResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      sortOrder: z.number().int(),
    }),
  ),
});

export type CreatePurchaseRequestInput = z.infer<typeof CreatePurchaseRequestSchema>;
export type PurchaseRequest = z.infer<typeof PurchaseRequestSchema>;
export type PurchaseRequestEvent = z.infer<typeof PurchaseRequestEventSchema>;
export type CreatePurchaseRequestResponse = z.infer<typeof CreatePurchaseRequestResponseSchema>;
export type ListPurchaseRequestsResponse = z.infer<typeof ListPurchaseRequestsResponseSchema>;
export type GetPurchaseRequestResponse = z.infer<typeof GetPurchaseRequestResponseSchema>;
export type AdminRequestsBoardResponse = z.infer<typeof AdminRequestsBoardResponseSchema>;
export type UnitsResponse = z.infer<typeof UnitsResponseSchema>;
