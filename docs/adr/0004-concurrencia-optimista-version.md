# ADR 0004 — Concurrencia optimista con `version`

## Contexto

Varios actores pueden editar la misma solicitud casi al mismo tiempo: un admin
en el kanban web y un agente MCP vía tool de escritura. Sin control de
concurrencia, la última escritura pisa silenciosamente a la anterior
(_lost update_) y la auditoría registra un cambio que nunca vio el usuario.

## Decisión

- Columna `purchase_requests.version` (`int`, default 1) que sube en cada
  actualización.
- Toda actualización (PATCH admin y tool MCP) **exige** `version` en el body.
- El `UPDATE` es condicional: `WHERE id = ? AND version = ?`. Si la versión
  no coincide, no se modifica nada y se responde **409** con la versión
  actual.
- El cliente (UI o agente) debe refrescar y reintentar con la versión nueva.
- El cron de vencidas condiciona además por `overdueNotifiedAt` leído para no
  pisar la marca en una carrera con el admin.

## Alternativas

- **Bloqueo pesado (`SELECT … FOR UPDATE` en toda la edición):** bloquea filas
  durante toda la interacción humana; con latencia de UI es inviable y
  arriesga deadlocks.
- **Last-write-wins sin detección:** simple, pero produce lost updates
  silenciosos; inaceptable para trazabilidad de compras.
- **Locks optimistas por timestamp (`updatedAt`):** los timestamps tienen
  resolución finita y dependen del reloj; `version` es determinista.
- **CRDTs/merge automático:** no aplica: los campos son mutuamente excluyentes
  (estado, fechas, números de boleta/OC).

## Consecuencias

- El contrato de actualización es `.strict()` y exige al menos un campo además
  de `version`.
- El 409 devuelve la versión actual para que el cliente refresque.
- La UI muestra el conflicto y recarga; el agente MCP recibe un error de
  conflicto explícito.
- No hay bloqueos en la base: dos escrituras simultáneas se resuelven en una
  ganadora y una con 409.
- Los tests cubren concurrencia real (200+ escrituras) y la carrera
  cron↔admin.

## Estado

Aceptada

## Fecha

2026-11-27
