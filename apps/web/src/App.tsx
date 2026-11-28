import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { RequireAdmin } from './components/RequireAdmin';
import { RequireAuth } from './components/RequireAuth';
import { CerradasPage } from './pages/Cerradas';
import { ComprasPage } from './pages/Compras';
import { LoginPage } from './pages/Login';
import { SolicitudPage } from './pages/Solicitud';

function NoEncontradaPage() {
  return (
    <section className="page" aria-labelledby="no-encontrada-title">
      <header className="page__head">
        <div>
          <p className="page__eyebrow">Compras i-labs</p>
          <h1 id="no-encontrada-title">Esa página no existe</h1>
          <p className="page__lead">
            Puede que el enlace esté mal escrito o que la sección todavía no esté disponible.
          </p>
        </div>
      </header>

      <div className="empty-state">
        <h2>Volvé a una sección conocida</h2>
        <p>Desde Solicitud, Compras o Cerradas podés seguir trabajando.</p>
        <Link className="il-btn il-btn--primary" to="/solicitud">
          Ir a Solicitud
        </Link>
      </div>
    </section>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="login" element={<LoginPage />} />

      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<Navigate to="/solicitud" replace />} />
          <Route path="solicitud" element={<SolicitudPage />} />
          <Route element={<RequireAdmin />}>
            <Route path="compras" element={<ComprasPage />} />
            <Route path="cerradas" element={<CerradasPage />} />
          </Route>
          <Route path="*" element={<NoEncontradaPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
