import type { CallToolResult } from '@modelcontextprotocol/server';

/**
 * Error de negocio de una tool: se devuelve como `isError` con un mensaje
 * sanitizado (sin SQL, stack ni tokens). No es un error JSON-RPC.
 */
export function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/**
 * Resultado exitoso con `structuredContent` validado contra el `outputSchema`
 * de la tool y una copia en texto JSON para clientes que no lo soportan.
 */
export function toolResult<T extends object>(value: T): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

/** Mensaje genérico para fallos de base de datos (nunca detalle interno). */
export const INTERNAL_TOOL_ERROR = 'No se pudo completar la consulta.';
