// Enrutador de voz de Astra. Decide con qué modelo de voz se sintetiza cada frase, de forma que la voz no dependa del navegador
// y que un límite de uso o una caída de un proveedor no deje a Astra sin voz natural.
//
// Cómo decide:
//  1. Catálogo: cada ruta (proveedor + modelo) declara nivel (free / cheap / premium), idiomas, voz y tipo de API.
//  2. Elegibilidad: solo se consideran las rutas cuyo proveedor tiene clave, cuyo nivel permite la política configurada
//     (ASTRA_VOICE_PAID) y que hablan el idioma del texto.
//  3. Orden: por nivel (gratuitas, económicas, premium) y, dentro del nivel, por prioridad. La última ruta que funcionó se
//     intenta primero (así la voz se mantiene entre frases) mientras siga sana.
//  4. Salud: cada fallo aparta la ruta un tiempo según su causa (límite por minuto/día, falta de saldo, modelo caído, audio
//     inválido). Un límite diario de modelos gratuitos aparta todas las gratuitas a la vez. Una voz rechazada se reintenta sin voz.
//  5. Presupuesto: las rutas de pago tienen un tope diario de caracteres (ASTRA_VOICE_BUDGET_CHARS) para no gastar sin control.
import { detectLanguage } from './reflection/language.js';

const OPENROUTER = {id:'openrouter', base:'https://openrouter.ai/api/v1', key:'OPENROUTER_API_KEY', headers:{'X-Title':'Gemma 2.1-Astra'}};
const GROQ = {id:'groq', base:'https://api.groq.com/openai/v1', key:'GROQ_API_KEY', headers:{}};

// tier: free (sin coste) · cheap (céntimos por hora de audio) · premium (mejor calidad, más caro).
// cost: dólares aproximados por millón de caracteres, solo orientativo (catálogo público de OpenRouter).
// voice: voz por defecto en español si el modelo la necesita; si el modelo la rechaza se reintenta sin ella.
export const voiceCatalog = [
  {id:'or-fish-s3-free', provider:OPENROUTER, model:'fish-audio/s3-pro:free', label:'Fish Audio S3 Pro (gratis)', tier:'free', cost:0, languages:'multi'},
  {id:'or-fish-s21-free', provider:OPENROUTER, model:'fish-audio/s2.1-pro-free:free', label:'Fish Audio S2.1 Pro (gratis)', tier:'free', cost:0, languages:'multi'},
  {id:'or-heygen-free', provider:OPENROUTER, model:'heygen/heygen-voice-1-turbo:free', label:'HeyGen Voice Turbo (gratis)', tier:'free', cost:0, languages:'multi'},

  {id:'or-kokoro', provider:OPENROUTER, model:'hexgrad/kokoro-82m', label:'Kokoro 82M', tier:'cheap', cost:1, languages:['es', 'en', 'fr', 'it', 'pt'], voices:{es:'ef_dora', en:'af_heart', fr:'ff_siwis', it:'if_sara', pt:'pf_dora'}},
  {id:'or-qwen-flash', provider:OPENROUTER, model:'qwen/qwen-audio-3.1-tts-flash', label:'Qwen Audio 3.1 TTS Flash', tier:'cheap', cost:0.3, languages:'multi'},
  {id:'or-gemini-38-lite', provider:OPENROUTER, model:'google/gemini-3.8-flash-lite-tts', label:'Gemini 3.8 Flash Lite TTS', tier:'cheap', cost:3, languages:'multi', voices:{default:'Kore'}},
  {id:'or-gemini-38', provider:OPENROUTER, model:'google/gemini-3.8-flash-tts', label:'Gemini 3.8 Flash TTS', tier:'cheap', cost:4, languages:'multi', voices:{default:'Kore'}},
  {id:'or-gemini-25', provider:OPENROUTER, model:'google/gemini-2.5-flash-tts', label:'Gemini 2.5 Flash TTS', tier:'cheap', cost:5, languages:'multi', voices:{default:'Kore'}},
  {id:'or-gpt-audio-mini', provider:OPENROUTER, model:'openai/gpt-audio-mini', label:'OpenAI GPT Audio Mini', tier:'cheap', cost:6, languages:'multi', kind:'chat', voices:{default:'alloy'}},

  {id:'or-fish-s3', provider:OPENROUTER, model:'fish-audio/s3-pro', label:'Fish Audio S3 Pro', tier:'premium', cost:15, languages:'multi'},
  {id:'or-voxtral', provider:OPENROUTER, model:'mistralai/voxtral-mini-tts-2603', label:'Mistral Voxtral Mini TTS', tier:'premium', cost:16, languages:'multi'},
  {id:'or-mai-flash', provider:OPENROUTER, model:'microsoft/mai-voice-2-flash', label:'Microsoft MAI Voice 2 Flash', tier:'premium', cost:15, languages:'multi'},
  {id:'or-eleven-flash', provider:OPENROUTER, model:'elevenlabs/eleven-flash-v2.5', label:'ElevenLabs Flash v2.5', tier:'premium', cost:40, languages:'multi'},
  {id:'or-aura2', provider:OPENROUTER, model:'deepgram/aura-2', label:'Deepgram Aura 2', tier:'premium', cost:30, languages:['es', 'en', 'fr', 'de', 'it', 'nl', 'ja']},
  {id:'or-minimax', provider:OPENROUTER, model:'minimax/speech-2.8-turbo', label:'MiniMax Speech 2.8 Turbo', tier:'premium', cost:60, languages:'multi'},

  // Groq solo ofrece voces en inglés y árabe: se usa únicamente cuando el texto está en inglés.
  {id:'groq-orpheus', provider:GROQ, model:'canopylabs/orpheus-v1-english', label:'Orpheus v1 English (Groq)', tier:'cheap', cost:22, languages:['en'], voices:{en:'hannah'}}
];

const tierRank = {free:0, cheap:1, premium:2};
const allows = (policy, tier) => tier === 'free' || (policy === 'premium' ? true : policy === 'cheap' && tier === 'cheap');
const minute = 60_000, hour = 3_600_000;

export function createVoiceRouter({catalog = voiceCatalog, now = Date.now, log = () => {}} = {}) {
  const health = new Map(); // id de ruta -> {downUntil, reason, ok, fail, ms, lastOk, voiceRejected}
  const blocks = new Map(); // «proveedor:free» / «proveedor:paid» -> instante hasta el que la cuenta está bloqueada (límite diario gratuito / falta de saldo)
  const blockKey = route => route.provider.id + (route.tier === 'free' ? ':free' : ':paid');
  const blockedUntil = route => blocks.get(blockKey(route)) || 0;
  let preferred = null, spent = {day:'', chars:0};
  const state = route => { let item = health.get(route.id); if (!item) health.set(route.id, item = {downUntil:0, reason:'', ok:0, fail:0, ms:0, lastOk:0, voiceRejected:false}); return item; };
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const budget = env => Math.max(0, Number(env.ASTRA_VOICE_BUDGET_CHARS ?? 300_000));
  const usedToday = () => spent.day === today() ? spent.chars : 0;
  const policyOf = env => ['off', 'cheap', 'premium'].includes(env.ASTRA_VOICE_PAID) ? env.ASTRA_VOICE_PAID : 'cheap';
  const speaks = (route, lang) => route.languages === 'multi' || route.languages.includes(lang);

  function eligible(env, lang) {
    const policy = policyOf(env);
    // Un modelo elegido a mano (ADVANCED_VOICE_MODEL) que no esté en el catálogo se prueba el primero.
    const custom = env.ADVANCED_VOICE_MODEL && !catalog.some(route => route.model === env.ADVANCED_VOICE_MODEL)
      ? [{id:'custom', provider:OPENROUTER, model:env.ADVANCED_VOICE_MODEL, label:'Modelo elegido (' + env.ADVANCED_VOICE_MODEL + ')', tier:'free', cost:0, languages:'multi', voices:env.ADVANCED_VOICE_NAME ? {default:env.ADVANCED_VOICE_NAME} : undefined}] : [];
    return [...custom, ...catalog].filter(route => env[route.provider.key] && allows(policy, route.tier) && speaks(route, lang)
      && !(env.ASTRA_VOICE_DISABLE || '').split(',').map(item => item.trim()).includes(route.id))
      .sort((a, b) => tierRank[a.tier] - tierRank[b.tier] || (a.id === 'custom' ? -1 : b.id === 'custom' ? 1 : 0));
  }
  function blockedReason(route, env, size = 0) {
    const item = state(route);
    if (item.downUntil > now()) return item.reason || 'en pausa';
    if (route.tier === 'free' && blockedUntil(route) > now()) return 'límite diario de modelos gratuitos';
    if (route.tier !== 'free' && blockedUntil(route) > now()) return 'sin saldo en la cuenta';
    if (route.tier !== 'free' && usedToday() + size > budget(env)) return 'tope diario de gasto alcanzado';
    return '';
  }
  // Orden de intento: la última ruta que funcionó primero (misma voz entre frases) y después por nivel y prioridad.
  function plan(env, lang, size = 0) {
    const routes = eligible(env, lang).filter(route => !blockedReason(route, env, size));
    const sticky = routes.find(route => route.id === preferred);
    return sticky ? [sticky, ...routes.filter(route => route !== sticky)] : routes;
  }
  const mark = (route, seconds, reason) => { const item = state(route); item.fail++; item.downUntil = now() + seconds * 1000; item.reason = reason; };

  async function attempt(route, {text, speed, lang}, signal, {request, env, chatAudio}) {
    const voice = route.voices?.[lang] || route.voices?.default || '';
    const send = async withVoice => {
      const body = {model:route.model, input:text, response_format:'mp3', ...(withVoice && voice && {voice}), ...(speed !== 1 && {speed})};
      return request(route.provider.base + '/audio/speech', {method:'POST', signal:AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        headers:{Authorization:'Bearer ' + env[route.provider.key], 'Content-Type':'application/json', ...route.provider.headers}, body:JSON.stringify(body)});
    };
    if (route.kind === 'chat') {
      if (!chatAudio) throw Object.assign(new Error('sin adaptador'), {permanent:true});
      return chatAudio({text, model:route.model, voice, speed}, signal);
    }
    let response = await send(!state(route).voiceRejected);
    if ([400, 422].includes(response.status) && voice && !state(route).voiceRejected) {
      await response.body?.cancel().catch(() => {});
      state(route).voiceRejected = true; // el modelo no acepta esa voz: se usa la suya por defecto
      response = await send(false);
    }
    if (!response.ok) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const reset = Number(response.headers.get('x-ratelimit-reset'));
      const detail = await response.text().catch(() => '');
      throw Object.assign(new Error('HTTP ' + response.status), {status:response.status, detail:detail.slice(0, 400), retryAfter:Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 0, reset:Number.isFinite(reset) && reset > now() ? reset : 0});
    }
    const type = response.headers.get('content-type')?.split(';')[0] || 'audio/mpeg';
    const audio = new Uint8Array(await response.arrayBuffer());
    if (/json|text/.test(type) || audio.length < 200 || audio.length > 3_000_000) throw Object.assign(new Error('audio no válido'), {invalid:true});
    return {audio, type};
  }

  function classify(route, error) {
    const text = (error.detail || '') + ' ' + (error.message || '');
    if (error.status === 429) {
      if (route.tier === 'free' && /per-day|daily|diari/i.test(text)) { blocks.set(blockKey(route), Math.max(blockedUntil(route), error.reset || now() + hour)); return {limited:true, note:'límite diario de modelos gratuitos'}; }
      mark(route, error.retryAfter || 45, 'límite de uso'); return {limited:true, note:'límite de uso'};
    }
    if (error.status === 402) { blocks.set(blockKey(route), now() + 30 * minute); mark(route, 1800, 'sin saldo'); return {note:'sin saldo'}; }
    if ([401, 403].includes(error.status)) { mark(route, 1800, 'clave rechazada'); return {note:'clave rechazada'}; }
    if ([400, 404, 405, 415, 422].includes(error.status) || error.permanent) { mark(route, 1800, 'modelo no compatible'); return {note:'modelo no compatible'}; }
    if (error.invalid) { mark(route, 120, 'audio no válido'); return {note:'audio no válido'}; }
    mark(route, 60, error.status ? 'servicio caído (' + error.status + ')' : 'sin respuesta'); return {note:'sin respuesta'};
  }

  async function synthesize({text, speed = 1, lang}, signal, {request = fetch, env = process.env, chatAudio} = {}) {
    const language = lang || detectLanguage(text).lang || 'es';
    const routes = plan(env, language, text.length);
    let limited = false;
    for (const route of routes) {
      signal.throwIfAborted();
      if (blockedReason(route, env, text.length)) continue; // un fallo anterior de esta misma petición pudo bloquear la ruta
      const began = now();
      try {
        const result = await attempt(route, {text, speed, lang:language}, signal, {request, env, chatAudio});
        const item = state(route);
        item.ok++; item.lastOk = now(); item.ms = item.ms ? item.ms * 0.7 + (now() - began) * 0.3 : now() - began;
        if (item.downUntil <= now()) item.reason = '';
        preferred = route.id;
        if (route.tier !== 'free') { if (spent.day !== today()) spent = {day:today(), chars:0}; spent.chars += text.length; }
        return {...result, route:route.id, model:route.model};
      } catch (error) {
        if (signal.aborted) throw error;
        const verdict = classify(route, error);
        if (verdict.limited) limited = true;
        log(route.label + ': ' + verdict.note + (error.status ? ' (HTTP ' + error.status + ')' : '') + (error.detail ? ' · ' + error.detail.replace(/\s+/g, ' ').slice(0, 160) : ''));
        if (preferred === route.id) preferred = null;
      }
    }
    throw Object.assign(new Error(routes.length ? 'ninguna ruta de voz respondió' : 'no hay rutas de voz disponibles'), {status:limited ? 429 : 503, noRoutes:!routes.length});
  }

  // Estado para diagnóstico (sin claves). Las rutas sin clave o sin permiso por política aparecen como «no disponible».
  function status(env = process.env) {
    const policy = policyOf(env);
    return catalog.map(route => {
      const item = state(route);
      const configured = Boolean(env[route.provider.key]);
      const permitted = allows(policy, route.tier);
      const reason = !configured ? 'sin clave de ' + route.provider.id : !permitted ? 'desactivada por ASTRA_VOICE_PAID' : blockedReason(route, env);
      return {id:route.id, provider:route.provider.id, model:route.model, label:route.label, tier:route.tier, languages:route.languages, state:reason ? 'inactive' : 'ready', reason, preferred:preferred === route.id, ok:item.ok, failures:item.fail, avgMs:Math.round(item.ms), retryInSeconds:reason && configured && permitted ? Math.max(0, Math.ceil((Math.max(item.downUntil, blockedUntil(route)) - now()) / 1000)) : 0};
    });
  }
  const hasRoute = (env = process.env, lang = 'es') => eligible(env, lang).length > 0;
  const reset = () => { health.clear(); blocks.clear(); preferred = null; spent = {day:'', chars:0}; };
  return {synthesize, status, hasRoute, reset, plan:(env, lang = 'es') => plan(env, lang).map(route => route.id)};
}
