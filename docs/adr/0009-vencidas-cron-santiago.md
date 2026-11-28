# ADR 0009 — Vencidas: cálculo en America/Santiago con cron diario

## Contexto

Si `fecha_estimada < hoy` y la solicitud no está `completado`, la UI debe
marcarla como vencida y debe quedar un registro del aviso. El hosting
compartido no permite workers persistentes, y el cálculo de "hoy" no puede
depender de la zona horaria del servidor (que puede ser UTC u otra).

## Decisión

- Helper `todayInTimeZone('America/Santiago')` para obtener la fecha local
  de Chile, más `daysOverdue` e `isOverdueDate`.
- La UI muestra el badge **Vencida** con el mismo criterio (cálculo en
  cliente con la zona de Santiago).
- **Cron diario** liviano (`npm run cron:overdue` en dev,
  `npm run cron:overdue:prod` en producción) que:
  - busca candidatas: vencidas, no completadas y con
    `overdue_notified_at IS NULL`;
  - procesa un batch de 1..500 con `FOR UPDATE` y update condicional;
  - registra un evento `overdue_notified` con `actorType='system'` y
    `actorId='cron:overdue'`;
  - no toca `version` ni `updatedAt`;
  - soporta `--dry-run` y `--limit N`.
- El PATCH admin condiciona también por `overdueNotifiedAt` leído: si el cron
  marca en la carrera, devuelve 409 sin pisar la marca.
- Si el admin cambia la fecha estimada, `overdue_notified_at` se resetea a
  `null` para re-evaluar.

## Alternativas

- **Solo badge en UI sin cron:** no deja registro histórico del aviso; el
  criterio de "se notificó" quedaría implícito.
- **Cron cada hora:** más frescura, pero más corridas sin necesidad (la
  fecha estimada cambia poco) y más carga en un plan compartido.
- **Email/Slack al vencer:** fuera de alcance por decisión de producto
  (alertas solo en UI); se puede agregar después sin cambiar el modelo.
- **Usar `CURDATE()` de MySQL:** depende de la zona horaria del servidor de
  base de datos; el helper explícito es portable y testeable.
- **Worker persistente:** incompatible con el hosting (sin workers).

## Consecuencias

- El evento `overdue_notified` es append-only como el resto de la auditoría.
- Idempotencia natural: `overdue_notified_at IS NULL` evita duplicar el
  evento entre corridas.
- La carrera cron↔admin se resuelve con update condicional (409).
- El cron requiere el entorno completo en producción (env de la app).
- Los tests de vencidas aíslan por `requesterId` y el runner usa
  `fileParallelism: false` por los triggers compartidos.
- Deuda: test automatizado de la carrera cron↔admin y restore de trigger con
  DEFINER.

## Estado

Aceptada

## Fecha

2026-11-28
