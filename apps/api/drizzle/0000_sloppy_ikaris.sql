CREATE TABLE `idempotency_keys` (
	`id` char(36) NOT NULL,
	`actor_type` enum('user','agent','system') NOT NULL,
	`actor_id` varchar(255) NOT NULL,
	`operation` varchar(64) NOT NULL,
	`key` varchar(64) COLLATE ascii_bin NOT NULL,
	`request_id` char(36) NOT NULL,
	`response` json NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `idempotency_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `idempotency_keys_actor_operation_key_unique` UNIQUE(`actor_type`,`actor_id`,`operation`,`key`)
);
--> statement-breakpoint
CREATE TABLE `mcp_tokens` (
	`id` char(36) NOT NULL,
	`name` varchar(120) NOT NULL,
	`token_hash` char(64) COLLATE ascii_bin NOT NULL,
	`scopes` varchar(255) NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`last_used_at` datetime(3),
	`revoked_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `mcp_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `mcp_tokens_token_hash_unique` UNIQUE(`token_hash`),
	CONSTRAINT `mcp_tokens_scopes_allowlist` CHECK(`mcp_tokens`.`scopes` IN ('compras:read','compras:write','compras:read,compras:write')),
	CONSTRAINT `mcp_tokens_expires_after_created` CHECK(`mcp_tokens`.`expires_at` > `mcp_tokens`.`created_at`)
);
--> statement-breakpoint
CREATE TABLE `purchase_request_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`request_id` char(36) NOT NULL,
	`actor_type` enum('user','agent','system') NOT NULL,
	`actor_id` varchar(255) NOT NULL,
	`action` varchar(64) NOT NULL,
	`from_status` enum('solicitado','en_revision','en_transito','completado'),
	`to_status` enum('solicitado','en_revision','en_transito','completado'),
	`changes` json NOT NULL,
	`ip` varchar(45),
	`user_agent` varchar(512),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `purchase_request_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `purchase_requests` (
	`id` char(36) NOT NULL,
	`requester_id` varchar(255) NOT NULL,
	`requester_email` varchar(255) NOT NULL,
	`item_name` varchar(200) NOT NULL,
	`purchase_url` varchar(2048),
	`purpose` text NOT NULL,
	`project` varchar(120) NOT NULL,
	`estimated_total` decimal(14,2) NOT NULL,
	`currency` enum('CLP','USD','EUR','GBP') NOT NULL,
	`quantity` decimal(12,3) NOT NULL,
	`unit_id` varchar(32) NOT NULL,
	`urgency` tinyint unsigned NOT NULL,
	`status` enum('solicitado','en_revision','en_transito','completado') NOT NULL DEFAULT 'solicitado',
	`estimated_delivery_date` date,
	`receipt_number` varchar(64),
	`purchase_order_number` varchar(64),
	`comments` text,
	`overdue_notified_at` datetime(3),
	`version` int NOT NULL DEFAULT 1,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
	`completed_at` datetime(3),
	CONSTRAINT `purchase_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `purchase_requests_urgency_range` CHECK(`purchase_requests`.`urgency` BETWEEN 1 AND 5),
	CONSTRAINT `purchase_requests_quantity_positive` CHECK(`purchase_requests`.`quantity` > 0),
	CONSTRAINT `purchase_requests_estimated_total_non_negative` CHECK(`purchase_requests`.`estimated_total` >= 0),
	CONSTRAINT `purchase_requests_purchase_url_scheme` CHECK(`purchase_requests`.`purchase_url` IS NULL OR `purchase_requests`.`purchase_url` LIKE 'http://%' OR `purchase_requests`.`purchase_url` LIKE 'https://%')
);
--> statement-breakpoint
CREATE TABLE `units` (
	`id` varchar(32) NOT NULL,
	`label` varchar(80) NOT NULL,
	`sort_order` int NOT NULL DEFAULT 0,
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `units_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `idempotency_keys` ADD CONSTRAINT `idempotency_keys_request_id_purchase_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `purchase_requests`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_request_events` ADD CONSTRAINT `purchase_request_events_request_id_purchase_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `purchase_requests`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_requests` ADD CONSTRAINT `purchase_requests_unit_id_units_id_fk` FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idempotency_keys_expires_at_idx` ON `idempotency_keys` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idempotency_keys_request_idx` ON `idempotency_keys` (`request_id`);--> statement-breakpoint
CREATE INDEX `purchase_request_events_request_idx` ON `purchase_request_events` (`request_id`);--> statement-breakpoint
CREATE INDEX `purchase_request_events_created_at_idx` ON `purchase_request_events` (`created_at`);--> statement-breakpoint
CREATE INDEX `purchase_requests_status_idx` ON `purchase_requests` (`status`);--> statement-breakpoint
CREATE INDEX `purchase_requests_project_idx` ON `purchase_requests` (`project`);--> statement-breakpoint
CREATE INDEX `purchase_requests_urgency_idx` ON `purchase_requests` (`urgency`);--> statement-breakpoint
CREATE INDEX `purchase_requests_requester_idx` ON `purchase_requests` (`requester_id`);--> statement-breakpoint
CREATE INDEX `purchase_requests_created_at_idx` ON `purchase_requests` (`created_at`);--> statement-breakpoint
CREATE INDEX `purchase_requests_estimated_delivery_idx` ON `purchase_requests` (`estimated_delivery_date`);