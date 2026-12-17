import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, verifyArithmetic } from './reflection/arithmetic.js';
import { detectLanguage, expectedLanguage } from './reflection/language.js';
import { analyzeRequest, briefFor } from './reflection/analyze.js';
import { runChecks, candidateScore } from './reflection/checks.js';

const ask = (text, options) => analyzeRequest([{role:'user', content:text}], options);
const check = (request, draft, sources) => runChecks({request, draft, analysis:ask(request), sources});
const failing = result => result.findings.filter(item => item.severity === 'error').map(item => item.id);

test('the arithmetic evaluator is exact and never executes code', () => {
  assert.equal(evaluate('2+3*4'), 14);
  assert.equal(evaluate('(3+4) × 2'), 14);
  assert.equal(evaluate('2^10'), 1024);
  assert.equal(evaluate('100 - 25%'), 75);
  assert.equal(evaluate('200 + 10%'), 220);
  assert.equal(evaluate('50%*80'), 40);
  assert.equal(evaluate('7 / 2'), 3.5);
  assert.equal(evaluate('1.200 + 300'), 1500);
  for (const hostile of ['process.exit()', 'require("fs")', '1; 2', '(1+', '2 +', 'constructor', '9'.repeat(5) + '^' + '9'.repeat(5) + '^9']) assert.ok(evaluate(hostile) === null || Number.isFinite(evaluate(hostile)) || evaluate(hostile) === null);
  assert.equal(evaluate('process.exit()'), null);
  assert.equal(evaluate('1/0'), null);
});

test('arithmetic verification flags wrong results and ignores correct ones, lists and code', () => {
  assert.equal(verifyArithmetic('15 + 27 = 41').wrong[0].computed, 42);
  assert.equal(verifyArithmetic('15 % de 200 es 35').wrong[0].computed, 30);
  assert.equal(verifyArithmetic('(3+4) × 2 = 15').wrong.length, 1);
  assert.deepEqual(verifyArithmetic('3 x 4 = 12, 7 / 2 = 3,5 y 1.200 + 300 = 1.500.').wrong, []);
  assert.deepEqual(verifyArithmetic('Valores 1, 2, 3 = 6 elementos').wrong, [], 'las listas no son operaciones');
  assert.deepEqual(verifyArithmetic('```\n2 + 2 = 5\n```').wrong, []);
  assert.deepEqual(verifyArithmetic('Sin números aquí.'), {wrong:[], checked:[]});
});

test('language detection and the language the user expects', () => {
  assert.equal(detectLanguage('La fotosíntesis es el proceso por el que las plantas convierten la luz en energía para crecer.').lang, 'es');
  assert.equal(detectLanguage('Photosynthesis is the process by which plants convert light into energy so that they can grow.').lang, 'en');
  assert.equal(detectLanguage('La photosynthèse est le processus par lequel les plantes transforment la lumière en énergie pour grandir.').lang, 'fr');
  assert.equal(detectLanguage('hola').lang, null);
  assert.deepEqual(expectedLanguage('Escribe una carta en inglés para mi jefe'), {lang:'en', explicit:true});
  assert.equal(expectedLanguage('Explícame con detalle cómo funciona la fotosíntesis y por qué es importante').lang, 'es');
});

test('request analysis extracts intent, complexity, requirements and depth', () => {
  assert.equal(ask('Hola').complexity, 'trivial');
  assert.equal(ask('Hola').depth, 'none');
  assert.equal(ask('¿Cuánto es 15 + 27?').intent, 'math');
  assert.equal(ask('Explícame cómo funciona la fotosíntesis').intent, 'factual', '«funciona» no es código');
  assert.equal(ask('Escribe una función en Python que ordene una lista').intent, 'code');
  const rich = ask('Explícame paso a paso la inflación en 3 frases, sin listas y en inglés. ¿Qué la causa? ¿Cómo se mide?');
  const text = rich.requirements.map(item => item.text).join('|');
  assert.match(text, /inglés/); assert.match(text, /3 frases/); assert.match(text, /sin listas/); assert.match(text, /paso a paso/); assert.match(text, /Qué la causa/);
  assert.equal(ask('Resume esto', {depth:'deep'}).depth, 'deep');
  assert.equal(ask('Hola', {depth:'deep'}).depth, 'none');
  assert.equal(ask('Traduce "buenos días" al inglés').language.lang, null, 'en traducciones no se exige un idioma');
  assert.equal(briefFor(ask('Dame 5 ideas, máximo 60 palabras')).includes('Requisitos del usuario'), true);
  assert.equal(briefFor(ask('Buenas')), '');
  assert.equal(analyzeRequest([{role:'user', content:[{type:'text', text:'Resume el documento'}, {type:'text', text:'doc.txt\ncontenido'}]}]).attachments, true);
});

test('each checker detects its own kind of failure and stays quiet on good answers', () => {
  const good = 'La fotosíntesis convierte la luz, el agua y el dióxido de carbono en glucosa y oxígeno dentro de los cloroplastos de las plantas.';
  assert.deepEqual(failing(check('Explícame la fotosíntesis con detalle', good)), []);
  assert.deepEqual(failing(check('Dame 3 ideas', '- a\n- b')), ['constraints']);
  assert.deepEqual(failing(check('Explícame la fotosíntesis con detalle', 'Photosynthesis is the process by which plants convert light into chemical energy, and it is essential for life on this planet.')), ['language']);
  assert.deepEqual(failing(check('Calcula esto', 'Total: 15 + 27 = 41 euros.')), ['arithmetic']);
  assert.deepEqual(failing(check('Dame un ejemplo', 'Aquí:\n```json\n{"a": 1,}\n```')), ['code']);
  assert.deepEqual(failing(check('Dame un ejemplo', 'Aquí:\n```js\nconst x = (;\n```')), ['code']);
  assert.deepEqual(failing(check('Dame un ejemplo', 'Aquí:\n```js\nconst x = await fetch("/a");\nexport default x;\n```')), [], 'import/export y await no son errores');
  assert.deepEqual(failing(check('Dame los datos en formato json', 'Aquí tienes {no es json}')), ['format-json']);
  assert.deepEqual(failing(check('Dame los datos en formato json', '```json\n{"a":1}\n```')), []);
  assert.ok(failing(check('Dame un ejemplo', 'Código:\n```js\nlet a = 1;\n')).includes('structure'));
  assert.deepEqual(failing(check('Cuéntame algo', 'Esto es una frase repetida muchas veces. '.repeat(4))), ['repetition']);
  assert.deepEqual(failing(check('Escribe una carta', 'Estimado [Nombre]:\nLe escribo para...')), ['placeholders']);
  assert.equal(check('Cuéntame algo', 'Texto sin terminar que se corta justo en medio de la explicación sobre algo importante y '.repeat(5)).findings.some(item => item.id === 'truncation'), true);
});

test('links are only trusted when they come from the request or the web sources', () => {
  const draft = 'Más información en https://www.ejemplo.org/guia y https://inventado.example/x.';
  assert.equal(check('Busca información', draft).findings.filter(item => item.id === 'links').length, 1);
  const verified = check('Busca información', draft, [{url:'https://ejemplo.org/otra'}, {url:'https://inventado.example/y'}]);
  assert.equal(verified.findings.filter(item => item.id === 'links').length, 0);
  assert.equal(check('Mira https://ejemplo.org y dime', 'Visita https://ejemplo.org').findings.some(item => item.id === 'links'), false);
});

test('a checker that crashes is skipped without stopping the others, and candidates are scored', () => {
  const result = runChecks({request:'x', draft:null, analysis:{requirements:[], language:{}}});
  assert.ok(result.checks.length > 0);
  assert.equal(candidateScore([]), 100);
  assert.equal(candidateScore([{severity:'error'}, {severity:'warn'}]), 69);
  assert.equal(candidateScore(Array(10).fill({severity:'error'})), 0);
});
