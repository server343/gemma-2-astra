import test from 'node:test';
import assert from 'node:assert/strict';
import { createZip, readZip } from './public/docs/zip.js';
import { extractOfficeText } from './public/docs/extract.js';
import { parseDocument, safeName } from './public/docs/markdown.js';
import { extractBlocks } from './public/docs/artifacts.js';
import { buildFile } from './public/docs/index.js';

const sample = `# Informe solar

Párrafo con **negrita**, *cursiva* y acentos: ñ á é í ó ú, 5 €.

## Datos

- Uno
  - Subuno
1. Paso

| País | GW |
|---|---|
| China | 609 |
| España | 32 |

~~~
code line
~~~
`;
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());

test('zip writer and reader round-trip', async () => {
  const zip = readZip(await bytes(createZip([{name:'a.txt', data:'hola ñ'}, {name:'dir/b.bin', data:new Uint8Array([1, 2, 3])}])));
  assert.deepEqual(zip.names(), ['a.txt', 'dir/b.bin']);
  assert.equal(await zip.text('a.txt'), 'hola ñ');
  assert.deepEqual([...await zip.bytes('dir/b.bin')], [1, 2, 3]);
  assert.throws(() => readZip(new Uint8Array(40)), /no es un documento/);
});

test('markdown subset becomes blocks', () => {
  const blocks = parseDocument(sample);
  assert.deepEqual(blocks.map(block => block.type), ['heading', 'paragraph', 'heading', 'list', 'list', 'table', 'code']);
  assert.equal(blocks[3].items[1].level, 1);
  assert.equal(blocks[4].ordered, true);
  assert.equal(blocks[5].header.length, 2);
  assert.equal(blocks[5].rows.length, 2);
  assert.equal(safeName('Informe Año 2026!.pdf'), 'Informe-Ano-2026');
});

test('astra-file and astra-edit blocks are detected, and unfinished ones are hidden while streaming', () => {
  const reply = 'Aquí tienes.\n\n```astra-file format=docx name="Mi informe"\n# Hola\n\ntexto\n```\n\nListo.';
  const {text, blocks} = extractBlocks(reply);
  assert.equal(blocks.length, 1);
  assert.deepEqual([blocks[0].kind, blocks[0].format, blocks[0].name], ['file', 'docx', 'Mi-informe']);
  assert.match(blocks[0].body, /^# Hola/);
  assert.doesNotMatch(text, /astra-file|# Hola/);
  assert.match(extractBlocks('Voy.\n```astra-file format=pdf name=x\n# Titulo\nmedio', {final:false}).text, /Preparando el archivo/);
  const cut = extractBlocks('Voy.\n```astra-file format=pdf name=x\n# Titulo\nmedio');
  assert.equal(cut.blocks[0].truncated, true);
  assert.equal(extractBlocks('```astra-file format=exe name=x\n# a\n```').blocks.length, 0);
  const edit = extractBlocks('Hecho.\n```astra-edit name=informe\n@@ delete ## Datos\n```');
  assert.deepEqual([edit.blocks[0].kind, edit.blocks[0].name], ['edit', 'informe']);
  assert.equal(extractBlocks('Sin archivos').text, 'Sin archivos');
});

test('generated Word, PowerPoint and PDF files are valid packages', async () => {
  const docx = await buildFile('docx', 'informe', sample);
  assert.equal(docx.filename, 'informe.docx');
  const zip = readZip(await bytes(docx.blob));
  for (const part of ['[Content_Types].xml', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml']) assert.ok(zip.has(part), part);
  const text = await extractOfficeText('informe.docx', await bytes(docx.blob));
  assert.match(text, /# Informe solar/);
  assert.match(text, /\| China \| 609 \|/);
  assert.match(text, /ñ á é í ó ú, 5 €/);

  const pptx = await buildFile('pptx', 'deck', sample);
  const slides = await extractOfficeText('deck.pptx', await bytes(pptx.blob));
  assert.match(slides, /Diapositiva 1: Informe solar/);
  assert.match(slides, /Diapositiva 2: Datos/);
  assert.match(slides, /\| España \| 32 \|/);

  const pdf = await buildFile('pdf', 'doc', sample);
  const raw = await bytes(pdf.blob);
  assert.equal(new TextDecoder('latin1').decode(raw.subarray(0, 8)), '%PDF-1.4');
  assert.match(new TextDecoder('latin1').decode(raw.subarray(-6)), /%%EOF/);
  await assert.rejects(() => buildFile('exe', 'x', sample), /no compatible/);
});

test('Excel workbooks are read as CSV per sheet and tampered files are rejected', async () => {
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>7</v></c></row></sheetData></worksheet>';
  const book = createZip([
    {name:'xl/workbook.xml', data:'<workbook><sheets><sheet name="Ventas &amp; más" sheetId="1" r:id="rId1"/></sheets></workbook>'},
    {name:'xl/_rels/workbook.xml.rels', data:'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'},
    {name:'xl/sharedStrings.xml', data:'<sst><si><t>Mes, uno</t></si></sst>'},
    {name:'xl/worksheets/sheet1.xml', data:sheet}
  ]);
  assert.equal(await extractOfficeText('libro.xlsx', await bytes(book)), '## Hoja: Ventas & más\n"Mes, uno",,7');
  const wrong = await bytes(createZip([{name:'x.txt', data:'x'}]));
  await assert.rejects(() => extractOfficeText('malo.docx', wrong), /Word válido/);
});

test('the preview layout is the same one used for the downloadable PDF', async () => {
  const {layoutPdf} = await import('./public/docs/pdf.js');
  const {parseDocumentFull} = await import('./public/docs/markdown.js');
  const {planDeck} = await import('./public/docs/pptx.js');
  const md = '---\ncover: sí\ntoc: sí\ncolor: verde\n---\n# Plan\n\n## A\n\n' + 'texto '.repeat(900) + '\n\n## B\n\n| x | y |\n|---|---|\n| 1 | 2 |\n';
  const {meta, blocks} = parseDocumentFull(md);
  const {pages, size} = layoutPdf(blocks, {title:'Plan', meta});
  assert.ok(pages.length >= 4, 'portada + índice + contenido');
  assert.ok(size.width > 500 && size.height > 800);
  assert.ok(pages.every(ops => ops.every(op => typeof op === 'string')));
  assert.ok(pages.flat().some(op => /\(Índice\) Tj/.test(op)), 'el índice se dibuja');
  const pdf = new TextDecoder('latin1').decode(await bytes((await buildFile('pdf', 'plan', md)).blob));
  assert.equal(Number(/\/Count (\d+)/.exec(pdf)[1]), pages.length);
  const deck = planDeck(blocks, {title:'Plan', meta:{...meta, toc:true}});
  assert.ok(deck.pages.length >= 2);
});
