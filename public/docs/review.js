// Revisión local y gratuita de un documento: no consume tokens. Detecta problemas objetivos
// (marcadores sin rellenar, secciones vacías, incumplir el número de páginas o diapositivas pedido...).
import { parseDocumentFull, plain } from './markdown.js';
import { slidesFrom } from './pptx.js';

const placeholder = /\[(?:nombre|fecha|empresa|tu |su |insertar|inserta|completar|completa|añadir|añade|aquí|xxx|texto|cargo|ciudad|direcci[oó]n|tel[eé]fono|correo|email|\.\.\.|…)[^\]\n]{0,40}\]|lorem ipsum|\bTODO\b|\bTBD\b|\bX{3,}\b|\{\{[^}\n]*\}\}|\bpor completar\b|\bpendiente de rellenar\b/i;
const words = text => (String(text).match(/[\p{L}\p{N}]+/gu) || []).length;

// Extrae del mensaje del usuario las medidas que pidió (diapositivas, páginas, palabras).
export function requestedLimits(request) {
  const text = String(request || '').toLowerCase().normalize('NFC');
  const limits = {};
  const find = (pattern, key) => {
    const match = pattern.exec(text);
    if (!match) return;
    const before = text.slice(Math.max(0, match.index - 28), match.index);
    const mode = /(?:m[aá]ximo|m[aá]x\.?|hasta|no m[aá]s de|como mucho|menos de)\s*(?:de\s*)?$/.test(before) ? 'max' : /(?:m[ií]nimo|al menos|no menos de|m[aá]s de)\s*(?:de\s*)?$/.test(before) ? 'min' : 'about';
    limits[key] = {value:Number(match[1]), mode};
  };
  find(/(\d{1,3})\s*(?:diapositivas?|slides?|l[aá]minas?)/, 'slides');
  find(/(\d{1,3})\s*(?:p[aá]ginas?|p[aá]gs?\.?|folios?|hojas?)/, 'pages');
  find(/(\d{2,5})\s*palabras/, 'words');
  find(/(\d{1,2})\s*(?:secciones|apartados|cap[ií]tulos)/, 'sections');
  return limits;
}

export function reviewDocument({format, markdown}, {request = '', truncated = false} = {}) {
  const {meta, blocks} = parseDocumentFull(markdown);
  const issues = [];
  const add = (level, code, message) => issues.push({level, code, message});
  const text = blocks.flatMap(block => block.type === 'heading' || block.type === 'paragraph' ? [plain(block.runs)] :
    block.type === 'list' ? block.items.map(item => plain(item.runs)) : block.type === 'callout' ? block.paragraphs.map(plain) :
    block.type === 'table' ? [...block.header, ...block.rows.flat()].map(plain) : block.type === 'kpi' ? block.items.flatMap(item => [item.label, item.value]) : block.type === 'chart' ? [block.spec.title, ...block.spec.labels] : block.type === 'code' ? block.lines : []).join('\n');
  const wordCount = words(text);
  const headings = blocks.filter(block => block.type === 'heading');
  const sections = headings.filter(block => block.level === 2).length || headings.filter(block => block.level === 1).length;
  const tables = blocks.filter(block => block.type === 'table').length;
  const charts = blocks.filter(block => block.type === 'chart').length;
  let slides = 0, pages = 0;
  if (format === 'pptx') {
    const deck = slidesFrom(blocks, meta.title || 'Presentación');
    slides = deck.pages.length + 1 + (meta.toc && deck.pages.length > 2 ? 1 : 0);
    for (const page of deck.pages) {
      const items = page.items.filter(item => item.runs);
      const total = items.reduce((sum, item) => sum + words(plain(item.runs)), 0);
      if (items.length > 9 || total > 130) add('warn', 'slide-overload', 'La diapositiva «' + page.title + '» tiene demasiado texto (' + total + ' palabras).');
      for (const item of items) if (words(plain(item.runs)) > 30) { add('warn', 'bullet-long', 'En «' + page.title + '» hay un punto de más de 30 palabras; conviene acortarlo.'); break; }
    }
  } else {
    pages = Math.max(1, Math.ceil(wordCount / 450 + tables * 0.12 + charts * 0.38 + blocks.filter(block => block.type === 'kpi').length * 0.15 + headings.length * 0.05 + blocks.filter(block => block.type === 'pagebreak').length * 0.3)) + (meta.cover ? 1 : 0) + (meta.toc ? 1 : 0);
    for (const block of blocks) if (block.type === 'paragraph' && words(plain(block.runs)) > 170) { add('warn', 'long-paragraph', 'Hay un párrafo de más de 170 palabras; conviene dividirlo.'); break; }
    if (!headings.length && !meta.title) add('warn', 'no-title', 'El documento no tiene título (falta una línea «# Título»).');
    if (wordCount > 600 && headings.length < 2) add('warn', 'no-structure', 'El texto es largo pero no tiene secciones (##).');
    if (wordCount < 80 && format !== 'pptx') add('warn', 'too-short', 'El documento es muy corto (' + wordCount + ' palabras).');
  }
  if (truncated) add('error', 'truncated', 'La respuesta se cortó antes de terminar el documento; falta el final.');
  if (placeholder.test(text)) add('error', 'placeholder', 'Quedan marcadores sin rellenar («' + placeholder.exec(text)[0].slice(0, 40) + '»). Sustitúyelos por contenido real o elimínalos.');
  headings.forEach((heading, index) => {
    const next = headings[index + 1];
    const between = blocks.slice(blocks.indexOf(heading) + 1, next ? blocks.indexOf(next) : undefined);
    const empty = !between.some(block => block.type !== 'rule' && block.type !== 'pagebreak');
    if (empty && (!next || next.level <= heading.level) && heading.level > 1) add('error', 'empty-section', 'La sección «' + plain(heading.runs) + '» está vacía.');
  });
  const seen = new Set();
  for (const heading of headings) { const key = plain(heading.runs).trim().toLowerCase(); if (seen.has(key)) { add('warn', 'duplicate-heading', 'El título «' + plain(heading.runs) + '» está repetido.'); break; } seen.add(key); }
  for (const block of blocks) if (block.type === 'table') {
    const cells = block.rows.flat();
    if (cells.length && cells.filter(cell => !plain(cell).trim()).length / cells.length > 0.35) { add('warn', 'table-empty-cells', 'Una tabla tiene muchas celdas vacías.'); break; }
  }
  const limits = requestedLimits(request);
  const check = (key, actual, label, tolerance) => {
    const limit = limits[key];
    if (!limit || !actual) return;
    const diff = Math.abs(actual - limit.value);
    const bad = limit.mode === 'max' ? actual > limit.value : limit.mode === 'min' ? actual < limit.value : diff > tolerance(limit.value);
    if (bad) add('error', 'length-mismatch', 'Pediste ' + (limit.mode === 'max' ? 'como máximo ' : limit.mode === 'min' ? 'al menos ' : '') + limit.value + ' ' + label + ' y el documento tiene ' + (key === 'pages' ? 'unas ' : '') + actual + '.');
  };
  if (format === 'pptx') check('slides', slides, 'diapositivas', value => Math.max(1, Math.round(value * 0.1)));
  else check('pages', pages, 'páginas', value => Math.max(1, Math.round(value * 0.34)));
  check('words', wordCount, 'palabras', value => Math.round(value * 0.25));
  check('sections', sections, 'secciones', () => 0);
  const parts = [format === 'pptx' ? slides + ' diapositivas' : '≈' + pages + (pages === 1 ? ' página' : ' páginas'), sections + (sections === 1 ? ' sección' : ' secciones')];
  if (tables) parts.push(tables + (tables === 1 ? ' tabla' : ' tablas'));
  if (charts) parts.push(charts + (charts === 1 ? ' gráfico' : ' gráficos'));
  parts.push(wordCount + ' palabras');
  return {stats:{words:wordCount, sections, tables, slides, pages}, summary:parts.join(' · '), issues, errors:issues.filter(issue => issue.level === 'error'), warnings:issues.filter(issue => issue.level === 'warn')};
}
