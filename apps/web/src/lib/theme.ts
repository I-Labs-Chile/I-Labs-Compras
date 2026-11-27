export type ThemePreference = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'il-theme';

export function readStoredTheme(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // localStorage bloqueado: se usa el tema del sistema.
  }

  return 'system';
}

export function applyTheme(preference: ThemePreference): void {
  const root = document.documentElement;

  if (preference === 'system') {
    delete root.dataset['theme'];
  } else {
    root.dataset['theme'] = preference;
  }

  try {
    if (preference === 'system') {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, preference);
    }
  } catch {
    // Sin persistencia: el tema sigue aplicado en esta sesión.
  }
}

export function isDarkTheme(preference: ThemePreference): boolean {
  if (preference === 'dark') {
    return true;
  }

  if (preference === 'light') {
    return false;
  }

  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}
