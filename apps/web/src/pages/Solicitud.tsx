import { Inbox, Plus } from 'lucide-react';

export function SolicitudPage() {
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
          <button
            className="il-btn il-btn--primary"
            type="button"
            disabled
            title="Disponible cuando se habilite el ingreso con magic link"
          >
            <Plus size={16} aria-hidden="true" />
            Nueva solicitud
          </button>
        </div>
      </header>

      <div className="empty-state">
        <div className="empty-state__icon">
          <Inbox size={24} aria-hidden="true" />
        </div>

        <h2>Todavía no hay solicitudes</h2>
        <p>
          Cuando ingreses con tu cuenta @i-labs.cl vas a poder pedir artículos, adjuntar el enlace y
          seguir el estado de cada solicitud propia.
        </p>

        <ul className="empty-state__list">
          <li>
            El formulario pide artículo, enlace, uso, proyecto, valor estimado, moneda, cantidad,
            unidad de medida y urgencia.
          </li>
          <li>La lista muestra el origen y el estado de tus solicitudes.</li>
          <li>El solicitante y la fecha los asigna el servidor, no el navegador.</li>
        </ul>

        <p className="empty-state__hint">
          El ingreso con magic link se habilita en la próxima entrega. Aún no hay autenticación
          activa.
        </p>
      </div>
    </section>
  );
}
