import { Archive, ClipboardList, LayoutGrid, LogIn, Moon, Search, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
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

function TopBar() {
  const location = useLocation();
  const apiStatus = useApiStatus();
  const [theme, setTheme] = useState<ThemePreference>(readStoredTheme);

  const currentModule = modules.find((item) => location.pathname.startsWith(item.to));
  const dark = isDarkTheme(theme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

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

        <button
          className="il-btn il-btn--ghost"
          type="button"
          disabled
          title="El ingreso con magic link se habilita en la próxima entrega"
        >
          <LogIn size={16} aria-hidden="true" />
          Ingresar
        </button>
      </div>
    </header>
  );
}

export function AppShell() {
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
            {modules.map(({ to, label, icon: Icon }) => (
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
