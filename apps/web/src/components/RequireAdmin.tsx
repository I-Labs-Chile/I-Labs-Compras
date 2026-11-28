import { Link, Navigate, Outlet } from 'react-router-dom';
import { authClient } from '../lib/auth-client';

/**
 * Guard de rol para las rutas de administración. La API vuelve a exigir
 * `requireAdmin`, así que esto es solo la capa de navegación.
 */
export function RequireAdmin() {
  const session = authClient.useSession();

  if (session.isPending) {
    return (
      <section className="auth-page">
        <p className="auth-hint" role="status" aria-live="polite">
          Revisando permisos…
        </p>
      </section>
    );
  }

  if (!session.data) {
    return <Navigate to="/login" replace />;
  }

  if (session.data.user.role !== 'admin') {
    return (
      <section className="page" aria-labelledby="acceso-denegado-title">
        <header className="page__head">
          <div>
            <p className="page__eyebrow">Compras i-labs</p>
            <h1 id="acceso-denegado-title">Acceso restringido</h1>
            <p className="page__lead">
              Esta sección es solo para administradores. Si creés que deberías tener acceso, pedile
              a tu referente que revise tu rol.
            </p>
          </div>
        </header>

        <div className="empty-state">
          <h2>Necesitás rol admin</h2>
          <p>Podés seguir enviando y revisando tus propias solicitudes desde Solicitud.</p>
          <Link className="il-btn il-btn--primary" to="/solicitud">
            Ir a Solicitud
          </Link>
        </div>
      </section>
    );
  }

  return <Outlet />;
}
