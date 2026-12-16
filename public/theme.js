(() => {
  const key = 'astra-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference = 'system';
  try {
    const saved = localStorage.getItem(key);
    if (['system', 'light', 'dark'].includes(saved)) preference = saved;
  } catch {}
  function apply() {
    const theme = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document.querySelectorAll('.theme-select').forEach(select => { select.value = preference; });
    const color = document.querySelector('meta[name="theme-color"]');
    if (color) color.content = theme === 'dark' ? '#18151e' : '#f8f6f1';
  }
  apply();
  system.addEventListener('change', apply);
  addEventListener('storage', event => {
    if (event.key !== key) return;
    preference = ['light','dark'].includes(event.newValue) ? event.newValue : 'system';
    apply();
  });
  // Si el usuario acepta las preferencias más tarde, se guarda el tema que ya estaba usando.
  document.addEventListener('astra-consent-change', () => { if (window.astraConsent?.allows('preferences')) window.astraConsent.store(key, preference); });
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.querySelectorAll('.theme-select').forEach(select => {
      select.addEventListener('change', () => {
        preference = select.value;
        window.astraConsent?.store(key, preference);
        apply();
      });
    });
  });
})();
