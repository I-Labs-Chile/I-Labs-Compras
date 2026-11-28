/**
 * Utilidades para interpretar los targets de `SHOW GRANTS`.
 *
 * MySQL escapa los guiones bajos de los identificadores en la salida de
 * `SHOW GRANTS` (por ejemplo `u602107752\_app\_compras`) y los encierra entre
 * backticks. Si no se desescapa, un grant `ON \`db\_con\_prefijo\`.*` no
 * matchea contra el nombre real de la base y el gate de seguridad deja pasar
 * privilegios DDL. `normalizeGrantTarget` quita backticks y backslashes y
 * pasa a minúsculas para comparar de forma consistente.
 */

const DATABASE_NAME_PATTERN = /^[A-Za-z0-9_]{1,64}$/;

export function normalizeGrantTarget(target: string): string {
  return target.replace(/[`\\]/g, '').toLowerCase();
}

/** El grant afecta `*.*`, `<db>.*` o cualquier tabla de `<db>`. */
export function affectsDatabase(target: string, databaseName: string): boolean {
  const normalized = normalizeGrantTarget(target);
  const db = normalizeGrantTarget(databaseName);

  return normalized === '*.*' || normalized === db || normalized.startsWith(`${db}.`);
}

/** El grant afecta `*.*`, `<db>.*` o una tabla puntual de `<db>`. */
export function affectsTable(target: string, databaseName: string, table: string): boolean {
  const normalized = normalizeGrantTarget(target);
  const db = normalizeGrantTarget(databaseName);
  const tableName = normalizeGrantTarget(table);

  return normalized === '*.*' || normalized === `${db}.*` || normalized === `${db}.${tableName}`;
}

/**
 * Excepción explícita para deploys donde no se puede crear un usuario runtime
 * DML-only (por ejemplo Hostinger shared sin `GRANT OPTION`). Solo el valor
 * exacto `'1'` habilita el flag; cualquier otro valor (incluido `'0'`,
 * `'true'`, vacío o `undefined`) mantiene el gate fail-closed.
 */
export function isRuntimeDdlAllowed(value: string | undefined): boolean {
  return value === '1';
}

/**
 * Resuelve la base esperada desde `EXPECTED_DATABASE`. Default `compras`.
 * Solo admite nombres de base simples; un valor con guiones, puntos u otros
 * caracteres se rechaza para que el gate no valide contra un nombre raro.
 */
export function resolveExpectedDatabase(raw: string | undefined): string {
  const database = (raw ?? 'compras').trim().toLowerCase();

  if (!DATABASE_NAME_PATTERN.test(database)) {
    throw new Error(
      `EXPECTED_DATABASE inválida: "${raw ?? ''}". Debe matchear ^[A-Za-z0-9_]{1,64}$ (sin guiones, puntos ni espacios).`,
    );
  }

  return database;
}
