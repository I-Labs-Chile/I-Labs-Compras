// Aplica el tema guardado antes del primer paint para evitar el destello.
try {
  var theme = window.localStorage.getItem('il-theme');

  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  }
} catch {
  // localStorage no disponible: se usa el tema del sistema.
}
