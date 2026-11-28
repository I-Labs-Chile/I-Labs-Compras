import { and, asc, eq, isNotNull, isNull, lt, ne } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { purchaseRequestEvents, purchaseRequests } from '../db/schema.js';
import { assertIsoDate, daysOverdue, isOverdueDate } from './overdue.js';

export interface OverdueScanResult {
  scanned: number;
  claimed: number;
  skipped: number;
  errors: number;
}

export const OVERDUE_SCAN_DEFAULT_LIMIT = 500;
export const OVERDUE_SCAN_MAX_LIMIT = 500;

/**
 * Normaliza el límite a `1..500`. El CLI valida estrictamente, pero el
 * servicio no confía en su caller: un valor raro nunca debe ampliar el scan.
 */
function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return OVERDUE_SCAN_DEFAULT_LIMIT;
  }

  const truncated = Math.trunc(limit);

  return Math.min(OVERDUE_SCAN_MAX_LIMIT, Math.max(1, truncated));
}

/**
 * Intenta reclamar una solicitud vencida dentro de una transacción.
 *
 * Devuelve `true` si esta ejecución actualizó la fila e insertó el evento.
 * Devuelve `false` si otra ejecución/actualización ganó la carrera o si al
 * revalidar la fila ya no cumple las condiciones (sin escribir nada).
 */
async function claimOverdueRequest(id: string, todayIso: string): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [locked] = await tx
      .select({
        id: purchaseRequests.id,
        status: purchaseRequests.status,
        estimatedDeliveryDate: purchaseRequests.estimatedDeliveryDate,
        overdueNotifiedAt: purchaseRequests.overdueNotifiedAt,
        updatedAt: purchaseRequests.updatedAt,
      })
      .from(purchaseRequests)
      .where(eq(purchaseRequests.id, id))
      .limit(1)
      .for('update');

    // La fila pudo desaparecer entre el scan y el lock (poco probable, pero
    // no hay que asumirlo).
    if (!locked) {
      return false;
    }

    // Revalidación bajo lock: si otra ejecución ya notificó, o el estado/fecha
    // cambió, no se escribe nada. Misma regla que el scan para no marcar
    // completadas, sin fecha o que vencen hoy. `isOverdueDate` ya rechaza
    // `null`; el chequeo previo solo estrecha el tipo para el evento.
    const estimatedDeliveryDate = locked.estimatedDeliveryDate;

    if (locked.overdueNotifiedAt !== null) {
      return false;
    }

    if (
      estimatedDeliveryDate === null ||
      !isOverdueDate(estimatedDeliveryDate, todayIso, locked.status)
    ) {
      return false;
    }

    const now = new Date();

    // Se asigna `updated_at` explícitamente a su valor actual para que el cron
    // no reordene el kanban (`ORDER BY updated_at DESC`). La asignación
    // explícita también impide que el `ON UPDATE CURRENT_TIMESTAMP` del DDL y
    // el `$onUpdate` de Drizzle pisen el valor. `version` no se toca.
    const [updateResult] = await tx
      .update(purchaseRequests)
      .set({
        overdueNotifiedAt: now,
        updatedAt: locked.updatedAt,
      })
      .where(
        and(
          eq(purchaseRequests.id, id),
          isNull(purchaseRequests.overdueNotifiedAt),
          ne(purchaseRequests.status, 'completado'),
          lt(purchaseRequests.estimatedDeliveryDate, todayIso),
        ),
      );

    if (!updateResult || updateResult.affectedRows !== 1) {
      // Carrera perdida o estado cambiado: el rollback de esta transacción no
      // deja rastros y el evento no se inserta.
      return false;
    }

    await tx.insert(purchaseRequestEvents).values({
      requestId: id,
      actorType: 'system',
      actorId: 'cron:overdue',
      action: 'overdue_notified',
      fromStatus: locked.status,
      toStatus: locked.status,
      changes: {
        estimatedDeliveryDate,
        daysOverdue: daysOverdue(todayIso, estimatedDeliveryDate),
        overdueNotifiedAt: now.toISOString(),
      },
      ip: null,
      userAgent: null,
    });

    return true;
  });
}

/**
 * Busca solicitudes vencidas sin notificar y las marca de forma idempotente.
 *
 * La condición `overdue_notified_at IS NULL` en el `UPDATE` más el
 * `SELECT ... FOR UPDATE` dentro de la misma transacción garantizan que dos
 * ejecuciones concurrentes no dupliquen el evento: la segunda espera el lock,
 * relee la fila ya notificada y no escribe.
 *
 * Si el `UPDATE` tiene éxito pero el `INSERT` del evento falla, el rollback
 * deja la solicitud sin marcar para que el próximo cron la reintente.
 *
 * No se loguea nada desde el servicio (ni ids ni datos de la solicitud).
 *
 * `requesterId` es una restricción opcional para ejecuciones acotadas: la usan
 * los tests de integración para no tocar solicitudes ajenas. El cron global
 * (uso real) no la pasa, por lo que escanea todas las solicitudes vencidas; no
 * es un control de autorización.
 */
export async function scanOverdueRequests(options: {
  todayIso: string;
  dryRun?: boolean;
  limit?: number;
  requesterId?: string;
}): Promise<OverdueScanResult> {
  assertIsoDate(options.todayIso);

  const limit = normalizeLimit(options.limit);
  const db = getDb();

  const candidates = await db
    .select({ id: purchaseRequests.id })
    .from(purchaseRequests)
    .where(
      and(
        ne(purchaseRequests.status, 'completado'),
        isNotNull(purchaseRequests.estimatedDeliveryDate),
        lt(purchaseRequests.estimatedDeliveryDate, options.todayIso),
        isNull(purchaseRequests.overdueNotifiedAt),
        options.requesterId !== undefined
          ? eq(purchaseRequests.requesterId, options.requesterId)
          : undefined,
      ),
    )
    .orderBy(asc(purchaseRequests.estimatedDeliveryDate), asc(purchaseRequests.id))
    .limit(limit);

  const result: OverdueScanResult = {
    scanned: candidates.length,
    claimed: 0,
    skipped: 0,
    errors: 0,
  };

  if (options.dryRun) {
    // Simulación: lo que se reclamaría es exactamente el set candidato.
    result.claimed = candidates.length;

    return result;
  }

  for (const candidate of candidates) {
    try {
      const claimed = await claimOverdueRequest(candidate.id, options.todayIso);

      if (claimed) {
        result.claimed += 1;
      } else {
        result.skipped += 1;
      }
    } catch {
      // Sin detalle ni ids: un error de una fila no debe frenar al resto ni
      // filtrar datos. La solicitud queda reintentable en la próxima corrida.
      result.errors += 1;
    }
  }

  return result;
}
