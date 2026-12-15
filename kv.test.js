import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createKvStore, compareAndSet, kvFromEnvironment } from './kv-store.js';
import { createApi } from './netlify/lib/api.js';
import { clientAddress } from './deployment.js';

// Redis mínimo en memoria con la misma API REST que Upstash.
function fakeRedis() {
  const data = new Map();
  const calls = [];
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer secret');
    const [name, ...args] = JSON.parse(options.body);
    calls.push([name, ...args]);
    const reply = result => new Response(JSON.stringify({result}), {status:200});
    switch (name) {
      case 'GET': return reply(data.get(args[0]) ?? null);
      case 'SET': {
        if (args.includes('NX') && data.has(args[0])) return reply(null);
        data.set(args[0], args[1]);
        return reply('OK');
      }
      case 'DEL': return reply(data.delete(args[0]) ? 1 : 0);
      case 'EVAL': {
        assert.equal(args[0], compareAndSet);
        const [, , key, value, etag] = args;
        const current = data.get(key);
        if (!current || JSON.parse(current).e !== etag) return reply(0);
        data.set(key, value);
        return reply(1);
      }
      case 'SCAN': {
        const pattern = args[2].replace(/\\(.)/g, '$1').replace(/\*$/, '');
        const keys = [...data.keys()].filter(key => key.startsWith(pattern));
        return args[0] === '0' ? reply(['7', keys.slice(0, 1)]) : reply(['0', keys.slice(1)]);
      }
      default: return new Response(JSON.stringify({error:'ERR unknown'}), {status:400});
    }
  };
  return {fetchImpl, calls, data};
}

test('KV store implements conditional writes, versions, listing and expiry', async () => {
  const redis = fakeRedis();
  const store = createKvStore({url:'https://kv.example', token:'secret', fetchImpl:redis.fetchImpl});
  assert.equal(await store.get('missing'), null);
  assert.equal((await store.setJSON('users/a', {n:1}, {onlyIfNew:true})).modified, true);
  assert.equal((await store.setJSON('users/a', {n:2}, {onlyIfNew:true})).modified, false);
  const current = await store.getWithMetadata('users/a');
  assert.deepEqual(current.data, {n:1});
  assert.equal((await store.setJSON('users/a', {n:3}, {onlyIfMatch:'otra-version'})).modified, false);
  assert.equal((await store.setJSON('users/a', {n:3}, {onlyIfMatch:current.etag})).modified, true);
  assert.deepEqual(await store.get('users/a'), {n:3});
  await store.setJSON('sessions/x', {ok:true});
  await store.setJSON('limits/y', {count:1});
  assert.deepEqual(redis.calls.filter(call => call[0] === 'SET' && /sessions|limits/.test(call[1])).map(call => call.slice(3)), [['EX', String(8 * 86400)], ['EX', '180']]);
  await store.setJSON('chats/u1/c1', {n:1});
  await store.setJSON('chats/u1/c2', {n:2});
  await store.setJSON('chats/u2/c3', {n:3});
  const listed = [];
  for await (const page of store.list({prefix:'chats/u1/', paginate:true})) listed.push(...page.blobs.map(blob => blob.key));
  assert.deepEqual(listed.sort(), ['chats/u1/c1', 'chats/u1/c2']);
  await store.delete('users/a');
  assert.equal(await store.get('users/a'), null);
});

test('KV failures surface as service errors, not as wrong credentials', async () => {
  const store = createKvStore({url:'https://kv.example', token:'secret', fetchImpl:async () => new Response('{"error":"down"}', {status:500})});
  const api = createApi({getStore:() => store, complete:async () => ({text:'x'})});
  const response = await api(new Request('https://astra.example/api/login', {method:'POST', headers:{'Content-Type':'application/json', 'X-Astra-Request':'1'}, body:JSON.stringify({email:'a@b.co', password:'password1234'})}), {ip:'1.1.1.1'});
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /no está disponible/);
});

test('accounts and conversations survive a server restart when stored in the KV', async () => {
  const redis = fakeRedis();
  const server = () => createApi({getStore:() => createKvStore({url:'https://kv.example', token:'secret', fetchImpl:redis.fetchImpl}), complete:async () => ({text:'x'})});
  const call = (api, path, method = 'GET', body, cookie) => api(new Request('https://astra.example/api/' + path, {method, headers:{'Content-Type':'application/json', 'X-Astra-Request':'1', ...(cookie && {Cookie:cookie})}, ...(body && {body:JSON.stringify(body)})}), {ip:'9.9.9.9'});
  const credentials = {email:'Ana@Example.com', password:'una-clave-larga-2026'};
  const first = server();
  const registered = await call(first, 'register', 'POST', credentials);
  assert.equal(registered.status, 200);
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  const id = randomUUID();
  assert.equal((await call(first, 'conversations/' + id, 'PUT', {title:'Hola', messages:[{role:'user', content:'Hola'}]}, cookie)).status, 200);

  const restarted = server(); // proceso nuevo, mismo almacén remoto
  assert.equal((await (await call(restarted, 'session', 'GET', undefined, cookie)).json()).user.email, 'ana@example.com');
  const login = await call(restarted, 'login', 'POST', {...credentials, email:'ana@example.com'});
  assert.equal(login.status, 200);
  const chats = (await (await call(restarted, 'conversations', 'GET', undefined, login.headers.get('set-cookie').split(';')[0])).json()).chats;
  assert.equal(chats.length, 1);
  assert.equal((await call(restarted, 'login', 'POST', {...credentials, password:'otra-clave-distinta'})).status, 401);
});

test('configuration and client address helpers', () => {
  assert.equal(kvFromEnvironment({}), null);
  assert.ok(kvFromEnvironment({UPSTASH_REDIS_REST_URL:'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN:'t'}));
  assert.throws(() => kvFromEnvironment({UPSTASH_REDIS_REST_URL:'http://x', UPSTASH_REDIS_REST_TOKEN:'t'}), /https/);
  assert.equal(clientAddress({headers:{'x-forwarded-for':'8.8.8.8, 10.0.0.1'}, socket:{remoteAddress:'10.0.0.2'}}), '10.0.0.1');
  assert.equal(clientAddress({headers:{'x-forwarded-for':'6.6.6.6'}, socket:{}}), '6.6.6.6');
  assert.equal(clientAddress({headers:{}, socket:{remoteAddress:'127.0.0.1'}}), '127.0.0.1');
});
