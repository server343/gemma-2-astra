// Vista previa de documentos dentro de la web: el PDF se dibuja página a página con la misma maquetación
// que el archivo descargable; Word se muestra como una hoja continua y PowerPoint como diapositivas.
import { parseDocumentFull, plain, calloutColors } from './markdown.js';
import { drawChart, canDrawCharts, chartAsTable } from './chart.js';
import { layoutPdf } from './pdf.js';
import { planDeck } from './pptx.js';

const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
const inline = (parent, runs) => {
  for (const run of runs) {
    let node = document.createTextNode(run.t);
    if (run.c) node = el('code', '', run.t);
    else {
      if (run.i) { const em = el('em'); em.append(node); node = em; }
      if (run.b) { const strong = el('strong'); strong.append(node); node = strong; }
    }
    parent.append(node);
  }
  return parent;
};

// ---------- PDF: intérprete mínimo de las operaciones que genera nuestro maquetador ----------
const cp1252 = {0x80:'€', 0x82:'‚', 0x83:'ƒ', 0x84:'„', 0x85:'…', 0x86:'†', 0x87:'‡', 0x88:'ˆ', 0x89:'‰', 0x8a:'Š', 0x8b:'‹', 0x8c:'Œ', 0x8e:'Ž', 0x91:'‘', 0x92:'’', 0x93:'“', 0x94:'”', 0x95:'•', 0x96:'–', 0x97:'—', 0x98:'˜', 0x99:'™', 0x9a:'š', 0x9b:'›', 0x9c:'œ', 0x9e:'ž', 0x9f:'Ÿ'};
const decodeText = text => [...text].map(char => cp1252[char.charCodeAt(0)] || char).join('');
const fontStyles = {F1:'', F2:'bold ', F3:'italic ', F4:'italic bold ', F5:''};
const monoFamily = '"Courier New", Courier, monospace';
const stacks = {sans:'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif', serif:'"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif', mono:monoFamily};

function tokenize(source) {
  const tokens = [];
  for (let i = 0; i < source.length;) {
    const char = source[i];
    if (/\s/.test(char)) { i++; continue; }
    if (char === '(') {
      let depth = 1, text = '';
      for (i++; i < source.length && depth; i++) {
        const next = source[i];
        if (next === '\\') { text += source[++i]; continue; }
        if (next === '(') depth++;
        if (next === ')' && --depth === 0) break;
        text += next;
      }
      i++;
      tokens.push({string:text});
    } else if (char === '[') { const end = source.indexOf(']', i); tokens.push({array:source.slice(i + 1, end).trim().split(/\s+/).filter(Boolean).map(Number)}); i = end + 1; }
    else { const match = /^[^\s()[\]]+/.exec(source.slice(i)); tokens.push(match[0]); i += match[0].length; }
  }
  return tokens;
}
const color = (r, g, b) => 'rgb(' + [r, g, b].map(value => Math.round(Number(value) * 255)).join(',') + ')';

export function drawPdfPage(canvas, ops, size, scale, {images = new Map(), family = 'sans'} = {}) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(size.width * scale * ratio);
  canvas.height = Math.round(size.height * scale * ratio);
  canvas.style.width = Math.round(size.width * scale) + 'px';
  canvas.style.height = Math.round(size.height * scale) + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio * scale, 0, 0, ratio * scale, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size.width, size.height);
  let fill = '#000', stroke = '#000', font = 'F1', fontSize = 11, x = 0, y = 0, wordSpacing = 0, matrix = null, ctm = null;
  const flip = value => size.height - value;
  for (const op of ops) {
    if (!op) continue;
    const stack = [];
    let path = [];
    let saved = 0;
    for (const token of tokenize(op)) {
      if (typeof token !== 'string') { stack.push(token); continue; }
      if (/^-?[\d.]+$/.test(token) || token.startsWith('/')) { stack.push(token); continue; }
      const n = stack.slice();
      switch (token) {
        case 'rg': fill = color(...n.slice(-3)); break;
        case 'RG': stroke = color(...n.slice(-3)); break;
        case 'w': ctx.lineWidth = Number(n.at(-1)); break;
        case 'd': ctx.setLineDash(n.at(-2)?.array || []); break;
        case 're': path.push(['rect', Number(n.at(-4)), Number(n.at(-3)), Number(n.at(-2)), Number(n.at(-1))]); break;
        case 'm': path = [['move', Number(n.at(-2)), Number(n.at(-1))]]; break;
        case 'l': path.push(['line', Number(n.at(-2)), Number(n.at(-1))]); break;
        case 'f': for (const [kind, a, b, c, d] of path) if (kind === 'rect') { ctx.fillStyle = fill; ctx.fillRect(a, flip(b + d), c, d); } path = []; break;
        case 'S':
          ctx.strokeStyle = stroke;
          for (const [kind, a, b, c, d] of path) {
            if (kind === 'rect') ctx.strokeRect(a, flip(b + d), c, d);
          }
          if (path[0]?.[0] === 'move') { ctx.beginPath(); ctx.moveTo(path[0][1], flip(path[0][2])); for (const step of path.slice(1)) if (step[0] === 'line') ctx.lineTo(step[1], flip(step[2])); ctx.stroke(); }
          path = [];
          break;
        case 'Tf': font = String(n.at(-2)).slice(1); fontSize = Number(n.at(-1)); break;
        case 'Td': x = Number(n.at(-2)); y = Number(n.at(-1)); matrix = null; break;
        case 'Tm': matrix = n.slice(-6).map(Number); break;
        case 'Tw': wordSpacing = Number(n.at(-1)); break;
        case 'q': ctx.save(); saved++; break;
        case 'Q': if (saved) { ctx.restore(); saved--; } ctm = null; break;
        case 'cm': ctm = n.slice(-6).map(Number); break;
        case 'Do': {
          const image = images.get(String(n.at(-1)).replace(/^\/Im/, ''));
          if (image && ctm) ctx.drawImage(image, ctm[4], flip(ctm[5] + ctm[3]), ctm[0], ctm[3]);
          break;
        }
        case 'Tj': {
          ctx.fillStyle = fill;
          ctx.font = (fontStyles[font] || '') + fontSize + 'px ' + (font === 'F5' ? monoFamily : stacks[family]);
          ctx.wordSpacing = wordSpacing ? wordSpacing + 'px' : '0px';
          const text = decodeText(n.at(-1).string);
          if (matrix) { ctx.save(); ctx.translate(matrix[4], flip(matrix[5])); ctx.rotate(-Math.atan2(matrix[1], matrix[0])); ctx.fillText(text, 0, 0); ctx.restore(); }
          else ctx.fillText(text, x, flip(y));
          ctx.wordSpacing = '0px';
          break;
        }
        default: break; // BT, ET y demás no afectan al dibujo
      }
      stack.length = 0;
    }
    ctx.setLineDash([]);
    while (saved-- > 0) ctx.restore();
  }
}

export function pdfPreview(blocks, options) {
  const {pages, size, images, family} = layoutPdf(blocks, options);
  const cache = new Map();
  for (const image of images) {
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
    cache.set(String(image.id), canvas);
  }
  const root = el('div', 'pv-pages');
  const canvases = pages.map((ops, index) => { const canvas = el('canvas', 'pv-page'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Página ' + (index + 1) + ' de ' + pages.length); root.append(canvas); return canvas; });
  const view = {kind:'pages', element:root, count:pages.length, zoom:1, fit:1, size, pages, canvases, fitMode:'width'};
  const drawn = new Map();
  // Solo se dibujan las páginas visibles (o casi): los documentos largos no gastan memoria en el móvil.
  const effective = () => Math.min(view.fit * view.zoom, 3);
  const draw = index => { const key = effective(); if (drawn.get(index) === key) return; drawn.set(index, key); drawPdfPage(canvases[index], pages[index], size, key, {images:cache, family}); };
  view.drawPage = draw;
  view.render = () => {
    const scale = effective();
    canvases.forEach((canvas, index) => { canvas.style.width = Math.round(size.width * scale) + 'px'; canvas.style.height = Math.round(size.height * scale) + 'px'; });
    drawn.clear();
    view.observe();
  };
  view.observe = () => {
    view.observer?.disconnect();
    const scroller = root.closest('#viewerBody');
    view.observer = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) draw(canvases.indexOf(entry.target)); }, {root:scroller, rootMargin:'600px 0px'});
    canvases.forEach(canvas => view.observer.observe(canvas));
  };
  // Ajuste: al ancho del visor o a la página completa (alto del visor).
  view.resize = (boxWidth, boxHeight = 0) => {
    const byWidth = (boxWidth - 32) / size.width, byHeight = boxHeight ? (boxHeight - 40) / size.height : byWidth;
    view.fit = Math.max(0.25, Math.min(view.fitMode === 'page' ? Math.min(byWidth, byHeight) : byWidth, 1.6));
    view.render();
  };
  view.goTo = index => canvases[Math.max(0, Math.min(canvases.length - 1, index))]?.scrollIntoView({block:'start', behavior:'smooth'});
  // Miniatura de una página (para la barra lateral del visor de escritorio).
  view.thumbnail = index => { const canvas = document.createElement('canvas'); drawPdfPage(canvas, pages[index], size, 0.2, {images:cache, family}); return canvas; };
  return view;
}

// ---------- Word: hoja continua con portada, índice y contenido ----------
const cssFonts = {sans:'Calibri, Carlito, "Segoe UI", Helvetica, Arial, sans-serif', serif:'"Times New Roman", "Liberation Serif", Times, serif', mono:'Consolas, "Courier New", monospace'};
const align = how => how === 'right' ? 'right' : how === 'center' ? 'center' : 'left';
function chartCanvas(spec, accent, width = 640, height = 360) {
  const canvas = el('canvas', 'pv-chart');
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = width * ratio; canvas.height = height * ratio;
  canvas.style.aspectRatio = width + ' / ' + height;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Gráfico: ' + (spec.title || spec.series.map(item => item.name).join(', ')));
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  drawChart(ctx, width, height, spec, {accent});
  return canvas;
}
function kpiGrid(items, deck = false) {
  const grid = el('div', 'pv-kpis' + (deck ? ' deck' : ''));
  for (const item of items) {
    const card = el('div', 'pv-kpi');
    card.append(el('small', '', item.label), el('strong', '', item.value));
    if (item.note) card.append(el('em', /^[-−]/.test(item.note) ? 'down' : /^\+/.test(item.note) ? 'up' : '', item.note));
    grid.append(card);
  }
  return grid;
}
function tableNode(block) {
  const table = el('table', 'pv-table'), head = el('thead'), headRow = el('tr');
  block.header.forEach((cell, index) => { const th = inline(el('th'), cell); th.style.textAlign = align(block.align?.[index]); headRow.append(th); });
  head.append(headRow); table.append(head);
  const bodyNode = el('tbody');
  for (const row of block.rows) { const tr = el('tr'); row.forEach((cell, index) => { const td = inline(el('td'), cell); td.style.textAlign = align(block.align?.[index]); tr.append(td); }); bodyNode.append(tr); }
  table.append(bodyNode);
  const wrap = el('div', 'pv-table-wrap'); wrap.append(table);
  return wrap;
}

export function sheetPreview(blocks, {title, meta = {}}) {
  if (!canDrawCharts()) blocks = blocks.map(block => block.type === 'chart' ? chartAsTable(block.spec) : block);
  const root = el('div', 'pv-sheets');
  root.style.setProperty('--accent', '#' + (meta.accent || '4B2BB5'));
  root.style.setProperty('--font', cssFonts[meta.font] || cssFonts.sans);
  root.style.setProperty('--base', (meta.size || 11) * 1.36 + 'px');
  root.style.setProperty('--leading', meta.spacing === 'compact' ? '1.4' : meta.spacing === 'relaxed' ? '1.95' : '1.65');
  root.style.setProperty('--sheet', (meta.orientation === 'landscape' ? 1123 : 794) + 'px');
  root.style.setProperty('--pad', (meta.margins === 'narrow' ? 38 : meta.margins === 'wide' ? 80 : 60) + 'px');
  if (meta.align === 'justify') root.classList.add('justify');
  const first = blocks.find(block => block.type === 'heading' && block.level === 1);
  const docTitle = meta.title || (first ? plain(first.runs) : title);
  const skipFirst = meta.cover && first && plain(first.runs).trim().toLowerCase() === docTitle.trim().toLowerCase();
  const sheet = () => { const node = el('section', 'pv-sheet'); if (meta.watermark) node.dataset.watermark = String(meta.watermark).toUpperCase().slice(0, 24); if (meta.header) node.dataset.header = meta.header; root.append(node); return node; };
  const columnsOn = meta.columns === 2;
  const newBody = () => { const node = sheet(); node.classList.add('body'); if (columnsOn) node.classList.add('cols'); return node; };
  if (meta.cover) {
    const cover = sheet(); cover.classList.add('cover');
    cover.append(el('h1', 'pv-cover-title', docTitle));
    if (meta.subtitle) cover.append(el('p', 'pv-cover-subtitle', meta.subtitle));
    cover.append(el('div', 'pv-cover-rule'));
    for (const line of [meta.author, meta.date].filter(Boolean)) cover.append(el('p', 'pv-cover-meta', line));
  }
  let body = null;
  const entries = [];
  let titled = Boolean(meta.cover);
  let tocSheet = null;
  const current = () => body || (body = newBody());
  if (meta.toc && blocks.some(block => block.type === 'heading' && block.level <= 2)) { tocSheet = sheet(); body = null; }
  for (const block of blocks) {
    if (block.type === 'heading') {
      if (skipFirst && block === first) continue;
      const asTitle = block.level === 1 && !titled;
      if (block.level === 1) titled = true;
      const node = el(asTitle ? 'h1' : 'h' + (block.level + 1), asTitle ? 'pv-title' : 'pv-h' + block.level);
      inline(node, block.runs);
      if (!asTitle && block.level <= 2) { node.id = 'pv-h-' + entries.length; entries.push({level:block.level, text:plain(block.runs), node}); }
      if (asTitle && columnsOn) { const area = body || (body = sheet()); area.classList.add('body'); area.append(node); const columnsBox = el('div', 'pv-columns'); area.append(columnsBox); body.columnsBox = columnsBox; }
      else (body?.columnsBox || current()).append(node);
    } else if (block.type === 'paragraph') (body?.columnsBox || current()).append(inline(el('p'), block.runs));
    else if (block.type === 'list') {
      const list = el(block.ordered ? 'ol' : 'ul', 'pv-list');
      for (const item of block.items) { const li = el('li'); li.style.marginLeft = item.level * 22 + 'px'; inline(li, item.runs); list.append(li); }
      (body?.columnsBox || current()).append(list);
    } else if (block.type === 'table') (body?.columnsBox || current()).append(tableNode(block));
    else if (block.type === 'chart') (body?.columnsBox || current()).append(chartCanvas(block.spec, meta.accent || '4B2BB5'));
    else if (block.type === 'kpi') (body?.columnsBox || current()).append(kpiGrid(block.items));
    else if (block.type === 'callout') { const box = el('div', 'pv-callout'); if (calloutColors[block.kind]) box.style.setProperty('--callout', '#' + calloutColors[block.kind]); for (const runs of block.paragraphs) box.append(inline(el('p'), runs)); (body?.columnsBox || current()).append(box); }
    else if (block.type === 'code') (body?.columnsBox || current()).append(el('pre', 'pv-code', block.lines.join('\n')));
    else if (block.type === 'rule') (body?.columnsBox || current()).append(el('hr'));
    else if (block.type === 'pagebreak') body = newBody();
  }
  if (columnsOn && !root.querySelector('.pv-columns')) for (const node of root.querySelectorAll('.pv-sheet.body')) node.classList.add('cols');
  if (tocSheet) {
    tocSheet.append(el('h2', 'pv-toc-title', 'Índice'));
    for (const entry of entries) {
      const link = el('a', 'pv-toc-entry level' + entry.level, entry.text);
      link.href = '#' + entry.node.id;
      link.onclick = event => { event.preventDefault(); entry.node.scrollIntoView({block:'start', behavior:'smooth'}); };
      tocSheet.append(link);
    }
  }
  if (!root.children.length) sheet().append(el('p', '', 'El documento está vacío.'));
  const view = {kind:'sheet', element:root, count:root.children.length, zoom:1};
  view.render = () => root.style.setProperty('--zoom', String(view.zoom));
  view.resize = () => view.render();
  view.goTo = index => root.children[index]?.scrollIntoView({block:'start', behavior:'smooth'});
  view.render();
  return view;
}

// ---------- PowerPoint: diapositivas ----------
export function deckPreview(blocks, {title, meta = {}}) {
  if (!canDrawCharts()) blocks = blocks.map(block => block.type === 'chart' ? chartAsTable(block.spec) : block);
  const deck = planDeck(blocks, {title, meta});
  const accent = '#' + (meta.accent || '4B2BB5');
  const footer = meta.footer || meta.title || title;
  const root = el('div', 'pv-deck');
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--ratio', meta.ratio === '4:3' ? '4 / 3' : '16 / 9');
  if (meta.dark) root.classList.add('dark');
  const slides = [];
  const cover = el('section', 'pv-slide cover');
  cover.append(el('h2', '', deck.deckTitle || meta.title || title), el('p', '', deck.subtitle || 'Gemma 2.1 Astra'));
  slides.push(cover);
  deck.pages.forEach((page, index) => {
    const slide = el('section', 'pv-slide');
    slide.append(el('h3', '', page.title));
    const content = el('div', 'pv-slide-body');
    for (const item of page.items) {
      if (item.table) content.append(tableNode(item.table));
      else if (item.chart) content.append(chartCanvas(item.chart, meta.accent || '4B2BB5', 720, 400));
      else if (item.kpi) content.append(kpiGrid(item.kpi, true));
      else {
        const line = el('p', 'pv-bullet' + (item.bullet === false ? ' plain' : '') + (item.level ? ' sub' : '') + (item.heading ? ' heading' : ''));
        if (item.color) line.style.color = '#' + item.color;
        inline(line, item.runs); content.append(line);
      }
    }
    slide.append(content, el('span', 'pv-slide-foot', footer + '  ·  ' + (index + 2)));
    slides.push(slide);
  });
  let current = 0;
  const view = {kind:'deck', element:root, count:slides.length, slides, get index() { return current; }};
  view.show = index => {
    current = Math.max(0, Math.min(slides.length - 1, index));
    root.replaceChildren(slides[current]);
    root.dispatchEvent(new CustomEvent('slidechange', {detail:{index:current, count:slides.length}}));
  };
  view.resize = () => {};
  // Miniatura de una diapositiva (copia reducida).
  view.thumbnail = index => {
    const holder = el('div', 'pv-thumb-slide');
    holder.style.setProperty('--accent', accent); holder.style.setProperty('--ratio', meta.ratio === '4:3' ? '4 / 3' : '16 / 9');
    if (meta.dark) holder.classList.add('dark');
    const clone = slides[index].cloneNode(true);
    const sources = [...slides[index].querySelectorAll('canvas')];
    [...clone.querySelectorAll('canvas')].forEach((item, i) => item.getContext('2d').drawImage(sources[i], 0, 0));
    holder.append(clone);
    return holder;
  };
  view.show(0);
  return view;
}

export function createPreview(format, markdown, name = 'documento') {
  const {meta, blocks} = parseDocumentFull(markdown);
  const heading = blocks.find(block => block.type === 'heading');
  const title = (meta.title || (heading ? plain(heading.runs) : name)).slice(0, 120);
  const options = {title, meta, name};
  if (format === 'pdf') return pdfPreview(blocks, options);
  if (format === 'pptx') return deckPreview(blocks, options);
  return sheetPreview(blocks, options);
}
