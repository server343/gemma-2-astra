import { accountApi, requireUser, checkChatLimit } from './accounts.js';
import { createRouter } from './router.js';
import { chatStream } from './completion-stream.js';
import { transcribeAudio, synthesizeSpeech, synthesizeAdvanced, voiceConfig, advancedConfig, serverVoice } from './speech.js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { allowedOrigin, clientAddress, securityHeaders } from './deployment.js';
import { createApi } from './netlify/lib/api.js';
import { kvFromEnvironment } from './kv-store.js';
import { storageStatus, databaseCreatedAt, startedAt } from './accounts.js';
import { limitsFor } from './plans.js';
import { withReflection } from './reflection.js';

const publicRoot = fileURLToPath(new URL('./public/', import.meta.url));
const complete = createRouter();
const reflective = withReflection(complete, {log:message => console.warn('[Astra] ' + message)});
const depthOf = payload => payload.reflect === true && payload.depth === 'deep' ? 'deep' : undefined; // intensidad de revisión pedida por el usuario
const remoteStore = kvFromEnvironment();
const remoteApi = remoteStore && createApi({getStore:() => remoteStore, complete});
// Convierte la petición de Node en una Request estándar y devuelve la Response al cliente.
async function serveRemote(req, res) {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Readable.toWeb(req);
  const request = new Request(url, {method:req.method, headers:req.headers, signal:controller.signal, ...(body && {body, duplex:'half'})});
  const response = await remoteApi(request, {ip:clientAddress(req)});
  const headers = {};
  for (const [name, value] of response.headers) if (name !== 'set-cookie') headers[name] = value;
  const cookies = response.headers.getSetCookie?.() || [];
  res.writeHead(response.status, cookies.length ? {...headers, 'Set-Cookie':cookies} : headers);
  if (!response.body) return res.end();
  res.flushHeaders();
  await pipeline(Readable.fromWeb(response.body), res);
}
console.log(remoteStore ? 'Almacenamiento: Redis remoto (persistente).' : 'Almacenamiento: SQLite local' + (storageStatus.persistent ? '.' : ' — ATENCIÓN: este disco parece efímero; las cuentas se perderán al reiniciar. Configura un volumen en /data o UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN.'));
const browserLibraries = new Map([
  ['/vendor/markdown.js', 'markdown-it/dist/browser/markdown-it.umd.min.js']
]);
const fileLimit = 3 * 1024 * 1024;
const bodyLimit = 40 * 1024 * 1024;
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

function json(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function validPart(part) {
  if (part?.type === 'text') return typeof part.text === 'string' && part.text.length <= fileLimit + 4096;
  const image = part?.type === 'image_url';
  if (!image && (part?.type !== 'file' || typeof part.file?.filename !== 'string')) return false;
  const data = image ? part.image_url?.url : part.file.file_data;
  if (typeof data !== 'string' || data.length > Math.ceil(fileLimit / 3) * 4 + 128) return false;
  const comma = data.indexOf(',');
  if (comma < 0 || !/^data:(image\/(png|jpeg|webp)|application\/pdf);base64$/.test(data.slice(0, comma))) return false;
  return data.startsWith(image ? 'data:image/' : 'data:application/pdf') && /^[A-Za-z0-9+/]+={0,2}$/.test(data.slice(comma + 1));
}

async function chat(req, res, user) {
  if (!allowedOrigin(req)) throw problem(403, 'Origen no permitido.');
  checkChatLimit(user.id, limitsFor(user.plan).chatPerMinute);
  if (!req.headers['content-type']?.startsWith('application/json')) throw problem(415, 'Se requiere una petición JSON.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > bodyLimit) throw problem(413, 'La conversación supera el límite. Abre un chat nuevo.');
    chunks.push(chunk);
  }
  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw problem(400, 'El mensaje no tiene un formato válido.'); }
  const messages = payload?.messages;
  if (!Array.isArray(messages) || !messages.length || messages.length > 200 ||
      messages.at(-1)?.role !== 'user' || messages.some(m => !['user', 'assistant'].includes(m?.role) ||
      !(typeof m.content === 'string' ? m.content.trim() && m.content.length <= fileLimit + 4096 :
        m.role === 'user' && Array.isArray(m.content) && m.content.length > 0 && m.content.length <= 8 && m.content.every(validPart)))) {
    throw problem(400, 'Revisa los mensajes y el formato de los adjuntos.');
  }
  const allowedFiles = limitsFor(user.plan).filesPerMessage;
  const sentFiles = Array.isArray(messages.at(-1).content) ? messages.at(-1).content.length - 1 : 0;
  if (sentFiles > allowedFiles) throw problem(403, 'Tu plan permite hasta ' + allowedFiles + ' archivos por mensaje.' + (user.plan === 'free' ? ' Con PRO puedes adjuntar hasta ' + limitsFor('pro').filesPerMessage + '.' : ''));
  if (!process.env.OPENROUTER_API_KEY && !process.env.NVIDIA_API_KEY && !process.env.GROQ_API_KEY) throw problem(503, 'Configura una clave API en el servidor.');
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const timer = setTimeout(() => controller.abort(), 20 * 60_000); // solo evita procesos colgados: no limita el tiempo de pensar
  // Gemma 3.0 Astra (reflect:true): borrador, revisión y mejora con los mismos modelos.
  const runner = payload.reflect === true ? reflective : complete;
  try {
    if (payload.stream === true) {
      res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});
      res.flushHeaders();
      await pipeline(Readable.fromWeb(chatStream(runner,messages,controller.signal,20 * 60_000,{voice:payload.voice === true, depth:depthOf(payload)})),res);
      return;
    }
    json(res, 200, await runner(messages, controller.signal, true, undefined, {voice:payload.voice === true, depth:depthOf(payload)}));
  } catch (error) {
    if (error.status) throw error;
    throw problem(503, controller.signal.aborted ? 'Se ha agotado el tiempo de espera.' : 'Los modelos no han podido responder ahora mismo. Inténtalo de nuevo en unos segundos.');
  } finally { clearTimeout(timer); }
}

const server = http.createServer(async (req, res) => {
  try {
    securityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, {ok:true, storage:remoteStore ? 'remote' : storageStatus.persistent ? 'disk' : 'ephemeral', ...(remoteStore ? {} : {databaseCreatedAt:new Date(databaseCreatedAt).toISOString()}), startedAt:new Date(startedAt).toISOString()});
    if (remoteApi && url.pathname.startsWith('/api/')) {
      try { return await serveRemote(req, res); }
      catch (error) { if (!res.headersSent) return json(res, 503, {error:'El servicio no está disponible en este momento. Inténtalo de nuevo.'}); throw error; }
    }
    if (url.pathname === '/api/chat' && req.method === 'POST') { return await chat(req, res, requireUser(req)); }
    if (url.pathname === '/api/voice' && req.method === 'GET') { const {neural, provider, voices} = voiceConfig(); const {available, model} = advancedConfig(); return json(res, 200, {neural, provider, voices, advanced:{available, model}}); }
    // Diagnóstico del enrutador de voz (solo con sesión iniciada): qué modelos están listos y por qué otros están en pausa.
    if (url.pathname === '/api/voice/status' && req.method === 'GET') { requireUser(req); return json(res, 200, {provider:voiceConfig().provider, routes:serverVoice.status()}); }
    if (url.pathname === '/api/speak' && req.method === 'POST') {
      if (!allowedOrigin(req)) throw problem(403,'Origen no permitido.');
      const user = requireUser(req);
      checkChatLimit('speak:' + user.id, limitsFor(user.plan).speakPerMinute);
      if (!req.headers['content-type']?.startsWith('application/json')) throw problem(415,'Se requiere JSON.');
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 8192) throw problem(413,'Texto demasiado largo.'); chunks.push(chunk); }
      let data; try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw problem(400,'Datos no válidos.'); }
      const controller = new AbortController();
      res.on('close',()=>controller.abort());
      const {audio, type} = data?.advanced === true ? await synthesizeAdvanced(data, controller.signal) : await synthesizeSpeech(data, controller.signal);
      res.writeHead(200, {'Content-Type':type, 'Cache-Control':'no-store', 'Content-Length':audio.length});
      return res.end(audio);
    }
    if (url.pathname === '/api/transcribe' && req.method === 'POST') {
      if (!allowedOrigin(req)) throw problem(403,'Origen no permitido.');
      { const user = requireUser(req); checkChatLimit('stt:' + user.id, limitsFor(user.plan).sttPerMinute); }
      if (!req.headers['content-type']?.startsWith('application/json')) throw problem(415,'Se requiere JSON.');
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 4_500_000) throw problem(413,'Audio demasiado largo.'); chunks.push(chunk); }
      let data; try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch { throw problem(400,'Audio no válido.'); }
      const controller = new AbortController();
      res.on('close',()=>controller.abort());
      return json(res,200,await transcribeAudio(data,controller.signal));
    }
    if (url.pathname.startsWith('/api/')) {
      const handled = await accountApi(req, res, url);
      if (handled === false) throw problem(404, 'Recurso no encontrado.');
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) throw problem(405, 'Método no permitido.');
    if (browserLibraries.has(url.pathname)) {
      const script = await readFile(new URL('./node_modules/' + browserLibraries.get(url.pathname), import.meta.url));
      res.writeHead(200, { 'Content-Type': mime['.js'] });
      return res.end(req.method === 'HEAD' ? undefined : script);
    }
    const file = path.resolve(publicRoot, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (path.relative(publicRoot, file).startsWith('..') || !mime[path.extname(file)]) throw problem(404, 'Archivo no encontrado.');
    const content = await readFile(file).catch(() => { throw problem(404, 'Archivo no encontrado.'); });
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch (err) {
    if (!res.destroyed && !res.headersSent) json(res, err.status || 500, { error: err.status ? err.message : 'Error interno.' });
  }
});

server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => console.log('Gemma 2.1-Astra en el puerto ' + server.address().port));
