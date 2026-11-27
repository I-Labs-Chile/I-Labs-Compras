-- Usuarios locales de I-Labs Compras.
-- Credenciales exclusivamente locales para desarrollo (ver docker-compose.yml).
-- En producción los passwords se gestionan en el panel de Hostinger y no viven
-- en el repo.

-- Administrador local: `root` (password en docker-compose.yml). Es el único
-- que ejecuta `npm run db:grants` vía DATABASE_ADMIN_URL, porque ese script
-- revoca y otorga privilegios a nivel global/base.

-- Migrador: solo DDL sobre `compras`. No tiene GRANT OPTION ni privilegios
-- globales: no aplica permisos.
CREATE USER IF NOT EXISTS 'compras_migrator'@'%' IDENTIFIED BY 'compras_migrator_local';
GRANT ALL PRIVILEGES ON `compras`.* TO 'compras_migrator'@'%';

-- App: DML inicial a nivel de base. `npm run db:grants` lo reduce a permisos
-- por tabla (sin DDL y sin DELETE en solicitudes ni auditoría) después de migrar.
CREATE USER IF NOT EXISTS 'compras_app'@'%' IDENTIFIED BY 'compras_app_local';
GRANT SELECT, INSERT, UPDATE, DELETE ON `compras`.* TO 'compras_app'@'%';

FLUSH PRIVILEGES;
