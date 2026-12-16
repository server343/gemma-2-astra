import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeSpeech, voiceConfig } from './speech.js';
import { createRouter, systemPrompt } from './router.js';
import { createApi } from './netlify/lib/api.js';
import { spokenText } from './public/voice/tts.js';
import { NeuralSpeechQueue } from './public/voice/neural.js';
import { Speech } from './public/voice/speech.js';
import { createVoiceDetector } from './public/voice/bargein.js';

const mp3 = () => new Uint8Array(400).fill(7);

test('voice configuration depends on the provider keys and never exposes them', () => {
  assert.deepEqual(voiceConfig({}), {neural:false, provider:null, voices:[]});
  const openai = voiceConfig({TTS_API_KEY:'secret', TTS_VOICE:'nova'});
  assert.equal(openai.provider, 'openai');
  assert.equal(openai.voices[0].id, 'nova');
  assert.ok(!JSON.stringify(openai).includes('secret'));
  const eleven = voiceConfig({ELEVENLABS_API_KEY:'k', ELEVENLABS_VOICES:'Lucía:abc123, Marcos:def456'});
  assert.deepEqual(eleven.voices, [{id:'abc123', name:'Lucía'}, {id:'def456', name:'Marcos'}]);
  assert.equal(voiceConfig({ELEVENLABS_API_KEY:'k'}).neural, false, 'ElevenLabs necesita al menos una voz');
  assert.equal(voiceConfig({ELEVENLABS_API_KEY:'k', ELEVENLABS_VOICE_ID:'v1'}).neural, true);
});

test('speech synthesis builds the right provider request and validates its input', async () => {
  const calls = [];
  const ok = async (url, options) => { calls.push({url, options, body:JSON.parse(options.body)}); return new Response(mp3(), {status:200, headers:{'content-type':'audio/mpeg'}}); };
  const signal = new AbortController().signal;
  const openaiEnv = {TTS_API_KEY:'sk-test', TTS_BASE_URL:'https://voz.example/v1/', TTS_MODEL:'gpt-4o-mini-tts'};
  const result = await synthesizeSpeech({text:'Hola, ¿qué tal?', voice:'nova', speed:5}, signal, ok, openaiEnv);
  assert.equal(result.type, 'audio/mpeg');
  assert.equal(calls[0].url, 'https://voz.example/v1/audio/speech');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer sk-test');
  assert.deepEqual([calls[0].body.voice, calls[0].body.input, calls[0].body.speed, calls[0].body.model], ['nova', 'Hola, ¿qué tal?', 1.2, 'gpt-4o-mini-tts']);
  assert.match(calls[0].body.instructions, /persona real/);
  await synthesizeSpeech({text:'Hola', voice:'inventada'}, signal, ok, openaiEnv);
  assert.equal(calls[1].body.voice, 'coral', 'una voz desconocida se sustituye por la predeterminada');
  assert.ok(!('speed' in calls[1].body));

  await synthesizeSpeech({text:'Buenos días', voice:'abc123', speed:0.9}, signal, ok, {ELEVENLABS_API_KEY:'xi-test', ELEVENLABS_VOICES:'Lucía:abc123'});
  assert.match(calls[2].url, /api\.elevenlabs\.io\/v1\/text-to-speech\/abc123\?output_format=mp3/);
  assert.equal(calls[2].options.headers['xi-api-key'], 'xi-test');
  assert.deepEqual([calls[2].body.model_id, calls[2].body.language_code, calls[2].body.voice_settings.speed], ['eleven_flash_v2_5', 'es', 0.9]);

  await assert.rejects(() => synthesizeSpeech({text:''}, signal, ok, openaiEnv), {status:400});
  await assert.rejects(() => synthesizeSpeech({text:'x'.repeat(601)}, signal, ok, openaiEnv), {status:400});
  await assert.rejects(() => synthesizeSpeech({text:'hola'}, signal, ok, {}), {status:503});
  const failing = status => async () => new Response('no', {status});
  await assert.rejects(() => synthesizeSpeech({text:'hola'}, signal, failing(429), openaiEnv), {status:429});
  await assert.rejects(() => synthesizeSpeech({text:'hola'}, signal, failing(401), openaiEnv), {status:503});
  await assert.rejects(() => synthesizeSpeech({text:'hola'}, signal, async () => new Response(new Uint8Array(10)), openaiEnv), {status:502});
});

test('voice mode makes the model answer briefly and in spoken style, and keeps text mode untouched', async () => {
  assert.doesNotMatch(systemPrompt([{role:'user', content:'hola'}]), /MODO VOZ/);
  assert.match(systemPrompt([{role:'user', content:'hola'}], {voice:true}), /MODO VOZ.*frases cortas.*Sin listas/s);
  const bodies = [];
  const request = async (url, options) => { bodies.push(JSON.parse(options.body)); return new Response(JSON.stringify({model:'m', choices:[{message:{content:'Hola, ¿qué tal?'}}]}), {status:200, headers:{'content-type':'application/json'}}); };
  process.env.OPENROUTER_API_KEY = 'test';
  const router = createRouter(request);
  await router([{role:'user', content:'Hola'}], new AbortController().signal, false, undefined, {voice:true});
  await router([{role:'user', content:'Hola'}], new AbortController().signal, false);
  assert.ok(!('max_tokens' in bodies[0]), 'un límite de tokens vacía las respuestas de los modelos que razonan');
  assert.ok(bodies[0].temperature > bodies[1].temperature);
  assert.match(bodies[0].messages[0].content, /MODO VOZ/);
  assert.ok(!('max_tokens' in bodies[1]));
  delete process.env.OPENROUTER_API_KEY;
});

test('spoken text turns symbols, units and abbreviations into words and drops emoji and markup', () => {
  assert.equal(spokenText('El 15,5 % subió a 1.234.567 € en EE. UU. 😀'), 'El 15,5 por ciento subió a 1234567 euros en Estados Unidos');
  assert.equal(spokenText('Cuesta 20,99€ (IVA incluido), p. ej. 3 °C y 120 km/h'), 'Cuesta 20,99 euros, IVA incluido, por ejemplo 3 grados centígrados y 120 kilómetros por hora');
  assert.equal(spokenText('**Mira** [esto](https://x.com) → https://y.com'), 'Mira esto →');
  assert.equal(spokenText('- uno\n- dos'), 'uno. dos');
});

// Motor y red simulados para probar la cola de voz sin navegador.
function fakeEngine() {
  const engine = {played:[], stops:0, supported:true, pending:null,
    decode: async bytes => ({id:new TextDecoder().decode(bytes)}),
    play(buffer, onEnded) { engine.played.push(buffer.id); engine.pending = onEnded; },
    stop() { engine.stops++; engine.pending = null; }, unlock() {}, level: () => 0};
  return engine;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('neural queue synthesises ahead, plays in order and cancels cleanly', async () => {
  const engine = fakeEngine(), requested = [], events = [];
  const request = async (url, options) => { const {text} = JSON.parse(options.body); requested.push(text); await sleep(5); return new Response(text, {status:200}); };
  const queue = new NeuralSpeechQueue({request, engine, onSpeaking:() => events.push('speaking'), onIdle:() => events.push('idle'), onError:() => assert.fail('error')});
  queue.voice = 'nova'; queue.speed = 1.1;
  queue.begin();
  queue.push('Hola, esto es la primera frase. Y esta es la segunda frase. Aquí la tercera. ');
  queue.push('La cuarta frase.');
  await sleep(40);
  assert.deepEqual(engine.played, ['Hola, esto es la primera frase.']);
  assert.ok(requested.length >= 3 && requested.length <= 3, 'precarga limitada: ' + requested.length);
  engine.pending(); await sleep(250);
  assert.deepEqual(engine.played, ['Hola, esto es la primera frase.', 'Y esta es la segunda frase.']);
  queue.finish();
  engine.pending(); await sleep(250); engine.pending(); await sleep(250); engine.pending(); await sleep(250);
  assert.deepEqual(engine.played, ['Hola, esto es la primera frase.', 'Y esta es la segunda frase.', 'Aquí la tercera.', 'La cuarta frase.']);
  assert.deepEqual(events.filter(event => event === 'idle'), ['idle']);

  const calm = fakeEngine();
  const q2 = new NeuralSpeechQueue({request:async (u, o) => new Response(JSON.parse(o.body).text), engine:calm, onSpeaking(){}, onIdle:() => assert.fail('no debe quedar inactiva'), onError(){}});
  q2.begin(); q2.push('Una frase larga que se interrumpe. Otra más. '); await sleep(30);
  q2.stopSpeaking();
  assert.equal(q2.active, false);
  await sleep(300);
  assert.equal(calm.played.length, 1, 'no suena nada tras interrumpir');
});

test('the first sentence starts at the first clause to cut latency', async () => {
  const engine = fakeEngine(), requested = [];
  const queue = new NeuralSpeechQueue({request:async (u, o) => { requested.push(JSON.parse(o.body).text); return new Response('x'); }, engine, onSpeaking(){}, onIdle(){}, onError(){}});
  queue.begin();
  queue.push('Claro, te cuento con mucho gusto cómo funciona todo esto desde el principio hasta el final, paso a paso y sin prisa');
  await sleep(20);
  assert.match(requested[0], /^Claro, te cuento con mucho gusto cómo funciona todo esto desde el principio hasta el final,$/);
});

test('when the natural voice fails, the rest of the answer is read by the browser voice', async () => {
  const engine = fakeEngine();
  const spoken = [];
  const synth = {getVoices:() => [{name:'Microsoft Elvira Online (Natural)', lang:'es-ES'}], speak:utterance => { spoken.push(utterance.text); setTimeout(() => utterance.onend?.(), 0); }, cancel(){}};
  globalThis.document = {documentElement:{lang:'es'}};
  let idle = 0;
  const request = async (url) => url === '/api/voice'
    ? new Response(JSON.stringify({neural:true, voices:[{id:'coral', name:'Coral'}]}), {status:200})
    : new Response('{"error":"caído"}', {status:503});
  const speech = new Speech({request, engine, synth, Utterance:class { constructor(text) { this.text = text; } }, onSpeaking(){}, onIdle:() => idle++, onError:() => assert.fail('error')});
  let notice = '';
  speech.onNotice = message => { notice = message; };
  await speech.init();
  assert.equal(speech.mode, 'neural');
  speech.begin();
  speech.push('Primera frase de la respuesta. Segunda frase de la respuesta. ');
  speech.finish();
  await sleep(120);
  assert.deepEqual(spoken, ['Primera frase de la respuesta.', 'Segunda frase de la respuesta.']);
  assert.match(notice, /voz del navegador/);
  assert.equal(speech.mode, 'native', 'durante un minuto no se reintenta la voz natural');
  assert.ok(idle >= 1);
  const noEngine = new Speech({request:async () => new Response('{"neural":false}'), engine, synth, Utterance:class {}, onSpeaking(){}, onIdle(){}, onError(){}});
  await noEngine.init();
  assert.equal(noEngine.mode, 'native');
});

test('barge-in needs sustained voice above the measured echo floor', () => {
  const detect = createVoiceDetector();
  let now = 0;
  for (; now < 600; now += 40) assert.equal(detect(0.01, now), false);        // calibración con el eco de la propia voz
  for (; now < 900; now += 40) assert.equal(detect(0.2, now), false);          // menos de 380 ms: aún no
  assert.equal(detect(0.01, now += 40), false);                                // se corta: reinicia la cuenta
  let fired = false;
  for (let i = 0; i < 12; i++) fired ||= detect(0.2, now += 40);
  assert.equal(fired, true);
  const quiet = createVoiceDetector();
  for (let t = 0; t < 3000; t += 40) assert.equal(quiet(0.03, t), false, 'ruido o eco bajo no interrumpe');
});

test('the speech endpoint requires a session, is limited per plan and returns audio', async () => {
  const rows = new Map(); let version = 0;
  const store = {
    async get(key) { return rows.get(key)?.data ?? null; }, async getWithMetadata(key) { return rows.get(key) ?? null; },
    async setJSON(key, data, options = {}) { const current = rows.get(key); if ((options.onlyIfNew && current) || (options.onlyIfMatch && options.onlyIfMatch !== current?.etag)) return {modified:false}; rows.set(key, {data:structuredClone(data), etag:String(++version)}); return {modified:true}; },
    async delete(key) { rows.delete(key); }, async *list() { yield {blobs:[]}; }
  };
  const spoken = [];
  const api = createApi({getStore:() => store, complete:async () => ({text:'ok'}), speak:async data => { spoken.push(data); return {audio:mp3(), type:'audio/mpeg'}; }});
  const call = (path, method = 'GET', body, cookie) => api(new Request('https://astra.example/api/' + path, {method, headers:{'Content-Type':'application/json', 'X-Astra-Request':'1', ...(cookie && {Cookie:cookie})}, ...(body && {body:JSON.stringify(body)})}), {ip:'3.3.3.3'});
  assert.equal((await call('speak', 'POST', {text:'hola'})).status, 401);
  assert.equal((await (await call('voice')).json()).neural, voiceConfig().neural);
  const registered = await call('register', 'POST', {email:'voz@example.com', password:'clave-segura-2026'});
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  const response = await call('speak', 'POST', {text:'Hola, soy Astra.', voice:'coral'}, cookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.equal((await response.arrayBuffer()).byteLength, 400);
  assert.equal(spoken[0].text, 'Hola, soy Astra.');
  let limited = 0;
  for (let i = 0; i < 45; i++) if ((await call('speak', 'POST', {text:'otra frase'}, cookie)).status === 429) limited++;
  assert.ok(limited >= 5, 'el plan gratuito limita las frases por minuto');
});

test('a route that fails or answers empty does not stop the next model from answering', async () => {
  process.env.OPENROUTER_API_KEY = 'test';
  const calls = [];
  const request = async (url, options) => {
    const {model} = JSON.parse(options.body);
    calls.push(model);
    if (calls.length === 1) throw Object.assign(new TypeError('fetch failed'), {cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});
    if (calls.length === 2) return new Response(JSON.stringify({choices:[{message:{content:''}}]}), {status:200, headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({model, choices:[{message:{content:'Respuesta correcta.'}}]}), {status:200, headers:{'content-type':'application/json'}});
  };
  const answer = await createRouter(request)([{role:'user', content:'Hola'}], new AbortController().signal, false, undefined, {voice:true});
  assert.equal(answer.text, 'Respuesta correcta.');
  assert.equal(calls.length, 3);
  delete process.env.OPENROUTER_API_KEY;
});

test('Azure and Google voices give the same natural voice on every device', async () => {
  const calls = [];
  const signal = new AbortController().signal;
  const azure = {AZURE_SPEECH_KEY:'az-key', AZURE_SPEECH_REGION:'westeurope', AZURE_SPEECH_VOICE:'es-ES-AlvaroNeural'};
  assert.deepEqual([voiceConfig(azure).provider, voiceConfig(azure).voices[0].id], ['azure', 'es-ES-AlvaroNeural']);
  await synthesizeSpeech({text:'Tom & Jerry <hablan>', speed:1.1}, signal, async (url, options) => { calls.push({url, options}); return new Response(mp3(), {status:200, headers:{'content-type':'audio/mpeg'}}); }, azure);
  assert.equal(calls[0].url, 'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1');
  assert.equal(calls[0].options.headers['Ocp-Apim-Subscription-Key'], 'az-key');
  assert.match(calls[0].options.body, /<voice name='es-ES-AlvaroNeural'><prosody rate='\+10%'>Tom &amp; Jerry &lt;hablan&gt;<\/prosody>/);
  assert.match(calls[0].options.body, /xml:lang='es-ES'/);

  const google = {GOOGLE_TTS_API_KEY:'g-key'};
  const reply = async (url, options) => { calls.push({url, body:JSON.parse(options.body)}); return new Response(JSON.stringify({audioContent:Buffer.from(mp3()).toString('base64')}), {status:200}); };
  const result = await synthesizeSpeech({text:'Hola', voice:'es-ES-Neural2-F', speed:0.9}, signal, reply, google);
  assert.equal(result.audio.length, 400);
  assert.match(calls[1].url, /texttospeech\.googleapis\.com\/v1\/text:synthesize\?key=g-key/);
  assert.deepEqual([calls[1].body.voice, calls[1].body.audioConfig.speakingRate], [{languageCode:'es-ES', name:'es-ES-Neural2-F'}, 0.9]);
  await assert.rejects(() => synthesizeSpeech({text:'Hola'}, signal, async () => new Response('{}', {status:200}), google), {status:502});
  await assert.rejects(() => synthesizeSpeech({text:'Hola'}, signal, async () => new Response('', {status:403}), google), {status:503});
});

test('the speech-to-text request is tuned for Spanish and silence hallucinations are dropped', async () => {
  const {transcribeAudio} = await import('./speech.js');
  process.env.GROQ_API_KEY = 'g';
  let form;
  const audio = Buffer.alloc(500, 1).toString('base64');
  const answer = text => async (url, options) => { form = options.body; return new Response(JSON.stringify({text}), {status:200}); };
  const real = await transcribeAudio({mime:'audio/webm', audio}, new AbortController().signal, answer('Hola Astra, ¿qué tal?'));
  assert.equal(form.get('language'), 'es');
  assert.equal(form.get('temperature'), '0');
  assert.equal(real.text, 'Hola Astra, ¿qué tal?');
  for (const ghost of ['Gracias por ver el vídeo.', 'Subtítulos realizados por la comunidad de Amara.org', '...']) assert.equal((await transcribeAudio({mime:'audio/webm', audio}, new AbortController().signal, answer(ghost))).text, '');
  delete process.env.GROQ_API_KEY;
});
