import test from 'node:test';
import assert from 'node:assert/strict';
import { extractConstraints, measureDraft, checkConstraints } from './precision.js';
import { withReflection, shouldReflect, reviewPrompt, improvementPrompt } from './reflection.js';
import { createRouter, systemPrompt } from './router.js';

test('precision checks read what the user asked for and measure the answer', () => {
  assert.deepEqual(extractConstraints('Explícamelo en 3 frases y sin listas').map(item => item.kind).sort(), ['no-lists', 'sentences']);
  assert.deepEqual(extractConstraints('Dame cinco ideas para un nombre, máximo 60 palabras').map(item => [item.kind, item.value, item.mode]), [['words', 60, 'max'], ['items', 5, 'exact']]);
  assert.deepEqual(measureDraft('Primera frase. Segunda frase! ¿Tercera?').sentences, 3);
  const list = '- uno\n- dos\n- tres\n';
  assert.equal(measureDraft(list).listItems, 3);
  assert.deepEqual(checkConstraints('Dame 5 ideas', list), ['Se pidió 5 ideas y la respuesta tiene 3.']);
  assert.deepEqual(checkConstraints('Dame 3 ideas', list), []);
  assert.deepEqual(checkConstraints('Explícalo en 2 frases', 'Una frase. Otra frase. Y una tercera.'), ['Se pidió 2 frases y la respuesta tiene 3.']);
  assert.deepEqual(checkConstraints('Resúmelo en una frase', 'Es una sola frase.'), []);
  assert.match(checkConstraints('Escribe un texto de máximo 10 palabras', 'Este texto tiene bastantes más palabras de las permitidas por el usuario aquí.')[0], /como máximo 10 palabras y la respuesta tiene 13/);
  assert.match(checkConstraints('Responde sin listas', '- a\n- b')[0], /no usar listas/);
  assert.match(checkConstraints('Hazme una tabla de precios', 'Aquí no hay tabla.')[0], /una tabla/);
  assert.deepEqual(checkConstraints('¿Qué hora es en Tokio?', 'Son las 5.'), []);
});

// Enrutador simulado: devuelve, por orden, las respuestas indicadas y registra las peticiones.
function fakeComplete(replies) {
  const calls = [];
  const complete = async (messages, signal, web, onDelta, options = {}) => {
    calls.push({messages, web, options, streaming:Boolean(onDelta)});
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (onDelta) { onDelta.status?.('searching'); onDelta(reply.text); }
    return {text:reply.text, model:'modelo-x', ...(reply.web && {web:reply.web})};
  };
  return {complete, calls};
}
const signal = () => new AbortController().signal;
const collect = () => { const chunks = [], states = []; const onDelta = Object.assign(text => chunks.push(text), {status:state => states.push(state)}); return {onDelta, chunks, states}; };
const longRequest = [{role:'user', content:'Explícame con detalle cómo funciona la fotosíntesis y por qué es importante para el clima.'}];
const draftText = 'La fotosíntesis convierte luz, agua y CO2 en glucosa y oxígeno. '.repeat(8);

test('Gemma 3.0 reviews its draft and delivers it unchanged when it fits the request', async () => {
  const {complete, calls} = fakeComplete([{text:draftText, web:{sources:[{url:'https://x.org', title:'X'}]}}, {text:'{"cumple":true,"puntuacion":9,"problemas":[]}'}]);
  const sink = collect();
  const result = await withReflection(complete)(longRequest, signal(), true, sink.onDelta);
  assert.equal(result.text, draftText);
  assert.deepEqual(result.reflection, {verdict:'ok', score:9});
  assert.deepEqual(result.web, {sources:[{url:'https://x.org', title:'X'}]});
  assert.equal(sink.chunks.join(''), draftText);
  assert.ok(sink.states.includes('searching') && sink.states.includes('reflecting') && !sink.states.includes('improving'));
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0].options.version, calls[0].streaming], ['3.0', true]);
  assert.deepEqual([calls[1].web, calls[1].streaming, calls[1].options.temperature], [false, false, 0.1]);
  assert.match(calls[1].options.system, /revisor de calidad/);
  assert.match(calls[1].messages[0].content, /PETICIÓN DEL USUARIO:[\s\S]*fotosíntesis[\s\S]*BORRADOR DE LA RESPUESTA:[\s\S]*glucosa/);
});

test('when the reviewer finds problems, Gemma 3.0 rewrites the answer and streams only the improved version', async () => {
  const improved = 'Versión mejorada y corregida de la respuesta sobre la fotosíntesis.';
  const {complete, calls} = fakeComplete([{text:draftText}, {text:'Aquí va mi análisis: {"cumple":false,"puntuacion":4,"problemas":["No explica el papel en el clima","Dato incorrecto sobre el oxígeno"]}'}, {text:improved}]);
  const sink = collect();
  const result = await withReflection(complete)(longRequest, signal(), false, sink.onDelta);
  assert.equal(result.text, improved);
  assert.deepEqual(result.reflection, {verdict:'improved', score:4, issues:['No explica el papel en el clima', 'Dato incorrecto sobre el oxígeno']});
  assert.deepEqual(sink.states.filter(state => state !== 'searching'), ['reflecting', 'improving']);
  assert.equal(sink.chunks.join(''), improved, 'el usuario nunca ve el borrador descartado');
  const rewrite = calls[2].messages;
  assert.deepEqual(rewrite.slice(-2).map(message => message.role), ['assistant', 'user']);
  assert.equal(rewrite.at(-2).content, draftText);
  assert.match(rewrite.at(-1).content, /No explica el papel en el clima[\s\S]*no menciones que es una corrección/);
  assert.equal(calls[2].streaming, true);
});

test('automatic precision checks trigger the rewrite without spending a review call', async () => {
  const request = [{role:'user', content:'Dame 5 ideas para el nombre de una cafetería de barrio, por favor.'}];
  const draft = '- Café Luna\n- El Rincón\n- Granito\n';
  const {complete, calls} = fakeComplete([{text:draft}, {text:'- Café Luna\n- El Rincón\n- Granito\n- Brasa\n- Tostado'}]);
  const result = await withReflection(complete)(request, signal(), true, collect().onDelta);
  assert.equal(calls.length, 2, 'borrador + mejora, sin revisor');
  assert.equal(result.reflection.verdict, 'improved');
  assert.deepEqual(result.reflection.issues, ['Se pidió 5 ideas y la respuesta tiene 3.']);
  assert.match(calls[1].messages.at(-1).content, /Se pidió 5 ideas/);
});

test('reflection never loses the draft: failures, unreadable reviews, trivial chats, documents and voice go straight through', async () => {
  const run = async (replies, messages = longRequest, options = {}) => { const {complete, calls} = fakeComplete(replies); const result = await withReflection(complete)(messages, signal(), false, collect().onDelta, options); return {result, calls}; };
  let outcome = await run([{text:draftText}, new Error('proveedor caído')]);
  assert.deepEqual([outcome.result.text, outcome.result.reflection.verdict], [draftText, 'unchecked']);
  outcome = await run([{text:draftText}, {text:'no es JSON'}]);
  assert.equal(outcome.result.reflection.verdict, 'unchecked');
  outcome = await run([{text:draftText}, {text:'{"cumple":false,"problemas":["x"]}'}, new Error('falla la mejora')]);
  assert.deepEqual([outcome.result.text, outcome.result.reflection.verdict], [draftText, 'unchecked']);
  outcome = await run([{text:'¡Hola! ¿En qué puedo ayudarte?'}], [{role:'user', content:'Hola'}]);
  assert.deepEqual([outcome.calls.length, outcome.result.reflection.verdict], [1, 'direct']);
  outcome = await run([{text:'Aquí tienes.\n```astra-file format=pdf name=x\n# Título\n```'}]);
  assert.deepEqual([outcome.calls.length, outcome.result.reflection.verdict], [1, 'direct']);
  outcome = await run([{text:draftText}], longRequest, {voice:true});
  assert.deepEqual([outcome.calls.length, outcome.result.reflection.verdict], [1, 'direct']);
  assert.equal(shouldReflect([{role:'user', content:[{type:'text', text:'Resume'}, {type:'text', text:'doc.txt\nhola'}]}], 'ok'), true);
  assert.equal(shouldReflect([{role:'user', content:'Cuánto es 2+2'}], '4'), true);
  // Un fallo del borrador se propaga: no hay nada que entregar.
  await assert.rejects(() => withReflection(fakeComplete([Object.assign(new Error('sin modelos'), {status:503})]).complete)(longRequest, signal(), false, collect().onDelta), {status:503});
  // Cancelar detiene el proceso.
  const controller = new AbortController();
  const {complete} = fakeComplete([{text:draftText}]);
  controller.abort();
  await assert.rejects(() => withReflection(complete)(longRequest, controller.signal, false, collect().onDelta));
});

test('Gemma 3.0 identity and the router overrides used by the reviewer', async () => {
  assert.match(systemPrompt([{role:'user', content:'hola'}], {version:'3.0'}), /Gemma 3\.0 Astra.*pensamiento reflexivo/);
  assert.match(systemPrompt([{role:'user', content:'hola'}]), /Gemma 2\.1 Astra/);
  process.env.OPENROUTER_API_KEY = 'k';
  const bodies = [];
  const request = async (url, options) => { bodies.push(JSON.parse(options.body)); return new Response(JSON.stringify({model:'m', choices:[{message:{content:'ok'}}]}), {status:200, headers:{'content-type':'application/json'}}); };
  const router = createRouter(request);
  await router([{role:'user', content:'x'}], signal(), false, undefined, {version:'3.0', system:'SISTEMA DEL REVISOR', temperature:0.1});
  await router([{role:'user', content:'x'}], signal(), false, undefined, {version:'3.0'});
  assert.deepEqual([bodies[0].messages[0].content, bodies[0].temperature], ['SISTEMA DEL REVISOR', 0.1]);
  assert.match(bodies[1].messages[0].content, /Gemma 3\.0 Astra/);
  delete process.env.OPENROUTER_API_KEY;
  assert.match(reviewPrompt([{role:'user', content:'p'}], 'b', ['f1']), /COMPROBACIONES AUTOMÁTICAS[\s\S]*f1/);
  assert.match(improvementPrompt(['a']), /- a/);
});
