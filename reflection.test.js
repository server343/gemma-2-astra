import test from 'node:test';
import assert from 'node:assert/strict';
import { extractConstraints, measureDraft, checkConstraints } from './precision.js';
import { withReflection, reviewPrompt, improvementPrompt, parseReview } from './reflection.js';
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
const draftText = ['La fotosíntesis convierte luz, agua y CO2 en glucosa y oxígeno.', 'Ocurre en los cloroplastos, gracias a la clorofila que absorbe la luz solar.', 'La primera fase captura energía y rompe moléculas de agua.', 'La segunda fase fija el carbono y construye azúcares para la planta.', 'Así se produce el oxígeno que respiramos en la atmósfera.', 'Además, los bosques y el plancton absorben grandes cantidades de dióxido de carbono.', 'Por eso la fotosíntesis ayuda a regular el clima del planeta.', 'Sin ella, la vida tal y como la conocemos no sería posible.'].join(' ') + ' ';

const okReview = '{"puntuacion":9,"criterios":{"relevancia":9,"completitud":9,"exactitud":10,"instrucciones":9,"claridad":9},"problemas":[],"checklist":[]}';
const stages = result => result.reflection.stages.map(stage => stage.name);

test('Gemma 3.0 analyses the request, guides the draft with a brief and delivers it unchanged when the review passes', async () => {
  const {complete, calls} = fakeComplete([{text:draftText, web:{sources:[{url:'https://x.org', title:'X'}]}}, {text:okReview}]);
  const sink = collect();
  const result = await withReflection(complete)(longRequest, signal(), true, sink.onDelta);
  assert.equal(result.text, draftText);
  assert.equal(result.reflection.verdict, 'ok');
  assert.equal(result.reflection.score, 9);
  assert.equal(result.reflection.rounds, 0);
  assert.equal(result.reflection.criteria.exactitud, 10);
  assert.ok(result.reflection.checks.every(check => check.status !== 'fail'));
  assert.deepEqual(stages(result), ['borrador', 'verificación', 'revisión']);
  assert.deepEqual(result.web, {sources:[{url:'https://x.org', title:'X'}]});
  assert.equal(sink.chunks.join(''), draftText);
  assert.ok(sink.states.includes('searching') && sink.states.includes('reflecting') && !sink.states.includes('improving'));
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0].options.version, calls[0].streaming], ['3.0', true]);
  assert.deepEqual([calls[1].web, calls[1].streaming, calls[1].options.temperature], [false, false, 0.1]);
  assert.match(calls[1].options.system, /revisor de calidad/);
  assert.match(calls[1].messages[0].content, /PETICIÓN DEL USUARIO:[\s\S]*fotosíntesis[\s\S]*BORRADOR DE LA RESPUESTA:[\s\S]*glucosa/);
});

test('the draft is guided by the explicit requirements of the request', async () => {
  const request = [{role:'user', content:'Explícame paso a paso qué es la inflación, en 3 frases y sin listas.'}];
  const {complete, calls} = fakeComplete([{text:'La inflación sube los precios. Reduce el poder adquisitivo. Los bancos centrales la controlan.'}, {text:okReview}]);
  const result = await withReflection(complete)(request, signal(), false, collect().onDelta);
  assert.match(calls[0].options.brief, /Requisitos del usuario:[\s\S]*3 frases[\s\S]*sin listas[\s\S]*paso a paso/);
  assert.match(calls[1].messages[0].content, /REQUISITOS \(checklist\):[\s\S]*Cumplir: 3 frases/);
  assert.equal(result.reflection.verdict, 'ok');
  assert.deepEqual(stages(result), ['borrador', 'verificación', 'revisión']);
  // Una petición simple con respuesta corta solo pasa por la verificación automática.
  const light = fakeComplete([{text:'La capital de Francia es París.'}]);
  const quick = await withReflection(light.complete)([{role:'user', content:'¿Cuál es la capital de Francia?'}], signal(), false, collect().onDelta);
  assert.deepEqual([quick.reflection.verdict, quick.reflection.depth, light.calls.length], ['ok', 'light', 1]);
});

test('the reviewer finds problems: one improvement round, re-verified, and only the improved text is streamed', async () => {
  const improved = 'Versión mejorada y corregida de la respuesta sobre la fotosíntesis, con el papel en el clima.';
  const review = 'Mi análisis: {"puntuacion":4,"criterios":{"exactitud":3},"problemas":[{"gravedad":"alta","texto":"Dato incorrecto sobre el oxígeno"},{"gravedad":"media","texto":"No explica el papel en el clima"},{"gravedad":"baja","texto":"Podría ser más breve"}],"checklist":[{"requisito":"Explicar la importancia","cumplido":false}]}';
  const {complete, calls} = fakeComplete([{text:draftText}, {text:review}, {text:improved}]);
  const sink = collect();
  const result = await withReflection(complete)(longRequest, signal(), false, sink.onDelta);
  assert.equal(result.text, improved);
  assert.equal(result.reflection.verdict, 'improved');
  assert.equal(result.reflection.rounds, 1);
  assert.equal(result.reflection.score, 4);
  assert.deepEqual(result.reflection.issues, ['Dato incorrecto sobre el oxígeno', 'No explica el papel en el clima', 'No cumple el requisito: Explicar la importancia']);
  assert.deepEqual(result.reflection.fixed, result.reflection.issues);
  assert.deepEqual(sink.states.filter(state => state !== 'searching'), ['reflecting', 'improving']);
  assert.equal(sink.chunks.join(''), improved, 'el usuario nunca ve el borrador descartado');
  const rewrite = calls[2].messages;
  assert.deepEqual(rewrite.slice(-2).map(message => message.role), ['assistant', 'user']);
  assert.equal(rewrite.at(-2).content, draftText);
  assert.match(rewrite.at(-1).content, /Dato incorrecto[\s\S]*no menciones que es una corrección/);
  assert.equal(calls[2].streaming, true);
  assert.doesNotMatch(rewrite.at(-1).content, /más breve/, 'los problemas de gravedad baja no se persiguen');
});

test('objective failures (count, language, arithmetic) trigger the rewrite without spending a review call', async () => {
  const request = [{role:'user', content:'Dame 5 ideas para el nombre de una cafetería de barrio, por favor.'}];
  let {complete, calls} = fakeComplete([{text:'- Café Luna\n- El Rincón\n- Granito\n'}, {text:'- Café Luna\n- El Rincón\n- Granito\n- Brasa\n- Tostado'}]);
  let result = await withReflection(complete)(request, signal(), true, collect().onDelta);
  assert.equal(calls.length, 2, 'borrador + mejora, sin revisor');
  assert.equal(result.reflection.verdict, 'improved');
  assert.deepEqual(result.reflection.issues, ['Se pidió 5 ideas y la respuesta tiene 3.']);
  assert.match(calls[1].messages.at(-1).content, /Se pidió 5 ideas/);
  assert.equal(result.reflection.checks.find(check => check.id === 'constraints').status, 'ok', 'tras la mejora la comprobación pasa');

  ({complete, calls} = fakeComplete([{text:'Para sumar: 15 + 27 = 41, así que el total es 41 manzanas.'}, {text:'Para sumar: 15 + 27 = 42, así que el total es 42 manzanas.'}]));
  result = await withReflection(complete)([{role:'user', content:'¿Cuánto es 15 + 27? Explícalo.'}], signal(), false, collect().onDelta);
  assert.equal(result.reflection.verdict, 'improved');
  assert.match(result.reflection.issues[0], /15 \+ 27/);
  assert.match(result.text, /= 42/);

  ({complete, calls} = fakeComplete([{text:'The answer is that photosynthesis converts light, water and carbon dioxide into glucose and oxygen for the plant.'}, {text:'La fotosíntesis convierte la luz, el agua y el dióxido de carbono en glucosa y oxígeno para la planta.'}]));
  result = await withReflection(complete)(longRequest, signal(), false, collect().onDelta);
  assert.equal(result.reflection.verdict, 'improved');
  assert.match(result.reflection.issues[0], /inglés.*español/);
});

test('a second round runs only when the first rewrite still has objective errors, and the worse candidate is never delivered', async () => {
  const request = [{role:'user', content:'Dame 5 ideas para el nombre de una cafetería de barrio, por favor.'}];
  const three = '- Café Luna\n- El Rincón\n- Granito\n';
  let {complete, calls} = fakeComplete([{text:three}, {text:'- Café Luna\n- El Rincón\n- Granito\n- Brasa'}, {text:'- Café Luna\n- El Rincón\n- Granito\n- Brasa\n- Tostado'}]);
  let result = await withReflection(complete)(request, signal(), false, collect().onDelta);
  assert.equal(calls.length, 3);
  assert.equal(result.reflection.rounds, 2);
  assert.equal(result.reflection.verdict, 'improved');
  // Si las mejoras empeoran el resultado, se conserva el borrador.
  ({complete, calls} = fakeComplete([{text:three}, {text:'Aquí hay [Nombre] y lorem ipsum.\n```js\nfunction ( {\n```'}, {text:'- uno\n- dos'}]));
  result = await withReflection(complete)(request, signal(), false, collect().onDelta);
  assert.equal(result.text, three);
  assert.equal(result.reflection.verdict, 'kept');
  assert.ok(result.reflection.remaining.length > 0);
});

test('reflection never loses the draft: failures, unreadable reviews, trivial chats, documents and voice go straight through', async () => {
  const run = async (replies, messages = longRequest, options = {}, engine = withReflection) => { const {complete, calls} = fakeComplete(replies); const result = await engine(complete)(messages, signal(), false, collect().onDelta, options); return {result, calls}; };
  let outcome = await run([{text:draftText}, new Error('proveedor caído')]);
  assert.deepEqual([outcome.result.text, outcome.result.reflection.verdict], [draftText, 'unchecked']);
  outcome = await run([{text:draftText}, {text:'no es JSON'}]);
  assert.equal(outcome.result.reflection.verdict, 'unchecked');
  outcome = await run([{text:draftText}, {text:'{"puntuacion":3,"problemas":[{"gravedad":"alta","texto":"x"}]}'}, new Error('falla la mejora')]);
  assert.deepEqual([outcome.result.text, outcome.result.reflection.verdict], [draftText, 'unchecked']);
  outcome = await run([{text:'¡Hola! ¿En qué puedo ayudarte?'}], [{role:'user', content:'Hola'}]);
  assert.deepEqual([outcome.calls.length, outcome.result.reflection.verdict, outcome.calls[0].streaming], [1, 'direct', true], 'los saludos se emiten directamente');
  outcome = await run([{text:'Aquí tienes.\n```astra-file format=pdf name=x\n# Título\n```'}], [{role:'user', content:'Hazme un PDF con el informe trimestral de ventas de la tienda.'}]);
  assert.deepEqual([outcome.calls.length, outcome.result.reflection.verdict], [1, 'direct']);
  outcome = await run([{text:draftText}], longRequest, {voice:true});
  assert.deepEqual([outcome.calls.length, outcome.result.reflection.verdict], [1, 'direct']);
  await assert.rejects(() => withReflection(fakeComplete([Object.assign(new Error('sin modelos'), {status:503})]).complete)(longRequest, signal(), false, collect().onDelta), {status:503});
  const controller = new AbortController();
  const {complete} = fakeComplete([{text:draftText}]);
  controller.abort();
  await assert.rejects(() => withReflection(complete)(longRequest, controller.signal, false, collect().onDelta));
});

test('the review circuit breaker skips the AI reviewer after repeated failures and recovers later', async () => {
  let clock = 0;
  const calls = [];
  const complete = async (messages, signal, web, onDelta, options = {}) => { calls.push(options.system ? 'revisor' : 'borrador'); if (options.system) throw new Error('revisor caído'); return {text:draftText, model:'m'}; };
  const reflective = withReflection(complete, {now:() => clock, breakerFailures:3, breakerMs:1000});
  for (let i = 0; i < 3; i++) assert.equal((await reflective(longRequest, signal(), false, undefined)).reflection.verdict, 'unchecked');
  assert.equal(calls.filter(call => call === 'revisor').length, 3);
  let result = await reflective(longRequest, signal(), false, undefined);
  assert.equal(calls.filter(call => call === 'revisor').length, 3, 'revisor desactivado temporalmente');
  assert.equal(result.reflection.verdict, 'unchecked');
  clock = 5000;
  await reflective(longRequest, signal(), false, undefined);
  assert.equal(calls.filter(call => call === 'revisor').length, 4, 'el circuito se cierra pasado el tiempo');
});

test('deep reviews of calculations get an independent solution that the reviewer compares', async () => {
  const request = [{role:'user', content:'Calcula cuánto es el 15 % de 240 € más el 21 % de IVA sobre el resultado, y explica cada paso del cálculo con detalle.'}];
  const {complete, calls} = fakeComplete([{text:'El 15 % de 240 es 36 €. Sumado da 276 € y con IVA 333,96 €.'}, {text:'36 + 240... RESULTADO: 333,96 €'}, {text:okReview}]);
  const result = await withReflection(complete)(request, signal(), false, collect().onDelta, {depth:'deep'});
  assert.equal(result.reflection.depth, 'deep');
  assert.equal(result.reflection.verdict, 'ok');
  assert.deepEqual(stages(result), ['borrador', 'verificación', 'cálculo independiente', 'revisión']);
  assert.match(calls[1].options.system, /Resuelve el problema/);
  assert.doesNotMatch(calls[1].messages[0].content, /333,96/, 'el solucionador no ve el borrador');
  assert.match(calls[2].messages[0].content, /RESULTADO INDEPENDIENTE[\s\S]*333,96/);
});

test('the draft has no time limit; only the review stage has a budget', async () => {
  let clock = 0;
  const slowDraft = fakeComplete([{text:draftText}, {text:okReview}]);
  const wrapped = async (...args) => { const result = await slowDraft.complete(...args); if (!args[4]?.system) clock += 10 * 60_000; return result; };
  const slow = await withReflection(wrapped, {now:() => clock, budgetMs:45_000})(longRequest, signal(), false, collect().onDelta);
  assert.equal(slow.reflection.verdict, 'ok', 'un borrador de 10 minutos se revisa igualmente');
  assert.equal(slowDraft.calls.length, 2);
  // Si la propia revisión consume el presupuesto, no se encadenan más llamadas.
  clock = 0;
  const review = fakeComplete([{text:draftText}, {text:'{"puntuacion":3,"problemas":[{"gravedad":"alta","texto":"x"}]}'}, {text:'mejorada'}]);
  const slowReview = async (...args) => { const result = await review.complete(...args); if (args[4]?.system) clock += 120_000; return result; };
  const result = await withReflection(slowReview, {now:() => clock, budgetMs:45_000})(longRequest, signal(), false, collect().onDelta);
  assert.equal(review.calls.length, 2);
  assert.equal(result.text, draftText);
});

test('parseReview understands the new and the legacy reviewer formats and rejects nonsense', () => {
  const legacy = parseReview('{"cumple":false,"puntuacion":4,"problemas":["falta algo"]}');
  assert.deepEqual([legacy.ok, legacy.score, legacy.issues.map(item => item.message)], [false, 4, ['falta algo']]);
  assert.equal(parseReview('{"cumple":true,"puntuacion":9,"problemas":[]}').ok, true);
  assert.equal(parseReview('{"puntuacion":6,"problemas":[]}').ok, false, 'puntuación baja sin problemas concretos no aprueba');
  const mixed = parseReview('```json\n{"criterios":{"relevancia":8,"exactitud":6},"problemas":[{"gravedad":"baja","texto":"detalle"}]}\n```');
  assert.deepEqual([mixed.score, mixed.ok, mixed.minor.length, mixed.issues.length], [7, true, 1, 0]);
  assert.equal(parseReview('no es JSON'), null);
  assert.equal(parseReview('{}'), null);
  assert.equal(parseReview('{"x":1}'), null);
  assert.deepEqual(parseReview('{"puntuacion":99,"problemas":[]}').score, 10);
});

test('Gemma 3.0 identity, the brief and the router overrides used by the reviewer', async () => {
  assert.match(systemPrompt([{role:'user', content:'hola'}], {version:'3.0'}), /Gemma 3\.0 Astra.*pensamiento reflexivo/);
  assert.match(systemPrompt([{role:'user', content:'hola'}]), /Gemma 2\.1 Astra/);
  assert.match(systemPrompt([{role:'user', content:'hola'}], {version:'3.0', brief:'BRIEF-X'}), /BRIEF-X$/);
  process.env.OPENROUTER_API_KEY = 'k';
  const bodies = [];
  const request = async (url, options) => { bodies.push(JSON.parse(options.body)); return new Response(JSON.stringify({model:'m', choices:[{message:{content:'ok'}}]}), {status:200, headers:{'content-type':'application/json'}}); };
  const router = createRouter(request);
  await router([{role:'user', content:'x'}], signal(), false, undefined, {version:'3.0', system:'SISTEMA DEL REVISOR', temperature:0.1});
  await router([{role:'user', content:'x'}], signal(), false, undefined, {version:'3.0', brief:'BRIEF-Y'});
  assert.deepEqual([bodies[0].messages[0].content, bodies[0].temperature], ['SISTEMA DEL REVISOR', 0.1]);
  assert.match(bodies[1].messages[0].content, /Gemma 3\.0 Astra[\s\S]*BRIEF-Y/);
  delete process.env.OPENROUTER_API_KEY;
  assert.match(reviewPrompt([{role:'user', content:'p'}], 'b', {findings:[{message:'f1'}], solver:'42'}), /COMPROBACIONES AUTOMÁTICAS[\s\S]*f1[\s\S]*RESULTADO INDEPENDIENTE[\s\S]*42/);
  assert.match(improvementPrompt(['a']), /- a/);
});
