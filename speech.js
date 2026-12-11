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
