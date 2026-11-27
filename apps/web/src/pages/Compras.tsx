const columns = [
  {
    state: 'waiting',
    label: 'Solicitado',
    empty: 'Acá aparecen las solicitudes recién enviadas, esperando revisión.',
  },
  {
    state: 'attention',
    label: 'En revisión',
    empty: 'Cuando alguien tome una solicitud, se mueve a esta columna.',
  },
  {
    state: 'active',
    label: 'En tránsito',
    empty: 'Los pedidos aprobados y en camino se muestran acá.',
  },
  {
    state: 'done',
    label: 'Completado',
    empty: 'Los pedidos recibidos y cerrados quedan acá.',
  },
] as const;

export function ComprasPage() {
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
      </header>

      <div className="board" aria-label="Tablero de compras">
        {columns.map((column) => (
          <section key={column.state} className="il-column" data-s={column.state}>
            <header className="il-column__head">
              <span className="il-column__dot" aria-hidden="true" />
              <h2 className="il-column__title">{column.label}</h2>
              <span className="il-column__count">
                0<span className="sr-only"> registros</span>
              </span>
            </header>

            <p className="il-empty">{column.empty}</p>
          </section>
        ))}
      </div>

      <p className="empty-state__hint">
        La trazabilidad (boleta, orden de compra, comentarios y fecha estimada) y la alerta de
        vencimiento se habilitan en la próxima entrega.
      </p>
    </section>
  );
}
