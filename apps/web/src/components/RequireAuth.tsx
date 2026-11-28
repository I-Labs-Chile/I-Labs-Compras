import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { authClient } from '../lib/auth-client';

/**
 * Guard de sesión: mientras Better Auth resuelve la cookie muestra un estado
 * de carga y, sin sesión, manda a `/login` recordando el path solicitado.
 */
export function RequireAuth() {
  const location = useLocation();
  const session = authClient.useSession();

  if (session.isPending) {
    return (
      <section className="auth-page">
        <p className="auth-hint" role="status" aria-live="polite">
          Revisando sesión…
        </p>
      </section>
    );
  }

  if (!session.data) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  return <Outlet />;
}
