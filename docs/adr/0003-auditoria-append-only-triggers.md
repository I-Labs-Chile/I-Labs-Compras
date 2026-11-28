# ADR 0003 — Auditoría append-only por triggers

## Contexto

Cada cambio de una solicitud de compra debe quedar registrado de forma
confiable: quién actuó, qué cambió y cuándo. La auditoría solo es útil si
nadie —ni el admin ni el código de la app— puede borrar o reescribir el
historial. En hosting compartido además hay que considerar que el runtime
podría quedarse con privilegios de más.

## Decisión

- Tabla `purchase_request_events` con `ON DELETE RESTRICT` hacia
  `purchase_requests`.
- Dos triggers de MySQL (`purchase_request_events_no_update`,
  `purchase_request_events_no_delete`) que bloquean `UPDATE`/`DELETE`
  **fila a fila** con `SIGNAL SQLSTATE '45000'`, para **cualquier** usuario,
  incluido el administrador.
- El runtime (`<runtime_user>`) solo recibe `SELECT`/`INSERT` sobre la tabla.
- Gate fail-closed `npm run db:verify-security`: verifica que los triggers
  existan, que su evento/timing sea `BEFORE UPDATE`/`BEFORE DELETE` y que el
  cuerpo contenga `SIGNAL SQLSTATE '45000'` (un trigger no-op con nombre
  correcto falla el gate).
- La purga por retención (24 meses) se hace con un procedimiento admin
  auditado (drop temporal de los triggers), nunca con un `DELETE` normal.

## Alternativas

- **Solo grants sin `DELETE`:** insuficiente; el admin o un error de código
  podrían seguir modificando filas con `UPDATE`. Los triggers cubren también
  la reescritura.
- **Tabla de auditoría en otro esquema/base:** más aislamiento, pero complica
  FKs, backups y consultas; el hosting compartido no ofrece mejor garantía.
- **Auditoría solo en logs de aplicación:** los logs se rotan/pierden y no
  tienen integridad referencial con la solicitud.
- **Soft delete con columna `deleted_at`:** no impide reescribir el pasado.

## Consecuencias

- La auditoría es inmutable en DML, pero **no contra DDL**: `TRUNCATE` y
  `DROP TRIGGER` no disparan los triggers. Por eso el gate exige que el
  runtime no tenga DDL (ver [ADR 0010](0010-deploy-zip-hostinger-ddl-exception.md)
  para la excepción aceptada en hosting compartido).
- Crear triggers con binary log activo requiere `SUPER` o
  `log_bin_trust_function_creators=1` en el usuario de migración.
- La migración `0002_audit_append_only` es reintentable (dropea con
  `IF EXISTS`).
- El runtime no necesita privilegio `TRIGGER`; los triggers se consultan con
  el migrador/admin.
- La purga de retención es un procedimiento especial, no un DELETE común.

## Estado

Aceptada

## Fecha

2026-11-27
