import test from 'node:test';
import assert from 'node:assert/strict';
import { SpeechDetector, classifyTurn, silenceTarget, shouldSpeculate, cleanTranscript, wordCount, hardSilenceLimit } from './public/voice/endpoint.js';
import { transcribeAudio } from './speech.js';

test('turn classification reads the punctuation and the last word of the transcript', () => {
  for (const text of ['¿Qué hora es?', 'Vale, gracias.', '¡Genial!', 'Quiero reservar una mesa para dos."']) assert.equal(classifyTurn(text), 'complete', text);
  for (const text of ['Oye, ¿puedes decirme,', 'Pues…', 'Estoy pensando en...', 'Quiero saber si puedes ayudarme con', 'Es que', 'Y entonces', '¿Puedes decirme qué hora es', 'Bueno, eh', 'Mira:']) assert.equal(classifyTurn(text), 'incomplete', text);
  for (const text of ['', null, 'Hola astra', 'Cuéntame un chiste']) assert.equal(classifyTurn(text), 'unknown', String(text));
});

test('the wait before sending depends on whether the sentence looks finished', () => {
  assert.equal(silenceTarget({transcript:'Vale.', speechMs:600}), 480);
  assert.equal(silenceTarget({transcript:'¿Puedes decirme qué hora es?', speechMs:2500}), 650);
  assert.equal(silenceTarget({transcript:'Quiero saber si puedes,', speechMs:2500}), 1700);
  assert.equal(silenceTarget({transcript:'', speechMs:800}), 1150);
  assert.equal(silenceTarget({transcript:'', speechMs:3000}), 950);
  assert.ok(hardSilenceLimit > 1700);
  assert.ok(silenceTarget({transcript:'Sí.', speechMs:500}) < silenceTarget({transcript:'', speechMs:3000}), 'una frase completa se envía antes que sin transcripción');
});

test('speculative transcription starts only after a real pause, once per pause, and is capped', () => {
  const base = {silenceMs:450, speechMs:900, inFlight:false, count:0, handledAt:-1, lastVoiceAt:7};
  assert.equal(shouldSpeculate(base), true);
  assert.equal(shouldSpeculate({...base, silenceMs:300}), false);
  assert.equal(shouldSpeculate({...base, speechMs:300}), false);
  assert.equal(shouldSpeculate({...base, inFlight:true}), false);
  assert.equal(shouldSpeculate({...base, handledAt:7}), false, 'la misma pausa no se repite');
  assert.equal(shouldSpeculate({...base, count:3}), false);
});

// Simula el micrófono a 40 ms por muestra: voz, ruido de fondo, soplidos graves y teclas.
const clocks = new WeakMap();
function run(detector, frames) { let now = clocks.get(detector) ?? 0, last; for (const [ms, rms, band] of frames) for (let t = 0; t < ms; t += 40) last = detector.update(rms, band, now += 40); clocks.set(detector, now); return last; }

test('the speech detector tells voice from background noise, rumble and clicks', () => {
  const quiet = new SpeechDetector();
  run(quiet, [[600, 0.006, 0.3]]);
  assert.equal(quiet.heard, false);
  assert.ok(quiet.threshold >= 0.016 && quiet.threshold < 0.03);
  const speech = new SpeechDetector();
  run(speech, [[600, 0.006, 0.3], [800, 0.08, 0.7]]);
  assert.equal(speech.heard, true);
  const rumble = new SpeechDetector();                       // ventilador o viento: fuerte pero casi todo en graves
  run(rumble, [[600, 0.006, 0.3], [2000, 0.03, 0.12]]);
  assert.equal(rumble.heard, false, 'un ruido grave no es habla');
  const noisy = new SpeechDetector();                        // oficina ruidosa constante: el umbral se adapta
  run(noisy, [[1500, 0.02, 0.5]]);
  assert.equal(noisy.heard, false);
  assert.ok(noisy.threshold > 0.05);
  run(noisy, [[800, 0.2, 0.8]]);
  assert.equal(noisy.heard, true, 'la voz por encima del ruido se detecta');
  const click = new SpeechDetector();                        // una tecla: 40 ms
  run(click, [[600, 0.006, 0.3], [40, 0.12, 0.3], [800, 0.006, 0.3]]);
  assert.equal(click.heard, false);
});

test('silence is counted only after speech and resets when the person keeps talking', () => {
  const detector = new SpeechDetector();
  run(detector, [[500, 0.006, 0.3], [900, 0.09, 0.7]]);
  const during = run(detector, [[400, 0.006, 0.3]]);
  assert.ok(during.silenceMs >= 360 && during.silenceMs <= 440);
  const resumed = run(detector, [[200, 0.09, 0.7]]);
  assert.equal(resumed.silenceMs, 0);
  assert.ok(resumed.speechMs > 1000);
  // Una pausa breve en mitad de una palabra no corta la voz (histéresis).
  const hysteresis = new SpeechDetector();
  run(hysteresis, [[500, 0.006, 0.3], [600, 0.09, 0.7]]);
  assert.equal(run(hysteresis, [[80, 0.03, 0.6]]).voiced, true);
});

test('transcript clean-up removes repetition loops but keeps normal repetition', () => {
  assert.equal(cleanTranscript('Hola   Astra  '), 'Hola Astra');
  assert.equal(cleanTranscript('Gracias, gracias, gracias, gracias, gracias, gracias.'), 'Gracias.');
  assert.equal(cleanTranscript('No, no, no me lo creo'), 'No, no, no me lo creo');
  assert.equal(wordCount('¿Qué hora es?'), 3);
});

test('transcription requests carry the language and the conversation context to improve accuracy', async () => {
  process.env.GROQ_API_KEY = 'g';
  const audio = Buffer.alloc(500, 1).toString('base64');
  const forms = [];
  const request = async (url, options) => { forms.push(options.body); return new Response(JSON.stringify({text:'Bon dia, com estàs?'}), {status:200}); };
  const signal = new AbortController().signal;
  const catalan = await transcribeAudio({mime:'audio/webm', audio, language:'ca', context:'Astra: Hola, soy Astra de Gemma AI.  '.repeat(30)}, signal, request);
  assert.equal(catalan.text, 'Bon dia, com estàs?');
  assert.equal(forms[0].get('language'), 'ca');
  assert.match(forms[0].get('prompt'), /Astra de Gemma AI\.\s*Conversación con un asistente/);
  assert.ok(forms[0].get('prompt').length < 400, 'el contexto se recorta');
  await transcribeAudio({mime:'audio/webm', audio, language:'auto'}, signal, request);
  assert.equal(forms[1].has('language'), false, 'automático: Whisper detecta el idioma');
  await transcribeAudio({mime:'audio/webm', audio, language:'klingon'}, signal, request);
  assert.equal(forms[2].get('language'), 'es', 'un idioma no permitido vuelve al español');
  delete process.env.GROQ_API_KEY;
});
