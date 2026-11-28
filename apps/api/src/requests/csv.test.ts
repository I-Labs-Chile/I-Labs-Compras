import type { PurchaseRequest } from '@ilabs/compras-shared';
import { describe, expect, it } from 'vitest';
import { buildClosedRequestsCsv, escapeCsvCell } from './csv.js';

function makeRequest(overrides: Partial<PurchaseRequest> = {}): PurchaseRequest {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    requesterEmail: 'persona@i-labs.cl',
    itemName: 'Notebook',
    purchaseUrl: null,
    purpose: 'Reemplazo de equipo',
    project: 'Operaciones',
    estimatedTotal: '100.00',
    currency: 'CLP',
    quantity: '1.000',
    unitId: 'un',
    unitLabel: 'Unidad',
    urgency: 3,
    status: 'completado',
    estimatedDeliveryDate: null,
    receiptNumber: null,
    purchaseOrderNumber: null,
    comments: null,
    version: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    completedAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('escapeCsvCell', () => {
  it('exporta null y undefined como vacío', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('deja intactos los valores simples', () => {
    expect(escapeCsvCell('Notebook')).toBe('Notebook');
    expect(escapeCsvCell('')).toBe('');
  });

  it('entrecomilla comas', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
  });

  it('duplica comillas dobles', () => {
    expect(escapeCsvCell('a"b')).toBe('"a""b"');
  });

  it('entrecomilla saltos de línea', () => {
    expect(escapeCsvCell('linea1\nlinea2')).toBe('"linea1\nlinea2"');
    expect(escapeCsvCell('linea1\rlinea2')).toBe('"linea1\rlinea2"');
  });

  it('neutraliza fórmulas al inicio', () => {
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+1')).toBe("'+1");
    expect(escapeCsvCell('-1')).toBe("'-1");
    expect(escapeCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeCsvCell('\t=cmd')).toBe("'\t=cmd");
    expect(escapeCsvCell('\n=cmd')).toBe('"\'\n=cmd"');
    expect(escapeCsvCell('\r=cmd')).toBe('"\'\r=cmd"');
  });

  it('neutraliza fórmulas precedidas de espacios', () => {
    expect(escapeCsvCell('   =cmd')).toBe("'   =cmd");
    expect(escapeCsvCell('  @cmd')).toBe("'  @cmd");
  });

  it('neutraliza celdas que empiezan con tab o CR', () => {
    expect(escapeCsvCell('\tfoo')).toBe("'\tfoo");
    expect(escapeCsvCell('\rfoo')).toBe('"\'\rfoo"');
  });

  it('combina neutralización y quoting cuando hay comas', () => {
    expect(escapeCsvCell('=SUM(A1,B1)')).toBe('"\'=SUM(A1,B1)"');
  });
});

describe('buildClosedRequestsCsv', () => {
  const HEADER =
    'ID,Creada,Solicitante,Artículo,Proyecto,Uso,Enlace,Monto estimado,Moneda,Cantidad,Unidad,Urgencia,Estado,Fecha estimada,Boleta,Orden de compra,Comentarios,Completada,Actualizada';

  it('empieza con BOM UTF-8', () => {
    expect(buildClosedRequestsCsv([]).startsWith('\uFEFF')).toBe(true);
  });

  it('usa los encabezados en español', () => {
    const csv = buildClosedRequestsCsv([]);
    const header = csv.slice(1).split('\r\n')[0];

    expect(header).toBe(HEADER);
  });

  it('exporta una fila con estado traducido y nulos vacíos', () => {
    const csv = buildClosedRequestsCsv([makeRequest()]);
    const row = csv.slice(1).split('\r\n')[1];
    const cells = row?.split(',');

    expect(cells).toBeDefined();
    expect(cells?.[0]).toBe('11111111-1111-1111-1111-111111111111');
    expect(cells?.[1]).toBe('2026-01-01T00:00:00.000Z');
    expect(cells?.[12]).toBe('Completado');
    expect(cells?.[13]).toBe('');
    expect(cells?.[14]).toBe('');
    expect(cells?.[15]).toBe('');
    expect(cells?.[16]).toBe('');
    expect(cells?.[17]).toBe('2026-01-02T00:00:00.000Z');
    expect(cells?.[18]).toBe('2026-01-02T00:00:00.000Z');
  });

  it('escapa comas, comillas y fórmulas en los valores', () => {
    const csv = buildClosedRequestsCsv([
      makeRequest({
        itemName: 'Notebook, 14"',
        comments: '=SUM(A1,B1)',
      }),
    ]);

    expect(csv).toContain('"Notebook, 14"""');
    expect(csv).toContain('"\'=SUM(A1,B1)"');
  });

  it('trata los saltos de línea dentro de una celda', () => {
    const csv = buildClosedRequestsCsv([makeRequest({ purpose: 'linea1\nlinea2' })]);

    expect(csv).toContain('"linea1\nlinea2"');
  });
});
