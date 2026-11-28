import {
  CURRENCIES,
  STATUS_LABELS,
  type CreatePurchaseRequestInput,
  type CreatePurchaseRequestResponse,
  type Currency,
  type ListPurchaseRequestsResponse,
  type PurchaseRequest,
  type PurchaseStatus,
  type UnitsResponse,
} from '@ilabs/compras-shared';
import { ExternalLink, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiFetch } from '../lib/api';
import { formatDate, formatMoney, formatQuantity, isHttpUrl } from '../lib/format';

type LoadState = 'loading' | 'ready' | 'error';

type FormMessage = {
  kind: 'success' | 'error' | 'info';
  text: string;
  login?: boolean;
};

type ListErrorKind = 'unauthorized' | 'forbidden' | 'connection';

type IdempotencyRef = {
  key: string;
  fingerprint: string;
};

/**
 * Genera la Idempotency-Key con respaldo para navegadores sin `randomUUID`.
 * Devuelve `null` si no hay ninguna fuente criptográfica disponible.
 */
function createIdempotencyKey(): string | null {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // `randomUUID` puede no estar disponible fuera de contextos seguros.
  }

  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = crypto.getRandomValues(new Uint8Array(16));

      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Sin `crypto` no se puede generar una clave segura.
  }

  return null;
}

const STATUS_TONE: Record<PurchaseStatus, 'waiting' | 'attention' | 'active' | 'done'> = {
  solicitado: 'waiting',
  en_revision: 'attention',
  en_transito: 'active',
  completado: 'done',
};

const URGENCY_OPTIONS = [
  { value: 1, label: 'Muy baja' },
  { value: 2, label: 'Baja' },
  { value: 3, label: 'Media' },
  { value: 4, label: 'Alta' },
  { value: 5, label: 'Urgente' },
] as const;

const DEFAULT_URGENCY = 3;

function urgencyLabel(value: number): string {
  const option = URGENCY_OPTIONS.find((item) => item.value === value);

  return option?.label ?? `Urgencia ${value}`;
}

/** Valida el string del `<select>` antes de convertirlo a `Currency`. */
function isCurrency(value: string): value is Currency {
  return CURRENCIES.some((currency) => currency === value);
}

/** Extrae `fields` del cuerpo de error 400 sin confiar en su forma. */
function readFieldErrors(body: unknown): Record<string, string> {
  if (typeof body !== 'object' || body === null) {
    return {};
  }

  const { fields } = body as { fields?: unknown };

  if (typeof fields !== 'object' || fields === null) {
    return {};
  }

  const result: Record<string, string> = {};

  for (const [name, value] of Object.entries(fields)) {
    if (!Array.isArray(value)) {
      continue;
    }

    const first = value.find(
      (entry): entry is string => typeof entry === 'string' && entry.length > 0,
    );

    if (first !== undefined) {
      result[name] = first;
    }
  }

  return result;
}

export function SolicitudPage() {
  const [units, setUnits] = useState<UnitsResponse['items']>([]);
  const [unitsState, setUnitsState] = useState<LoadState>('loading');

  const [requests, setRequests] = useState<PurchaseRequest[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [listState, setListState] = useState<LoadState>('loading');
  const [listError, setListError] = useState<ListErrorKind | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);

  const [itemName, setItemName] = useState('');
  const [purchaseUrl, setPurchaseUrl] = useState('');
  const [purpose, setPurpose] = useState('');
  const [project, setProject] = useState('');
  const [estimatedTotal, setEstimatedTotal] = useState('');
  const [currency, setCurrency] = useState<Currency>('CLP');
  const [quantity, setQuantity] = useState('');
  const [unitId, setUnitId] = useState('');
  const [urgency, setUrgency] = useState<number>(DEFAULT_URGENCY);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<FormMessage | null>(null);
  const [sending, setSending] = useState(false);

  const itemNameRef = useRef<HTMLInputElement>(null);
  const idempotencyKeyRef = useRef<IdempotencyRef | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const listRequestIdRef = useRef(0);
  const nextCursorRef = useRef<string | null>(null);
  const unitsAbortRef = useRef<AbortController | null>(null);

  async function fetchUnits(): Promise<void> {
    unitsAbortRef.current?.abort();
    const controller = new AbortController();
    unitsAbortRef.current = controller;
    setUnitsState('loading');

    try {
      const data = await apiFetch<UnitsResponse>('/api/units', { signal: controller.signal });

      if (controller.signal.aborted) {
        return;
      }

      setUnits(data.items);
      setUnitsState('ready');
    } catch {
      if (controller.signal.aborted) {
        return;
      }

      setUnitsState('error');
    }
  }

  async function fetchFirstPage(options: { silent?: boolean } = {}): Promise<void> {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const requestId = ++listRequestIdRef.current;

    if (options.silent !== true) {
      setListState('loading');
    }

    setMoreError(false);

    try {
      const data = await apiFetch<ListPurchaseRequestsResponse>('/api/requests?limit=20', {
        signal: controller.signal,
      });

      if (controller.signal.aborted || requestId !== listRequestIdRef.current) {
        return;
      }

      nextCursorRef.current = data.nextCursor;
      setRequests(data.items);
      setNextCursor(data.nextCursor);
      setListError(null);
      setListState('ready');
    } catch (error) {
      if (controller.signal.aborted || requestId !== listRequestIdRef.current) {
        return;
      }

      setListError(
        error instanceof ApiError
          ? error.status === 401
            ? 'unauthorized'
            : error.status === 403
              ? 'forbidden'
              : 'connection'
          : 'connection',
      );
      setListState('error');
    }
  }

  async function loadMore(): Promise<void> {
    if (nextCursor === null || loadingMore) {
      return;
    }

    const cursor = nextCursor;
    const requestId = ++listRequestIdRef.current;

    setLoadingMore(true);
    setMoreError(false);

    try {
      const data = await apiFetch<ListPurchaseRequestsResponse>(
        `/api/requests?limit=20&cursor=${encodeURIComponent(cursor)}`,
      );

      if (requestId !== listRequestIdRef.current || cursor !== nextCursorRef.current) {
        return;
      }

      setRequests((previous) => {
        const seen = new Set(previous.map((request) => request.id));
        const additions = data.items.filter((request) => !seen.has(request.id));

        return [...previous, ...additions];
      });
      nextCursorRef.current = data.nextCursor;
      setNextCursor(data.nextCursor);
    } catch {
      if (requestId === listRequestIdRef.current) {
        setMoreError(true);
      }
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    void fetchUnits();
    void fetchFirstPage();

    return () => {
      listAbortRef.current?.abort();
      unitsAbortRef.current?.abort();
    };
  }, []);

  // La primera unidad activa es el valor por defecto del formulario.
  useEffect(() => {
    if (unitId !== '' || units.length === 0) {
      return;
    }

    const first = units[0];

    if (first !== undefined) {
      setUnitId(first.id);
    }
  }, [units, unitId]);

  function focusForm(): void {
    const input = itemNameRef.current;

    if (input === null) {
      return;
    }

    input.scrollIntoView({ block: 'center' });
    input.focus();
  }

  function validateForm(): Record<string, string> {
    const errors: Record<string, string> = {};

    if (itemName.trim().length === 0) {
      errors['itemName'] = 'Ingresá el artículo.';
    } else if (itemName.trim().length > 200) {
      errors['itemName'] = 'El artículo no puede superar los 200 caracteres.';
    }

    const url = purchaseUrl.trim();

    if (url.length > 2048) {
      errors['purchaseUrl'] = 'El enlace no puede superar los 2048 caracteres.';
    } else if (url.length > 0 && !isHttpUrl(url)) {
      errors['purchaseUrl'] = 'El enlace debe empezar con http:// o https://.';
    }

    if (purpose.trim().length === 0) {
      errors['purpose'] = 'Contá para qué se usa.';
    } else if (purpose.trim().length > 2000) {
      errors['purpose'] = 'El uso no puede superar los 2000 caracteres.';
    }

    if (project.trim().length === 0) {
      errors['project'] = 'Ingresá el proyecto.';
    } else if (project.trim().length > 120) {
      errors['project'] = 'El proyecto no puede superar los 120 caracteres.';
    }

    if (estimatedTotal.trim().length === 0) {
      errors['estimatedTotal'] = 'Ingresá el monto estimado.';
    } else {
      const total = Number(estimatedTotal);

      if (!Number.isFinite(total)) {
        errors['estimatedTotal'] = 'El monto debe ser un número.';
      } else if (total < 0) {
        errors['estimatedTotal'] = 'El monto no puede ser negativo.';
      }
    }

    if (quantity.trim().length === 0) {
      errors['quantity'] = 'Ingresá la cantidad.';
    } else {
      const amount = Number(quantity);

      if (!Number.isFinite(amount)) {
        errors['quantity'] = 'La cantidad debe ser un número.';
      } else if (amount < 0.001) {
        errors['quantity'] = 'La cantidad mínima es 0,001.';
      }
    }

    if (unitId.length === 0) {
      errors['unitId'] = 'Elegí una unidad de medida.';
    }

    return errors;
  }

  function resetForm(): void {
    setItemName('');
    setPurchaseUrl('');
    setPurpose('');
    setProject('');
    setEstimatedTotal('');
    setQuantity('');
    setUrgency(DEFAULT_URGENCY);
    setFieldErrors({});
  }

  function applySubmitError(error: unknown): void {
    if (!(error instanceof ApiError)) {
      // Error de red: se conserva la Idempotency-Key para reintentar.
      setMessage({
        kind: 'error',
        text: 'No pudimos guardar la solicitud. Probá de nuevo.',
      });

      return;
    }

    switch (error.status) {
      case 400: {
        idempotencyKeyRef.current = null;
        const fields = readFieldErrors(error.body);
        setFieldErrors(fields);
        setMessage({
          kind: 'error',
          text:
            Object.keys(fields).length > 0
              ? 'Revisá los campos marcados.'
              : 'No pudimos validar la solicitud. Revisá los datos e intentá de nuevo.',
        });

        return;
      }

      case 401:
        idempotencyKeyRef.current = null;
        setMessage({
          kind: 'error',
          text: 'Tu sesión venció. Volvé a ingresar.',
          login: true,
        });

        return;

      case 403:
        idempotencyKeyRef.current = null;
        setMessage({
          kind: 'error',
          text: 'No pudimos validar el origen. Recargá la página.',
        });

        return;

      case 413:
        idempotencyKeyRef.current = null;
        setMessage({ kind: 'error', text: 'La solicitud es demasiado grande.' });

        return;

      case 429: {
        const seconds = error.retryAfterSeconds;
        setMessage({
          kind: 'error',
          text:
            seconds === null
              ? 'Demasiadas solicitudes. Esperá unos segundos y probá de nuevo.'
              : `Demasiadas solicitudes. Esperá ${seconds} ${
                  seconds === 1 ? 'segundo' : 'segundos'
                } y probá de nuevo.`,
        });

        return;
      }

      default:
        if (error.status < 500) {
          idempotencyKeyRef.current = null;
        }

        // 5xx y 429 conservan la clave para que el reintento sea idempotente.
        setMessage({
          kind: 'error',
          text: 'No pudimos guardar la solicitud. Probá de nuevo.',
        });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (sending) {
      return;
    }

    const errors = validateForm();

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setMessage({ kind: 'error', text: 'Revisá los campos marcados.' });

      return;
    }

    const url = purchaseUrl.trim();
    const payload: CreatePurchaseRequestInput = {
      itemName: itemName.trim(),
      purpose: purpose.trim(),
      project: project.trim(),
      estimatedTotal: Number(estimatedTotal),
      currency,
      quantity: Number(quantity),
      unitId,
      urgency,
      ...(url.length > 0 ? { purchaseUrl: url } : {}),
    };

    setFieldErrors({});
    setMessage(null);

    const fingerprint = JSON.stringify(payload);
    const stored = idempotencyKeyRef.current;
    let key: string;

    if (stored !== null && stored.fingerprint === fingerprint) {
      key = stored.key;
    } else {
      const created = createIdempotencyKey();

      if (created === null) {
        setMessage({
          kind: 'error',
          text: 'No pudimos preparar la solicitud. Probá de nuevo.',
        });

        return;
      }

      key = created;
      idempotencyKeyRef.current = { key, fingerprint };
    }

    setSending(true);

    try {
      await apiFetch<CreatePurchaseRequestResponse>('/api/requests', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify(payload),
      });

      idempotencyKeyRef.current = null;
      setMessage({ kind: 'success', text: 'Solicitud enviada. Ya aparece en tu lista.' });
      resetForm();
      void fetchFirstPage({ silent: true });
    } catch (error) {
      applySubmitError(error);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="page" aria-labelledby="solicitud-title">
      <header className="page__head">
        <div>
          <p className="page__eyebrow">Compras i-labs</p>
          <h1 id="solicitud-title">Solicitud</h1>
          <p className="page__lead">
            Pide un artículo o servicio y sigue su estado desde que lo envías hasta que la compra
            queda cerrada.
          </p>
        </div>

        <div className="page__actions">
          <button className="il-btn il-btn--primary" type="button" onClick={focusForm}>
            <Plus size={16} aria-hidden="true" />
            Nueva solicitud
          </button>
        </div>
      </header>

      <div className="request-layout">
        <form className="il-card" onSubmit={handleSubmit} aria-busy={sending} noValidate>
          <div className="il-card__head">
            <h2>Nueva solicitud</h2>
          </div>

          <div className="il-card__body">
            <div className="form-grid">
              <div className="il-field span-2">
                <label htmlFor="req-item">Artículo</label>
                <input
                  id="req-item"
                  ref={itemNameRef}
                  name="itemName"
                  type="text"
                  maxLength={200}
                  required
                  autoComplete="off"
                  value={itemName}
                  aria-invalid={fieldErrors['itemName'] !== undefined}
                  aria-describedby={
                    fieldErrors['itemName'] !== undefined ? 'req-item-error' : undefined
                  }
                  onChange={(event) => {
                    setItemName(event.target.value);
                  }}
                />
                {fieldErrors['itemName'] !== undefined ? (
                  <p id="req-item-error" className="il-field__error">
                    {fieldErrors['itemName']}
                  </p>
                ) : null}
              </div>

              <div className="il-field span-2">
                <label htmlFor="req-url">Enlace de compra</label>
                <input
                  id="req-url"
                  name="purchaseUrl"
                  type="url"
                  inputMode="url"
                  maxLength={2048}
                  placeholder="https://..."
                  autoComplete="off"
                  spellCheck={false}
                  value={purchaseUrl}
                  aria-invalid={fieldErrors['purchaseUrl'] !== undefined}
                  aria-describedby={
                    fieldErrors['purchaseUrl'] !== undefined ? 'req-url-error' : 'req-url-hint'
                  }
                  onChange={(event) => {
                    setPurchaseUrl(event.target.value);
                  }}
                />
                {fieldErrors['purchaseUrl'] !== undefined ? (
                  <p id="req-url-error" className="il-field__error">
                    {fieldErrors['purchaseUrl']}
                  </p>
                ) : (
                  <p id="req-url-hint" className="il-field__hint">
                    Opcional. Solo enlaces http(s).
                  </p>
                )}
              </div>

              <div className="il-field span-2">
                <label htmlFor="req-purpose">Uso / para qué</label>
                <textarea
                  id="req-purpose"
                  name="purpose"
                  maxLength={2000}
                  required
                  rows={4}
                  value={purpose}
                  aria-invalid={fieldErrors['purpose'] !== undefined}
                  aria-describedby={
                    fieldErrors['purpose'] !== undefined ? 'req-purpose-error' : undefined
                  }
                  onChange={(event) => {
                    setPurpose(event.target.value);
                  }}
                />
                {fieldErrors['purpose'] !== undefined ? (
                  <p id="req-purpose-error" className="il-field__error">
                    {fieldErrors['purpose']}
                  </p>
                ) : null}
              </div>

              <div className="il-field span-2">
                <label htmlFor="req-project">Proyecto</label>
                <input
                  id="req-project"
                  name="project"
                  type="text"
                  maxLength={120}
                  required
                  autoComplete="off"
                  value={project}
                  aria-invalid={fieldErrors['project'] !== undefined}
                  aria-describedby={
                    fieldErrors['project'] !== undefined ? 'req-project-error' : undefined
                  }
                  onChange={(event) => {
                    setProject(event.target.value);
                  }}
                />
                {fieldErrors['project'] !== undefined ? (
                  <p id="req-project-error" className="il-field__error">
                    {fieldErrors['project']}
                  </p>
                ) : null}
              </div>

              <div className="il-field">
                <label htmlFor="req-total">Monto estimado</label>
                <input
                  id="req-total"
                  name="estimatedTotal"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  required
                  value={estimatedTotal}
                  aria-invalid={fieldErrors['estimatedTotal'] !== undefined}
                  aria-describedby={
                    fieldErrors['estimatedTotal'] !== undefined ? 'req-total-error' : undefined
                  }
                  onChange={(event) => {
                    setEstimatedTotal(event.target.value);
                  }}
                />
                {fieldErrors['estimatedTotal'] !== undefined ? (
                  <p id="req-total-error" className="il-field__error">
                    {fieldErrors['estimatedTotal']}
                  </p>
                ) : null}
              </div>

              <div className="il-field">
                <label htmlFor="req-currency">Moneda</label>
                <select
                  id="req-currency"
                  name="currency"
                  value={currency}
                  aria-invalid={fieldErrors['currency'] !== undefined}
                  aria-describedby={
                    fieldErrors['currency'] !== undefined ? 'req-currency-error' : undefined
                  }
                  onChange={(event) => {
                    const value = event.target.value;

                    if (isCurrency(value)) {
                      setCurrency(value);
                    }
                  }}
                >
                  {CURRENCIES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
                {fieldErrors['currency'] !== undefined ? (
                  <p id="req-currency-error" className="il-field__error">
                    {fieldErrors['currency']}
                  </p>
                ) : null}
              </div>

              <div className="il-field">
                <label htmlFor="req-quantity">Cantidad</label>
                <input
                  id="req-quantity"
                  name="quantity"
                  type="number"
                  inputMode="decimal"
                  min={0.001}
                  step="0.001"
                  required
                  value={quantity}
                  aria-invalid={fieldErrors['quantity'] !== undefined}
                  aria-describedby={
                    fieldErrors['quantity'] !== undefined ? 'req-quantity-error' : undefined
                  }
                  onChange={(event) => {
                    setQuantity(event.target.value);
                  }}
                />
                {fieldErrors['quantity'] !== undefined ? (
                  <p id="req-quantity-error" className="il-field__error">
                    {fieldErrors['quantity']}
                  </p>
                ) : null}
              </div>

              <div className="il-field">
                <label htmlFor="req-unit">Unidad</label>
                <select
                  id="req-unit"
                  name="unitId"
                  value={unitId}
                  disabled={unitsState !== 'ready'}
                  aria-invalid={fieldErrors['unitId'] !== undefined}
                  aria-describedby={
                    fieldErrors['unitId'] !== undefined ? 'req-unit-error' : undefined
                  }
                  onChange={(event) => {
                    setUnitId(event.target.value);
                  }}
                >
                  {unitId === '' ? (
                    <option value="">
                      {unitsState === 'loading' ? 'Cargando unidades…' : 'Elegí una unidad'}
                    </option>
                  ) : null}
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.label}
                    </option>
                  ))}
                </select>
                {fieldErrors['unitId'] !== undefined ? (
                  <p id="req-unit-error" className="il-field__error">
                    {fieldErrors['unitId']}
                  </p>
                ) : null}
                {unitsState === 'error' ? (
                  <div className="request-more" aria-live="polite">
                    <p className="il-field__hint">
                      No pudimos cargar las unidades. Revisá tu conexión y probá de nuevo.
                    </p>
                    <button
                      className="il-btn"
                      type="button"
                      onClick={() => {
                        void fetchUnits();
                      }}
                    >
                      Reintentar
                    </button>
                  </div>
                ) : null}
              </div>

              <fieldset
                className="il-field span-2"
                aria-invalid={fieldErrors['urgency'] !== undefined}
                aria-describedby={
                  fieldErrors['urgency'] !== undefined ? 'req-urgency-error' : undefined
                }
              >
                <legend>Urgencia</legend>
                <div className="urgency">
                  {URGENCY_OPTIONS.map((option) => (
                    <div key={option.value} className="urgency__option">
                      <input
                        id={`req-urgency-${option.value}`}
                        name="urgency"
                        type="radio"
                        value={option.value}
                        checked={urgency === option.value}
                        onChange={() => {
                          setUrgency(option.value);
                        }}
                      />
                      <label htmlFor={`req-urgency-${option.value}`}>{option.label}</label>
                    </div>
                  ))}
                </div>
                {fieldErrors['urgency'] !== undefined ? (
                  <p id="req-urgency-error" className="il-field__error">
                    {fieldErrors['urgency']}
                  </p>
                ) : null}
              </fieldset>
            </div>

            <div className="form-actions">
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

              <button className="il-btn il-btn--primary" type="submit" disabled={sending}>
                {sending ? 'Enviando…' : 'Enviar solicitud'}
              </button>
            </div>
          </div>
        </form>

        <section className="il-card" aria-labelledby="requests-list-title">
          <div className="il-card__head">
            <h2 id="requests-list-title">Mis solicitudes</h2>
            {listState === 'ready' && requests.length > 0 ? (
              <span className="il-count">{requests.length}</span>
            ) : null}
          </div>

          <div className="il-card__body">
            {listState === 'loading' ? (
              <p className="request-state" aria-live="polite">
                Cargando solicitudes…
              </p>
            ) : listState === 'error' ? (
              <div className="request-state" aria-live="polite">
                {listError === 'unauthorized' ? (
                  <p>
                    Tu sesión venció. Volvé a ingresar. <Link to="/login">Ingresar</Link>
                  </p>
                ) : listError === 'forbidden' ? (
                  <p>No pudimos validar el origen. Recargá la página.</p>
                ) : (
                  <>
                    <p>No pudimos cargar tus solicitudes. Revisá tu conexión y probá de nuevo.</p>
                    <button
                      className="il-btn"
                      type="button"
                      onClick={() => {
                        void fetchFirstPage();
                      }}
                    >
                      Reintentar
                    </button>
                  </>
                )}
              </div>
            ) : requests.length === 0 ? (
              <p className="request-state">Todavía no enviaste solicitudes.</p>
            ) : (
              <>
                <ul className="request-list">
                  {requests.map((request) => {
                    const url = request.purchaseUrl;

                    return (
                      <li key={request.id} className="request-row">
                        <div className="request-row__top">
                          <h3 className="request-row__title">{request.itemName}</h3>
                          <span className="request-row__amount">
                            {formatMoney(request.estimatedTotal, request.currency)}
                          </span>
                        </div>

                        <div className="request-row__meta">
                          <span>{request.project}</span>
                          <span className="il-state" data-s={STATUS_TONE[request.status]}>
                            <span className="il-state__dot" aria-hidden="true" />
                            {STATUS_LABELS[request.status]}
                          </span>
                          <span className="il-chip">Urgencia: {urgencyLabel(request.urgency)}</span>
                          <span>
                            {formatQuantity(request.quantity)} {request.unitLabel}
                          </span>
                          <time dateTime={request.createdAt}>{formatDate(request.createdAt)}</time>
                          {/* Todas las solicitudes nacen desde la web. Cuando MCP agregue
                              `source` al contrato, mostrar ese origen en vez de «Web». */}
                          <span className="il-chip">Origen: Web</span>
                          {url !== null && isHttpUrl(url) ? (
                            <a
                              className="request-row__link"
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Ver enlace
                              <ExternalLink size={14} aria-hidden="true" />
                            </a>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {nextCursor !== null ? (
                  <div className="request-more">
                    <button
                      className="il-btn"
                      type="button"
                      onClick={() => {
                        void loadMore();
                      }}
                      disabled={loadingMore}
                    >
                      {loadingMore ? 'Cargando…' : 'Cargar más'}
                    </button>
                    {moreError ? (
                      <p className="il-field__error">
                        No pudimos cargar más solicitudes. Probá de nuevo.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
