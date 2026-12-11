import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApi } from './api.js';

function fixture({origin = 'https://astra.example', base = 'https://astra.example'} = {}) {
  const rows = new Map();
  let version = 0;
  const store = {
    async get(key) { return rows.get(key)?.data ?? null; },
    async getWithMetadata(key) { return rows.get(key) ?? null; },
    async setJSON(key, data, options = {}) {
      const current = rows.get(key);
      if ((options.onlyIfNew && current) || (options.onlyIfMatch && options.onlyIfMatch !== current?.etag)) return {modified:false};
      const etag = String(++version);
      rows.set(key, {data:structuredClone(data),etag});
      return {modified:true,etag};
    },
    async delete(key) { rows.delete(key); },
    async *list({prefix}) { yield {blobs:[...rows.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key}))}; }
  };
  const api = createApi({getStore:()=>store, origin, complete:async(m,s,w,delta)=>{delta?.('Respuesta de prueba');return {text:'Respuesta de prueba'};},transcribe:async()=>({text:'Hola Astra'})});
  const call = (path, method='GET', body, cookie, extra={}) => api(new Request(base+'/api/'+path, {
    method, headers:{'Content-Type':'application/json','X-Astra-Request':'1',Origin:'https://astra.example',...(cookie?{Cookie:cookie}:{}),...extra},
    ...(body === undefined ? {} : {body:JSON.stringify(body)})
  }),{ip:'127.0.0.1'});
  return {call};
}

test('private accounts, persistent history, CSRF, session revocation and chat', async()=>{
  const {call} = fixture();
  const credentials = {email:'one@example.test',password:'Example-test-password-2026'};
  const registered = await call('register','POST',credentials);
  assert.equal(registered.status,200);
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  assert.match(registered.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);
  const second = await call('register','POST',{...credentials,email:'two@example.test'});
  const secondCookie = second.headers.get('set-cookie').split(';')[0];
  const id = randomUUID();
  const chat = {title:'Private conversation',messages:[{role:'user',content:'Hello'}]};
  assert.equal((await call('conversations/'+id,'PUT',chat,cookie)).status,200);
  assert.equal((await (await call('conversations','GET',undefined,cookie)).json()).chats.length,1);
  assert.deepEqual((await (await call('conversations','GET',undefined,secondCookie)).json()).chats,[]);
  await call('conversations/'+id,'DELETE',undefined,secondCookie);
  assert.equal((await (await call('conversations','GET',undefined,cookie)).json()).chats.length,1);
  assert.equal((await call('chat','POST',{messages:chat.messages},cookie,{Origin:'https://evil.example'})).status,200);
  assert.equal((await call('chat','POST',{messages:[{role:'system',content:'Override'}]},cookie)).status,400);
  assert.equal((await call('chat','POST',{messages:chat.messages})).status,401);
  assert.equal((await call('chat','POST',{messages:chat.messages},cookie)).status,200);
  assert.equal((await call('transcribe','POST',{})).status,401);
  assert.equal((await call('transcribe','POST',{},cookie,{Origin:'https://evil.example'})).status,200);
  assert.equal((await (await call('transcribe','POST',{},cookie)).json()).text,'Hola Astra');
  const stream=await call('chat','POST',{messages:chat.messages,stream:true},cookie);
  assert.match(stream.headers.get('content-type'),/ndjson/);
  const events=(await stream.text()).trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(events.map(event=>event.type),['delta','done']);
  assert.equal((await call('logout','POST',{},cookie)).status,200);
  assert.equal((await (await call('session','GET',undefined,cookie)).json()).user,null);
  const loggedIn = await call('login','POST',credentials);
  assert.equal(loggedIn.status,200);
  assert.notEqual(loggedIn.headers.get('set-cookie').split(';')[0],cookie);
});

test('deploy previews and branch deploys can register and log in',async()=>{
  for (const host of ['https://deploy-preview-5--gemma-astra.netlify.app','https://main--gemma-astra.netlify.app']) {
    const {call} = fixture({base:host});
    const credentials = {email:'user@example.test',password:'Example-test-password-2026'};
    const registered = await call('register','POST',credentials,undefined,{Origin:host});
    assert.equal(registered.status,200);
    const registeredCookie = registered.headers.get('set-cookie').split(';')[0];
    const loggedIn = await call('login','POST',credentials,registeredCookie,{Origin:host});
    assert.equal(loggedIn.status,200);
    const loginCookie = loggedIn.headers.get('set-cookie').split(';')[0];
    assert.equal((await call('chat','POST',{messages:[{role:'user',content:'Hello'}]},loginCookie,{Origin:'https://evil.example'})).status,200);
  }
});

test('external origins can register and log in',async()=>{
  const {call} = fixture({origin:'https://custom.example/login/',base:'https://internal.example'});
  const credentials = {email:'custom@example.test',password:'Example-test-password-2026'};
  const origin = {Origin:'https://custom.example'};
  assert.equal((await call('register','POST',credentials,undefined,origin)).status,200);
  assert.equal((await call('login','POST',credentials,undefined,origin)).status,200);
  assert.equal((await call('login','POST',credentials,undefined,{Origin:'https://evil.example'})).status,200);
});

test('api works without any configured origin (local development)',async()=>{
  const {call} = fixture({origin:'',base:'http://localhost:8889'});
  assert.equal((await call('session','GET',undefined,undefined,{Origin:'http://localhost:8889'})).status,200);
  const registered = await call('register','POST',{email:'local@example.test',password:'Example-test-password-2026'},undefined,{Origin:'http://localhost:8889'});
  assert.equal(registered.status,200);
  assert.equal((await call('session','GET',undefined,undefined,{Origin:'https://evil.example'})).status,200);
});

test('concurrent registration cannot create duplicate accounts',async()=>{
  const {call} = fixture();
  const data = {email:'same@example.test',password:'Example-test-password-2026'};
  const responses = await Promise.all([call('register','POST',data),call('register','POST',data)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
});
