import { STATUS_LABELS, type PurchaseRequest } from '@ilabs/compras-shared';

/**
 * Caracteres que Excel/Sheets interpretan como inicio de fórmula. Se detectan
 * después de cualquier whitespace inicial para neutralizar celdas como
 * `"  =cmd"` o `"\n=cmd"`, y también celdas que empiezan con tab o CR.
 */
const FORMULA_PREFIX_PATTERN = /^(?:[\s]*[=+\-@]|[\t\r])/;

/**
 * Escapa una celda para CSV (RFC 4180):
 * - `null`/`undefined` se exportan como vacío.
 * - Neutraliza inyección de fórmulas prefijando `'`.
 * - Entrecomilla y duplica comillas si el valor contiene comas, comillas,
 *   `\r` o `\n`.
 */
export function escapeCsvCell(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }

  const neutralized = FORMULA_PREFIX_PATTERN.test(value) ? `'${value}` : value;

  if (/["\r\n,]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }

  return neutralized;
}

const CLOSED_CSV_HEADERS = [
  'ID',
  'Creada',
  'Solicitante',
  'Artículo',
  'Proyecto',
  'Uso',
  'Enlace',
  'Monto estimado',
  'Moneda',
  'Cantidad',
  'Unidad',
  'Urgencia',
  'Estado',
  'Fecha estimada',
  'Boleta',
  'Orden de compra',
  'Comentarios',
  'Completada',
  'Actualizada',
] as const;

/**
 * Serializa las solicitudes cerradas a CSV con BOM UTF-8 (Excel) y todas las
 * celdas escapadas. Las fechas del DTO ya vienen en ISO; los nulos quedan
 * vacíos.
 */
export function buildClosedRequestsCsv(items: PurchaseRequest[]): string {
  const lines: string[] = [CLOSED_CSV_HEADERS.map(escapeCsvCell).join(',')];

  for (const item of items) {
    const cells = [
      item.id,
      item.createdAt,
      item.requesterEmail,
      item.itemName,
      item.project,
      item.purpose,
      item.purchaseUrl,
      item.estimatedTotal,
      item.currency,
      item.quantity,
      item.unitLabel,
      String(item.urgency),
      STATUS_LABELS[item.status],
      item.estimatedDeliveryDate,
      item.receiptNumber,
      item.purchaseOrderNumber,
      item.comments,
      item.completedAt,
      item.updatedAt,
    ];

    lines.push(cells.map(escapeCsvCell).join(','));
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
