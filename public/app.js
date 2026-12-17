'use strict';
import { VoiceController } from './voice/controller.js';
import { receiveChat } from './voice/chat-stream.js';
import { resolveDocuments, reviewMessage, reviewPrompt, compactForModel } from './docs/session.js';
import { reviewDocument } from './docs/review.js';
import { createPreview } from './docs/preview.js';
import { buildFile, formats } from './docs/index.js';
import { extractOfficeText, officeTypes, legacyTypes } from './docs/extract.js';

const $ = selector => document.querySelector(selector);
const ns = 'http://www.w3.org/2000/svg';
const historyKey = 'astra-conversations-v1';
let chats = [];
let user = null;
let registering = false;
let astraVersion = '2.1';
const modelKey = 'astra-model';
const reviewKey = 'astra-review';
let reviewDepth = 'auto';
const knownKey = 'astra-known-accounts';
const readKnown = () => { try { const value = JSON.parse(localStorage.getItem(knownKey) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
function rememberAccount(email, force = false) {
  const key = String(email).trim().toLowerCase();
  const known = readKnown();
  if (!force && known[key]) return;
  known[key] = Date.now();
  window.astraConsent?.store(knownKey, JSON.stringify(known));
}
// Si el navegador recuerda haber creado esta cuenta antes de que el servidor creara su base de datos actual,
// la cuenta se perdió en un reinicio del servidor (no es un error de contraseña).
async function lostAccountSince(email) {
  const created = readKnown()[String(email).trim().toLowerCase()];
  if (!created) return null;
  try {
    const {dbCreated} = await readApiResponse(await apiRequest('/api/session'));
    return dbCreated && created < dbCreated ? dbCreated : null;
  } catch { return null; }
}
let saveQueue = Promise.resolve();
let sessionVersion = 0;
let activeId = null;
let files = [];
const pending = new Map();
const partial = new Map();
const responseState = new Map();
const draft = $('textarea');
const list = $('#thread');
const markdown = window.markdownit({ html:false, breaks:false }).disable('image');

function icon(name) {
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#' + name);
  svg.append(use);
  return svg;
}

function notify(message) {
  $('#error').textContent = message;
  $('#error').hidden = !message;
}
function saveChat(chat) {
  const snapshot = JSON.stringify(chat);
  const version = sessionVersion;
  const task = saveQueue.then(async () => {
    if (version !== sessionVersion) return;
    const response = await apiRequest('/api/conversations/' + chat.id, {method:'PUT', headers:{'Content-Type':'application/json'}, body:snapshot});
    if (!response.ok) throw new Error('No se pudo guardar la conversación.');
  });
  saveQueue = task.catch(error => { if (version === sessionVersion) notify(error.message); });
  return task;
}
function persist() {
  const chat = chats.find(item => item.id === activeId);
  if (chat) void saveChat(chat).catch(() => {});
}
async function readApiResponse(response) {
  const raw = await response.text();
  let result;
  try { result = JSON.parse(raw); } catch {
    throw new Error('El servicio de cuentas no está disponible. El administrador debe completar la configuración del servidor.');
  }
  if (!result || typeof result !== 'object') throw new Error('El servidor devolvió una respuesta no válida.');
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'No se pudo completar la solicitud.');
  return result;
}
async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set('X-Astra-Request', '1');
  return fetch(path, {...options, headers, credentials:'same-origin', cache:'no-store'});
}
async function authRequest(path, data) {
  const response = await apiRequest(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
  const result = await readApiResponse(response);
  if (!response.ok) throw new Error(result.error || 'No se pudo completar la operación.');
  return result;
}
function showAccess(visible) {
  if (visible && $('#aboutDialog').open) $('#aboutDialog').close();
  if (visible && $('#conversationDialog')?.open) $('#conversationDialog').close();
  $('#auth').hidden = !visible;
  $('main').inert = visible;
  $('#sidebar').inert = visible;
}
showAccess(true);

async function startSession(account) {
  sessionVersion++;
  user = account;
  $('#accountEmail').textContent = user.email;
  document.dispatchEvent(new CustomEvent('astra-plan', {detail:{plan:user.plan || 'free'}}));
  chats = [];
  activeId = null;
  // La sesión ya es válida: se entra siempre y el historial se carga aparte,
  // para que un fallo al leerlo no impida iniciar sesión.
  showAccess(false);
  render();
  const version = sessionVersion;
  try {
    const response = await apiRequest('/api/conversations');
    if (!response.ok) throw new Error('No se pudo cargar el historial.');
    const history = await readApiResponse(response);
    if (!Array.isArray(history.chats)) throw new Error('El historial recibido no es válido.');
    if (version !== sessionVersion) return;
    chats = history.chats;
  } catch (error) {
    if (version === sessionVersion) notify(error.message || 'No se pudo cargar el historial.');
    return;
  }
  let previous = [];
  try { previous = JSON.parse(localStorage.getItem(historyKey) || '[]'); } catch {}
  if (Array.isArray(previous) && previous.length && confirm('Hay conversaciones guardadas en este navegador. ¿Quieres importarlas a esta cuenta?')) {
    for (const chat of previous) {
      if (!chat || typeof chat.id !== 'string' || typeof chat.title !== 'string' || !Array.isArray(chat.messages) || chats.some(item => item.id === chat.id)) continue;
      try { await saveChat(chat); chats.unshift(chat); } catch {}
    }
    localStorage.removeItem(historyKey);
  }
  render();
}
function setAuthMode(create) {
  registering = create;
  $('#authTitle').textContent = create ? 'Crea tu cuenta' : 'Inicia sesión';
  $('#authDescription').textContent = create ? 'Guarda tus conversaciones en tu espacio personal.' : 'Continúa con tus conversaciones.';
  $('#authSubmit').textContent = create ? 'Crear cuenta' : 'Entrar';
  $('#loginMode').setAttribute('aria-pressed', String(!create));
  $('#registerMode').setAttribute('aria-pressed', String(create));
  $('#authPassword').autocomplete = create ? 'new-password' : 'current-password';
  $('#passwordHint').hidden = !create;
  $('#confirmPasswordField').hidden = !create;
  $('#confirmPassword').required = create;
  $('#confirmPassword').value = '';
  $('#authError').hidden = true;
}
$('#loginMode').onclick = () => setAuthMode(false);
$('#registerMode').onclick = () => setAuthMode(true);
$('#showPassword').onclick = () => {
  const show = $('#authPassword').type === 'password';
  $('#authPassword').type = show ? 'text' : 'password';
  $('#showPassword').textContent = show ? 'Ocultar' : 'Mostrar';
  $('#showPassword').setAttribute('aria-pressed', String(show));
};
$('#authForm').onsubmit = async event => {
  event.preventDefault();
  if (registering && $('#authPassword').value !== $('#confirmPassword').value) {
    $('#authError').textContent = 'Las contraseñas no coinciden.';
    $('#authError').hidden = false;
    $('#confirmPassword').focus();
    return;
  }
  $('#authSubmit').disabled = true;
  $('#loginMode').disabled = true;
  $('#registerMode').disabled = true;
  $('#authSubmit').textContent = registering ? 'Creando cuenta…' : 'Entrando…';
  const slow = setTimeout(() => { $('#authSubmit').textContent = 'Conectando… el servidor puede tardar en despertar'; }, 6000);
  try {
    const result = await authRequest(registering ? '/api/register' : '/api/login', {email:$('#authEmail').value, password:$('#authPassword').value});
    rememberAccount(result.user.email, registering);
    await startSession(result.user);
    $('#authPassword').value = '';
    $('#authError').hidden = true;
  } catch (error) {
    let message = error instanceof TypeError ? 'No se pudo conectar con el servidor. Comprueba tu conexión e inténtalo de nuevo.' : error.message;
    let lostSince = null;
    if (!registering && /incorrectos/.test(message)) {
      lostSince = await lostAccountSince($('#authEmail').value);
      if (lostSince) message = 'El servidor se reinició el ' + new Date(lostSince).toLocaleString('es-ES', {dateStyle:'long', timeStyle:'short'}) + ' y borró las cuentas anteriores, incluida la tuya. No es un problema de contraseña: crea la cuenta otra vez con este mismo correo.';
     
    }
    if (lostSince) setAuthMode(true);
    $('#authError').textContent = message;
    $('#authError').hidden = false;
  } finally {
    clearTimeout(slow);
    $('#authSubmit').disabled = false;
    $('#loginMode').disabled = false;
    $('#registerMode').disabled = false;
    $('#authSubmit').textContent = registering ? 'Crear cuenta' : 'Entrar';
  }
};
$('#logout').onclick = async () => {
  voice.reset();
  for (const controller of pending.values()) controller.abort();
  await saveQueue;
  await authRequest('/api/logout', {});
  sessionVersion++;
  user = null;
  document.dispatchEvent(new CustomEvent('astra-plan', {detail:{plan:null}}));
  chats = [];
  activeId = null;
  files = [];
  draft.value = '';
  document.body.classList.remove('mobile-side');
  showAccess(true);
  setAuthMode(false);
  $('#authPassword').type = 'password';
  $('#showPassword').textContent = 'Mostrar';
  $('#showPassword').setAttribute('aria-pressed', 'false');
  render();
};
function contentText(content) {
  if (typeof content === 'string') return content;
  return content.map(part => part.type === 'text' ? part.text : '📎 ' + (part.file?.filename || 'Imagen adjunta')).join('\n');
}
let conversationAction = null;
let conversationBusy = false;
function openConversationAction(chat, action, trigger) {
  trigger.closest('details').open = false;
  conversationAction = { chat, action, version:sessionVersion };
  const remove = action === 'delete';
  const dialog = $('#conversationDialog');
  dialog.dataset.action = action;
  $('#conversationTitle').textContent = remove ? 'Eliminar conversación' : 'Renombrar conversación';
  $('#conversationDescription').textContent = remove ? 'Se eliminará «' + chat.title + '» de tu historial. Esta acción es permanente.' : 'Elige un título para encontrar esta conversación fácilmente.';
  $('#conversationName').value = chat.title;
  $('#conversationNameLabel').hidden = remove;
  $('#conversationName').hidden = remove;
  $('#conversationName').required = !remove;
  $('#conversationSubmit').textContent = remove ? 'Eliminar conversación' : 'Guardar título';
  $('#conversationError').hidden = true;
  document.body.classList.remove('mobile-side');
  dialog.showModal();
  if (!remove) $('#conversationName').select();
  else $('#conversationCancel').focus();
}
$('#conversationCancel').onclick = () => $('#conversationDialog').close();
$('#conversationDialog').addEventListener('cancel', event => {
  if (conversationBusy) event.preventDefault();
});
$('#conversationForm').onsubmit = async event => {
  event.preventDefault();
  if (!conversationAction || conversationBusy) return;
  const {chat, action, version} = conversationAction;
  const title = $('#conversationName').value.trim();
  if (action === 'rename' && !title) {
    $('#conversationError').textContent = 'Escribe un título.';
    $('#conversationError').hidden = false;
    return;
  }
  conversationBusy = true;
  $('#conversationSubmit').disabled = true;
  $('#conversationCancel').disabled = true;
  $('#conversationSubmit').textContent = action === 'delete' ? 'Eliminando…' : 'Guardando…';
  try {
    if (action === 'delete') {
      if (pending.has(chat.id)) throw new Error('Detén la generación antes de eliminar esta conversación.');
      await saveQueue;
      if (version !== sessionVersion) return;
      const response = await apiRequest('/api/conversations/' + chat.id, {method:'DELETE'});
      if (!response.ok) throw new Error('No se pudo eliminar la conversación. Vuelve a intentarlo.');
      chats = chats.filter(item => item.id !== chat.id);
      if (activeId === chat.id) select(null); else renderHistory();
    } else {
      await saveChat({...chat, title});
      if (version !== sessionVersion) return;
      chat.title = title;
      renderHistory();
    }
    $('#conversationDialog').close();
  } catch (error) {
    $('#conversationError').textContent = error.message;
    $('#conversationError').hidden = false;
  } finally {
    conversationBusy = false;
    $('#conversationSubmit').disabled = false;
    $('#conversationCancel').disabled = false;
    $('#conversationSubmit').textContent = action === 'delete' ? 'Eliminar conversación' : 'Guardar título';
  }
};
function renderHistory() {
  const nav = $('#history');
  nav.replaceChildren();
  $('#emptyHistory').hidden = chats.length > 0;
  for (const chat of chats) {
    const button = document.createElement('button');
    const label = document.createElement('span');
    label.textContent = chat.title;
    button.title = chat.title;
    if (chat.id === activeId) button.classList.add('active');
    button.append(icon('chat'), label);
    button.onclick = () => select(chat.id);
    const row = document.createElement('div');
    row.className = 'history-row';
    const rename = document.createElement('button');
    rename.className = 'history-action';
    rename.textContent = 'Renombrar';
    rename.setAttribute('aria-label', 'Renombrar ' + chat.title);
    rename.onclick = () => openConversationAction(chat, 'rename', rename);
    const remove = document.createElement('button');
    remove.className = 'history-action';
    remove.textContent = 'Eliminar';
    remove.setAttribute('aria-label', 'Eliminar ' + chat.title);
    remove.onclick = () => openConversationAction(chat, 'delete', remove);
    const menu = document.createElement('details');
    menu.className = 'chat-menu';
    const trigger = document.createElement('summary');
    trigger.textContent = '⋯';
    trigger.setAttribute('aria-label', 'Opciones de ' + chat.title);
    const menuActions = document.createElement('div');
    menuActions.className = 'chat-menu-actions';
    menuActions.append(rename, remove);
    menu.append(trigger, menuActions);
    menu.addEventListener('toggle', () => {
      if (menu.open) document.querySelectorAll('.chat-menu').forEach(other => { if (other !== menu) other.open = false; });
    });
    row.append(button, menu);
    nav.append(row);
  }
}
async function downloadDocument(doc, button) {
  if (button.disabled) return;
  button.disabled = true;
  button.classList.add('busy');
  try {
    const {blob, filename} = await buildFile(doc.format, doc.name, doc.markdown);
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), {href:url, download:filename});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch (error) {
    notify('No se pudo crear el archivo: ' + (error.message || 'error desconocido') + '.');
  } finally {
    button.disabled = false;
    button.classList.remove('busy');
  }
}
const reviewCache = new Map();
function cachedReview(doc) {
  const key = doc.format + '\0' + doc.request + '\0' + doc.truncated + '\0' + doc.markdown;
  if (!reviewCache.has(key)) {
    if (reviewCache.size > 60) reviewCache.delete(reviewCache.keys().next().value);
    reviewCache.set(key, reviewDocument(doc, {request:doc.request, truncated:doc.truncated}));
  }
  return reviewCache.get(key);
}
// ---- Visor de documentos dentro de la web ----
const zoomSteps = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
let viewer = null;
const wide = () => matchMedia('(min-width: 900px)').matches;
function viewerPage() {
  if (!viewer) return;
  const {view} = viewer;
  const body = $('#viewerBody');
  let index = 0;
  if (view.kind === 'deck') index = view.index;
  else [...view.element.children].forEach((child, i) => { if (child.getBoundingClientRect().top - body.getBoundingClientRect().top <= 60) index = i; });
  viewer.index = index;
  if (document.activeElement !== $('#viewerPageInput')) $('#viewerPageInput').value = index + 1;
  $('#viewerPageInput').max = view.count;
  $('#viewerPageTotal').textContent = '/ ' + view.count;
  for (const [i, thumb] of [...$('#viewerThumbs').children].entries()) thumb.classList.toggle('current', i === index);
  $('#viewerThumbs').children[index]?.scrollIntoView?.({block:'nearest'});
}
function buildThumbs() {
  const nav = $('#viewerThumbs');
  nav.replaceChildren();
  if (!viewer || !viewer.view.thumbnail || viewer.view.count < 2) return;
  for (let i = 0; i < viewer.view.count; i++) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'viewer-thumb'; button.setAttribute('aria-label', (viewer.view.kind === 'deck' ? 'Diapositiva ' : 'Página ') + (i + 1));
    button.append(viewer.view.thumbnail(i), Object.assign(document.createElement('span'), {textContent:i + 1}));
    button.onclick = () => viewerGo(i);
    nav.append(button);
  }
}
function setThumbs(open) {
  const available = Boolean(viewer?.view.thumbnail) && viewer.view.count > 1 && wide();
  const show = open && available;
  $('#viewerThumbs').hidden = !show;
  $('#viewerThumbsToggle').setAttribute('aria-pressed', String(show));
  $('#viewerThumbsToggle').hidden = !available;
  if (show && !$('#viewerThumbs').children.length) buildThumbs();
  if (viewer) { viewer.thumbs = open; viewerPage(); }
}
function layoutViewer() {
  if (!viewer) return;
  const body = $('#viewerBody');
  viewer.view.resize(body.clientWidth, body.clientHeight);
  setThumbs(viewer.thumbs);
  viewerPage();
}
function openViewer(doc) {
  let view;
  try { view = createPreview(doc.format, doc.markdown, doc.name); }
  catch (error) { notify('No se pudo mostrar el documento: ' + (error.message || 'error desconocido') + '.'); return; }
  const dialog = $('#docViewer');
  const body = $('#viewerBody');
  const label = formats[doc.format].label;
  viewer = {view, doc, index:0, thumbs:wide()};
  $('#viewerTitle').textContent = doc.name + '.' + formats[doc.format].extension;
  $('#viewerMeta').textContent = label + ' · ' + cachedReview(doc).summary;
  $('#viewerNote').textContent = doc.format === 'pdf' ? 'Así se verá el PDF al descargarlo.' : 'Vista previa: el diseño final se ajusta al abrir el archivo en ' + (doc.format === 'docx' ? 'Word' : 'PowerPoint') + '.';
  body.dataset.kind = view.kind;
  body.replaceChildren(view.element);
  body.scrollTop = 0;
  $('#viewerThumbs').replaceChildren();
  $('#viewerZoomGroup').hidden = view.kind === 'deck';
  $('#viewerFit').hidden = view.kind !== 'pages';
  $('#viewerPager').hidden = view.count < 2;
  $('#viewerOpen').hidden = doc.format !== 'pdf';
  $('#viewerFull').hidden = !dialog.requestFullscreen;
  $('#viewerZoomValue').textContent = '100%';
  if (!dialog.open) dialog.showModal();
  view.element.addEventListener?.('slidechange', () => { viewerPage(); });
  layoutViewer();
  body.focus();
}
function viewerSetZoom(value) {
  if (!viewer || viewer.view.kind === 'deck') return;
  const {view} = viewer;
  view.zoom = Math.max(0.5, Math.min(3, value));
  $('#viewerZoomValue').textContent = Math.round(view.zoom * 100) + '%';
  view.render();
  viewerPage();
}
function viewerZoom(direction) {
  if (!viewer || viewer.view.kind === 'deck') return;
  const {view} = viewer;
  const current = zoomSteps.indexOf(zoomSteps.reduce((best, step) => Math.abs(step - view.zoom) < Math.abs(best - view.zoom) ? step : best));
  viewerSetZoom(zoomSteps[Math.max(0, Math.min(zoomSteps.length - 1, current + direction))]);
}
function viewerGo(index) {
  if (!viewer) return;
  const {view} = viewer;
  const target = Math.max(0, Math.min(view.count - 1, index));
  if (view.kind === 'deck') view.show(target); else view.goTo(target);
}
async function viewerFullscreen() {
  const dialog = $('#docViewer');
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await dialog.requestFullscreen(); } catch {}
}
async function viewerOpenTab() {
  if (!viewer || viewer.doc.format !== 'pdf') return;
  const popup = window.open('', '_blank');
  try {
    const {blob} = await buildFile('pdf', viewer.doc.name, viewer.doc.markdown);
    const url = URL.createObjectURL(blob);
    if (popup) popup.location.href = url; else location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) { popup?.close(); notify('No se pudo abrir el PDF: ' + (error.message || 'error desconocido') + '.'); }
}
$('#viewerClose').onclick = () => $('#docViewer').close();
$('#docViewer').addEventListener('close', () => { viewer = null; $('#viewerBody').replaceChildren(); $('#viewerThumbs').replaceChildren(); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); });
$('#docViewer').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$('#viewerZoomIn').onclick = () => viewerZoom(1);
$('#viewerZoomOut').onclick = () => viewerZoom(-1);
$('#viewerFit').onclick = () => { if (!viewer || viewer.view.kind !== 'pages') return; viewer.view.fitMode = viewer.view.fitMode === 'page' ? 'width' : 'page'; viewer.view.zoom = 1; $('#viewerZoomValue').textContent = '100%'; $('#viewerFit').title = viewer.view.fitMode === 'page' ? 'Ajustado a la página: pulsa para ajustar al ancho' : 'Ajustado al ancho: pulsa para ajustar a la página'; layoutViewer(); viewerGo(viewer.index); };
$('#viewerNext').onclick = () => viewerGo((viewer?.index ?? 0) + 1);
$('#viewerPrev').onclick = () => viewerGo((viewer?.index ?? 0) - 1);
$('#viewerPageInput').onchange = event => { viewerGo((Number(event.target.value) || 1) - 1); $('#viewerBody').focus(); };
$('#viewerPageInput').onkeydown = event => { if (event.key === 'Enter') event.target.blur(); event.stopPropagation(); };
$('#viewerThumbsToggle').onclick = () => setThumbs(!(viewer?.thumbs));
$('#viewerFull').onclick = () => void viewerFullscreen();
$('#viewerOpen').onclick = () => void viewerOpenTab();
$('#viewerDownload').onclick = event => viewer && downloadDocument(viewer.doc, event.currentTarget);
$('#viewerBody').addEventListener('scroll', () => requestAnimationFrame(viewerPage), {passive:true});
$('#docViewer').addEventListener('keydown', event => {
  if (!viewer || event.target === $('#viewerPageInput')) return;
  const deck = viewer.view.kind === 'deck';
  const key = event.key;
  const handled = () => event.preventDefault();
  if (deck && ['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(key)) { handled(); viewerGo(viewer.index + 1); }
  else if (deck && ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(key)) { handled(); viewerGo(viewer.index - 1); }
  else if (!deck && key === 'PageDown') { handled(); viewerGo(viewer.index + 1); }
  else if (!deck && key === 'PageUp') { handled(); viewerGo(viewer.index - 1); }
  else if (key === 'Home') { handled(); viewerGo(0); }
  else if (key === 'End') { handled(); viewerGo(viewer.view.count - 1); }
  else if (!deck && (key === '+' || key === '=')) { handled(); viewerZoom(1); }
  else if (!deck && key === '-') { handled(); viewerZoom(-1); }
  else if (!deck && key === '0') { handled(); viewerSetZoom(1); }
  else if (key === 'f' || key === 'F') { handled(); void viewerFullscreen(); }
  else if (key === 't' || key === 'T') { handled(); setThumbs(!viewer.thumbs); }
});
// Táctil: pellizco para ampliar, doble toque para alternar el zoom y deslizar para cambiar de diapositiva.
(() => {
  const body = $('#viewerBody');
  let pinch = null, swipe = null, lastTap = 0;
  const distance = touches => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  body.addEventListener('touchstart', event => {
    if (!viewer) return;
    if (event.touches.length === 2 && viewer.view.kind !== 'deck') { pinch = {start:distance(event.touches), zoom:viewer.view.zoom, ratio:1}; swipe = null; }
    else if (event.touches.length === 1) { swipe = {x:event.touches[0].clientX, y:event.touches[0].clientY, time:Date.now()}; }
  }, {passive:true});
  body.addEventListener('touchmove', event => {
    if (pinch && event.touches.length === 2) {
      event.preventDefault();
      pinch.ratio = distance(event.touches) / pinch.start;
      viewer.view.element.style.transformOrigin = '50% 0';
      viewer.view.element.style.transform = 'scale(' + Math.max(0.4, Math.min(3, pinch.ratio)).toFixed(3) + ')';
    }
  }, {passive:false});
  body.addEventListener('touchend', event => {
    if (!viewer) return;
    if (pinch) { const ratio = pinch.ratio, base = pinch.zoom; pinch = null; viewer.view.element.style.transform = ''; if (Math.abs(ratio - 1) > 0.04) viewerSetZoom(base * ratio); return; }
    if (swipe && event.changedTouches.length === 1) {
      const dx = event.changedTouches[0].clientX - swipe.x, dy = event.changedTouches[0].clientY - swipe.y;
      const quick = Date.now() - swipe.time < 600;
      if (viewer.view.kind === 'deck' && quick && Math.abs(dx) > 50 && Math.abs(dy) < 70) viewerGo(viewer.index + (dx < 0 ? 1 : -1));
      else if (viewer.view.kind !== 'deck' && Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        if (Date.now() - lastTap < 320) { viewerSetZoom(viewer.view.zoom > 1.2 ? 1 : 2); lastTap = 0; } else lastTap = Date.now();
      }
      swipe = null;
    }
  });
})();
let resizeFrame = null;
new ResizeObserver(() => { if (!viewer || resizeFrame) return; resizeFrame = requestAnimationFrame(() => { resizeFrame = null; layoutViewer(); }); }).observe($('#viewerBody'));
$('#docViewer').addEventListener('click', event => { const slide = event.target.closest?.('.pv-slide'); if (slide && viewer?.view.kind === 'deck') { const box = slide.getBoundingClientRect(); viewerGo(viewer.index + (event.clientX - box.left < box.width / 3 ? -1 : 1)); } });

const statusLabels = {created:'Documento creado', updated:'Nueva versión', edited:'Cambios aplicados', 'edit-failed':'Cambios no aplicados'};
// Una tarjeta por documento: descarga, resumen de la revisión local y acceso a la revisión con IA.
function documentCards(entry, {latest, live}) {
  const wrap = document.createElement('div');
  wrap.className = 'file-downloads';
  const byName = new Map();
  for (const doc of entry.docs) byName.set(doc.name, doc);
  for (const doc of byName.values()) {
    const card = document.createElement('div');
    card.className = 'doc-card' + (doc.kind === 'edit-failed' ? ' failed' : '');
    const head = document.createElement('div');
    head.className = 'doc-head';
    const title = document.createElement('span');
    const filename = doc.format ? doc.name + '.' + formats[doc.format].extension : doc.name;
    title.append(Object.assign(document.createElement('b'), {textContent:filename}), Object.assign(document.createElement('small'), {textContent:statusLabels[doc.kind] + (doc.format ? ' · ' + formats[doc.format].label : '') + (doc.applied > 1 ? ' (' + doc.applied + ')' : '')}));
    head.append(icon('attach'), title);
    card.append(head);
    const outdated = Boolean(doc.markdown) && !live && latest.get(doc.name) !== doc.markdown;
    if (outdated) card.classList.add('old');
    if (doc.markdown && !live && outdated) {
      card.append(Object.assign(document.createElement('p'), {className:'doc-summary', textContent:'Versión anterior: hay una más reciente más abajo.'}));
    } else if (doc.markdown && !live) {
      const review = cachedReview(doc);
      const failures = doc.errors.map(message => ({level:'error', message}));
      const issues = [...failures, ...review.issues];
      const summary = document.createElement('p');
      summary.className = 'doc-summary';
      summary.textContent = review.summary;
      card.append(summary);
      if (issues.length) {
        const list = document.createElement('ul');
        list.className = 'doc-issues';
        for (const issue of issues.slice(0, 5)) list.append(Object.assign(document.createElement('li'), {className:issue.level, textContent:issue.message}));
        card.append(list);
      } else card.append(Object.assign(document.createElement('p'), {className:'doc-ok', textContent:'✓ Revisión automática: sin problemas'}));
    } else if (doc.errors.length) {
      const list = document.createElement('ul');
      list.className = 'doc-issues';
      for (const message of doc.errors.slice(0, 4)) list.append(Object.assign(document.createElement('li'), {className:'error', textContent:message}));
      card.append(list);
    }
    const actions = document.createElement('div');
    actions.className = 'doc-actions';
    if (doc.markdown) {
      if (!live) {
        const view = Object.assign(document.createElement('button'), {type:'button', className:'doc-view', textContent:'Ver documento'});
        view.setAttribute('aria-label', 'Ver ' + filename + ' en la web');
        view.onclick = () => openViewer(doc);
        actions.append(view);
      }
      const download = Object.assign(document.createElement('button'), {type:'button', className:'file-download', textContent:'Descargar ' + formats[doc.format].label});
      download.onclick = () => downloadDocument(doc, download);
      actions.append(download);
      if (!outdated && !live) {
        const review = Object.assign(document.createElement('button'), {type:'button', className:'doc-review', textContent:'Revisar y mejorar con IA'});
        review.title = 'Astra revisa el documento y propone correcciones (consume una respuesta del modelo).';
        review.disabled = pending.has(activeId);
        review.onclick = () => void requestReview(doc.name);
        actions.append(review);
      }
    }
    card.append(actions);
    wrap.append(card);
  }
  return wrap;
}
// ---- Detalle de la revisión de Gemma 3.0 Astra: insignia + panel desplegable con lo que se comprobó ----
const criterionNames = {relevancia:'Relevancia', completitud:'Completitud', exactitud:'Exactitud', instrucciones:'Instrucciones', claridad:'Claridad'};
const verdictText = {ok:['✓ Revisada', 'Gemma 3.0 Astra comprobó que la respuesta encaja con lo que pediste.'], improved:['✓ Mejorada tras revisarla', 'Gemma 3.0 Astra detectó fallos y los corrigió antes de responderte.'], kept:['✓ Revisada con observaciones', 'Gemma 3.0 Astra revisó la respuesta; quedan observaciones que no pudo resolver.']};
function reflectionDetails(info) {
  const verdict = verdictText[info.verdict] ? info.verdict : 'ok';
  const list = value => Array.isArray(value) ? value.filter(item => typeof item === 'string').slice(0, 8) : [];
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = 'reflection-badge ' + verdict;
  badge.textContent = verdictText[verdict][0];
  badge.title = verdictText[verdict][1] + ' Pulsa para ver los detalles.';
  badge.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('div');
  panel.className = 'reflection-panel';
  panel.hidden = true;
  const section = (title, ...nodes) => { const box = document.createElement('section'); const heading = document.createElement('h4'); heading.textContent = title; box.append(heading, ...nodes); panel.append(box); return box; };
  const rows = (items, className) => { const ul = document.createElement('ul'); for (const [mark, text, extra] of items) { const li = document.createElement('li'); li.className = className(extra); const m = document.createElement('i'); m.textContent = mark; m.setAttribute('aria-hidden', 'true'); li.append(m, text); ul.append(li); } return ul; };
  const intro = document.createElement('p');
  const seconds = Number.isFinite(info.ms) ? ' en ' + (info.ms / 1000).toFixed(1).replace('.', ',') + ' s' : '';
  intro.textContent = verdictText[verdict][1] + (Number.isFinite(info.score) ? ' Puntuación del revisor: ' + String(info.score).replace('.', ',') + '/10.' : '') + (info.rounds ? ' Rondas de mejora: ' + info.rounds + '.' : '') + (seconds ? ' Proceso completo' + seconds + '.' : '');
  panel.append(intro);
  const checklist = Array.isArray(info.checklist) ? info.checklist.filter(item => item && typeof item.text === 'string').slice(0, 12) : [];
  if (checklist.length) section('Lo que pediste', rows(checklist.map(item => [item.ok ? '✓' : '✗', item.text, item.ok]), ok => ok ? 'ok' : 'fail'));
  const checks = Array.isArray(info.checks) ? info.checks.filter(item => item && typeof item.name === 'string' && item.status !== 'skipped').slice(0, 14) : [];
  if (checks.length) section('Comprobaciones automáticas', rows(checks.map(item => [item.status === 'ok' ? '✓' : item.status === 'warn' ? '!' : '✗', item.name, item.status]), status => status));
  const fixed = list(info.fixed), remaining = list(info.remaining), issues = list(info.issues);
  if (fixed.length) section('Corregido', rows(fixed.map(text => ['✓', text, 'ok']), status => status));
  if (remaining.length || (!fixed.length && issues.length)) section('Observaciones', rows((remaining.length ? remaining : issues).map(text => ['!', text, 'warn']), status => status));
  const criteria = Object.entries(info.criteria || {}).filter(([key, value]) => criterionNames[key] && Number.isFinite(value));
  if (criteria.length) {
    const grid = document.createElement('div');
    grid.className = 'reflection-criteria';
    for (const [key, value] of criteria) { const row = document.createElement('div'); const label = document.createElement('span'); label.textContent = criterionNames[key]; const bar = document.createElement('meter'); bar.min = 0; bar.max = 10; bar.value = value; bar.setAttribute('aria-label', criterionNames[key] + ': ' + value + ' de 10'); const number = document.createElement('b'); number.textContent = String(value).replace('.', ','); row.append(label, bar, number); grid.append(row); }
    section('Valoración del revisor', grid);
  }
  badge.onclick = () => { panel.hidden = !panel.hidden; badge.setAttribute('aria-expanded', String(!panel.hidden)); };
  return {badge, panel};
}

function message(role, text, attachments = [], model, web, images = [], webUnavailable = false, entry = null, context = {}) {
  const el = document.createElement('div');
  el.className = 'message ' + role;
  if (role === 'assistant') {
    const name = document.createElement('b');
    name.append(icon('spark'), 'Astra');
    if (webUnavailable) {
      const badge = document.createElement('small');
      badge.className = 'response-model';
      badge.textContent = 'Búsqueda web no disponible en este turno';
      name.append(badge);
    }
    const reflectionPanel = context.reflection && ['ok', 'improved', 'kept'].includes(context.reflection.verdict) ? reflectionDetails(context.reflection) : null;
    if (reflectionPanel) name.append(reflectionPanel.badge);
    el.append(name);
    if (reflectionPanel) el.append(reflectionPanel.panel);
    const body = document.createElement('div');
    body.className = 'answer-body';
    const shown = entry ? entry.text : text;
    body.innerHTML = markdown.render(shown);
    for (const [index, url] of images.entries()) {
      if (typeof url !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(url)) continue;
      const figure = document.createElement('figure');
      figure.className = 'generated-image';
      const image = document.createElement('img');
      image.src = url;
      image.alt = 'Imagen generada por Astra';
      const download = document.createElement('a');
      download.href = url;
      download.download = 'astra-imagen-' + (index + 1) + (url.startsWith('data:image/jpeg') ? '.jpg' : url.startsWith('data:image/webp') ? '.webp' : '.png');
      download.textContent = 'Descargar imagen';
      figure.append(image, download);
      body.append(figure);
    }
    if (web) {
      const badge = document.createElement('small');
      badge.className = 'web-badge';
      badge.textContent = 'Búsqueda web realizada';
      name.append(badge);
      if (web.sources?.length) {
        const heading = document.createElement('h3');
        heading.textContent = 'Fuentes web';
        const sources = document.createElement('ul');
        for (const source of web.sources) {
          if (!/^https?:\/\//i.test(source.url)) continue;
          const item = document.createElement('li');
          const link = document.createElement('a');
          link.href = source.url;
          link.textContent = source.title || source.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          item.append(link);
          sources.append(item);
        }
        body.append(heading, sources);
      }
    }
    if (entry?.docs.length) body.append(documentCards(entry, context));
    for (const table of body.querySelectorAll('table')) {
      const wrap = document.createElement('div');
      wrap.className = 'answer-table';
      wrap.tabIndex = 0;
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', 'Tabla de la respuesta');
      table.replaceWith(wrap);
      wrap.append(table);
    }
    el.append(body);
  } else {
    el.append(document.createTextNode(text));
  }
  for (const filename of attachments) {
    const label = document.createElement('span');
    label.className = 'attached-name';
    label.append(icon('attach'), filename);
    el.append(label);
  }
  list.append(el);
}
function autoMessage(item) {
  const el = document.createElement('div');
  el.className = 'message auto';
  const label = document.createElement('b');
  label.append(icon('spark'), item.label || 'Revisión del documento');
  el.append(label);
  if (item.issues?.length) {
    const items = document.createElement('ul');
    for (const issue of item.issues.slice(0, 4)) items.append(Object.assign(document.createElement('li'), {textContent:issue}));
    el.append(items);
  }
  list.append(el);
}
function render() {
  const chat = chats.find(item => item.id === activeId);
  $('#welcome').hidden = Boolean(chat);
  list.replaceChildren();
  if (chat) {
    const resolved = resolveDocuments(chat.messages);
    const latest = new Map();
    for (const entry of resolved) for (const doc of entry.docs) if (doc.markdown) latest.set(doc.name, doc.markdown);
    chat.messages.forEach((item, index) => {
      if (item.auto) autoMessage(item);
      else if (item.attachments) message(item.role, item.prompt, item.attachments);
      else message(item.role, contentText(item.content), [], item.model, item.web, item.images, item.webUnavailable, item.role === 'assistant' ? resolved[index] : null, {latest, live:false, reflection:item.reflection});
    });
    if (partial.get(activeId)) {
      const live = resolveDocuments([...chat.messages, {role:'assistant', content:partial.get(activeId)}], {partialLast:true}).at(-1);
      message('assistant', partial.get(activeId), [], undefined, undefined, [], false, live, {latest, live:true});
    }
    if (pending.has(activeId) && (!partial.get(activeId) || ['searching','reflecting','improving'].includes(responseState.get(activeId)))) {
      const stage = responseState.get(activeId);
      const searching = stage==='searching';
      const indicator = document.createElement('div');
      indicator.className = 'astra-progress' + (searching ? ' searching' : stage ? ' ' + stage : '');
      indicator.setAttribute('role','status');
      const labels = {searching:'Consultando fuentes web', reflecting:'Revisando mi respuesta…', improving:'Mejorando la respuesta…'};
      indicator.setAttribute('aria-label',labels[stage] || 'Astra está pensando');
      indicator.innerHTML = '<span class="progress-orbit" aria-hidden="true"><i></i><i></i><i></i></span><span class="progress-label"></span><span class="progress-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
      indicator.querySelector('.progress-label').textContent = labels[stage] || (astraVersion === '3.0' ? 'Gemma 3.0 Astra está pensando' : 'Astra está pensando');
      list.append(indicator);
    }
  }
  renderHistory();
  syncForm();
  $('#scroller').scrollTop = $('#scroller').scrollHeight;
}
function syncForm() {
  const generating = pending.has(activeId);
  $('#send').disabled = !generating && (!draft.value.trim() && !files.length);
  $('#send').type = generating ? 'button' : 'submit';
  $('#send').setAttribute('aria-label', generating ? 'Detener generación' : 'Enviar mensaje');
  $('#send').title = generating ? 'Detener generación' : 'Enviar mensaje';
  $('#send').innerHTML = generating ? '<span class="spinner"></span><span class="stop-square"></span>' : '<svg><use href="#up"/></svg>';
  $('#send').onclick = generating ? () => { voice.reset(); pending.get(activeId)?.abort(); } : null;
  $('#files').replaceChildren();
  files.forEach((file, index) => {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = file.name + ' ×';
    remove.setAttribute('aria-label', 'Quitar ' + file.name);
    remove.onclick = () => { files.splice(index, 1); syncForm(); };
    $('#files').append(remove);
  });
  draft.style.height = 'auto';
  draft.style.height = Math.min(draft.scrollHeight, 120) + 'px';
}
function select(id) {
  voice.reset();
  activeId = id;
  draft.value = '';
  files = [];
  notify('');
  document.body.classList.remove('mobile-side');
  render();
}
document.querySelectorAll('.side-toggle').forEach(button => {
  button.onclick = () => document.body.classList.toggle(matchMedia('(max-width:760px)').matches ? 'mobile-side' : 'hidden-side');
});
// ---- Selector de modelo: Gemma 2.1 Astra o Gemma 3.0 Astra (pensamiento reflexivo) ----
function setVersion(version, save = true) {
  astraVersion = version === '3.0' ? '3.0' : '2.1';
  $('#modelName').textContent = astraVersion === '3.0' ? 'Gemma 3.0 Astra' : 'Gemma 2.1 Astra';
  for (const option of document.querySelectorAll('#modelMenu [data-model]')) option.setAttribute('aria-selected', String(option.dataset.model === astraVersion));
  if (save) window.astraConsent?.store(modelKey, astraVersion);
}
function toggleModelMenu(open) {
  const menu = $('#modelMenu');
  menu.hidden = !open;
  $('#modelPick').setAttribute('aria-expanded', String(open));
  if (open) menu.querySelector('[aria-selected=true]')?.focus();
}
$('#modelPick').onclick = () => toggleModelMenu($('#modelMenu').hidden);
document.addEventListener('astra-select-model', event => setVersion(event.detail));
for (const option of document.querySelectorAll('#modelMenu [data-model]')) option.onclick = () => { setVersion(option.dataset.model); toggleModelMenu(false); $('#modelPick').focus(); };
document.addEventListener('click', event => { if (!event.target.closest('.model-picker')) toggleModelMenu(false); });
$('#modelMenu').addEventListener('keydown', event => {
  const options = [...document.querySelectorAll('#modelMenu [data-model]')];
  const at = options.indexOf(document.activeElement);
  if (event.key === 'Escape') { toggleModelMenu(false); $('#modelPick').focus(); }
  else if (event.key === 'ArrowDown') { event.preventDefault(); options[(at + 1) % options.length].focus(); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); options[(at - 1 + options.length) % options.length].focus(); }
});
function setReviewDepth(depth, save = true) {
  reviewDepth = depth === 'deep' ? 'deep' : 'auto';
  $('#reviewDeep').checked = reviewDepth === 'deep';
  if (save) window.astraConsent?.store(reviewKey, reviewDepth);
}
$('#reviewDeep').onchange = event => setReviewDepth(event.target.checked ? 'deep' : 'auto');
try { const saved = window.astraConsent?.allows('preferences') ? localStorage.getItem(modelKey) : null; if (saved) setVersion(saved, false); const depth = window.astraConsent?.allows('preferences') ? localStorage.getItem(reviewKey) : null; if (depth) setReviewDepth(depth, false); } catch {}
document.addEventListener('astra-consent-change', () => { window.astraConsent?.store(modelKey, astraVersion); window.astraConsent?.store(reviewKey, reviewDepth); });
$('#aboutOpen').onclick = () => {
  document.body.classList.remove('mobile-side');
  $('#aboutDialog').showModal();
};
$('#aboutClose').onclick = () => $('#aboutDialog').close();
document.addEventListener('click', event => {
  if (!event.target.closest('.chat-menu')) document.querySelectorAll('.chat-menu[open]').forEach(menu => { menu.open = false; });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') document.querySelectorAll('.chat-menu[open]').forEach(menu => { menu.open = false; menu.querySelector('summary').focus(); });
});
$('#shade').onclick = () => document.body.classList.remove('mobile-side');
document.addEventListener('keydown', event => { if (event.key === 'Escape') document.body.classList.remove('mobile-side'); });
$('#new').onclick = () => { select(null); draft.focus(); };
document.querySelectorAll('.card').forEach(card => {
  card.onclick = () => { draft.value = card.dataset.prompt; syncForm(); draft.focus(); };
});
draft.oninput = syncForm;
draft.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!$('#send').disabled) $('#composer').requestSubmit();
  }
};
$('#attachBtn').onclick = () => $('#upload').click();
$('#upload').onchange = event => {
  const chosen = Array.from(event.target.files);
  event.target.value = '';
  const maxFiles = user?.plan === 'pro' ? 6 : 3;
  if (files.length + chosen.length > maxFiles) return notify('Puedes adjuntar hasta ' + maxFiles + ' archivos por mensaje.' + (maxFiles === 3 ? ' Con PRO, hasta 6.' : ''));
  if (chosen.some(file => legacyTypes.test(file.name))) return notify('Ese formato antiguo no se puede leer. Guárdalo como .docx, .pptx, .xlsx o PDF y vuelve a adjuntarlo.');
  if (chosen.some(file => file.size > (officeTypes.test(file.name) ? 15 : 3) * 1024 * 1024)) return notify('Cada archivo debe pesar como máximo 3 MiB (15 MiB en Word, PowerPoint y Excel).');
  if (chosen.some(file => !/\.(pdf|docx|pptx|xlsx|txt|md|csv|tsv|json|xml|ya?ml|log|html?|png|jpe?g|webp)$/i.test(file.name))) return notify('Elige un archivo PDF, Word, PowerPoint, Excel, de texto, PNG, JPEG o WebP.');
  files.push(...chosen);
  notify('');
  syncForm();
};
function readData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('No se pudo leer ' + file.name + '.'));
    reader.readAsDataURL(file);
  });
}
async function filePart(file) {
  if (/\.(txt|md|csv|tsv|json|xml|ya?ml|log|html?)$/i.test(file.name)) return {type:'text', text: file.name + '\n' + (await file.text()).slice(0, 400_000)};
  if (officeTypes.test(file.name)) {
    try { return {type:'text', text: file.name + '\n' + await extractOfficeText(file.name, await file.arrayBuffer())}; }
    catch (error) { throw new Error(error.message || 'No se pudo leer ' + file.name + '.'); }
  }
  const data = await readData(file);
  if (/\.pdf$/i.test(file.name)) return {type:'file', file:{filename:file.name, file_data:data}};
  return {type:'image_url', image_url:{url:data}};
}
// Pide la respuesta al modelo con el historial compactado (solo la versión vigente de cada documento,
// adjuntos antiguos resumidos) y la añade a la conversación.
async function answerTurn(chat, controller, voiceToken = null, voiceMode = false, reflect = false) {
  const id = chat.id;
  const response = await apiRequest('/api/chat', {
    method:'POST', signal:controller.signal, headers:{'Content-Type':'application/json'},
    body:JSON.stringify({stream:true, ...(voiceMode && {voice:true}), ...(reflect && !voiceMode && {reflect:true, ...(reviewDepth === 'deep' && {depth:'deep'})}), messages:compactForModel(chat.messages)})
  });
  let frame = null;
  const result = await receiveChat(response,delta=>{
    responseState.delete(id);
    partial.set(id,(partial.get(id)||'')+delta);
    if (voiceToken !== null && activeId === id) voice.chunk(delta,voiceToken);
    if(frame===null)frame=requestAnimationFrame(()=>{frame=null;if(activeId===id && pending.get(id)===controller)render();});
  },controller.signal,state=>{
    responseState.set(id,state);
    if(activeId===id)render();
  });
  if (!response.ok || typeof result.text !== 'string') throw new Error(typeof result.error === 'string' ? result.error : 'No se pudo obtener una respuesta.');
  if (controller.signal.aborted) throw new DOMException('Cancelado', 'AbortError');
  partial.delete(id);
  chat.messages.push({role:'assistant', content:result.text, model:result.model, web:result.web, images:result.images, webUnavailable:result.webUnavailable, ...(result.reflection && {reflection:result.reflection})});
  await saveChat(chat);
  return result;
}
// Turno de revisión: el mensaje lo genera la app (no el usuario) y la respuesta debería ser solo cambios (astra-edit).
async function reviewTurn(chat, controller, auto) {
  chat.messages.push({role:'user', content:auto.content, auto:true, label:auto.label, issues:auto.issues});
  if (activeId === chat.id) render();
  try {
    await saveChat(chat);
    await answerTurn(chat, controller);
    return true;
  } catch (error) {
    if (chat.messages.at(-1)?.auto) chat.messages.pop();
    partial.delete(chat.id);
    await saveChat(chat).catch(() => {});
    notify(controller.signal.aborted ? 'Revisión detenida. Se mantiene la versión anterior del documento.' : 'No se pudo completar la revisión; se mantiene la versión anterior.');
    return false;
  }
}
// Revisión automática: solo si el análisis local (gratuito) detecta errores objetivos; una sola ronda para acotar el consumo.
async function autoReview(chat, controller) {
  if (controller.signal.aborted) return;
  const items = reviewMessage(resolveDocuments(chat.messages).at(-1)).filter(item => item.review.errors.length);
  if (!items.length) return;
  const name = items[0].doc.name;
  await reviewTurn(chat, controller, {content:reviewPrompt(items), label:'Revisión automática de «' + name + '»', issues:items.flatMap(item => item.review.errors.map(issue => issue.message))});
}
async function requestReview(name) {
  const chat = chats.find(item => item.id === activeId);
  if (!chat || pending.has(chat.id)) return;
  const resolved = resolveDocuments(chat.messages);
  const doc = resolved.flatMap(entry => entry.docs).filter(item => item.name === name && item.markdown).at(-1);
  if (!doc) return;
  const review = reviewDocument(doc, {request:doc.request});
  const controller = new AbortController();
  pending.set(chat.id, controller);
  notify('');
  render();
  try {
    await reviewTurn(chat, controller, {content:reviewPrompt([{doc, review}], {manual:true, name}), label:'Revisión solicitada de «' + name + '»', issues:[]});
  } finally {
    partial.delete(chat.id);
    responseState.delete(chat.id);
    pending.delete(chat.id);
    if (activeId === chat.id) render();
  }
}
async function submitMessage(event, voiceTurn = false) {
  event.preventDefault();
  if ($('#send').disabled || pending.has(activeId)) return;
  const text = draft.value.trim();

  const attached = files.slice();
  let chat = chats.find(item => item.id === activeId);
  if (!chat) {
    chat = {id:crypto.randomUUID(), title:(text || attached[0].name).slice(0, 60), messages:[]};
    chats.unshift(chat);
    activeId = chat.id;
  }
  const id = chat.id;
  const controller = new AbortController();
  const voiceToken = voice.begin(voiceTurn);
  pending.set(id, controller);
  notify('');
  draft.value = '';
  files = [];
  render();
  try {
    let content = text;
    if (attached.length) {
      content = await Promise.all(attached.map(filePart));
      content.unshift({type:'text', text: text || 'Analiza los archivos adjuntos y resume su contenido.'});
    }
    chat.messages.push({role:'user', content, ...(attached.length && {prompt:text, attachments:attached.map(file => file.name)})});
    if (activeId === id) render();
    await saveChat(chat);
    controller.signal.throwIfAborted();
    await answerTurn(chat, controller, voiceToken, voiceTurn, astraVersion === '3.0');
    await autoReview(chat, controller);
    if(activeId===id)voice.finish(voiceToken);
  } catch (error) {
    if(voice.token===voiceToken)voice.reset();
    if (chat.messages.at(-1)?.role === 'user') chat.messages.pop();
    if (!controller.signal.aborted && !chat.messages.length) chats = chats.filter(item => item.id !== id);
    if (chats.includes(chat)) await saveChat(chat).catch(() => {});
    if (activeId === id) {
      if (!chat.messages.length && !controller.signal.aborted) activeId = null;
      draft.value = text;
      files = attached;
      notify(controller.signal.aborted ? 'Generación detenida. Puedes editar el mensaje y volver a enviarlo.' : error.message || 'No se pudo conectar con Astra. Inténtalo de nuevo.');
    }
  } finally {
    partial.delete(id);
    responseState.delete(id);
    pending.delete(id);
    if (activeId === id || activeId === null) render();
  }
}
$('#composer').onsubmit = event=>{void submitMessage(event);};
const voice = new VoiceController({
  request:apiRequest, error:notify,
  // La última respuesta de Astra ayuda a la transcripción a acertar nombres y términos.
  context:()=>{ const chat = chats.find(item => item.id === activeId); const last = chat?.messages.findLast(item => item.role === 'assistant'); return last ? contentText(last.content).replace(/```[\s\S]*?```/g,' ').replace(/[#*_`>|]/g,' ').slice(-220) : ''; },
  interrupt:()=>pending.get(activeId)?.abort(),
  submit:text=>{
    if (!user || pending.has(activeId)) { voice.reset(); return; }
    draft.value=text; syncForm();
    void submitMessage({preventDefault(){}},true);
  }
});
apiRequest('/api/session').then(readApiResponse).then(result => {
  if (result.user) return startSession(result.user);
}).catch(error => {
  $('#authError').textContent = error.message || 'No se pudo conectar con el servidor.';
  $('#authError').hidden = false;
});
render();
