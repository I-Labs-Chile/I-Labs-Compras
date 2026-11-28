import { type ListPurchaseRequestsResponse, type PurchaseRequest } from '@ilabs/compras-shared';
import { Download, ExternalLink, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiDownload, apiFetch } from '../lib/api';
import {
  formatDate,
  formatDateDdMmYyyy,
  formatMoney,
  formatQuantity,
  isHttpUrl,
  todayIsoDate,
} from '../lib/format';
import { URGENCY_OPTIONS, urgencyLabel } from '../lib/status';

type ListState = 'loading' | 'ready' | 'error';
type ListErrorKind = 'unauthorized' | 'forbidden' | 'rate_limited' | 'connection';

type Notice = {
  kind: 'success' | 'error' | 'info';
  text: string;
};

type ClosedFilters = {
  urgency: string;
  project: string;
  createdFrom: string;
  createdTo: string;
  estimatedFrom: string;
  estimatedTo: string;
};

const PAGE_SIZE = 20;
const TABLE_COLUMNS = 9;

const EMPTY_FILTERS: ClosedFilters = {
  urgency: '',
  project: '',
  createdFrom: '',
  createdTo: '',
  estimatedFrom: '',
  estimatedTo: '',
};

function appendFilters(params: URLSearchParams, filters: ClosedFilters): void {
  for (const [key, value] of Object.entries(filters)) {
    const trimmed = value.trim();

    if (trimmed.length > 0) {
      params.set(key, trimmed);
    }
  }
}

function buildListQuery(filters: ClosedFilters, cursor: string | null = null): string {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });

  appendFilters(params, filters);

  if (cursor !== null) {
    params.set('cursor', cursor);
  }

  return params.toString();
}

/** El CSV usa los mismos filtros aplicados, pero sin `limit` ni `cursor`. */
function buildCsvQuery(filters: ClosedFilters): string {
  const params = new URLSearchParams();

  appendFilters(params, filters);

  return params.toString();
}

function hasInvalidDateRange(from: string, to: string): boolean {
  return from.length > 0 && to.length > 0 && from > to;
}

function retryAfterText(seconds: number | null): string {
  if (seconds === null) {
    return 'Demasiadas solicitudes. Esperá unos segundos y probá de nuevo.';
  }

  return `Demasiadas solicitudes. Esperá ${seconds} ${
    seconds === 1 ? 'segundo' : 'segundos'
  } y probá de nuevo.`;
}

function exportErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'No pudimos exportar. Probá de nuevo.';
  }

  switch (error.status) {
    case 401:
      return 'Tu sesión venció. Volvé a ingresar.';
    case 403:
      return 'No pudimos validar el origen o tus permisos.';
    case 413:
      return 'Hay más de 5000 solicitudes; aplicá filtros para reducir la exportación.';
    case 429:
      return retryAfterText(error.retryAfterSeconds);
    default:
      return 'No pudimos exportar. Probá de nuevo.';
  }
}

function classifyListError(error: unknown): ListErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'unauthorized';
    }

    if (error.status === 403) {
      return 'forbidden';
    }

    if (error.status === 429) {
      return 'rate_limited';
    }
  }

  return 'connection';
}

function loadMoreErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return 'Tu sesión venció. Volvé a ingresar.';
    }

    if (error.status === 403) {
      return 'No pudimos validar el origen o tus permisos.';
    }

    if (error.status === 429) {
      return retryAfterText(error.retryAfterSeconds);
    }
  }

  return 'No pudimos cargar más solicitudes. Revisá tu conexión y probá de nuevo.';
}

export function CerradasPage() {
  const [items, setItems] = useState<PurchaseRequest[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listState, setListState] = useState<ListState>('loading');
  const [listErrorKind, setListErrorKind] = useState<ListErrorKind | null>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const [draftFilters, setDraftFilters] = useState<ClosedFilters>({ ...EMPTY_FILTERS });
  const [appliedFilters, setAppliedFilters] = useState<ClosedFilters>({ ...EMPTY_FILTERS });

  const [notice, setNotice] = useState<Notice | null>(null);
  const [downloading, setDownloading] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  async function loadFirstPage(filters: ClosedFilters): Promise<void> {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;

    setListState('loading');
    setRetryAfterSeconds(null);
    setLoadMoreError(null);
    setLoadingMore(false);

    try {
      const data = await apiFetch<ListPurchaseRequestsResponse>(
        `/api/admin/requests/closed?${buildListQuery(filters)}`,
        { signal: controller.signal },
      );

      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return;
      }

      setItems(data.items);
      setNextCursor(data.nextCursor);
      setListErrorKind(null);
      setListState('ready');
    } catch (error) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return;
      }

      setListErrorKind(classifyListError(error));
      setRetryAfterSeconds(
        error instanceof ApiError && error.status === 429 ? error.retryAfterSeconds : null,
      );
      setItems([]);
      setNextCursor(null);
      setListState('error');
    }
  }

  useEffect(() => {
    void loadFirstPage({ ...EMPTY_FILTERS });

    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function updateDraftFilter<Key extends keyof ClosedFilters>(key: Key, value: string): void {
    setDraftFilters((current) => ({ ...current, [key]: value }));
  }

  function handleApply(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();

    if (
      hasInvalidDateRange(draftFilters.createdFrom, draftFilters.createdTo) ||
      hasInvalidDateRange(draftFilters.estimatedFrom, draftFilters.estimatedTo)
    ) {
      setNotice({
        kind: 'error',
        text: 'La fecha «hasta» debe ser mayor o igual a la fecha «desde».',
      });

      return;
    }

    const next = { ...draftFilters };
    setNotice(null);
    setAppliedFilters(next);
    void loadFirstPage(next);
  }

  function handleClear(): void {
    const empty = { ...EMPTY_FILTERS };
    setNotice(null);
    setDraftFilters(empty);
    setAppliedFilters(empty);
    void loadFirstPage(empty);
  }

  function handleRefresh(): void {
    void loadFirstPage(appliedFilters);
  }

  async function handleLoadMore(): Promise<void> {
    const cursor = nextCursor;

    if (cursor === null || loadingMore) {
      return;
    }

    const requestId = requestIdRef.current;
    setLoadingMore(true);
    setLoadMoreError(null);

    try {
      const data = await apiFetch<ListPurchaseRequestsResponse>(
        `/api/admin/requests/closed?${buildListQuery(appliedFilters, cursor)}`,
      );

      // Si mientras tanto se recargó la primera página, descartamos la página.
      if (requestId !== requestIdRef.current) {
        return;
      }

      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        const merged = current.slice();

        for (const item of data.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }

        return merged;
      });
      setNextCursor(data.nextCursor);
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return;
      }

      setLoadMoreError(loadMoreErrorMessage(error));
    } finally {
      if (requestId === requestIdRef.current) {
        setLoadingMore(false);
      }
    }
  }

  async function handleExport(): Promise<void> {
    if (downloading) {
      return;
    }

    setDownloading(true);
    setNotice(null);

    try {
      const query = buildCsvQuery(appliedFilters);
      const path = `/api/admin/requests/closed.csv${query.length > 0 ? `?${query}` : ''}`;

      await apiDownload(path, `compras-cerradas-${todayIsoDate()}.csv`);
      setNotice({ kind: 'success', text: 'Descarga iniciada.' });
    } catch (error) {
      setNotice({ kind: 'error', text: exportErrorMessage(error) });
    } finally {
      setDownloading(false);
    }
  }

  const activeFilterLabels: string[] = [];

  if (appliedFilters.urgency.length > 0) {
    activeFilterLabels.push(`Urgencia: ${urgencyLabel(Number(appliedFilters.urgency))}`);
  }

  if (appliedFilters.project.length > 0) {
    activeFilterLabels.push(`Proyecto: ${appliedFilters.project}`);
  }

  if (appliedFilters.createdFrom.length > 0) {
    activeFilterLabels.push(`Creadas desde: ${formatDateDdMmYyyy(appliedFilters.createdFrom)}`);
  }

  if (appliedFilters.createdTo.length > 0) {
    activeFilterLabels.push(`Creadas hasta: ${formatDateDdMmYyyy(appliedFilters.createdTo)}`);
  }

  if (appliedFilters.estimatedFrom.length > 0) {
    activeFilterLabels.push(`Entrega desde: ${formatDateDdMmYyyy(appliedFilters.estimatedFrom)}`);
  }

  if (appliedFilters.estimatedTo.length > 0) {
    activeFilterLabels.push(`Entrega hasta: ${formatDateDdMmYyyy(appliedFilters.estimatedTo)}`);
  }

  return (
    <section className="page" aria-labelledby="cerradas-title">
      <header className="page__head">
        <div>
          <p className="page__eyebrow">Compras i-labs</p>
          <h1 id="cerradas-title">Cerradas</h1>
          <p className="page__lead">
            Historial de solicitudes completadas con su boleta, orden de compra y fecha de cierre.
          </p>
        </div>

        <div className="page__actions">
          <button
            className="il-btn"
            type="button"
            onClick={handleRefresh}
            disabled={listState === 'loading'}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refrescar
          </button>
          <button
            className="il-btn"
            type="button"
            onClick={() => {
              void handleExport();
            }}
            disabled={downloading}
            aria-busy={downloading}
          >
            <Download size={16} aria-hidden="true" />
            {downloading ? 'Exportando…' : 'Exportar CSV'}
          </button>
        </div>
      </header>

      <form className="board-filters" onSubmit={handleApply} aria-busy={listState === 'loading'}>
        <div className="il-field">
          <label htmlFor="closed-filter-urgency">Urgencia</label>
          <select
            id="closed-filter-urgency"
            value={draftFilters.urgency}
            onChange={(event) => {
              updateDraftFilter('urgency', event.target.value);
            }}
          >
            <option value="">Todas</option>
            {URGENCY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="il-field">
          <label htmlFor="closed-filter-project">Proyecto</label>
          <input
            id="closed-filter-project"
            type="text"
            maxLength={120}
            autoComplete="off"
            aria-describedby="closed-filter-project-hint"
            value={draftFilters.project}
            onChange={(event) => {
              updateDraftFilter('project', event.target.value);
            }}
          />
          <p id="closed-filter-project-hint" className="il-field__hint">
            El filtro es por nombre exacto del proyecto.
          </p>
        </div>

        <div className="il-field">
          <label htmlFor="closed-filter-created-from">Creadas desde</label>
          <input
            id="closed-filter-created-from"
            type="date"
            value={draftFilters.createdFrom}
            onChange={(event) => {
              updateDraftFilter('createdFrom', event.target.value);
            }}
          />
        </div>

        <div className="il-field">
          <label htmlFor="closed-filter-created-to">Creadas hasta</label>
          <input
            id="closed-filter-created-to"
            type="date"
            value={draftFilters.createdTo}
            onChange={(event) => {
              updateDraftFilter('createdTo', event.target.value);
            }}
          />
        </div>

        <div className="il-field">
          <label htmlFor="closed-filter-estimated-from">Entrega desde</label>
          <input
            id="closed-filter-estimated-from"
            type="date"
            value={draftFilters.estimatedFrom}
            onChange={(event) => {
              updateDraftFilter('estimatedFrom', event.target.value);
            }}
          />
        </div>

        <div className="il-field">
          <label htmlFor="closed-filter-estimated-to">Entrega hasta</label>
          <input
            id="closed-filter-estimated-to"
            type="date"
            value={draftFilters.estimatedTo}
            onChange={(event) => {
              updateDraftFilter('estimatedTo', event.target.value);
            }}
          />
        </div>

        <div className="board-filters__actions">
          <button className="il-btn il-btn--primary" type="submit">
            Aplicar
          </button>
          <button className="il-btn" type="button" onClick={handleClear}>
            Limpiar
          </button>
        </div>
      </form>

      {activeFilterLabels.length > 0 ? (
        <div className="board-active" aria-label="Filtros activos">
          <span className="board-active__label">Filtros activos:</span>
          {activeFilterLabels.map((label) => (
            <span key={label} className="il-chip">
              {label}
            </span>
          ))}
        </div>
      ) : null}

      <p
        className={notice === null ? 'board-notice' : `board-notice board-notice--${notice.kind}`}
        role="status"
        aria-live="polite"
      >
        {notice?.text ?? ''}
      </p>

      {listState === 'loading' ? (
        <p className="board-state" aria-live="polite">
          Cargando cerradas…
        </p>
      ) : listState === 'error' ? (
        <div className="board-state board-state--error" aria-live="polite">
          {listErrorKind === 'unauthorized' ? (
            <p>
              Tu sesión venció. <Link to="/login">Volvé a ingresar</Link>.
            </p>
          ) : listErrorKind === 'forbidden' ? (
            <p>
              Necesitás rol admin para ver las solicitudes cerradas.{' '}
              <Link to="/solicitud">Ir a Solicitud</Link>.
            </p>
          ) : listErrorKind === 'rate_limited' ? (
            <>
              <p>{retryAfterText(retryAfterSeconds)}</p>
              <button className="il-btn" type="button" onClick={handleRefresh}>
                Reintentar
              </button>
            </>
          ) : (
            <>
              <p>
                No pudimos cargar las solicitudes cerradas. Revisá tu conexión y probá de nuevo.
              </p>
              <button className="il-btn" type="button" onClick={handleRefresh}>
                Reintentar
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="table-card">
            <div className="table-scroll">
              <table className="il-table closed-table">
                <caption className="sr-only">Solicitudes cerradas</caption>
                <thead>
                  <tr>
                    <th scope="col">Cerrada el</th>
                    <th scope="col">Artículo</th>
                    <th scope="col">Solicitante</th>
                    <th scope="col">Proyecto</th>
                    <th scope="col" className="il-num">
                      Monto
                    </th>
                    <th scope="col">Boleta</th>
                    <th scope="col">Orden de compra</th>
                    <th scope="col">Comentarios</th>
                    <th scope="col">Enlace</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={TABLE_COLUMNS} className="il-table__empty">
                        Todavía no hay solicitudes cerradas.
                      </td>
                    </tr>
                  ) : (
                    items.map((request) => {
                      const closedAt = request.completedAt ?? request.updatedAt;
                      const url = request.purchaseUrl;

                      return (
                        <tr key={request.id}>
                          <td>
                            <time dateTime={closedAt}>{formatDate(closedAt)}</time>
                          </td>
                          <td>
                            <span className="closed-item">{request.itemName}</span>
                            <span className="closed-sub">
                              {formatQuantity(request.quantity)} {request.unitLabel}
                            </span>
                          </td>
                          <td>{request.requesterEmail}</td>
                          <td>{request.project}</td>
                          <td className="il-num">
                            {formatMoney(request.estimatedTotal, request.currency)}
                          </td>
                          <td>
                            {request.receiptNumber !== null && request.receiptNumber.length > 0
                              ? request.receiptNumber
                              : '—'}
                          </td>
                          <td>
                            {request.purchaseOrderNumber !== null &&
                            request.purchaseOrderNumber.length > 0
                              ? request.purchaseOrderNumber
                              : '—'}
                          </td>
                          <td>
                            {request.comments !== null && request.comments.trim().length > 0 ? (
                              <span className="closed-comments" title={request.comments}>
                                {request.comments}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            {url !== null && isHttpUrl(url) ? (
                              <a
                                className="closed-link"
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Ver enlace
                                <ExternalLink size={14} aria-hidden="true" />
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {loadMoreError !== null ? (
            <p className="board-notice board-notice--error" role="status" aria-live="polite">
              {loadMoreError}
            </p>
          ) : null}

          {nextCursor !== null ? (
            <div className="closed-actions">
              <button
                className="il-btn"
                type="button"
                onClick={() => {
                  void handleLoadMore();
                }}
                disabled={loadingMore}
              >
                {loadingMore ? 'Cargando más…' : 'Cargar más'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
