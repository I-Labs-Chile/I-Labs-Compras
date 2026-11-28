import {
  PURCHASE_STATUSES,
  STATUS_LABELS,
  type AdminRequestsBoardResponse,
  type PurchaseRequest,
  type PurchaseStatus,
  type UpdatePurchaseRequestInput,
  type UpdatePurchaseRequestResponse,
} from '@ilabs/compras-shared';
import { ExternalLink, Pencil, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiFetch, readApiFieldErrors } from '../lib/api';
import {
  formatDate,
  formatDateDdMmYyyy,
  formatMoney,
  formatQuantity,
  isHttpUrl,
  isOverdue,
  parseDdMmYyyy,
  toDdMmYyyyInput,
} from '../lib/format';
import { STATUS_TONE, URGENCY_OPTIONS, urgencyLabel } from '../lib/status';

type BoardState = 'loading' | 'ready' | 'error';
type BoardErrorKind = 'unauthorized' | 'forbidden' | 'rate_limited' | 'connection';

type Notice = {
  kind: 'success' | 'error' | 'info';
  text: string;
};

type BoardFilters = {
  urgency: string;
  project: string;
  createdFrom: string;
  createdTo: string;
  estimatedFrom: string;
  estimatedTo: string;
};

const BOARD_COLUMNS: readonly PurchaseStatus[] = [
  'solicitado',
  'en_revision',
  'en_transito',
  'completado',
];

const EMPTY_FILTERS: BoardFilters = {
  urgency: '',
  project: '',
  createdFrom: '',
  createdTo: '',
  estimatedFrom: '',
  estimatedTo: '',
};

function buildBoardQuery(filters: BoardFilters): string {
  const params = new URLSearchParams({ limitPerColumn: '20' });

  for (const [key, value] of Object.entries(filters)) {
    const trimmed = value.trim();

    if (trimmed.length > 0) {
      params.set(key, trimmed);
    }
  }

  return params.toString();
}

function hasInvalidDateRange(from: string, to: string): boolean {
  return from.length > 0 && to.length > 0 && from > to;
}

function isPurchaseStatus(value: string): value is PurchaseStatus {
  return PURCHASE_STATUSES.some((status) => status === value);
}

function retryAfterText(seconds: number | null): string {
  if (seconds === null) {
    return 'Demasiadas solicitudes. Esperá unos segundos y probá de nuevo.';
  }

  return `Demasiadas solicitudes. Esperá ${seconds} ${
    seconds === 1 ? 'segundo' : 'segundos'
  } y probá de nuevo.`;
}

type DialogMessage = {
  kind: 'error' | 'info';
  text: string;
  login?: boolean;
};

type EditDialogProps = {
  request: PurchaseRequest;
  onClose: () => void;
  onSaved: () => void;
  onConflict: () => void;
};

function EditRequestDialog({ request, onClose, onSaved, onConflict }: EditDialogProps) {
  const [status, setStatus] = useState<PurchaseStatus>(request.status);
  const [estimatedDate, setEstimatedDate] = useState(() =>
    toDdMmYyyyInput(request.estimatedDeliveryDate),
  );
  const [receiptNumber, setReceiptNumber] = useState(request.receiptNumber ?? '');
  const [purchaseOrderNumber, setPurchaseOrderNumber] = useState(request.purchaseOrderNumber ?? '');
  const [comments, setComments] = useState(request.comments ?? '');

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<DialogMessage | null>(null);
  const [sending, setSending] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    statusRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();

        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const root = dialogRef.current;

      if (root === null) {
        return;
      }

      const focusables = root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      const first = focusables[0];
      const last = focusables[focusables.length - 1];

      if (first === undefined || last === undefined) {
        return;
      }

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  function applySubmitError(error: unknown): void {
    if (!(error instanceof ApiError)) {
      setMessage({ kind: 'error', text: 'No pudimos guardar los cambios. Probá de nuevo.' });

      return;
    }

    switch (error.status) {
      case 400: {
        const fields = readApiFieldErrors(error.body);
        setFieldErrors(fields);
        setMessage({
          kind: 'error',
          text:
            Object.keys(fields).length > 0
              ? 'Revisá los campos marcados.'
              : 'No pudimos validar los cambios. Revisá los datos e intentá de nuevo.',
        });

        return;
      }

      case 401:
        setMessage({ kind: 'error', text: 'Tu sesión venció. Volvé a ingresar.', login: true });

        return;

      case 403:
        setMessage({
          kind: 'error',
          text: 'No pudimos validar el origen o tus permisos. Recargá la página.',
        });

        return;

      case 409:
        onConflict();

        return;

      case 413:
        setMessage({ kind: 'error', text: 'El cambio es demasiado grande.' });

        return;

      case 429:
        setMessage({ kind: 'error', text: retryAfterText(error.retryAfterSeconds) });

        return;

      default:
        setMessage({
          kind: 'error',
          text:
            error.status === 404
              ? 'La solicitud ya no existe. Cerrá el diálogo y refrescá el tablero.'
              : 'No pudimos guardar los cambios. Probá de nuevo.',
        });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (sending) {
      return;
    }

    const parsedDate = parseDdMmYyyy(estimatedDate);
    const errors: Record<string, string> = {};

    if (!parsedDate.ok) {
      errors['estimatedDeliveryDate'] = 'Fecha inválida. Usá DDMMAAAA, DD/MM/AAAA o DD-MM-AAAA.';
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setMessage({ kind: 'error', text: 'Revisá los campos marcados.' });

      return;
    }

    const isoDate = parsedDate.ok ? parsedDate.iso : null;
    const payload: UpdatePurchaseRequestInput = {
      version: request.version,
      status,
      estimatedDeliveryDate: isoDate,
      receiptNumber: receiptNumber.trim() === '' ? null : receiptNumber.trim(),
      purchaseOrderNumber: purchaseOrderNumber.trim() === '' ? null : purchaseOrderNumber.trim(),
      comments: comments.trim() === '' ? null : comments.trim(),
    };

    setFieldErrors({});
    setMessage(null);
    setSending(true);

    try {
      await apiFetch<UpdatePurchaseRequestResponse>(
        `/api/admin/requests/${encodeURIComponent(request.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        },
      );

      onSaved();
    } catch (error) {
      applySubmitError(error);
    } finally {
      setSending(false);
    }
  }

  function handleBackdropClick(event: MouseEvent<HTMLDivElement>): void {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  const dateInvalid = fieldErrors['estimatedDeliveryDate'] !== undefined;

  return (
    <div className="modal-backdrop" onMouseDown={handleBackdropClick}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-request-title"
        ref={dialogRef}
      >
        <div className="modal__head">
          <h2 id="edit-request-title">Editar solicitud</h2>
          <button
            className="il-btn il-btn--ghost il-btn--icon"
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} aria-busy={sending} noValidate>
          <div className="modal__body">
            <div className="il-field">
              <label htmlFor="edit-status">Estado</label>
              <select
                id="edit-status"
                ref={statusRef}
                name="status"
                value={status}
                onChange={(event) => {
                  const value = event.target.value;

                  if (isPurchaseStatus(value)) {
                    setStatus(value);
                  }
                }}
              >
                {PURCHASE_STATUSES.map((option) => (
                  <option key={option} value={option}>
                    {STATUS_LABELS[option]}
                  </option>
                ))}
              </select>
            </div>

            <div className="il-field">
              <label htmlFor="edit-date">Entrega estimada</label>
              <input
                id="edit-date"
                name="estimatedDeliveryDate"
                type="text"
                inputMode="numeric"
                placeholder="DDMMAAAA"
                maxLength={10}
                autoComplete="off"
                value={estimatedDate}
                aria-invalid={dateInvalid}
                aria-describedby={dateInvalid ? 'edit-date-error' : 'edit-date-hint'}
                onChange={(event) => {
                  setEstimatedDate(event.target.value);
                }}
              />
              {dateInvalid ? (
                <p id="edit-date-error" className="il-field__error">
                  {fieldErrors['estimatedDeliveryDate']}
                </p>
              ) : (
                <p id="edit-date-hint" className="il-field__hint">
                  Ej: 25122026 o 25/12/2026. Vacío = sin fecha.
                </p>
              )}
            </div>

            <div className="il-field">
              <label htmlFor="edit-receipt">Boleta</label>
              <input
                id="edit-receipt"
                name="receiptNumber"
                type="text"
                maxLength={64}
                autoComplete="off"
                value={receiptNumber}
                aria-invalid={fieldErrors['receiptNumber'] !== undefined}
                aria-describedby={
                  fieldErrors['receiptNumber'] !== undefined ? 'edit-receipt-error' : undefined
                }
                onChange={(event) => {
                  setReceiptNumber(event.target.value);
                }}
              />
              {fieldErrors['receiptNumber'] !== undefined ? (
                <p id="edit-receipt-error" className="il-field__error">
                  {fieldErrors['receiptNumber']}
                </p>
              ) : null}
            </div>

            <div className="il-field">
              <label htmlFor="edit-po">Orden de compra</label>
              <input
                id="edit-po"
                name="purchaseOrderNumber"
                type="text"
                maxLength={64}
                autoComplete="off"
                value={purchaseOrderNumber}
                aria-invalid={fieldErrors['purchaseOrderNumber'] !== undefined}
                aria-describedby={
                  fieldErrors['purchaseOrderNumber'] !== undefined ? 'edit-po-error' : undefined
                }
                onChange={(event) => {
                  setPurchaseOrderNumber(event.target.value);
                }}
              />
              {fieldErrors['purchaseOrderNumber'] !== undefined ? (
                <p id="edit-po-error" className="il-field__error">
                  {fieldErrors['purchaseOrderNumber']}
                </p>
              ) : null}
            </div>

            <div className="il-field">
              <label htmlFor="edit-comments">Comentarios</label>
              <textarea
                id="edit-comments"
                name="comments"
                rows={4}
                maxLength={2000}
                value={comments}
                aria-invalid={fieldErrors['comments'] !== undefined}
                aria-describedby={
                  fieldErrors['comments'] !== undefined ? 'edit-comments-error' : undefined
                }
                onChange={(event) => {
                  setComments(event.target.value);
                }}
              />
              {fieldErrors['comments'] !== undefined ? (
                <p id="edit-comments-error" className="il-field__error">
                  {fieldErrors['comments']}
                </p>
              ) : null}
            </div>

            <p
              className={
                message === null ? 'form-message' : `form-message form-message--${message.kind}`
              }
              aria-live="polite"
            >
              {message?.text ?? ''}
              {message?.login === true ? (
                <>
                  {' '}
                  <Link to="/login">Ingresar</Link>
                </>
              ) : null}
            </p>
          </div>

          <div className="modal__actions">
            <button className="il-btn" type="button" onClick={onClose}>
              Cerrar
            </button>
            <button className="il-btn il-btn--primary" type="submit" disabled={sending}>
              {sending ? 'Guardando…' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ComprasPage() {
  const [board, setBoard] = useState<AdminRequestsBoardResponse | null>(null);
  const [boardState, setBoardState] = useState<BoardState>('loading');
  const [boardErrorKind, setBoardErrorKind] = useState<BoardErrorKind | null>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(null);

  const [draftFilters, setDraftFilters] = useState<BoardFilters>({ ...EMPTY_FILTERS });
  const [appliedFilters, setAppliedFilters] = useState<BoardFilters>({ ...EMPTY_FILTERS });

  const [notice, setNotice] = useState<Notice | null>(null);
  const [editing, setEditing] = useState<PurchaseRequest | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  async function loadBoard(
    filters: BoardFilters,
    options: { silent?: boolean } = {},
  ): Promise<void> {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const requestId = ++requestIdRef.current;

    if (options.silent !== true) {
      setBoardState('loading');
    }

    setRetryAfterSeconds(null);

    try {
      const data = await apiFetch<AdminRequestsBoardResponse>(
        `/api/admin/requests/board?${buildBoardQuery(filters)}`,
        { signal: controller.signal },
      );

      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return;
      }

      setBoard(data);
      setBoardErrorKind(null);
      setBoardState('ready');
    } catch (error) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) {
        return;
      }

      if (error instanceof ApiError) {
        if (error.status === 401) {
          setBoardErrorKind('unauthorized');
        } else if (error.status === 403) {
          setBoardErrorKind('forbidden');
        } else if (error.status === 429) {
          setBoardErrorKind('rate_limited');
          setRetryAfterSeconds(error.retryAfterSeconds);
        } else {
          setBoardErrorKind('connection');
        }
      } else {
        setBoardErrorKind('connection');
      }

      setBoardState('error');
    }
  }

  useEffect(() => {
    void loadBoard(EMPTY_FILTERS);

    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function updateDraftFilter<Key extends keyof BoardFilters>(key: Key, value: string): void {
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
    void loadBoard(next);
  }

  function handleClear(): void {
    const empty = { ...EMPTY_FILTERS };
    setNotice(null);
    setDraftFilters(empty);
    setAppliedFilters(empty);
    void loadBoard(empty);
  }

  function handleRefresh(): void {
    void loadBoard(appliedFilters);
  }

  function handleSaved(): void {
    setEditing(null);
    setNotice({ kind: 'success', text: 'Solicitud actualizada.' });
    void loadBoard(appliedFilters, { silent: true });
  }

  function handleConflict(): void {
    setEditing(null);
    setNotice({
      kind: 'info',
      text: 'Otra persona actualizó la solicitud. Volvimos a cargar el tablero.',
    });
    void loadBoard(appliedFilters, { silent: true });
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

  const projectOptions = board?.projects ?? [];

  return (
    <section className="page" aria-labelledby="compras-title">
      <header className="page__head">
        <div>
          <p className="page__eyebrow">Compras i-labs</p>
          <h1 id="compras-title">Compras</h1>
          <p className="page__lead">
            Tablero de solicitudes en curso. Cada columna muestra hasta 20 registros y se puede
            filtrar por urgencia, proyecto y fechas.
          </p>
        </div>

        <div className="page__actions">
          <button
            className="il-btn"
            type="button"
            onClick={handleRefresh}
            disabled={boardState === 'loading'}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Refrescar
          </button>
        </div>
      </header>

      <form className="board-filters" onSubmit={handleApply} aria-busy={boardState === 'loading'}>
        <div className="il-field">
          <label htmlFor="filter-urgency">Urgencia</label>
          <select
            id="filter-urgency"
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
          <label htmlFor="filter-project">Proyecto</label>
          <select
            id="filter-project"
            value={draftFilters.project}
            onChange={(event) => {
              updateDraftFilter('project', event.target.value);
            }}
          >
            <option value="">Todos</option>
            {projectOptions.map((project) => (
              <option key={project} value={project}>
                {project}
              </option>
            ))}
          </select>
        </div>

        <div className="il-field">
          <label htmlFor="filter-created-from">Creadas desde</label>
          <input
            id="filter-created-from"
            type="date"
            value={draftFilters.createdFrom}
            onChange={(event) => {
              updateDraftFilter('createdFrom', event.target.value);
            }}
          />
        </div>

        <div className="il-field">
          <label htmlFor="filter-created-to">Creadas hasta</label>
          <input
            id="filter-created-to"
            type="date"
            value={draftFilters.createdTo}
            onChange={(event) => {
              updateDraftFilter('createdTo', event.target.value);
            }}
          />
        </div>

        <div className="il-field">
          <label htmlFor="filter-estimated-from">Entrega desde</label>
          <input
            id="filter-estimated-from"
            type="date"
            value={draftFilters.estimatedFrom}
            onChange={(event) => {
              updateDraftFilter('estimatedFrom', event.target.value);
            }}
          />
        </div>

        <div className="il-field">
          <label htmlFor="filter-estimated-to">Entrega hasta</label>
          <input
            id="filter-estimated-to"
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

      {boardState === 'loading' ? (
        <p className="board-state" aria-live="polite">
          Cargando tablero…
        </p>
      ) : boardState === 'error' ? (
        <div className="board-state board-state--error" aria-live="polite">
          {boardErrorKind === 'unauthorized' ? (
            <p>
              Tu sesión venció. <Link to="/login">Volvé a ingresar</Link>.
            </p>
          ) : boardErrorKind === 'forbidden' ? (
            <p>
              Necesitás rol admin para ver el tablero. <Link to="/solicitud">Ir a Solicitud</Link>.
            </p>
          ) : boardErrorKind === 'rate_limited' ? (
            <>
              <p>{retryAfterText(retryAfterSeconds)}</p>
              <button className="il-btn" type="button" onClick={handleRefresh}>
                Reintentar
              </button>
            </>
          ) : (
            <>
              <p>No pudimos cargar el tablero. Revisá tu conexión y probá de nuevo.</p>
              <button className="il-btn" type="button" onClick={handleRefresh}>
                Reintentar
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="board" aria-label="Tablero de compras">
          {BOARD_COLUMNS.map((status) => {
            const requests = board?.columns[status] ?? [];

            return (
              <section
                key={status}
                className="il-column"
                data-s={STATUS_TONE[status]}
                aria-labelledby={`column-${status}`}
              >
                <header className="il-column__head">
                  <span className="il-column__dot" aria-hidden="true" />
                  <h2 id={`column-${status}`} className="il-column__title">
                    {STATUS_LABELS[status]}
                  </h2>
                  <span className="il-column__count">
                    {requests.length}
                    <span className="sr-only"> registros</span>
                  </span>
                </header>

                <div className="il-column__body">
                  {requests.length === 0 ? (
                    <p className="il-empty">No hay solicitudes en esta columna.</p>
                  ) : (
                    requests.map((request) => {
                      const overdue = isOverdue(request.estimatedDeliveryDate, request.status);
                      const url = request.purchaseUrl;
                      const hasReceipt =
                        request.receiptNumber !== null && request.receiptNumber.length > 0;
                      const hasOrder =
                        request.purchaseOrderNumber !== null &&
                        request.purchaseOrderNumber.length > 0;
                      const hasComments =
                        request.comments !== null && request.comments.trim().length > 0;

                      return (
                        <article key={request.id} className="kanban-card">
                          <div className="kanban-card__top">
                            <h3 className="kanban-card__title">{request.itemName}</h3>
                            <span className="kanban-card__amount">
                              {formatMoney(request.estimatedTotal, request.currency)}
                            </span>
                          </div>

                          <p className="kanban-card__meta">
                            <span>{request.project}</span>
                            <span>{request.requesterEmail}</span>
                          </p>

                          <p className="kanban-card__meta">
                            <span className="il-chip">
                              Urgencia: {urgencyLabel(request.urgency)}
                            </span>
                            <span>
                              {formatQuantity(request.quantity)} {request.unitLabel}
                            </span>
                          </p>

                          <p className="kanban-card__meta">
                            <span>
                              Entrega: {formatDateDdMmYyyy(request.estimatedDeliveryDate)}
                            </span>
                            {overdue ? (
                              <span className="il-state" data-s="blocked">
                                <span className="il-state__dot" aria-hidden="true" />
                                Vencida
                              </span>
                            ) : null}
                          </p>

                          {hasReceipt || hasOrder || hasComments ? (
                            <div className="kanban-card__trace">
                              {hasReceipt ? (
                                <span className="kanban-card__trace-item">
                                  Boleta: {request.receiptNumber}
                                </span>
                              ) : null}
                              {hasOrder ? (
                                <span className="kanban-card__trace-item">
                                  Orden de compra: {request.purchaseOrderNumber}
                                </span>
                              ) : null}
                              {hasComments ? (
                                <p className="kanban-card__comments" title={request.comments ?? ''}>
                                  {request.comments}
                                </p>
                              ) : null}
                            </div>
                          ) : null}

                          {url !== null && isHttpUrl(url) ? (
                            <a
                              className="kanban-card__link"
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Ver enlace
                              <ExternalLink size={14} aria-hidden="true" />
                            </a>
                          ) : null}

                          <div className="kanban-card__foot">
                            <time dateTime={request.createdAt}>
                              {formatDate(request.createdAt)}
                            </time>
                            <button
                              className="il-btn il-btn--ghost"
                              type="button"
                              onClick={() => {
                                setEditing(request);
                              }}
                            >
                              <Pencil size={14} aria-hidden="true" />
                              Editar
                            </button>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {editing !== null ? (
        <EditRequestDialog
          key={`${editing.id}-${editing.version}`}
          request={editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={handleSaved}
          onConflict={handleConflict}
        />
      ) : null}
    </section>
  );
}
