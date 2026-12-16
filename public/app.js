'use strict';
import { VoiceController } from './voice/controller.js';
import { receiveChat } from './voice/chat-stream.js';
import { extractFiles } from './docs/artifacts.js';
import { buildFile, formats } from './docs/index.js';
import { extractOfficeText, officeTypes, legacyTypes } from './docs/extract.js';

const $ = selector => document.querySelector(selector);
const ns = 'http://www.w3.org/2000/svg';
const historyKey = 'astra-conversations-v1';
let chats = [];
let user = null;
let registering = false;
let ephemeralStorage = false;
const knownKey = 'astra-known-accounts';
const readKnown = () => { try { const value = JSON.parse(localStorage.getItem(knownKey) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
function rememberAccount(email, force = false) {
  const key = String(email).trim().toLowerCase();
  const known = readKnown();
  if (!force && known[key]) return;
  known[key] = Date.now();
  try { localStorage.setItem(knownKey, JSON.stringify(known)); } catch {}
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
      else if (ephemeralStorage) message += ' Si creaste la cuenta antes del último reinicio del servidor, es posible que se haya perdido: vuelve a crearla.';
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
function downloadList(files) {
  const wrap = document.createElement('div');
  wrap.className = 'file-downloads';
  for (const file of files) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'file-download';
    const label = document.createElement('span');
    const filename = file.name + '.' + formats[file.format].extension;
    label.append(Object.assign(document.createElement('b'), {textContent:filename}), Object.assign(document.createElement('small'), {textContent:'Descargar ' + formats[file.format].label}));
    button.append(icon('attach'), label);
    button.onclick = async () => {
      if (button.disabled) return;
      button.disabled = true;
      button.classList.add('busy');
      try {
        const {blob, filename:name} = await buildFile(file.format, file.name, file.markdown);
        const url = URL.createObjectURL(blob);
        const link = Object.assign(document.createElement('a'), {href:url, download:name});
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
    };
    wrap.append(button);
  }
  return wrap;
}
function message(role, text, attachments = [], model, web, images = [], webUnavailable = false) {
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
    el.append(name);
    const body = document.createElement('div');
    body.className = 'answer-body';
    const generated = extractFiles(text);
    body.innerHTML = markdown.render(generated.text);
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
    if (generated.files.length) body.append(downloadList(generated.files));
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
function render() {
  const chat = chats.find(item => item.id === activeId);
  $('#welcome').hidden = Boolean(chat);
  list.replaceChildren();
  if (chat) {
    for (const item of chat.messages) {
      if (item.attachments) message(item.role, item.prompt, item.attachments);
      else message(item.role, contentText(item.content), [], item.model, item.web, item.images, item.webUnavailable);
    }
    if (partial.get(activeId)) message('assistant',partial.get(activeId));
    if (pending.has(activeId) && (!partial.get(activeId) || responseState.get(activeId)==='searching')) {
      const searching = responseState.get(activeId)==='searching';
      const indicator = document.createElement('div');
      indicator.className = 'astra-progress' + (searching ? ' searching' : '');
      indicator.setAttribute('role','status');
      indicator.setAttribute('aria-label',searching?'Buscando en internet':'Astra está pensando');
      indicator.innerHTML = '<span class="progress-orbit" aria-hidden="true"><i></i><i></i><i></i></span><span class="progress-label"></span><span class="progress-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
      indicator.querySelector('.progress-label').textContent = searching ? 'Consultando fuentes web' : 'Astra está pensando';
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
  if (files.length + chosen.length > 3) return notify('Puedes adjuntar hasta 3 archivos por mensaje.');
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
    const response = await apiRequest('/api/chat', {
      method:'POST', signal:controller.signal, headers:{'Content-Type':'application/json'},
      body:JSON.stringify({stream:true,messages:chat.messages.map(({role, content}) => ({role, content}))})
    });
    let frame = null;
    const result = await receiveChat(response,delta=>{
      responseState.delete(id);
      partial.set(id,(partial.get(id)||'')+delta);
      if (activeId === id) voice.chunk(delta,voiceToken);
      if(frame===null)frame=requestAnimationFrame(()=>{frame=null;if(activeId===id && pending.get(id)===controller)render();});
    },controller.signal,state=>{
      responseState.set(id,state);
      if(activeId===id)render();
    });
    if (!response.ok || typeof result.text !== 'string') throw new Error(typeof result.error === 'string' ? result.error : 'No se pudo obtener una respuesta.');
    if (controller.signal.aborted) throw new DOMException('Cancelado', 'AbortError');
    chat.messages.push({role:'assistant', content:result.text, model:result.model, web:result.web, images:result.images, webUnavailable:result.webUnavailable});
    await saveChat(chat);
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
  interrupt:()=>pending.get(activeId)?.abort(),
  submit:text=>{
    if (!user || pending.has(activeId)) { voice.reset(); return; }
    draft.value=text; syncForm();
    void submitMessage({preventDefault(){}},true);
  }
});
apiRequest('/api/session').then(readApiResponse).then(result => {
  ephemeralStorage = result.storage === 'ephemeral';
  $('#authNotice').hidden = !ephemeralStorage;
  if (result.user) return startSession(result.user);
}).catch(error => {
  $('#authError').textContent = error.message || 'No se pudo conectar con el servidor.';
  $('#authError').hidden = false;
});
render();
