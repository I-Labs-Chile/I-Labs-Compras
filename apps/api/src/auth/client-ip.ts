import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context } from 'hono';
import { getEnv } from '../config/env.js';

/**
 * Resolución de la IP del cliente respetando una cadena de proxies de
 * confianza.
 *
 * Reglas:
 * - Si hay socket (runtime real), se usa esa IP como origen de verdad.
 * - Si el socket **no** es un proxy confiable, se ignora `X-Forwarded-For`
 *   (un cliente directo no puede elegir su propia IP con una cabecera).
 * - Si el socket **sí** es confiable, se recorre `X-Forwarded-For` de derecha
 *   a izquierda y se devuelve el primer hop no confiable.
 * - Sin socket (tests con `app.request`) se cae a `X-Forwarded-For` o
 *   `unknown`.
 */

interface ParsedAddress {
  value: bigint;
  bits: number;
}

/** Normaliza `::ffff:x.x.x.x` a IPv4 y quita brackets de IPv6. */
export function normalizeIp(value: string): string {
  let ip = value.trim().toLowerCase();

  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }

  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  const candidate = mapped?.[1];

  if (candidate && isIP(candidate) === 4) {
    return candidate;
  }

  return ip;
}

function toHexGroup(group: string): string {
  return group.padStart(4, '0');
}

function expandIpv6(input: string): string[] | null {
  let address = input;
  const zoneIndex = address.indexOf('%');

  if (zoneIndex !== -1) {
    address = address.slice(0, zoneIndex);
  }

  // IPv4 embebida al final (`::ffff:192.0.2.1`): se reemplaza por dos grupos.
  const lastColon = address.lastIndexOf(':');
  const tail = address.slice(lastColon + 1);

  if (isIP(tail) === 4) {
    const parts = tail.split('.').map(Number);

    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
      return null;
    }

    const high = ((parts[0]! << 8) | parts[1]!).toString(16);
    const low = ((parts[2]! << 8) | parts[3]!).toString(16);

    address = `${address.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const sections = address.split('::');

  if (sections.length > 2) {
    return null;
  }

  const left = sections[0] ? sections[0].split(':') : [];
  const right = sections.length === 2 && sections[1] ? sections[1].split(':') : [];

  if (sections.length === 1) {
    return left.length === 8 ? left.map(toHexGroup) : null;
  }

  const missing = 8 - left.length - right.length;

  if (missing < 0) {
    return null;
  }

  return [...left, ...Array<string>(missing).fill('0'), ...right].map(toHexGroup);
}

function parseAddress(ip: string): ParsedAddress | null {
  const version = isIP(ip);

  if (version === 4) {
    let value = 0n;

    for (const part of ip.split('.')) {
      value = (value << 8n) + BigInt(Number(part));
    }

    return { value, bits: 32 };
  }

  if (version === 6) {
    const groups = expandIpv6(ip);

    if (!groups) {
      return null;
    }

    let value = 0n;

    for (const group of groups) {
      value = (value << 16n) + BigInt(Number.parseInt(group, 16));
    }

    return { value, bits: 128 };
  }

  return null;
}

/** Soporta IP exacta o CIDR (`10.0.0.0/24`, `::1/128`). */
function matchesProxy(ip: string, entry: string): boolean {
  const [base, prefixRaw] = entry.split('/');

  if (!base) {
    return false;
  }

  const address = parseAddress(ip);
  const network = parseAddress(normalizeIp(base));

  if (!address || !network || address.bits !== network.bits) {
    return false;
  }

  if (prefixRaw === undefined) {
    return address.value === network.value;
  }

  const prefix = Number(prefixRaw);

  if (!Number.isInteger(prefix) || prefix < 0 || prefix > network.bits) {
    return false;
  }

  const shift = BigInt(network.bits - prefix);

  return address.value >> shift === network.value >> shift;
}

function isTrustedProxy(ip: string, proxies: string[]): boolean {
  return proxies.some((entry) => matchesProxy(ip, entry));
}

function socketAddress(c: Context): string | null {
  try {
    const { address } = getConnInfo(c).remote;

    return address ? normalizeIp(address) : null;
  } catch {
    // Sin servidor HTTP real (tests) `c.env` no tiene `incoming`.
    return null;
  }
}

function firstForwardedFor(c: Context): string | null {
  const forwarded = c.req.header('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();

  return first ? normalizeIp(first) : null;
}

export function getClientIp(c: Context): string {
  const proxies = getEnv().TRUSTED_PROXIES.map(normalizeIp);
  const socketIp = socketAddress(c);

  // Sin socket: entorno de tests; se acepta XFF como aproximación.
  if (!socketIp) {
    return firstForwardedFor(c) ?? 'unknown';
  }

  // Cliente directo: su XFF no es confiable y se descarta.
  if (!isTrustedProxy(socketIp, proxies)) {
    return socketIp;
  }

  const forwarded = c.req.header('x-forwarded-for');

  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((hop) => normalizeIp(hop))
      .filter((hop) => hop.length > 0);

    for (let index = hops.length - 1; index >= 0; index -= 1) {
      const hop = hops[index];

      if (hop && !isTrustedProxy(hop, proxies)) {
        return hop;
      }
    }
  }

  return socketIp;
}
