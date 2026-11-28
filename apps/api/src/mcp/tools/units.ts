import { UnitsResponseSchema, type UnitsResponse } from '@ilabs/compras-shared';
import type { AuthInfo, McpServer } from '@modelcontextprotocol/server';
import { hasMcpScope, MCP_READ_SCOPE } from '../auth.js';
import { listActiveUnits } from '../../requests/service.js';
import { INTERNAL_TOOL_ERROR, toolError, toolResult } from './result.js';

const READ_SCOPE_ERROR = 'Permiso insuficiente: el token no tiene el scope compras:read.';

export function registerUnitTools(server: McpServer, authInfo: AuthInfo | undefined): void {
  server.registerTool(
    'compras_list_units',
    {
      title: 'Listar unidades de medida',
      description:
        'Lista las unidades de medida activas disponibles para crear o actualizar solicitudes de compra.',
      outputSchema: UnitsResponseSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!hasMcpScope(authInfo, MCP_READ_SCOPE)) {
        return toolError(READ_SCOPE_ERROR);
      }

      try {
        const response: UnitsResponse = await listActiveUnits();

        return toolResult(response);
      } catch {
        return toolError(INTERNAL_TOOL_ERROR);
      }
    },
  );
}
