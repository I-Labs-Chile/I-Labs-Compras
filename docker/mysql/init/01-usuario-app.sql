-- Usuario de aplicación con permisos acotados a la base `compras`.
-- Credenciales exclusivamente locales para desarrollo (ver docker-compose.yml).
-- En producción el password se gestiona en el panel de Hostinger y no vive en el repo.

CREATE USER IF NOT EXISTS 'compras_app'@'%' IDENTIFIED BY 'compras_app_local';

GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON `compras`.* TO 'compras_app'@'%';

FLUSH PRIVILEGES;
