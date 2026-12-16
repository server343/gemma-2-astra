import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits } from './public/docs/edits.js';
import { parseDocumentFull, accentColor } from './public/docs/markdown.js';
import { reviewDocument, requestedLimits } from './public/docs/review.js';
import { resolveDocuments, reviewMessage, reviewPrompt, compactForModel, estimateTokens } from './public/docs/session.js';
import { buildFile } from './public/docs/index.js';
import { extractOfficeText } from './public/docs/extract.js';
import { systemPrompt, needsDocumentGuide } from './router.js';

const base = '---\ntitle: Informe\ncolor: azul\n---\n# Informe\n\n## Introducción\n\nTexto inicial.\n\n## Datos\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n## Conclusiones\n\nFin del informe.\n';
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());

test('front matter sets cover, table of contents, accent colour and metadata', () => {
  const {meta, blocks} = parseDocumentFull('---\ntítulo: Plan\nportada: sí\nindice: sí\ncolor: #12ab34\nautor: Ana\n---\n# Plan\n\n> **Nota:** aviso\n\n+++\n\ntexto');
  assert.deepEqual([meta.title, meta.cover, meta.toc, meta.accent, meta.author], ['Plan', true, true, '12AB34', 'Ana']);
  assert.deepEqual(blocks.map(block => block.type), ['heading', 'callout', 'pagebreak', 'paragraph']);
  assert.equal(accentColor('Turquesa'), '0E7490');
  assert.equal(parseDocumentFull('# Sin cabecera\n\nhola').meta.cover, false);
});

test('section edits replace, insert, delete and patch text without resending the document', () => {
  let result = applyEdits(base, '@@ replace ## Conclusiones\nNueva conclusión.\n@@ insert-after ## Introducción\n## Contexto\n\nMás contexto.\n@@ text\n- Texto inicial.\n+ Texto mejorado.\n@@ meta color: verde');
  assert.equal(result.applied, 4);
  assert.deepEqual(result.errors, []);
  assert.match(result.markdown, /color: verde/);
  assert.match(result.markdown, /## Conclusiones\n\nNueva conclusión\./);
  assert.match(result.markdown, /Texto mejorado\.\n\n## Contexto\n\nMás contexto\.\n\n## Datos/);
  result = applyEdits(result.markdown, '@@ delete ## Datos\n@@ replace ## Inexistente\nx\n@@ text\n- no existe\n+ y');
  assert.equal(result.applied, 1);
  assert.equal(result.errors.length, 2);
  assert.match(result.errors[0], /Secciones disponibles: .*Contexto/);
  assert.doesNotMatch(result.markdown, /\| a \| b \|/);
  assert.match(applyEdits(base, '@@ append\n## Anexo\n\nExtra.').markdown, /Fin del informe\.\n\n## Anexo/);
  assert.equal(applyEdits(base, 'sin operaciones').applied, 0);
  // Una «sección» respeta subsecciones y no confunde encabezados dentro de bloques de código.
  const nested = '# T\n\n## A\n\n### A1\n\nx\n\n~~~\n## falso\n~~~\n\n## B\n\ny\n';
  assert.doesNotMatch(applyEdits(nested, '@@ delete ## A').markdown, /A1|falso/);
});

test('local review finds objective problems and compares against what the user asked for', () => {
  const bad = reviewDocument({format:'pdf', markdown:'# Informe\n\n## Resumen\n\nHola [Nombre del cliente], esto es lorem ipsum.\n\n## Vacía\n\n## Final\n\nOk.'}, {request:'Hazme un informe de 6 páginas', truncated:true});
  const codes = bad.errors.map(issue => issue.code);
  assert.deepEqual(['truncated', 'placeholder', 'empty-section', 'length-mismatch'].filter(code => !codes.includes(code)), []);
  const slides = '# Deck\n\nSubtítulo\n\n' + Array.from({length:4}, (_, i) => '## Idea ' + i + '\n\n- punto uno\n- punto dos\n').join('\n');
  assert.equal(reviewDocument({format:'pptx', markdown:slides}, {request:'una presentación de 5 diapositivas'}).errors.length, 0);
  assert.equal(reviewDocument({format:'pptx', markdown:slides}, {request:'presentación de 12 diapositivas'}).errors[0].code, 'length-mismatch');
  assert.equal(reviewDocument({format:'pptx', markdown:slides}, {request:'máximo 3 diapositivas'}).errors[0].code, 'length-mismatch');
  assert.deepEqual(requestedLimits('Quiero al menos 2 páginas y como máximo 800 palabras'), {pages:{value:2, mode:'min'}, words:{value:800, mode:'max'}});
  const good = reviewDocument({format:'docx', markdown:base + '\n' + 'palabra '.repeat(120)}, {request:'informe en Word'});
  assert.deepEqual(good.errors, []);
  assert.match(good.summary, /páginas? · 3 secciones · 1 tabla/);
});

test('document state is rebuilt across turns, edits fail loudly and trigger a focused review prompt', () => {
  const messages = [
    {role:'user', content:'Hazme un informe en PDF'},
    {role:'assistant', content:'Listo.\n```astra-file format=pdf name=informe\n' + base + '```'},
    {role:'user', content:'Añade riesgos y cambia la conclusión'},
    {role:'assistant', content:'```astra-edit name=informe\n@@ insert-after ## Datos\n## Riesgos\n\nSin riesgos graves.\n@@ replace ## Final\nx\n```'}
  ];
  const resolved = resolveDocuments(messages);
  assert.deepEqual(resolved[1].docs.map(doc => doc.kind), ['created']);
  assert.equal(resolved[3].docs[0].kind, 'edited');
  assert.match(resolved[3].docs[0].markdown, /## Riesgos/);
  const items = reviewMessage(resolved[3]);
  assert.equal(items[0].review.errors[0].code, 'edit-failed');
  const prompt = reviewPrompt(items);
  assert.match(prompt, /Revisión automática de «informe»/);
  assert.match(prompt, /No existe la sección «## Final»/);
  assert.match(prompt, /astra-edit/);
});

test('history sent to the model keeps one current copy of each document and drops stale attachments', () => {
  const longDoc = '# Informe\n\n' + Array.from({length:12}, (_, i) => '## Sección ' + i + '\n\n' + 'Contenido detallado de la sección. '.repeat(40)).join('\n\n') + '\n';
  const messages = [
    {role:'user', content:'Haz un informe largo en PDF'},
    {role:'assistant', content:'Listo.\n```astra-file format=pdf name=informe\n' + longDoc + '```'},
  ];
  for (let i = 0; i < 4; i++) {
    messages.push({role:'user', content:'Cambia la sección ' + i});
    messages.push({role:'assistant', content:'Hecho.\n```astra-edit name=informe\n@@ replace ## Sección ' + i + '\nTexto nuevo ' + i + '.\n```'});
  }
  const compact = compactForModel(messages);
  const fullCopies = compact.filter(message => message.content.includes('```astra-file')).length;
  assert.equal(fullCopies, 1);
  assert.match(compact.at(-1).content, /Texto nuevo 3\./);
  assert.match(compact.at(-1).content, /Texto nuevo 0\./);
  assert.match(compact[1].content, /versión anterior omitida/);
  const saving = 1 - estimateTokens(compact) / estimateTokens(messages);
  assert.ok(saving > 0.1, 'ahorro ' + saving);
  // Cada revisión nueva ya no vuelve a enviar copias completas anteriores.
  const naive = estimateTokens([...messages, {role:'user', content:'otra'}]);
  assert.ok(estimateTokens(compactForModel([...messages, {role:'user', content:'otra'}])) < naive);

  const attachments = ['a', 'b', 'c', 'd'].map(name => ({role:'user', content:[{type:'text', text:'Mira ' + name}, {type:'image_url', image_url:{url:'data:image/png;base64,AAAA'}}]}));
  const history = attachments.flatMap(message => [message, {role:'assistant', content:'ok'}]).concat({role:'user', content:'¿y ahora?'});
  const trimmed = compactForModel(history);
  assert.equal(trimmed.filter(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url')).length, 2);
  assert.match(JSON.stringify(trimmed[0]), /omitido del historial/);
  assert.equal(trimmed.at(-1).content, '¿y ahora?');
  const budget = compactForModel(Array.from({length:30}, (_, i) => ({role:i % 2 ? 'assistant' : 'user', content:'x'.repeat(5000)})).concat({role:'user', content:'fin'}), {textBudget:20_000});
  assert.ok(budget.length < 20 && budget.at(-1).content === 'fin' && budget[0].role === 'user');
});

test('system prompt only carries document and attachment instructions when they are needed', () => {
  const chat = [{role:'user', content:'¿Cuánto es 17 por 23?'}];
  const simple = systemPrompt(chat, {webSearch:true});
  const doc = systemPrompt([{role:'user', content:'Hazme una presentación de 8 diapositivas'}], {webSearch:true});
  assert.ok(simple.length < 1100, 'chat normal: ' + simple.length);
  assert.doesNotMatch(simple, /astra-file|Adjuntos:/);
  assert.match(doc, /astra-file/);
  assert.match(doc, /astra-edit/);
  assert.ok(doc.length < 4000);
  assert.match(systemPrompt([{role:'user', content:[{type:'text', text:'Resume'}, {type:'text', text:'informe.docx\ncontenido'}]}]), /Adjuntos:/);
  assert.equal(needsDocumentGuide([{role:'user', content:[{type:'text', text:'Resume esto'}, {type:'text', text:'contrato.pdf ...'}]}]), false);
  assert.equal(needsDocumentGuide([{role:'user', content:'cambia el título'}, {role:'assistant', content:'[Archivo «x» generado; versión anterior omitida.]'}]), true);
  assert.equal(needsDocumentGuide([{role:'user', content:'Quiero un CV en Word'}]), true);
});

test('cover, table of contents, accent colour and callouts reach the generated files', async () => {
  const md = '---\ntitle: Plan anual\nsubtitle: Estrategia 2027\nauthor: Equipo\ncover: sí\ntoc: sí\ncolor: verde\n---\n# Plan anual\n\n## Contexto\n\n> **Nota:** dato clave.\n\n## Acciones\n\n- Una\n- Dos\n';
  const docx = await buildFile('docx', 'plan', md);
  const text = await extractOfficeText('plan.docx', await bytes(docx.blob));
  assert.match(text, /Estrategia 2027/);
  assert.match(text, /Índice/);
  assert.equal((text.match(/Plan anual/g) || []).length, 1, 'el título no se repite tras la portada');
  const {readZip} = await import('./public/docs/zip.js');
  const zip = readZip(await bytes(docx.blob));
  assert.match(await zip.text('word/styles.xml'), /13795B/);
  assert.ok(zip.has('word/footer1.xml') && zip.has('word/header1.xml'));
  assert.match(await zip.text('word/document.xml'), /<w:titlePg\/>/);
  const pdf = await buildFile('pdf', 'plan', md);
  assert.ok((await bytes(pdf.blob)).length > 1500);
  const deck = await extractOfficeText('plan.pptx', await bytes((await buildFile('pptx', 'plan', md + '\n## Cierre\n\nGracias.\n')).blob));
  assert.match(deck, /Contenido/);
  assert.match(deck, /Diapositiva \d+: Acciones/);
});
