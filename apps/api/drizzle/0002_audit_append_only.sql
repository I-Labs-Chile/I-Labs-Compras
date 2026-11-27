-- Auditoría append-only como control primario.
--
-- Estos triggers bloquean UPDATE y DELETE sobre `purchase_request_events`
-- para *cualquier* usuario (incluido el administrador de MySQL). Así la
-- inmutabilidad no depende de que Hostinger permita un administrador global
-- para `db:grants`: aunque el runtime conserve privilegios DML de escritura,
-- el trigger impide mutar la auditoría fila a fila.
--
-- Ojo: un runtime con DDL podría hacer TRUNCATE o DROP TRIGGER. Por eso
-- `db:verify-security` falla (fail-closed) si el runtime conserva DDL; el
-- provisioning debe quitárselo antes del deploy.
--
-- La purga por retención requiere un procedimiento explícito de mantenimiento
-- (drop temporal de triggers o un job con el administrador); un DELETE normal
-- falla con SQLSTATE 45000.
--
-- Los `DROP TRIGGER IF EXISTS` hacen la migración reintentable: si una
-- ejecución anterior quedó a medias (DDL con implicit commit), se puede
-- volver a correr sin chocar con el trigger ya creado.
DROP TRIGGER IF EXISTS purchase_request_events_no_update;
--> statement-breakpoint
CREATE TRIGGER purchase_request_events_no_update BEFORE UPDATE ON purchase_request_events
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'purchase_request_events es append-only';
--> statement-breakpoint
DROP TRIGGER IF EXISTS purchase_request_events_no_delete;
--> statement-breakpoint
CREATE TRIGGER purchase_request_events_no_delete BEFORE DELETE ON purchase_request_events
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'purchase_request_events es append-only';
