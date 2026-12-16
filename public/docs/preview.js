// Vista previa de documentos dentro de la web: el PDF se dibuja página a página con la misma maquetación
// que el archivo descargable; Word se muestra como una hoja continua y PowerPoint como diapositivas.
import { parseDocumentFull, plain } from './markdown.js';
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
const fontFamily = {F5:'"Courier New", Courier, monospace'};
const sansFamily = 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif';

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

export function drawPdfPage(canvas, ops, size, scale) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(size.width * scale * ratio);
  canvas.height = Math.round(size.height * scale * ratio);
  canvas.style.width = Math.round(size.width * scale) + 'px';
  canvas.style.height = Math.round(size.height * scale) + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio * scale, 0, 0, ratio * scale, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size.width, size.height);
  let fill = '#000', stroke = '#000', font = 'F1', fontSize = 11, x = 0, y = 0;
  const flip = value => size.height - value;
  for (const op of ops) {
    if (!op) continue;
    const stack = [];
    let path = [];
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
        case 'Td': x = Number(n.at(-2)); y = Number(n.at(-1)); break;
        case 'Tj':
          ctx.fillStyle = fill;
          ctx.font = (fontStyles[font] || '') + fontSize + 'px ' + (fontFamily[font] || sansFamily);
          ctx.fillText(decodeText(n.at(-1).string), x, flip(y));
          break;
        default: break; // BT, ET y demás no afectan al dibujo
      }
      stack.length = 0;
    }
    ctx.setLineDash([]);
  }
}

export function pdfPreview(blocks, options) {
  const {pages, size} = layoutPdf(blocks, options);
  const root = el('div', 'pv-pages');
  const canvases = pages.map((ops, index) => { const canvas = el('canvas', 'pv-page'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Página ' + (index + 1) + ' de ' + pages.length); root.append(canvas); return canvas; });
  const view = {kind:'pages', element:root, count:pages.length, zoom:1, fit:1};
  view.render = () => canvases.forEach((canvas, index) => drawPdfPage(canvas, pages[index], size, view.fit * view.zoom));
  view.resize = width => { view.fit = Math.max(0.3, Math.min(1.3, (width - 32) / size.width)); view.render(); };
  view.goTo = index => canvases[Math.max(0, Math.min(canvases.length - 1, index))]?.scrollIntoView({block:'start', behavior:'smooth'});
  return view;
}

// ---------- Word: hoja continua con portada, índice y contenido ----------
export function sheetPreview(blocks, {title, meta = {}}) {
  const root = el('div', 'pv-sheets');
  root.style.setProperty('--accent', '#' + (meta.accent || '4B2BB5'));
  const first = blocks.find(block => block.type === 'heading' && block.level === 1);
  const docTitle = meta.title || (first ? plain(first.runs) : title);
  const skipFirst = meta.cover && first && plain(first.runs).trim().toLowerCase() === docTitle.trim().toLowerCase();
  const sheet = () => { const node = el('section', 'pv-sheet'); root.append(node); return node; };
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
  const current = () => body || (body = sheet());
  if (meta.toc && blocks.some(block => block.type === 'heading' && block.level <= 2)) { tocSheet = sheet(); body = null; }
  let lastList = null;
  for (const block of blocks) {
    if (block.type !== 'list') lastList = null;
    if (block.type === 'heading') {
      if (skipFirst && block === first) continue;
      const asTitle = block.level === 1 && !titled;
      if (block.level === 1) titled = true;
      const node = el(asTitle ? 'h1' : 'h' + (block.level + 1), asTitle ? 'pv-title' : 'pv-h' + block.level);
      inline(node, block.runs);
      if (!asTitle && block.level <= 2) { node.id = 'pv-h-' + entries.length; entries.push({level:block.level, text:plain(block.runs), node}); }
      current().append(node);
    } else if (block.type === 'paragraph') current().append(inline(el('p'), block.runs));
    else if (block.type === 'list') {
      const list = el(block.ordered ? 'ol' : 'ul', 'pv-list');
      for (const item of block.items) { const li = el('li'); li.style.marginLeft = item.level * 22 + 'px'; inline(li, item.runs); list.append(li); }
      current().append(list);
    } else if (block.type === 'table') {
      const table = el('table', 'pv-table'), head = el('thead'), headRow = el('tr');
      for (const cell of block.header) headRow.append(inline(el('th'), cell));
      head.append(headRow); table.append(head);
      const bodyNode = el('tbody');
      for (const row of block.rows) { const tr = el('tr'); for (const cell of row) tr.append(inline(el('td'), cell)); bodyNode.append(tr); }
      table.append(bodyNode);
      const wrap = el('div', 'pv-table-wrap'); wrap.append(table); current().append(wrap);
    } else if (block.type === 'callout') { const box = el('div', 'pv-callout'); for (const runs of block.paragraphs) box.append(inline(el('p'), runs)); current().append(box); }
    else if (block.type === 'code') current().append(el('pre', 'pv-code', block.lines.join('\n')));
    else if (block.type === 'rule') current().append(el('hr'));
    else if (block.type === 'pagebreak') body = sheet();
  }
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

// ---------- PowerPoint: diapositivas de 16:9 ----------
export function deckPreview(blocks, {title, meta = {}}) {
  const deck = planDeck(blocks, {title, meta});
  const accent = '#' + (meta.accent || '4B2BB5');
  const footer = meta.footer || meta.title || title;
  const root = el('div', 'pv-deck');
  root.style.setProperty('--accent', accent);
  const slides = [];
  const cover = el('section', 'pv-slide cover');
  cover.append(el('h2', '', deck.deckTitle || meta.title || title), el('p', '', deck.subtitle || 'Gemma 2.1 Astra'));
  slides.push(cover);
  deck.pages.forEach((page, index) => {
    const slide = el('section', 'pv-slide');
    slide.append(el('h3', '', page.title));
    const content = el('div', 'pv-slide-body');
    for (const item of page.items) {
      if (item.table) {
        const table = el('table', 'pv-table'), head = el('tr');
        for (const cell of item.table.header) head.append(inline(el('th'), cell));
        const thead = el('thead'); thead.append(head); table.append(thead);
        const tbody = el('tbody');
        for (const row of item.table.rows) { const tr = el('tr'); for (const cell of row) tr.append(inline(el('td'), cell)); tbody.append(tr); }
        table.append(tbody); content.append(table);
      } else {
        const line = el('p', 'pv-bullet' + (item.bullet === false ? ' plain' : '') + (item.level ? ' sub' : '') + (item.heading ? ' heading' : ''));
        inline(line, item.runs); content.append(line);
      }
    }
    slide.append(content, el('span', 'pv-slide-foot', footer + '  ·  ' + (index + 2)));
    slides.push(slide);
  });
  let current = 0;
  const view = {kind:'deck', element:root, count:slides.length, get index() { return current; }};
  view.show = index => {
    current = Math.max(0, Math.min(slides.length - 1, index));
    root.replaceChildren(slides[current]);
    root.dispatchEvent(new CustomEvent('slidechange', {detail:{index:current, count:slides.length}}));
  };
  view.resize = () => {};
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
