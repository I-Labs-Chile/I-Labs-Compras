import { Download } from 'lucide-react';

export function CerradasPage() {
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
            disabled
            title="La exportación se habilita cuando existan solicitudes cerradas"
          >
            <Download size={16} aria-hidden="true" />
            Exportar CSV
          </button>
        </div>
      </header>

      <div className="table-card">
        <table className="il-table">
          <caption className="sr-only">Solicitudes cerradas</caption>
          <thead>
            <tr>
              <th scope="col">Solicitud</th>
              <th scope="col">Proyecto</th>
              <th scope="col" className="il-num">
                Monto
              </th>
              <th scope="col">Cerrada el</th>
              <th scope="col">Estado</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={5} className="il-table__empty">
                Todavía no hay solicitudes cerradas. Cuando una compra se complete, va a quedar acá
                con su boleta y orden de compra.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="empty-state__hint">
        La exportación CSV se habilita en la próxima entrega, cuando el historial tenga registros.
      </p>
    </section>
  );
}
