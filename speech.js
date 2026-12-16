// The browser never receives provider credentials. Audio is forwarded, not stored.
export async function transcribeAudio(data, signal, request = fetch) {
  const fail = (status,message) => Object.assign(new Error(message),{status});
  if (!process.env.GROQ_API_KEY) throw fail(503,'La transcripción no está configurada en el servidor.');
  if (!data || !['audio/webm','audio/ogg','audio/mp4','audio/wav'].includes(data.mime) ||
      typeof data.audio !== 'string' || data.audio.length > 4_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.audio)) throw fail(400,'Audio no válido o demasiado largo. Graba hasta 30 segundos.');
  const bytes = Buffer.from(data.audio,'base64');
  if (bytes.length < 100) throw fail(400,'La grabación está vacía.');
  const extension = { 'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'m4a','audio/wav':'wav' }[data.mime];
  const body = new FormData();
  body.set('file',new Blob([bytes],{type:data.mime}),'turn.'+extension);
  body.set('model',process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo');
  body.set('response_format','json');
  const response = await request('https://api.groq.com/openai/v1/audio/transcriptions',{
    method:'POST',headers:{Authorization:'Bearer '+process.env.GROQ_API_KEY},body,
    signal:AbortSignal.any([signal,AbortSignal.timeout(25_000)])
  });
  const result = await response.json().catch(()=>({}));
  if (!response.ok) throw fail(response.status===429?429:503,response.status===429?'La transcripción ha alcanzado su cuota. Espera un momento.':'No se pudo transcribir el audio. Inténtalo otra vez.');
  if (typeof result.text !== 'string' || result.text.length > 12000) throw fail(502,'La transcripción no es válida.');
  return {text:result.text.trim()};
}

// ---------- Síntesis de voz neuronal ----------
// Proveedores compatibles: ElevenLabs (ELEVENLABS_API_KEY) o cualquier API con el formato de OpenAI
// /audio/speech (TTS_API_KEY, TTS_BASE_URL, TTS_MODEL, TTS_VOICE). Sin claves, el navegador usa su propia voz.
const openaiVoices = ['coral', 'nova', 'sage', 'shimmer', 'alloy', 'ash', 'ballad', 'echo', 'fable', 'onyx', 'verse'];
export function voiceConfig(env = process.env) {
  if (env.ELEVENLABS_API_KEY) {
    const voices = String(env.ELEVENLABS_VOICES || '').split(',').map(item => item.trim()).filter(Boolean).map(item => { const [name, id] = item.split(':'); return id ? {id:id.trim(), name:name.trim()} : null; }).filter(Boolean);
    const fallback = env.ELEVENLABS_VOICE_ID ? [{id:env.ELEVENLABS_VOICE_ID, name:'Voz de Astra'}] : [];
    return {neural:Boolean((voices.length ? voices : fallback).length), provider:'elevenlabs', voices:voices.length ? voices : fallback};
  }
  if (env.TTS_API_KEY) {
    const model = env.TTS_MODEL || 'gpt-4o-mini-tts';
    const wanted = env.TTS_VOICE || 'coral';
    const voices = [wanted, ...openaiVoices.filter(voice => voice !== wanted)].map(id => ({id, name:id[0].toUpperCase() + id.slice(1)}));
    return {neural:true, provider:'openai', model, voices};
  }
  return {neural:false, provider:null, voices:[]};
}

const styleInstructions = 'Habla en español como una persona real en una conversación: tono cálido, cercano y seguro, ritmo natural con pausas breves, entonación variada, sin sonar a locutor ni a lectura. Pronuncia con naturalidad las cifras y las siglas.';
export async function synthesizeSpeech(data, signal, request = fetch, env = process.env) {
  const fail = (status, message) => Object.assign(new Error(message), {status});
  const config = voiceConfig(env);
  if (!config.neural) throw fail(503, 'La voz natural no está configurada en el servidor.');
  const text = typeof data?.text === 'string' ? data.text.replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > 600) throw fail(400, 'El texto para la voz debe tener entre 1 y 600 caracteres.');
  const voice = config.voices.find(item => item.id === data?.voice)?.id || config.voices[0].id;
  const speed = Number.isFinite(Number(data?.speed)) ? Math.min(1.2, Math.max(0.8, Number(data.speed))) : 1;
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  let response;
  if (config.provider === 'elevenlabs') {
    const model = env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
    response = await request('https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voice) + '?output_format=mp3_44100_64', {
      method:'POST', signal:timeout,
      headers:{'xi-api-key':env.ELEVENLABS_API_KEY, 'Content-Type':'application/json', Accept:'audio/mpeg'},
      body:JSON.stringify({text, model_id:model, ...(/v2_5|v3/.test(model) && {language_code:'es'}), voice_settings:{stability:0.42, similarity_boost:0.8, style:0.3, use_speaker_boost:true, speed}})
    });
  } else {
    const base = String(env.TTS_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    response = await request(base + '/audio/speech', {
      method:'POST', signal:timeout,
      headers:{Authorization:'Bearer ' + env.TTS_API_KEY, 'Content-Type':'application/json'},
      body:JSON.stringify({model:config.model, voice, input:text, response_format:'mp3', ...(speed !== 1 && {speed}), ...(/gpt-4o.*tts/.test(config.model) && {instructions:env.TTS_INSTRUCTIONS || styleInstructions})})
    });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw fail(response.status === 429 ? 429 : 503, response.status === 429 ? 'La voz ha alcanzado su límite de uso. Espera un momento.' : 'La voz natural no está disponible en este momento.');
  }
  const audio = new Uint8Array(await response.arrayBuffer());
  if (audio.length < 200 || audio.length > 3_000_000) throw fail(502, 'La voz devolvió un audio no válido.');
  return {audio, type:response.headers.get('content-type')?.split(';')[0] || 'audio/mpeg'};
}
