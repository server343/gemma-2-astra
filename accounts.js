import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { allowedOrigin, clientAddress } from './deployment.js';
import { planFor, countryFromRequest, createRatesLoader, pricingResponse } from './plans.js';
import { statSync } from 'node:fs';
import path from 'node:path';

const databasePath = process.env.ASTRA_DB || 'astra.sqlite';
// Un volumen declarado en el Dockerfile (VOLUME /data) parece un disco aparte, pero en Render sin disco de pago
// se borra igualmente al reiniciar. Por eso, en Render solo se considera persistente si el propietario lo confirma.
function persistentDisk() {
  try {
    if (process.env.ASTRA_PERSISTENT_DISK === '1') return true;
    if (process.env.RENDER) return false;
    const hosted = process.env.NODE_ENV === 'production';
    return !(hosted && statSync(path.dirname(path.resolve(databasePath))).dev === statSync('/').dev);
  } catch { return true; }
}
export const storageStatus = {persistent: persistentDisk()};
const db = new DatabaseSync(databasePath);
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS chats(user_id TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, messages TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(user_id,id));`);
db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
// En una base ya existente con cuentas, la fecha de creación se desconoce (0) para no dar avisos falsos.
db.prepare("INSERT OR IGNORE INTO meta VALUES('created',?)").run(db.prepare('SELECT COUNT(*) AS n FROM users').get().n ? '0' : String(Date.now()));
export const databaseCreatedAt = Number(db.prepare("SELECT value FROM meta WHERE key='created'").get().value);
export const startedAt = Date.now();
const digest = value => createHash('sha256').update(value).digest('hex');
db.exec('CREATE TABLE IF NOT EXISTS chat_limits(user_id TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL)');
const derivePassword = promisify(scrypt);
const attempts = new Map();
const emailAttempts = new Map();
function throttle(map, key, max) {
  const now = Date.now();
  const recent = (map.get(key) || []).filter(time => time > now - 60_000);
  if (recent.length >= max) throw fail(429,'Demasiados intentos. Espera un minuto.');
  recent.push(now);
  map.set(key, recent);
  if (map.size > 5000) for (const [name, times] of map) if (!times.some(time => time > now - 60_000)) map.delete(name);
}
const fail = (status, message) => Object.assign(new Error(message), {status});
const loadRates = createRatesLoader();
const session = req => {
  const token = /(?:^|;\s*)astra_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  if (!token) return null;
  const row = db.prepare('SELECT users.id, users.email FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token=? AND sessions.expires>?').get(digest(token), Date.now());
  return row ? {...row, plan:planFor(row.email)} : null;
};
export function requireUser(req) {
  const user = session(req);
  if (!user) throw fail(401, 'Inicia sesión para continuar.');
  return user;
}
export function checkChatLimit(userId, perMinute = 20) {
  const window = Math.floor(Date.now() / 60_000);
  const row = db.prepare('INSERT INTO chat_limits VALUES(?,?,1) ON CONFLICT(user_id) DO UPDATE SET count=CASE WHEN window=excluded.window THEN count+1 ELSE 1 END, window=excluded.window RETURNING count').get(userId,window);
  if (row.count > perMinute) throw fail(429,'Has enviado demasiados mensajes. Espera un minuto.');
}
async function body(req, limit = 40 * 1024 * 1024) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw fail(415,'Se requiere JSON.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw fail(413,'El contenido supera el límite.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw fail(400,'Datos no válidos.'); }
}
function cookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', 'astra_session=' + token + '; HttpOnly; SameSite=Strict; Path=/' + secure + '; Max-Age=' + (token ? 2592000 : 0));
}
export async function accountApi(req, res, url) {
  if (!allowedOrigin(req)) throw fail(403,'Origen no permitido.');
  const send = (status, value) => { res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}); res.end(JSON.stringify(value)); };
  if (url.pathname === '/api/pricing' && req.method === 'GET') return send(200, await pricingResponse({country:countryFromRequest(name => req.headers[name]), loadRates}));
  if (url.pathname === '/api/session' && req.method === 'GET') return send(200,{user:session(req) ?? null, dbCreated:databaseCreatedAt, ...(storageStatus.persistent ? {} : {storage:'ephemeral'})});
  if (url.pathname === '/api/logout' && req.method === 'POST') {
    const token = /(?:^|;\s*)astra_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
    cookie(res,''); return send(200,{ok:true});
  }
  if (['/api/register','/api/login'].includes(url.pathname) && req.method === 'POST') {
    throttle(attempts, clientAddress(req), 20);
    const data = await body(req, 4096);
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    const password = typeof data.password === 'string' ? data.password.normalize('NFC') : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 10 || password.length > 256) throw fail(400,'Introduce un correo válido y una contraseña de 10 a 256 caracteres.');
    throttle(emailAttempts, email, 10);
    let user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    if (url.pathname === '/api/register') {
      if (user) throw fail(409,'Ya existe una cuenta con ese correo.');
      const salt = randomBytes(16).toString('hex');
      const hash = (await derivePassword(password,salt,64)).toString('hex');
      try { db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(randomUUID(),email,salt,hash); }
      catch { throw fail(409,'Ya existe una cuenta con ese correo.'); }
      user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    } else {
      const actual = await derivePassword(password,user?.salt || '00000000000000000000000000000000',64);
      if (!user || !timingSafeEqual(actual,Buffer.from(user.hash,'hex'))) throw fail(401,'Correo o contraseña incorrectos.');
    }
    const token = randomBytes(32).toString('hex');
    const oldToken = /(?:^|;\s*)astra_session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    if (oldToken) db.prepare('DELETE FROM sessions WHERE token=?').run(digest(oldToken));
    db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),user.id,Date.now()+2592000000);
    cookie(res,token);
    return send(200,{user:{id:user.id,email:user.email,plan:planFor(user.email)}});
  }
  if (!url.pathname.startsWith('/api/conversations')) return false;
  const user = requireUser(req);
  if (url.pathname === '/api/conversations' && req.method === 'GET') {
    const chats = db.prepare('SELECT id,title,messages FROM chats WHERE user_id=? ORDER BY updated DESC').all(user.id).map(row => ({...row,messages:JSON.parse(row.messages)}));
    return send(200,{chats});
  }
  const match = /^\/api\/conversations\/([0-9a-f-]{36})$/i.exec(url.pathname);
  if (!match) throw fail(404,'Conversación no encontrada.');
  if (req.method === 'DELETE') {
    db.prepare('DELETE FROM chats WHERE user_id=? AND id=?').run(user.id,match[1]);
    return send(200,{ok:true});
  }
  if (req.method === 'PUT') {
    const data = await body(req);
    if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 120 || !Array.isArray(data.messages) || data.messages.length > 200) throw fail(400,'Conversación no válida.');
    const messages = JSON.stringify(data.messages);
    db.prepare('INSERT INTO chats VALUES(?,?,?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET title=excluded.title,messages=excluded.messages,updated=excluded.updated').run(user.id,match[1],data.title.trim(),messages,Date.now());
    return send(200,{ok:true});
  }
  throw fail(405,'Método no permitido.');
}
