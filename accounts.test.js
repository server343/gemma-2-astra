import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const directory = mkdtempSync(path.join(tmpdir(), 'astra-accounts-'));
process.env.ASTRA_DB = path.join(directory, 'test.sqlite');
const {accountApi, databaseCreatedAt, storageStatus} = await import('./accounts.js');
const server = http.createServer(async (req, res) => {
  try { if ((await accountApi(req, res, new URL(req.url, 'http://x'))) === false) { res.writeHead(404); res.end('{}'); } }
  catch (error) { res.writeHead(error.status || 500, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:error.message})); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
test.after(() => { server.close(); rmSync(directory, {recursive:true, force:true}); });

const call = (route, body, {cookie, ip = '10.0.0.1', method = body ? 'POST' : 'GET'} = {}) => fetch(base + '/api/' + route, {
  method, headers:{'Content-Type':'application/json', 'X-Astra-Request':'1', 'CF-Connecting-IP':ip, ...(cookie && {Cookie:cookie})}, ...(body && {body:JSON.stringify(body)})
});
const cookieOf = response => response.headers.get('set-cookie').split(';')[0];

test('register then login works, with case, spaces and plus addressing normalised', async () => {
  const password = 'clave-segura-2026';
  const registered = await call('register', {email:'  Ana.Perez+astra@Example.COM ', password});
  assert.equal(registered.status, 200);
  const cookie = cookieOf(registered);
  assert.equal((await (await call('session', undefined, {cookie})).json()).user.email, 'ana.perez+astra@example.com');
  assert.equal((await call('register', {email:'ana.perez+astra@example.com', password})).status, 409);
  for (const email of ['ana.perez+astra@example.com', 'ANA.PEREZ+ASTRA@EXAMPLE.COM', ' ana.perez+astra@example.com ']) {
    const login = await call('login', {email, password});
    assert.equal(login.status, 200, email);
    assert.equal((await call('conversations', undefined, {cookie:cookieOf(login)})).status, 200);
  }
  assert.equal((await call('login', {email:'ana.perez+astra@example.com', password:'otra-clave-distinta'})).status, 401);
  assert.equal((await call('login', {email:'nadie@example.com', password})).status, 401);
  assert.equal((await call('logout', {}, {cookie})).status, 200);
  assert.equal((await (await call('session', undefined, {cookie})).json()).user, null);
});

test('passwords are Unicode-normalised so the same text typed on any device matches', async () => {
  const composed = 'contraseña-larga-é-2026';
  assert.equal((await call('register', {email:'uni@example.com', password:composed})).status, 200);
  assert.equal((await call('login', {email:'uni@example.com', password:composed.normalize('NFD')})).status, 200);
});

test('spaces and symbols are accepted in passwords and short or oversized ones are rejected', async () => {
  const spaced = '  frase con espacios y símbolos !"·$%&  ';
  assert.equal((await call('register', {email:'sp@example.com', password:spaced})).status, 200);
  assert.equal((await call('login', {email:'sp@example.com', password:spaced})).status, 200);
  assert.equal((await call('login', {email:'sp@example.com', password:spaced.trim()})).status, 401);
  assert.equal((await call('register', {email:'short@example.com', password:'corta'})).status, 400);
  assert.equal((await call('register', {email:'big@example.com', password:'x'.repeat(257)})).status, 400);
  assert.equal((await call('register', {email:'no-es-un-correo', password:'clave-segura-2026'})).status, 400);
});

test('login attempts are limited per client address and per email, not shared by everyone', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await call('login', {email:'victima@example.com', password:'clave-incorrecta-' + i}, {ip:'20.0.0.' + i})).status, 401);
  assert.equal((await call('login', {email:'victima@example.com', password:'otra-mas-12345'}, {ip:'20.0.1.1'})).status, 429);
  let blocked = 0;
  for (let i = 0; i < 25; i++) if ((await call('login', {email:'user' + i + '@example.com', password:'clave-incorrecta-1'}, {ip:'30.0.0.1'})).status === 429) blocked++;
  assert.ok(blocked >= 4);
  assert.equal((await call('login', {email:'ana.perez+astra@example.com', password:'clave-segura-2026'}, {ip:'40.0.0.1'})).status, 200);
});

test('the session reports when the database was created so the client can explain lost accounts', async () => {
  const body = await (await call('session', undefined, {ip:'50.0.0.1'})).json();
  assert.equal(body.dbCreated, databaseCreatedAt);
  assert.ok(databaseCreatedAt > Date.now() - 60_000);
  assert.equal(storageStatus.persistent, true);
});
