import { accountApi, requireUser, checkChatLimit } from './accounts.js';
import { createRouter } from './router.js';
import { chatStream } from './completion-stream.js';
import { transcribeAudio } from './speech.js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { allowedOrigin, securityHeaders } from './deployment.js';

const publicRoot = fileURLToPath(new URL('./public/', import.meta.url));
const complete = createRouter();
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
  checkChatLimit(user.id);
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
  if (!process.env.OPENROUTER_API_KEY && !process.env.NVIDIA_API_KEY && !process.env.GROQ_API_KEY) throw problem(503, 'Configura una clave API en el servidor.');
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    if (payload.stream === true) {
      res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});
      res.flushHeaders();
      await pipeline(Readable.fromWeb(chatStream(complete,messages,controller.signal,120_000)),res);
      return;
    }
    json(res, 200, await complete(messages, controller.signal, true));
  } catch (error) {
    if (error.status) throw error;
    throw problem(503, controller.signal.aborted ? 'Se ha agotado el tiempo de espera.' : 'No se ha podido conectar con OpenRouter.');
  } finally { clearTimeout(timer); }
}

const server = http.createServer(async (req, res) => {
  try {
    securityHeaders(res);
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, {ok:true});
    if (url.pathname === '/api/chat' && req.method === 'POST') { return await chat(req, res, requireUser(req)); }
    if (url.pathname === '/api/transcribe' && req.method === 'POST') {
      if (!allowedOrigin(req)) throw problem(403,'Origen no permitido.');
      checkChatLimit(requireUser(req).id);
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

server.listen(Number(process.env.PORT || 3000), process.env.HOST || '127.0.0.1', () => console.log('Gemma 2.0-Astra en el puerto ' + server.address().port));
