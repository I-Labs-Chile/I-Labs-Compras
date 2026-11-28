import {
  Archive,
  ClipboardList,
  LayoutGrid,
  LogOut,
  Moon,
  Search,
  Sun,
  UserRound,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { authClient } from '../lib/auth-client';
import { useApiStatus, type ApiStatus } from '../lib/useApiStatus';
import { applyTheme, isDarkTheme, readStoredTheme, type ThemePreference } from '../lib/theme';

const modules = [
  { to: '/solicitud', label: 'Solicitud', icon: ClipboardList },
  { to: '/compras', label: 'Compras', icon: LayoutGrid },
  { to: '/cerradas', label: 'Cerradas', icon: Archive },
] as const;

const apiStatusText: Record<ApiStatus, string> = {
  checking: 'Revisando API',
  ok: 'API conectada',
  down: 'API sin conexión',
};

function roleLabel(user: { role?: unknown } | undefined): string | undefined {
  const role = user?.role;

  if (typeof role !== 'string' || role.length === 0) {
    return undefined;
  }

  if (role === 'admin') {
    return 'Admin';
  }

  if (role === 'user') {
    return 'Usuario';
  }

  return role;
}

function TopBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const apiStatus = useApiStatus();
  const session = authClient.useSession();
  const [theme, setTheme] = useState<ThemePreference>(readStoredTheme);
  const [signingOut, setSigningOut] = useState(false);

  const currentModule = modules.find((item) => location.pathname.startsWith(item.to));
  const dark = isDarkTheme(theme);
  const email = session.data?.user.email ?? '';
  const role = roleLabel(session.data?.user);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  async function handleSignOut() {
    if (signingOut) {
      return;
    }

    setSigningOut(true);

    try {
      await authClient.signOut();
    } catch {
      // Aunque falle el cierre remoto, se sale de la vista protegida.
    } finally {
      setSigningOut(false);
      navigate('/login', { replace: true });
    }
  }

  return (
    <header className="topbar">
      <div className="topbar__crumbs">
        <span className="topbar__brand">i-labs</span>
        <span className="topbar__sep" aria-hidden="true">
          /
        </span>
        <span className="topbar__module">{currentModule?.label ?? 'Compras'}</span>
      </div>

      <div className="topbar__actions">
        <label className="il-search" title="La búsqueda se habilita en la próxima entrega">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Buscar" aria-label="Buscar (próximamente)" disabled />
          <kbd className="il-kbd" aria-hidden="true">
            /
          </kbd>
        </label>

        <span
          className={`api-status api-status--${apiStatus}`}
          title={
            apiStatus === 'down'
              ? 'No pudimos contactar la API. Revisá que el servidor esté corriendo.'
              : apiStatusText[apiStatus]
          }
        >
          <span className="api-status__dot" aria-hidden="true" />
          <span className="api-status__label">{apiStatusText[apiStatus]}</span>
        </span>

        <button
          className="il-btn il-btn--ghost il-btn--icon"
          type="button"
          onClick={() => {
            setTheme(dark ? 'light' : 'dark');
          }}
          aria-label={dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
          title={dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
        >
          {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </button>

        {email.length > 0 ? (
          <div className="user-chip" title={email}>
            <UserRound size={16} aria-hidden="true" />
            <span className="user-chip__email">{email}</span>
            {role !== undefined ? <span className="user-chip__role">{role}</span> : null}
          </div>
        ) : null}

        <button
          className="il-btn il-btn--ghost"
          type="button"
          onClick={() => {
            void handleSignOut();
          }}
          disabled={signingOut}
          title="Cerrar sesión"
        >
          <LogOut size={16} aria-hidden="true" />
          {signingOut ? 'Saliendo…' : 'Salir'}
        </button>
      </div>
    </header>
  );
}

export function AppShell() {
  const session = authClient.useSession();
  const isAdmin = session.data?.user.role === 'admin';
  const visibleModules = isAdmin ? modules : modules.filter((module) => module.to === '/solicitud');

  return (
    <>
      <a className="skip-link" href="#contenido">
        Saltar al contenido
      </a>

      <div className="app-shell">
        <aside className="rail">
          <div className="rail__brand" aria-label="i-labs" title="i-labs">
            <span aria-hidden="true">il</span>
          </div>

          <nav className="rail__nav" aria-label="Módulos">
            {visibleModules.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `rail__link${isActive ? ' is-active' : ''}`}
                title={label}
              >
                <Icon size={20} strokeWidth={2} aria-hidden="true" />
                <span className="rail__label">{label}</span>
              </NavLink>
            ))}
          </nav>
        </aside>

        <div className="workspace">
          <TopBar />
          <main id="contenido" className="content">
            <Outlet />
          </main>
        </div>
      </div>
    </>
  );
}
