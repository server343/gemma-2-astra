import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocumentFull } from './public/docs/markdown.js';
import { parseChart } from './public/docs/chart.js';
import { buildFile } from './public/docs/index.js';
import { layoutPdf } from './public/docs/pdf.js';
import { readZip } from './public/docs/zip.js';
import { extractOfficeText } from './public/docs/extract.js';

const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const latin = async blob => new TextDecoder('latin1').decode(await bytes(blob));

const complex = `---
título: Informe técnico
fuente: Times New Roman
tamaño: 12
orientación: horizontal
página: Letter
márgenes: estrechos
interlineado: amplio
columnas: 2
alineación: justificado
numeración: sí
encabezado: Confidencial
números de página: no
marca de agua: Borrador
fondo: oscuro
proporción: 4:3
color: verde
---
# Informe técnico

## Resultados

Un párrafo de ejemplo con texto suficiente para comprobar el justificado en dos columnas del documento generado. ${'Más texto para llenar la línea. '.repeat(12)}

> [!peligro] Revisar antes de publicar.

~~~kpi
Ingresos | 4,8 M€ | +18 %
Churn | 2,1 % | -0,4 pp
~~~

~~~chart
tipo: barras
titulo: Ventas
etiquetas: T1, T2, T3
2025: 1,5; 2,5; 3
2026: 2; 3,5; 4
~~~

| Concepto | Importe | Variación |
|:--|--:|:-:|
| Ventas | 1.200 | +5 % |
| Costes | 800 | -3 % |

### Detalle

- Punto uno
`;

test('front matter accepts Spanish names for every page option', () => {
  const {meta} = parseDocumentFull(complex);
  assert.deepEqual([meta.font, meta.size, meta.orientation, meta.page, meta.margins, meta.spacing, meta.columns, meta.align], ['serif', 12, 'landscape', 'letter', 'narrow', 'relaxed', 2, 'justify']);
  assert.deepEqual([meta.numbering, meta.header, meta.pagenumbers, meta.watermark, meta.dark, meta.ratio, meta.accent], [true, 'Confidencial', false, 'Borrador', true, '4:3', '13795B']);
  const defaults = parseDocumentFull('# Hola').meta;
  assert.deepEqual([defaults.page, defaults.orientation, defaults.font, defaults.columns, defaults.pagenumbers, defaults.dark, defaults.ratio], ['a4', 'portrait', 'sans', 1, true, false, '16:9']);
});

test('numbered headings, coloured callouts, aligned tables, KPI cards and charts are parsed', () => {
  const {blocks} = parseDocumentFull(complex);
  const headings = blocks.filter(block => block.type === 'heading').map(block => block.runs.map(run => run.t).join(''));
  assert.deepEqual(headings, ['Informe técnico', '1. Resultados', '1.1 Detalle']);
  assert.equal(blocks.find(block => block.type === 'callout').kind, 'danger');
  const table = blocks.find(block => block.type === 'table');
  assert.deepEqual(table.align, ['left', 'right', 'center']);
  const kpi = blocks.find(block => block.type === 'kpi');
  assert.deepEqual(kpi.items.map(item => item.value), ['4,8 M€', '2,1 %']);
  const chart = blocks.find(block => block.type === 'chart').spec;
  assert.deepEqual([chart.type, chart.title, chart.labels, chart.series[0].values, chart.series[1].values], ['bar', 'Ventas', ['T1', 'T2', 'T3'], [1.5, 2.5, 3], [2, 3.5, 4]]);
  assert.deepEqual(parseChart(['tipo: circular', 'etiquetas: A, B', 'Datos: 30, 70']).series[0].values, [30, 70]);
  assert.equal(parseChart(['tipo: barras', 'sin datos']), null);
  // Las columnas numéricas se alinean solas a la derecha.
  assert.deepEqual(parseDocumentFull('| a | b |\n|---|---|\n| x | 10 |\n| y | 2,5 % |').blocks[0].align, ['left', 'right']);
});

test('PDF layout follows the requested page size, orientation, columns, font and watermark', async () => {
  const {meta, blocks} = parseDocumentFull(complex);
  const {pages, size, family} = layoutPdf(blocks, {title:'Informe técnico', meta});
  assert.deepEqual([size.width, size.height, family], [792, 612, 'serif']);
  const xs = new Set(pages.flat().filter(op => / Td \(/.test(op)).map(op => Math.round(Number(/ (\d+(?:\.\d+)?) [\d.]+ Td \(/.exec(op)[1]))));
  assert.ok([...xs].some(x => x > size.width / 2), 'hay texto en la segunda columna');
  assert.ok(pages[0][0].includes(' Tm ') && pages[0][0].includes('BORRADOR'), 'marca de agua detrás del contenido');
  assert.ok(pages.flat().some(op => / Tw BT|[\d.]+ Tw /.test(op) || / [\d.]+ Tw /.test(op)), 'párrafos justificados');
  assert.ok(!pages.flat().some(op => /Página \d+ de/.test(op)), 'sin números de página');
  assert.ok(pages[0].some(op => op.includes('(Confidencial)')), 'encabezado');
  const pdf = await latin((await buildFile('pdf', 'informe', complex)).blob);
  assert.match(pdf, /\/BaseFont \/Times-Roman/);
  assert.match(pdf, /\/MediaBox \[0 0 792 612\]/);
});

test('Word follows the requested layout: landscape, columns, font, justification, header, watermark and styles', async () => {
  const docx = await buildFile('docx', 'informe', complex);
  const zip = readZip(await bytes(docx.blob));
  const document = await zip.text('word/document.xml');
  assert.match(document, /w:orient="landscape"/);
  assert.match(document, /<w:pgSz w:w="15840" w:h="12240"/);
  assert.equal((document.match(/<w:sectPr>/g) || []).length, 2, 'una sección de una columna y otra de dos');
  assert.match(document, /<w:cols w:num="2"/);
  assert.match(document, /<w:jc w:val="both"\/>/);
  assert.match(document, /<w:pStyle w:val="CalloutDanger"\/>/);
  assert.match(document, /<w:jc w:val="right"\/>/, 'columna numérica a la derecha');
  assert.match(document, /Ingresos/);
  const styles = await zip.text('word/styles.xml');
  assert.match(styles, /w:ascii="Times New Roman"/);
  assert.match(styles, /<w:sz w:val="24"\/>/);
  assert.match(styles, /B3261E/);
  assert.match(await zip.text('word/header1.xml'), /Confidencial/);
  assert.match(await zip.text('word/header1.xml'), /PowerPlusWaterMarkObject/);
  assert.match(await zip.text('word/header1.xml'), /BORRADOR/);
  assert.doesNotMatch(await zip.text('word/footer1.xml'), / PAGE /);
  // Sin lienzo (Node) el gráfico se convierte en una tabla con los mismos datos.
  assert.match(await extractOfficeText('informe.docx', await bytes(docx.blob)), /\| T1 \| 1,5 \| 2 \|/);
});

test('PowerPoint follows ratio, dark theme and shows KPI cards; agenda does not double the numbers', async () => {
  const pptx = await buildFile('pptx', 'deck', complex.replace('proporción: 4:3', 'proporción: 4:3\nindice: sí') + '\n## Cierre\n\nGracias.\n');
  const zip = readZip(await bytes(pptx.blob));
  assert.match(await zip.text('ppt/presentation.xml'), /<p:sldSz cx="9144000" cy="6858000"/);
  const slide = await zip.text('ppt/slides/slide3.xml');
  assert.match(slide, /15131C/);
  const text = await extractOfficeText('deck.pptx', await bytes(pptx.blob));
  assert.match(text, /4,8 M€/);
  assert.match(text, /Contenido/);
  assert.doesNotMatch(text, /1\. 1\./);
});

// Lienzo simulado: comprueba que los gráficos se incrustan como imagen en los tres formatos.
test('charts are embedded as images in PDF, Word and PowerPoint when a canvas is available', async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...new Array(64).fill(1)]);
  class FakeCanvas {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() { const data = new Uint8ClampedArray(this.width * this.height * 4).fill(255); return new Proxy({}, {get:(target, name) => name === 'measureText' ? () => ({width:20}) : name === 'getImageData' ? () => ({data}) : () => {}, set:() => true}); }
    convertToBlob() { return Promise.resolve(new Blob([png], {type:'image/png'})); }
  }
  globalThis.OffscreenCanvas = FakeCanvas;
  try {
    const md = '---\ncolor: azul\n---\n# Gráficos\n\n## Ventas\n\n~~~chart\ntipo: barras\netiquetas: A, B\nS: 1, 2\n~~~\n';
    const pdf = await latin((await buildFile('pdf', 'g', md)).blob);
    assert.match(pdf, /\/Subtype \/Image/);
    assert.match(pdf, /\/XObject << \/Im1 \d+ 0 R >>/);
    const docx = readZip(await bytes((await buildFile('docx', 'g', md)).blob));
    assert.ok(docx.has('word/media/chart1.png'));
    assert.match(await docx.text('word/_rels/document.xml.rels'), /media\/chart1\.png/);
    assert.match(await docx.text('word/document.xml'), /<w:drawing>/);
    assert.match(await docx.text('[Content_Types].xml'), /Extension="png"/);
    const pptx = readZip(await bytes((await buildFile('pptx', 'g', md)).blob));
    assert.ok(pptx.has('ppt/media/chart1.png'));
    assert.match(await pptx.text('ppt/slides/_rels/slide2.xml.rels'), /media\/chart1\.png/);
    assert.match(await pptx.text('ppt/slides/slide2.xml'), /<p:pic>/);
  } finally { delete globalThis.OffscreenCanvas; }
});

test('the local review understands documents with charts, KPI cards and advanced options', async () => {
  const {reviewDocument} = await import('./public/docs/review.js');
  for (const format of ['pdf', 'docx', 'pptx']) {
    const review = reviewDocument({format, markdown:complex}, {request:'Hazme un informe'});
    assert.ok(review.summary.includes('1 gráfico'), format + ': ' + review.summary);
    assert.equal(review.errors.length, 0, format);
  }
});
