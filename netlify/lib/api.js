import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { securityHeaders } from '../../deployment.js';
import { chatStream } from '../../completion-stream.js';
import { transcribeAudio, synthesizeSpeech, synthesizeAdvanced, voiceConfig, advancedConfig } from '../../speech.js';
import { withReflection } from '../../reflection.js';
import { planFor, limitsFor, countryFromRequest, createRatesLoader, pricingResponse } from '../../plans.js';

const derive = promisify(scrypt);
const proFiles = () => limitsFor('pro').filesPerMessage;
const hash = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-astra_session';
const sessionLife = 7 * 86400_000;
const error = (status, message) => Object.assign(new Error(message), {status});
const headers = () => {
  const values = new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  securityHeaders({setHeader:(key,value) => values.set(key,value)});
  values.set('Strict-Transport-Security','max-age=31536000');
  return values;
};
const cookie = (token, seconds = sessionLife / 1000) => cookieName + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + seconds;

async function readBody(request, limit = 4_500_000) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw error(415,'Se requiere JSON.');
  if (Number(request.headers.get('content-length')) > limit) throw error(413,'El contenido supera el límite. Reduce los adjuntos.');
  const reader = request.body?.getReader();
  if (!reader) throw error(400,'Faltan datos.');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw error(413,'El contenido supera el límite. Reduce los adjuntos.'); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid object');
    return data;
  }
  catch { throw error(400,'Los datos enviados no son válidos.'); }
}

function validContent(content) {
  if (typeof content === 'string') return content.trim().length > 0 && content.length <= 1_000_000;
  return Array.isArray(content) && content.length > 0 && content.length <= 8 && content.every(part => {
    if (part?.type === 'text') return typeof part.text === 'string' && part.text.length <= 1_000_000;
    const url = part?.type === 'image_url' ? part.image_url?.url : part?.type === 'file' ? part.file?.file_data : null;
    if (typeof url !== 'string' || url.length > 4_300_000) return false;
    return part.type === 'image_url'
      ? /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url)
      : typeof part.file.filename === 'string' && /^data:application\/pdf;base64,[A-Za-z0-9+/]+=*$/.test(url);
  });
}
function validMessages(messages) {
  return Array.isArray(messages) && messages.length <= 200 &&
    messages.every(message => message && ['user','assistant'].includes(message.role) && validContent(message.content));
}

// Conditional writes prevent simultaneous requests from bypassing the counter.
async function limit(store, identity, maximum, now) {
  const key = 'limits/' + hash(identity);
  const window = Math.floor(now / 60_000);
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await store.getWithMetadata(key,{type:'json'});
    const count = current?.data.window === window ? current.data.count + 1 : 1;
    if (count > maximum) throw error(429,'Demasiadas solicitudes. Espera un minuto.');
    const result = await store.setJSON(key,{window,count},current ? {onlyIfMatch:current.etag} : {onlyIfNew:true});
    if (result.modified) return;
  }
  throw error(429,'Hay demasiadas solicitudes simultáneas. Inténtalo en un momento.');
}

export function createApi({getStore, complete, origin, now = Date.now, transcribe = transcribeAudio, speak = synthesizeSpeech, speakAdvanced = synthesizeAdvanced, rates = createRatesLoader({now})}) {
  const reflective = withReflection(complete);
  const depthOf = data => data.reflect === true && data.depth === 'deep' ? 'deep' : undefined;
  return async (request, context = {}) => {
    const responseHeaders = headers();
    const send = (status, data) => new Response(JSON.stringify(data),{status,headers:responseHeaders});
    try {
      const path = new URL(request.url).pathname;
      if (!['GET','HEAD'].includes(request.method) && request.headers.get('x-astra-request') !== '1') throw error(403,'Petición no permitida.');
      const store = getStore();
      const sessionToken = new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})(?:;|$)').exec(request.headers.get('cookie') || '')?.[1];
      const session = sessionToken ? await store.get('sessions/' + hash(sessionToken),{type:'json'}) : null;
      const user = session && session.expires > now() ? {id:session.userId,email:session.email,plan:planFor(session.email)} : null;
      const limits = limitsFor(user?.plan);
      if (path === '/api/session' && request.method === 'GET') return send(200,{user});
      if (path === '/api/logout' && request.method === 'POST') {
        if (sessionToken) await store.delete('sessions/' + hash(sessionToken));
        responseHeaders.set('Set-Cookie',cookie('',0));
        return send(200,{ok:true});
      }
      if (path === '/api/pricing' && request.method === 'GET') return send(200,await pricingResponse({country:countryFromRequest(name => request.headers.get(name),context),loadRates:rates}));
      if (path === '/api/voice' && request.method === 'GET') { const {neural, provider, voices} = voiceConfig(); const {available, model} = advancedConfig(); return send(200,{neural, provider, voices, advanced:{available, model}}); }
      if (['/api/login','/api/register'].includes(path) && request.method === 'POST') {
        const address = context.ip || 'unknown';
        await limit(store,'auth-ip:' + address,20,now());
        const data = await readBody(request,4096);
        const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
        const password = typeof data.password === 'string' ? data.password.normalize('NFC') : '';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 10 || password.length > 256) throw error(400,'Introduce un correo válido y una contraseña de 10 a 256 caracteres.');
        await limit(store,'auth-email:' + email,10,now());
        const key = 'users/' + hash(email);
        let account = await store.get(key,{type:'json'});
        if (path === '/api/register') {
          if (account) throw error(409,'No se pudo crear la cuenta. Si ya te registraste, inicia sesión.');
          const salt = randomBytes(16).toString('hex');
          const passwordHash = (await derive(password,salt,64)).toString('hex');
          account = {id:randomUUID(),email,salt,hash:passwordHash};
          if (!(await store.setJSON(key,account,{onlyIfNew:true})).modified) throw error(409,'No se pudo crear la cuenta. Si ya te registraste, inicia sesión.');
        } else {
          const actual = await derive(password,account?.salt || '00000000000000000000000000000000',64);
          if (!account || !timingSafeEqual(actual,Buffer.from(account.hash,'hex'))) throw error(401,'Correo o contraseña incorrectos.');
        }
        const token = randomBytes(32).toString('hex');
        await store.setJSON('sessions/' + hash(token),{userId:account.id,email:account.email,expires:now()+sessionLife});
        if (sessionToken) await store.delete('sessions/' + hash(sessionToken));
        responseHeaders.set('Set-Cookie',cookie(token));
        return send(200,{user:{id:account.id,email:account.email,plan:planFor(account.email)}});
      }
      if (!user) throw error(401,'Inicia sesión para continuar.');
      if (path === '/api/speak' && request.method === 'POST') {
        await limit(store,'speak:' + user.id,limits.speakPerMinute,now());
        const spoken = await readBody(request,8192);
        const {audio, type} = spoken.advanced === true ? await speakAdvanced(spoken,request.signal) : await speak(spoken,request.signal);
        const headers = new Headers(responseHeaders);
        headers.set('Content-Type',type);
        return new Response(audio,{status:200,headers});
      }
      if (path === '/api/transcribe' && request.method === 'POST') {
        await limit(store,'speech:' + user.id,limits.sttPerMinute,now());
        return send(200,await transcribe(await readBody(request),request.signal));
      }
      if (path === '/api/chat' && request.method === 'POST') {
        await limit(store,'chat:' + user.id,limits.chatPerMinute,now());
        const data = await readBody(request);
        if (!validMessages(data.messages) || !data.messages.length || data.messages.at(-1).role !== 'user') throw error(400,'Revisa el formato de los mensajes.');
        const sentFiles = Array.isArray(data.messages.at(-1).content) ? data.messages.at(-1).content.length - 1 : 0;
        if (sentFiles > limits.filesPerMessage) throw error(403,'Tu plan permite hasta ' + limits.filesPerMessage + ' archivos por mensaje.' + (user.plan === 'free' ? ' Con PRO puedes adjuntar hasta ' + proFiles() + '.' : ''));
        const runner = data.reflect === true ? reflective : complete;
        const signal = AbortSignal.any([request.signal,AbortSignal.timeout(data.reflect === true ? 90_000 : 50_000)]);
        if (data.stream === true) {
          responseHeaders.set('Content-Type','application/x-ndjson; charset=utf-8');
          responseHeaders.set('X-Accel-Buffering','no');
          return new Response(chatStream(runner,data.messages.map(({role,content})=>({role,content})),signal,data.reflect === true ? 90_000 : 50_000,{voice:data.voice === true,depth:depthOf(data)}),{headers:responseHeaders});
        }
        return send(200,await runner(data.messages.map(({role,content})=>({role,content})),signal,true,undefined,{voice:data.voice === true,depth:depthOf(data)}));
      }
      const prefix = 'chats/' + user.id + '/';
      if (path === '/api/conversations' && request.method === 'GET') {
        const chats = [];
        for await (const page of store.list({prefix,paginate:true})) {
          const loaded = await Promise.all(page.blobs.map(blob => store.get(blob.key,{type:'json'}).catch(() => null)));
          for (const chat of loaded) if (chat && !chat.deleted) chats.push(chat);
        }
        chats.sort((a,b)=>b.updated-a.updated);
        return send(200,{chats});
      }
      const match = /^\/api\/conversations\/([a-f0-9-]{36})$/i.exec(path);
      if (!match) throw error(404,'Ruta no encontrada.');
      const key = prefix + match[1];
      if (request.method === 'DELETE') {
        await store.setJSON(key,{deleted:true,updated:now()});
        return send(200,{ok:true});
      }
      if (request.method === 'PUT') {
        const data = await readBody(request);
        if (typeof data.title !== 'string' || !data.title.trim() || data.title.length > 120 || !validMessages(data.messages)) throw error(400,'Conversación no válida.');
        const current = await store.getWithMetadata(key,{type:'json'});
        if (current?.data.deleted) throw error(409,'Esta conversación ya fue eliminada.');
        const chat = {id:match[1],title:data.title.trim(),messages:data.messages,updated:now()};
        const saved = await store.setJSON(key,chat,current ? {onlyIfMatch:current.etag} : {onlyIfNew:true});
        if (!saved.modified) throw error(409,'La conversación cambió en otra ventana. Recarga antes de guardar.');
        return send(200,{ok:true});
      }
      throw error(405,'Método no permitido.');
    } catch (failure) {
      const status = failure.status || 503;
      if (!failure.status) console.warn('[Astra] Error de servicio',failure.cause?.code || failure.code || failure.name);
      return send(status,{error:failure.status ? failure.message : 'El servicio no está disponible en este momento. Inténtalo de nuevo.'});
    }
  };
}
