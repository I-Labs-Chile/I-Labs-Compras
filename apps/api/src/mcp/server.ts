import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/server';
import type { AuthInfo } from '@modelcontextprotocol/server';
import type { McpAuthInfo } from './auth.js';
import { registerRequestTools } from './tools/requests.js';
import { registerUnitTools } from './tools/units.js';

const require = createRequire(import.meta.url);
const pkg: unknown = require('../../package.json');

function readVersion(): string {
  if (
    typeof pkg === 'object' &&
    pkg !== null &&
    'version' in pkg &&
    typeof pkg.version === 'string' &&
    pkg.version.length > 0
  ) {
    return pkg.version;
  }

  return '0.1.0';
}

const serverVersion = readVersion();

/**
 * Crea una instancia `McpServer` nueva por request HTTP (stateless). El
 * `authInfo` validado por el middleware se pasa al factory del handler y
 * queda disponible para que cada tool verifique scopes.
 */
export function createComprasMcpServer(authInfo: AuthInfo | undefined): McpServer {
  // `maxToolInputElements` acota el número combinado de elementos de arrays y
  // claves de objetos en `tools/call.arguments`. Los tools actuales tienen ≤8
  // claves; 50 deja margen sin permitir payloads anidados arbitrarios.
  const server = new McpServer(
    { name: 'compras', version: serverVersion },
    { maxToolInputElements: 50 },
  );

  // El middleware enriquece `extra` con IP/User-Agent, pero el factory del SDK
  // tipa el auth como `AuthInfo`. Las tools de escritura lo reciben como
  // `McpAuthInfo` para acceder a esos metadatos.
  const mcpAuth = authInfo as McpAuthInfo | undefined;

  registerRequestTools(server, mcpAuth);
  registerUnitTools(server, mcpAuth);

  return server;
}
