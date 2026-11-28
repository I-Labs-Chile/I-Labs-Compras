# ADR 0010 — Deploy por ZIP en hosting compartido con excepción DDL

## Contexto

La app está desplegada en hosting compartido (plan Business del proveedor
`<host>`), que convive con otros sitios del mismo plan. El plan ofrece MySQL
gestionado y Node.js 22, pero:

- **No hay integración GitHub activa**: el deploy se hace subiendo un
  **ZIP del código fuente** (no hay push-to-deploy).
- El único usuario de base disponible tiene `GRANT ALL` sobre su base y
  **sin `GRANT OPTION`**: no se puede crear un usuario runtime DML-only ni
  revocar privilegios de DDL. El gate `db:verify-security` es fail-closed y
  sin la excepción bloquearía el deploy.
- El panel instala con `NODE_ENV=production`, lo que omite devDependencies
  (`tsc`, `vite`) necesarias para compilar.

## Decisión

1. **Deploy por ZIP del código fuente**: se sube un ZIP generado con
   `git archive` desde el árbol versionado (sin `node_modules`, `dist` ni
   `.env`); **el panel instala y compila**. No se usa integración Git.
2. **Excepción aceptada de DDL en runtime**: se acepta de forma explícita y
   acotada que el runtime conserve `GRANT ALL` (DDL incluido) en hosting
   compartido, porque **no es posible lograr DML-only** sin `GRANT OPTION`.
   - Se ejecuta el gate una sola vez con `ALLOW_RUNTIME_DDL=1` (one-off):
     el flag convierte el DDL del runtime de error fatal a **advertencia**;
     **no** omite los chequeos de triggers, nombre de base ni URLs.
   - El flag **nunca** se define en CI ni en el entorno persistente de
     `npm start` (debe quedar en `0`).
   - Aceptada por el responsable el **2026-11-28** para el deploy de ese día.
3. **Base prefijada**: el proveedor impone prefijos en nombre de base y
   usuario; se usa `EXPECTED_DATABASE` (y `DATABASE_APP_USER` si aplica) para
   que el gate valide la base real en lugar de asumir `compras`.
4. **Build auto-reparable**: `scripts/build.mjs` detecta `tsc`/`vite`
   faltantes y corre `npm ci --include=dev --legacy-peer-deps` solo en ese
   caso, para que el panel no rompa el build.

### Riesgo aceptado

- El runtime puede ejecutar `CREATE`/`ALTER`/`DROP`, `TRUNCATE` y
  `DROP TRIGGER`.
- Los triggers de auditoría protegen **fila a fila** (`UPDATE`/`DELETE`), pero
  **no** las operaciones DDL: un código malicioso o un error podrían
  reescribir o vaciar tablas de auditoría vía DDL.
- El aislamiento en hosting compartido es lógico, no fuerte.

### Compensaciones

- Triggers append-only sobre `purchase_request_events` (control primario en
  DML).
- Backups de base antes de cada deploy relevante.
- WAF/allowlist delante del dominio.
- Revisión de código y gates de seguridad en CI (fail-closed sin el flag).
- Rotación de credenciales y plan de migración a **VPS o base gestionada con
  admin**, que es la salida para eliminar la excepción.

## Alternativas

- **Migrar a VPS/DB gestionada antes de desplegar:** la opción técnicamente
  correcta para DML-only, pero postergada por costo/tiempo; queda como plan
  de migración.
- **No desplegar hasta tener DML-only:** bloqueaba la entrega del 2026-11-28.
- **Provisionar DML-only desde el panel:** no posible: el usuario no tiene
  `GRANT OPTION` para crear un usuario con permisos acotados.
- **Deshabilitar los triggers y confiar solo en grants:** peor: se pierde el
  control primario de auditoría.
- **Integración GitHub para deploy:** no está habilitada en la cuenta; el
  ZIP es la vía disponible.

## Consecuencias

- El gate sigue siendo fail-closed en CI y en cualquier ejecución sin el
  flag: una regresión de triggers o de base sigue bloqueando.
- La excepción es **one-off y documentada** (SECURITY.md + este ADR), no una
  garantía DML-only.
- El runbook de deploy incluye el paso del flag con `EXPECTED_DATABASE` y
  `NODE_ENV=development` solo para la verificación.
- Cualquier purga de auditoría por retención requiere procedimiento admin
  (drop temporal de triggers), más crítico aún con DDL en runtime.
- La deuda de seguridad explícita es: **rotar credenciales expuestas**,
  migrar a VPS/DB gestionada y revisar la excepción en cada deploy.

## Estado

Aceptada

## Fecha

2026-11-28
