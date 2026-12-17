// Consentimiento de cookies y almacenamiento local. Se carga antes que el resto: ningún dato opcional se guarda sin permiso.
(() => {
  const key = 'astra-consent';
  const version = 1;
  const optional = ['astra-theme', 'astra-currency', 'astra-known-accounts', 'astra-voice', 'astra-model', 'astra-review'];
  const yearMs = 365 * 86400_000;
  const read = () => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      const fresh = value && value.v === version && typeof value.preferences === 'boolean' && Date.now() - Date.parse(value.date) < yearMs;
      return fresh ? value : null;
    } catch { return null; }
  };
  let state = read();
  const api = {
    decided: () => Boolean(state),
    allows: category => category === 'necessary' || Boolean(state && state[category]),
    save({preferences}) {
      state = {v:version, preferences:Boolean(preferences), date:new Date().toISOString()};
      try { localStorage.setItem(key, JSON.stringify(state)); } catch {}
      if (!state.preferences) for (const name of optional) try { localStorage.removeItem(name); } catch {}
      document.dispatchEvent(new CustomEvent('astra-consent-change'));
      sync();
    }
  };
  window.astraConsent = api;
  // Guarda de forma segura una preferencia solo si el usuario lo ha permitido.
  api.store = (name, value) => { if (api.allows('preferences')) try { localStorage.setItem(name, value); } catch {} };

  let banner, dialog, checkbox;
  function sync() {
    if (!banner) return;
    banner.hidden = api.decided();
    if (checkbox) checkbox.checked = api.allows('preferences');
  }
  function openDialog() {
    sync();
    checkbox.checked = api.allows('preferences');
    if (!dialog.open) dialog.showModal();
  }
  document.addEventListener('DOMContentLoaded', () => {
    banner = document.querySelector('#cookieBanner');
    dialog = document.querySelector('#cookieDialog');
    checkbox = document.querySelector('#cookiePreferences');
    if (!banner || !dialog) return;
    document.querySelector('#cookieAccept').onclick = () => api.save({preferences:true});
    document.querySelector('#cookieReject').onclick = () => api.save({preferences:false});
    document.querySelector('#cookieSettings').onclick = openDialog;
    document.querySelector('#cookieClose').onclick = () => dialog.close();
    document.querySelector('#cookieDialogReject').onclick = () => { api.save({preferences:false}); dialog.close(); };
    document.querySelector('#cookieForm').addEventListener('submit', () => api.save({preferences:checkbox.checked}));
    document.addEventListener('click', event => {
      const link = event.target.closest('[data-open-cookies]');
      if (link) { event.preventDefault(); openDialog(); }
    });
    sync();
  });
})();
