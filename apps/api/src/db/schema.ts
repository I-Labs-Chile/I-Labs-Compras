import { CURRENCIES, PURCHASE_STATUSES } from '@ilabs/compras-shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  customType,
  date,
  datetime,
  decimal,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  tinyint,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

const ACTOR_TYPES = ['user', 'agent', 'system'] as const;

/**
 * Columnas que se comparan o se usan como clave de idempotencia. La colación
 * binaria evita colisiones por mayúsculas/acentos y mantiene la comparación
 * exacta entre hashes y claves técnicas.
 */
const asciiBinChar64 = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'char(64) COLLATE ascii_bin';
  },
});

const asciiBinVarchar64 = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'varchar(64) COLLATE ascii_bin';
  },
});

const asciiBinVarchar255 = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'varchar(255) COLLATE ascii_bin';
  },
});

const AUTH_ROLES = ['user', 'admin'] as const;

/**
 * Tablas de Better Auth 1.7.28 (email OTP).
 *
 * Las claves de cada tabla usan los nombres de campo que Better Auth espera
 * (`emailVerified`, `createdAt`, `userId`, ...); el adaptador de Drizzle los
 * resuelve por esa clave y no por el nombre físico de la columna. Los nombres
 * físicos se mantienen en snake_case como el resto del esquema.
 *
 * `role` es un campo adicional de `user` (`input: false`): lo asigna el hook
 * `databaseHooks.user.create.before` a partir de `ADMIN_EMAILS` y nunca lo
 * puede enviar el cliente.
 */
export const user = mysqlTable('user', {
  id: varchar('id', { length: 36 }).primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  role: mysqlEnum('role', AUTH_ROLES).notNull().default('user'),
  createdAt: datetime('created_at', { fsp: 3 })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP(3)`),
  updatedAt: datetime('updated_at', { fsp: 3 })
    .notNull()
    .default(sql`CURRENT_TIMESTAMP(3)`)
    .$onUpdate(() => sql`CURRENT_TIMESTAMP(3)`),
});

export const session = mysqlTable(
  'session',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    // El token de sesión es aleatorio (32 chars) y único.
    token: varchar('token', { length: 255 }).notNull().unique(),
    ipAddress: varchar('ip_address', { length: 45 }),
    userAgent: varchar('user_agent', { length: 512 }),
    userId: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
      .$onUpdate(() => sql`CURRENT_TIMESTAMP(3)`),
  },
  (table) => [
    index('session_user_id_idx').on(table.userId),
    index('session_expires_at_idx').on(table.expiresAt),
  ],
);

export const account = mysqlTable(
  'account',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    accountId: varchar('account_id', { length: 255 }).notNull(),
    providerId: varchar('provider_id', { length: 255 }).notNull(),
    userId: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: datetime('access_token_expires_at', { fsp: 3 }),
    refreshTokenExpiresAt: datetime('refresh_token_expires_at', { fsp: 3 }),
    scope: text('scope'),
    password: text('password'),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
      .$onUpdate(() => sql`CURRENT_TIMESTAMP(3)`),
  },
  (table) => [
    index('account_user_id_idx').on(table.userId),
    uniqueIndex('account_provider_account_unique').on(table.providerId, table.accountId),
  ],
);

export const verification = mysqlTable(
  'verification',
  {
    id: varchar('id', { length: 36 }).primaryKey(),
    identifier: varchar('identifier', { length: 255 }).notNull(),
    value: text('value').notNull(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime('updated_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
      .$onUpdate(() => sql`CURRENT_TIMESTAMP(3)`),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

export const units = mysqlTable('units', {
  id: varchar('id', { length: 32 }).primaryKey(),
  label: varchar('label', { length: 80 }).notNull(),
  sortOrder: int('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const purchaseRequests = mysqlTable(
  'purchase_requests',
  {
    id: char('id', { length: 36 }).primaryKey(),
    requesterId: varchar('requester_id', { length: 255 }).notNull(),
    requesterEmail: varchar('requester_email', { length: 255 }).notNull(),
    itemName: varchar('item_name', { length: 200 }).notNull(),
    purchaseUrl: varchar('purchase_url', { length: 2048 }),
    purpose: text('purpose').notNull(),
    project: varchar('project', { length: 120 }).notNull(),
    estimatedTotal: decimal('estimated_total', { precision: 14, scale: 2 }).notNull(),
    currency: mysqlEnum('currency', CURRENCIES).notNull(),
    quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
    unitId: varchar('unit_id', { length: 32 })
      .notNull()
      .references(() => units.id),
    urgency: tinyint('urgency', { unsigned: true }).notNull(),
    status: mysqlEnum('status', PURCHASE_STATUSES).notNull().default('solicitado'),
    estimatedDeliveryDate: date('estimated_delivery_date', { mode: 'string' }),
    receiptNumber: varchar('receipt_number', { length: 64 }),
    purchaseOrderNumber: varchar('purchase_order_number', { length: 64 }),
    comments: text('comments'),
    overdueNotifiedAt: datetime('overdue_notified_at', { fsp: 3 }),
    version: int('version').notNull().default(1),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    // Drizzle 0.45.4 no expone `.onUpdateNow()` para `datetime` (solo para
    // `timestamp`), así que el `ON UPDATE CURRENT_TIMESTAMP(3)` se mantiene
    // manual en la migración SQL. El `$onUpdate` solo actualiza el valor en
    // escrituras hechas por el ORM; la garantía real está en el DDL.
    updatedAt: datetime('updated_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`)
      .$onUpdate(() => sql`CURRENT_TIMESTAMP(3)`),
    completedAt: datetime('completed_at', { fsp: 3 }),
  },
  (table) => [
    // Debe coincidir con URGENCY_MIN/URGENCY_MAX de @ilabs/compras-shared.
    check('purchase_requests_urgency_range', sql`${table.urgency} BETWEEN 1 AND 5`),
    check('purchase_requests_quantity_positive', sql`${table.quantity} > 0`),
    check('purchase_requests_estimated_total_non_negative', sql`${table.estimatedTotal} >= 0`),
    check(
      'purchase_requests_purchase_url_scheme',
      sql`${table.purchaseUrl} IS NULL OR ${table.purchaseUrl} LIKE 'http://%' OR ${table.purchaseUrl} LIKE 'https://%'`,
    ),
    index('purchase_requests_status_idx').on(table.status),
    index('purchase_requests_project_idx').on(table.project),
    index('purchase_requests_urgency_idx').on(table.urgency),
    index('purchase_requests_requester_idx').on(table.requesterId),
    index('purchase_requests_created_at_idx').on(table.createdAt),
    index('purchase_requests_estimated_delivery_idx').on(table.estimatedDeliveryDate),
  ],
);

export const purchaseRequestEvents = mysqlTable(
  'purchase_request_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    requestId: char('request_id', { length: 36 })
      .notNull()
      // Auditoría append-only: no se permite borrar en cascada.
      .references(() => purchaseRequests.id, { onDelete: 'restrict' }),
    actorType: mysqlEnum('actor_type', ACTOR_TYPES).notNull(),
    actorId: varchar('actor_id', { length: 255 }).notNull(),
    action: varchar('action', { length: 64 }).notNull(),
    fromStatus: mysqlEnum('from_status', PURCHASE_STATUSES),
    toStatus: mysqlEnum('to_status', PURCHASE_STATUSES),
    changes: json('changes').notNull(),
    ip: varchar('ip', { length: 45 }),
    userAgent: varchar('user_agent', { length: 512 }),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (table) => [
    index('purchase_request_events_request_idx').on(table.requestId),
    index('purchase_request_events_created_at_idx').on(table.createdAt),
  ],
);

export const mcpTokens = mysqlTable(
  'mcp_tokens',
  {
    id: char('id', { length: 36 }).primaryKey(),
    name: varchar('name', { length: 120 }).notNull(),
    tokenHash: asciiBinChar64('token_hash').notNull().unique(),
    // Allowlist de scopes comparada de forma exacta (sin colación caseless).
    scopes: asciiBinVarchar255('scopes').notNull(),
    createdBy: varchar('created_by', { length: 255 }).notNull(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    lastUsedAt: datetime('last_used_at', { fsp: 3 }),
    revokedAt: datetime('revoked_at', { fsp: 3 }),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (table) => [
    check(
      'mcp_tokens_scopes_allowlist',
      sql`${table.scopes} IN ('compras:read','compras:write','compras:read,compras:write')`,
    ),
    check('mcp_tokens_expires_after_created', sql`${table.expiresAt} > ${table.createdAt}`),
  ],
);

export const idempotencyKeys = mysqlTable(
  'idempotency_keys',
  {
    id: char('id', { length: 36 }).primaryKey(),
    actorType: mysqlEnum('actor_type', ACTOR_TYPES).notNull(),
    actorId: varchar('actor_id', { length: 255 }).notNull(),
    operation: varchar('operation', { length: 64 }).notNull(),
    key: asciiBinVarchar64('key').notNull(),
    requestId: char('request_id', { length: 36 })
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: 'cascade' }),
    response: json('response').notNull(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (table) => [
    uniqueIndex('idempotency_keys_actor_operation_key_unique').on(
      table.actorType,
      table.actorId,
      table.operation,
      table.key,
    ),
    index('idempotency_keys_expires_at_idx').on(table.expiresAt),
    index('idempotency_keys_request_idx').on(table.requestId),
  ],
);

export type AuthUserRow = typeof user.$inferSelect;
export type NewAuthUserRow = typeof user.$inferInsert;
export type AuthSessionRow = typeof session.$inferSelect;
export type NewAuthSessionRow = typeof session.$inferInsert;
export type AuthAccountRow = typeof account.$inferSelect;
export type NewAuthAccountRow = typeof account.$inferInsert;
export type AuthVerificationRow = typeof verification.$inferSelect;
export type NewAuthVerificationRow = typeof verification.$inferInsert;
export type UnitRow = typeof units.$inferSelect;
export type NewUnitRow = typeof units.$inferInsert;
export type PurchaseRequestRow = typeof purchaseRequests.$inferSelect;
export type NewPurchaseRequestRow = typeof purchaseRequests.$inferInsert;
export type PurchaseRequestEventRow = typeof purchaseRequestEvents.$inferSelect;
export type NewPurchaseRequestEventRow = typeof purchaseRequestEvents.$inferInsert;
export type McpTokenRow = typeof mcpTokens.$inferSelect;
export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect;
