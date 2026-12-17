// Mensaje de bienvenida: se muestra una vez por visita (por pestaña), cuando ya has decidido sobre las cookies
// para que no tape el aviso. El estado solo vive en sessionStorage y se borra al cerrar la pestaña.
const dialog = document.querySelector('#welcomeDialog');
const seenKey = 'astra-welcome';
const seen = () => { try { return sessionStorage.getItem(seenKey) === '1'; } catch { return false; } };
const remember = () => { try { sessionStorage.setItem(seenKey, '1'); } catch {} };

function show() {
  if (!dialog || dialog.open || seen()) return;
  // No se superpone a otro diálogo modal que ya esté abierto (cookies, planes…).
  if (document.querySelector('dialog[open]')) { setTimeout(show, 1200); return; }
  remember();
  dialog.showModal();
  dialog.scrollTop = 0;
  document.querySelector('#welcomeClose')?.focus({preventScroll:true});
}
const close = () => dialog.close();

if (dialog) {
  document.querySelector('#welcomeClose').onclick = close;
  document.querySelector('#welcomeDone').onclick = close;
  document.querySelector('#welcomeTry').onclick = () => { document.dispatchEvent(new CustomEvent('astra-select-model', {detail:'3.0'})); close(); };
  const toggle = document.querySelector('#welcomeModelToggle');
  toggle.onclick = () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    const panel = document.querySelector('#welcomeModelPanel');
    panel.hidden = !open;
    if (open) requestAnimationFrame(() => toggle.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'}));
  };
  // Un clic fuera de la ventana también la cierra.
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  const start = () => setTimeout(() => (window.astraConsent?.decided() ?? true) ? show() : document.addEventListener('astra-consent-change', () => setTimeout(show, 400), {once:true}), 600);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}
