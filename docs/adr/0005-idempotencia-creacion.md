# ADR 0005 — Idempotencia en la creación de solicitudes

## Contexto

`POST /api/requests` crea una solicitud con evento de auditoría e idempotencia
en una transacción. Un reintento de red (timeout, 429, 5xx) o un doble click
podría crear dos solicitudes idénticas. Los agentes MCP también necesitan
reintentar sin duplicar.

## Decisión

- El cliente envía header `Idempotency-Key`.
- La clave se guarda con namespace único
  `(actor_type, actor_id, operation, key)` y colación binaria.
- `key` es un hash SHA-256 (64 hex) derivado del payload; la UI regenera la
  clave si el payload cambia y la conserva ante red/429/5xx.
- TTL de **24 horas** (`expires_at`).
- En replay se devuelve la respuesta guardada con header
  `Idempotency-Replayed`, sin crear una segunda solicitud.
- La creación (solicitud + evento `created` + fila de idempotencia) es
  **transaccional**: o se crea todo o nada.
- El runtime **no** tiene `DELETE` sobre `idempotency_keys`; la purga por TTL
  la hace el migrador/admin.

## Alternativas

- **Sin idempotencia (reintentos a ciegas):** duplicaría solicitudes ante
  cualquier corte de red; inaceptable en un proceso de compras.
- **Deduplicación por contenido (mismo payload = misma fila):** frágil: dos
  solicitudes legítimamente iguales (mismo artículo, dos proyectos) serían
  colisionadas.
- **Clave global sin namespace:** un agente podría reutilizar
  accidentalmente la clave de otro actor; el namespace por actor lo evita.
- **Colación case-insensitive:** introducía colisiones entre claves
  distintas; se usa colación `ascii_bin` para comparación exacta.
- **TTL largo o sin TTL:** acumula filas sin uso; 24 h cubre los reintentos
  razonables.

## Consecuencias

- Reintentos seguros dentro de 24 h para web y agentes.
- La purga de claves es un job de mantenimiento con migrador/admin (el
  runtime no puede borrar).
- El índice único `(actor_type, actor_id, operation, key)` garantiza la
  exclusión a nivel de base, no solo de aplicación.
- La UI maneja el fingerprint del payload: editar el formulario regenera la
  clave.

## Estado

Aceptada

## Fecha

2026-11-27
