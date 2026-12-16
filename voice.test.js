import test from 'node:test';
import assert from 'node:assert/strict';
import { readCompletion, chatStream } from './completion-stream.js';
import { createRouter } from './router.js';
import { transcribeAudio } from './speech.js';
import { receiveChat } from './public/voice/chat-stream.js';
import { SpeechQueue, selectVoice, sentenceEnd, spokenText } from './public/voice/tts.js';
import { TurnSTT } from './public/voice/stt.js';

const signal = new AbortController().signal;
test('pronuncia eras históricas aunque lleguen por fragmentos y omite guiones tipográficos',()=>{
  assert.equal(sentenceEnd('En el año 20 d. '),0);
  assert.equal(spokenText('En el año 20 d. C.'),'En el año 20 después de Cristo');
  assert.equal(spokenText('- Del 30–20 a.C.'),'Del 30 a 20 antes de Cristo');
  assert.equal(spokenText('---'),'');
  assert.equal(spokenText('-5 grados'),'menos 5 grados');
  assert.equal(spokenText('teórico-práctico'),'teórico práctico');
});
const sse = (events, truncate = false) => {
  const bytes = new TextEncoder().encode(events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join('')+(truncate?'':'data: [DONE]\n\n'));
  return new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close();}}),{headers:{'Content-Type':'text/event-stream'}});
};
test('streams UTF-8 fragments and final citations without buffering the full answer', async()=>{
  const deltas=[];
  const result=await readCompletion(sse([{choices:[{delta:{content:'¡Hola! '}}]},{choices:[{delta:{content:'¿Qué tal?',annotations:[{type:'url_citation'}]}}]}]),text=>deltas.push(text),signal);
  assert.deepEqual(deltas,['¡Hola! ','¿Qué tal?']);
  assert.equal(result.choices[0].message.content,'¡Hola! ¿Qué tal?');
  assert.equal(result.choices[0].message.annotations.length,1);
});
test('never retries another provider after partial speech has already been emitted',async()=>{
  process.env.OPENROUTER_API_KEY='test-only';process.env.GROQ_API_KEY='test-only';
  let calls=0;
  const complete=createRouter(async()=>{calls++;return sse([{choices:[{delta:{content:'Parcial'}}]}],true);});
  await assert.rejects(complete([{role:'user',content:'Hola'}],signal,true,()=>{}),{streamStarted:true});
  assert.equal(calls,1);
});
test('stream transport preserves fragments, final metadata and explicit errors',async()=>{
  const chunks=[];
  const complete=async(m,s,w,delta)=>{delta('Uno. ');delta('Dos.');return {text:'Uno. Dos.',web:{sources:[]}};};
  const response=new Response(chatStream(complete,[],signal),{headers:{'Content-Type':'application/x-ndjson'}});
  const result=await receiveChat(response,d=>chunks.push(d),signal);
  assert.deepEqual(chunks,['Uno. ','Dos.']);assert.ok(result.web);assert.equal(result.text,'Uno. Dos.');
  await assert.rejects(receiveChat(new Response(chatStream(async()=>{throw new Error('PRIVATE SECRET');},[],signal),{headers:{'Content-Type':'application/x-ndjson'}}),()=>{},signal),error=>!error.message.includes('PRIVATE SECRET'));
});
test('cancelling the stream propagates abort to the LLM',async()=>{
  let upstream;
  const response=chatStream(async(m,s,w,delta)=>{upstream=s;delta('Inicio');await new Promise(resolve=>s.addEventListener('abort',resolve,{once:true}));return {text:'Inicio'};},[],signal);
  const reader=response.getReader();await reader.read();await reader.cancel();assert.equal(upstream.aborted,true);
});
test('STT validates input and forwards audio with credentials only on the server',async()=>{
  process.env.GROQ_API_KEY='test-only';
  await assert.rejects(transcribeAudio({audio:'??',mime:'audio/webm'},signal),{status:400});
  await assert.rejects(transcribeAudio({audio:'a'.repeat(4_000_004),mime:'audio/webm'},signal),{status:400});
  const payload={audio:Buffer.alloc(200).toString('base64'),mime:'audio/wav'};
  const result=await transcribeAudio(payload,signal,async(url,options)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(options.body.get('model'),'whisper-large-v3-turbo');
    assert.equal(options.body.get('file').size,200);
    return Response.json({text:' Hola Astra '});
  });assert.equal(result.text,'Hola Astra');
  await assert.rejects(transcribeAudio(payload,signal,async()=>Response.json({}, {status:429})),{status:429});
});
test('TTS plays sequentially and ignores late completion after interruption',()=>{
  globalThis.document={documentElement:{lang:'es'}};
  const spoken=[];let cancelled=0,idle=0;
  const synth={getVoices:()=>[],speak:u=>spoken.push(u),cancel:()=>cancelled++};
  const queue=new SpeechQueue({synth,Utterance:class{constructor(text){this.text=text;}},onSpeaking:()=>{},onIdle:()=>idle++,onError:()=>assert.fail('TTS error')});
  queue.begin();queue.push('Primera frase. Segunda frase. ');queue.finish();
  assert.equal(spoken.length,1);spoken[0].onend();assert.equal(spoken.length,2);
  queue.stopSpeaking();spoken[1].onend();assert.equal(idle,0);assert.ok(cancelled>=2);assert.equal(queue.queue.length,0);
});
test('microphone tracks are released if permission resolves after cancellation',async()=>{
  globalThis.isSecureContext=true;globalThis.MediaRecorder=class{};globalThis.AudioContext=class{};
  let resolvePermission,stops=0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:()=>new Promise(resolve=>{resolvePermission=resolve;})}}});
  const stt=new TurnSTT({request:()=>assert.fail('Must not transmit'),onState:()=>{},onText:()=>assert.fail('Must not transcribe'),onError:()=>assert.fail('Must not fail')});
  const started=stt.start();stt.cancel();resolvePermission({getTracks:()=>[{stop(){stops++;}}]});await started;
  assert.equal(stops,1);
});

test('prefers natural Spanish voices and preserves sentence boundaries around abbreviations',()=>{
  const voices=[{name:'English Natural',lang:'en-US'},{name:'Spanish legacy',lang:'es-ES'}, {name:'Spanish Natural',lang:'es-ES'}];
  assert.equal(selectVoice(voices).name,'Spanish Natural');
  assert.equal(selectVoice([voices[0]]),null);
  const text='El Dr. García recomienda 3.14 unidades. Después, continúa.';
  assert.equal(text.slice(0,sentenceEnd(text)),'El Dr. García recomienda 3.14 unidades.');
  assert.equal(sentenceEnd('Una frase incompleta'),0);
});

test('loads delayed device voices and never starts audio after cancellation',()=>{
  globalThis.document={documentElement:{lang:'es'}};
  const events=new EventTarget();let voices=[],spoken=[];
  const synth={getVoices:()=>voices,speak:u=>spoken.push(u),cancel:()=>{},addEventListener:events.addEventListener.bind(events),removeEventListener:events.removeEventListener.bind(events)};
  const queue=new SpeechQueue({synth,Utterance:class{constructor(text){this.text=text;}},onSpeaking:()=>{},onIdle:()=>{},onError:()=>assert.fail('TTS error')});
  queue.begin();queue.push('Buenos días. ');queue.finish();assert.equal(spoken.length,0);
  voices=[{name:'Spanish Natural',lang:'es-ES'}];events.dispatchEvent(new Event('voiceschanged'));
  assert.equal(spoken.length,1);assert.equal(spoken[0].voice.name,'Spanish Natural');assert.ok(spoken[0].rate>0.9&&spoken[0].rate<1.05);
  queue.stopSpeaking();voices=[];queue.begin();queue.push('No debe sonar. ');queue.finish();queue.stopSpeaking();
  voices=[{name:'Spanish Natural',lang:'es-ES'}];events.dispatchEvent(new Event('voiceschanged'));assert.equal(spoken.length,1);
});
