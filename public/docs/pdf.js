// Generador PDF propio con fuentes estándar (Helvetica, Times y Courier), sin dependencias.
import { plain, calloutColors } from './markdown.js';
import { chartImage, chartAsTable, canDrawCharts } from './chart.js';

const widths = text => text.trim().split(/\s+/).map(Number);
const regular = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const bold = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const timesRegular = widths(`250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541`);
const timesBold = widths(`250 333 555 500 500 1000 833 278 333 333 500 570 250 333 250 278 500 500 500 500 500 500 500 500 500 500 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 394 220 394 520`);
const specials = {'€':0x80,'‚':0x82,'ƒ':0x83,'„':0x84,'…':0x85,'†':0x86,'‡':0x87,'ˆ':0x88,'‰':0x89,'Š':0x8a,'‹':0x8b,'Œ':0x8c,'Ž':0x8e,'‘':0x91,'’':0x92,'“':0x93,'”':0x94,'•':0x95,'–':0x96,'—':0x97,'˜':0x98,'™':0x99,'š':0x9a,'›':0x9b,'œ':0x9c,'ž':0x9e,'Ÿ':0x9f};
const replacements = {'→':'->','←':'<-','↔':'<->','≥':'>=','≤':'<=','≈':'~','≠':'!=','−':'-','‐':'-','‑':'-',' ':' ',' ':' ',' ':' ','✓':'v','✔':'v','★':'*','·':'·','▪':'•','◦':'o'};

// Convierte a WinAnsi (cp1252); devuelve una cadena donde cada carácter es un byte.
function winAnsi(text) {
  let out = '';
  for (const original of text.normalize('NFC')) {
    const char = replacements[original] ?? original;
    for (const piece of char) {
      const code = piece.codePointAt(0);
      if (code === 9) out += '    ';
      else if (code >= 32 && code < 127) out += piece;
      else if (code >= 0xa0 && code <= 0xff) out += piece;
      else if (specials[piece]) out += String.fromCharCode(specials[piece]);
      else if (code > 127) out += '?';
    }
  }
  return out;
}

const families = {
  sans:{names:{F1:'Helvetica', F2:'Helvetica-Bold', F3:'Helvetica-Oblique', F4:'Helvetica-BoldOblique'}, regular, bold},
  serif:{names:{F1:'Times-Roman', F2:'Times-Bold', F3:'Times-Italic', F4:'Times-BoldItalic'}, regular:timesRegular, bold:timesBold},
  mono:{names:{F1:'Courier', F2:'Courier-Bold', F3:'Courier-Oblique', F4:'Courier-BoldOblique'}, regular:null, bold:null}
};
let activeFamily = 'sans'; // la maquetación es síncrona: la familia activa se fija al empezar cada documento
const fonts = {r:'F1', b:'F2', i:'F3', bi:'F4', c:'F5'};
const fontNames = () => ({...families[activeFamily].names, F5:'Courier'});

function charWidth(font, char) {
  if (font === 'F5' || activeFamily === 'mono') return 600;
  const code = char.charCodeAt(0);
  const family = families[activeFamily];
  const table = font === 'F2' || font === 'F4' ? family.bold : family.regular;
  if (code >= 32 && code < 127) return table[code - 32];
  if (code === 0x95) return 350;
  if (code === 0x96) return 500;
  if (code === 0x97) return 1000;
  if (code === 0x93 || code === 0x94 || code === 0x91 || code === 0x92) return 333;
  if (code >= 0xc0 && code <= 0xff) {
    const base = char.normalize('NFD')[0];
    const baseCode = base.charCodeAt(0);
    if (baseCode >= 32 && baseCode < 127 && base !== char) return table[baseCode - 32];
  }
  return activeFamily === 'serif' ? 500 : 556;
}
const textWidth = (font, text, size) => { let sum = 0; for (const char of text) sum += charWidth(font, char); return sum * size / 1000; };
const literal = text => '(' + text.replace(/[\\()]/g, '\\$&') + ')';

const paper = {a4:[595.28, 841.89], letter:[612, 792]};
const baseColors = {text:'0.11 0.1 0.15', muted:'0.42 0.4 0.5', line:'0.75 0.74 0.84', code:'0.94 0.93 0.97', zebra:'0.973 0.969 0.982'};
const rgb = (hex, mix = 0) => hex.match(/../g).map(part => ((parseInt(part, 16) + (255 - parseInt(part, 16)) * mix) / 255).toFixed(3)).join(' ');

function runFont(run, base = '') {
  if (run.c) return fonts.c;
  const isBold = run.b || base.includes('b');
  const isItalic = run.i || base.includes('i');
  return fonts[isBold && isItalic ? 'bi' : isBold ? 'b' : isItalic ? 'i' : 'r'];
}

// Divide runs en líneas ajustadas a un ancho. Cada línea es una lista de segmentos {font, text, width}.
function wrap(runs, size, maxWidth, base = '', firstWidth = maxWidth) {
  const lines = [[]];
  let used = 0, limit = firstWidth;
  const newLine = () => { lines.push([]); used = 0; limit = maxWidth; };
  const push = (font, text, width) => {
    const line = lines.at(-1);
    const last = line.at(-1);
    if (last && last.font === font) { last.text += text; last.width += width; } else line.push({font, text, width});
    used += width;
  };
  for (const run of runs) {
    const font = runFont(run, base);
    for (let token of winAnsi(run.t).split(/(\s+)/)) {
      if (!token) continue;
      if (/^\s+$/.test(token)) {
        const width = textWidth(font, ' ', size);
        if (used > 0 && used + width <= limit) push(font, ' ', width);
        continue;
      }
      let width = textWidth(font, token, size);
      if (used + width > limit && used > 0) {
        const line = lines.at(-1);
        const tail = line.at(-1);
        if (tail?.text.endsWith(' ')) { tail.text = tail.text.slice(0, -1); tail.width -= textWidth(tail.font, ' ', size); }
        newLine();
      }
      while (width > limit) {
        let cut = 0, chunk = 0;
        while (cut < token.length && chunk + charWidth(font, token[cut]) * size / 1000 <= limit) { chunk += charWidth(font, token[cut]) * size / 1000; cut++; }
        cut = Math.max(1, cut);
        push(font, token.slice(0, cut), textWidth(font, token.slice(0, cut), size));
        newLine();
        token = token.slice(cut);
        width = textWidth(font, token, size);
      }
      push(font, token, width);
    }
  }
  const last = lines.at(-1).at(-1);
  if (last?.text.endsWith(' ')) { last.text = last.text.slice(0, -1); last.width -= textWidth(last.font, ' ', size); }
  return lines.length > 1 && !lines.at(-1).length ? lines.slice(0, -1) : lines;
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
const latin1 = text => Uint8Array.from(text, char => char.charCodeAt(0) & 255);
const utf16 = text => '<FEFF' + [...text].map(char => char.codePointAt(0) > 0xffff ? [...char].map(unit => unit.charCodeAt(0).toString(16).padStart(4, '0')).join('') : char.charCodeAt(0).toString(16).padStart(4, '0')).join('') + '>';

const marginValues = {narrow:36, normal:56, wide:76};
const spacingFactors = {compact:1.22, normal:1.42, relaxed:1.72};
const align = (lineWidth, boxWidth, how) => how === 'right' ? boxWidth - lineWidth : how === 'center' ? (boxWidth - lineWidth) / 2 : 0;

// Maquetación: devuelve las páginas como listas de operaciones PDF (también las usa la vista previa).
export function layoutPdf(blocks, {title, meta = {}}) {
  activeFamily = meta.font === 'serif' || meta.font === 'mono' ? meta.font : 'sans';
  // Sin lienzo disponible, los gráficos se sustituyen por una tabla con los mismos datos.
  if (!canDrawCharts()) blocks = blocks.map(block => block.type === 'chart' ? chartAsTable(block.spec) : block);
  const accentHex = meta.accent || '4B2BB5';
  const colors = {...baseColors, heading:rgb(accentHex), head:rgb(accentHex, .88), callout:rgb(accentHex, .93)};
  const [paperWidth, paperHeight] = paper[meta.page] || paper.a4;
  const landscape = meta.orientation === 'landscape';
  const page = {width:landscape ? paperHeight : paperWidth, height:landscape ? paperWidth : paperHeight, margin:marginValues[meta.margins] || 56};
  const innerWidth = page.width - page.margin * 2;
  const bodySize = meta.size || (activeFamily === 'mono' ? 10 : 11);
  const leading = bodySize * (spacingFactors[meta.spacing] || 1.42);
  const justify = meta.align === 'justify';
  const columns = meta.columns === 2 && innerWidth > 360 ? 2 : 1;
  const gap = 22;
  const columnWidth = columns === 2 ? (innerWidth - gap) / 2 : innerWidth;
  const bottom = page.height - page.margin - 8;
  const pages = [];
  const images = [];
  let ops, top, column = 0, columnTop = page.margin, x0 = page.margin, width = innerWidth, columnMode = false;
  const startColumns = () => { columnMode = columns === 2; column = 0; x0 = page.margin; width = columnMode ? columnWidth : innerWidth; columnTop = top; };
  const newPage = () => { ops = []; pages.push(ops); top = page.margin; columnTop = page.margin; column = 0; x0 = page.margin; width = columnMode ? columnWidth : innerWidth; };
  // Pasa a la siguiente columna o a una página nueva cuando no queda espacio.
  const ensure = height => {
    if (top + height <= bottom) return;
    if (columnMode && column < columns - 1) { column++; x0 = page.margin + column * (columnWidth + gap); top = columnTop; if (top + height <= bottom) return; }
    newPage();
  };
  const y = value => (page.height - value).toFixed(2);
  const drawLine = (line, x, baseline, size, color = colors.text, justifyTo = 0) => {
    let cursor = x;
    const spaces = line.reduce((sum, segment) => sum + (segment.text.match(/ /g) || []).length, 0);
    const lineWidth = line.reduce((sum, segment) => sum + segment.width, 0);
    const extra = justifyTo && spaces ? Math.min(Math.max(0, justifyTo - lineWidth) / spaces, size * 1.2) : 0;
    for (const segment of line) {
      if (segment.text) ops.push('BT /' + segment.font + ' ' + size + ' Tf ' + color + ' rg ' + (extra ? extra.toFixed(3) + ' Tw ' : '') + cursor.toFixed(2) + ' ' + y(baseline) + ' Td ' + literal(segment.text) + ' Tj' + (extra ? ' 0 Tw' : '') + ' ET');
      cursor += segment.width + extra * (segment.text.match(/ /g) || []).length;
    }
  };
  const rect = (x, top0, w, h, color) => ops.push(color + ' rg ' + x.toFixed(2) + ' ' + y(top0 + h) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f');
  const stroke = (x, top0, w, h) => ops.push(colors.line + ' RG 0.6 w ' + x.toFixed(2) + ' ' + y(top0 + h) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re S');
  const measure = line => line.reduce((sum, segment) => sum + segment.width, 0);
  const headingLog = [];
  const tocEntries = [];
  const first = blocks.find(block => block.type === 'heading' && block.level === 1);
  const docTitle = meta.title || (first ? plain(first.runs) : title);
  let skipFirst = meta.cover && first && plain(first.runs).trim().toLowerCase() === docTitle.trim().toLowerCase();
  if (meta.toc) {
    let seenTitle = Boolean(meta.cover);
    for (const block of blocks) {
      if (block.type !== 'heading') continue;
      if (block.level === 1 && !seenTitle) { seenTitle = true; continue; }
      if (skipFirst && block === first) continue;
      if (block.level <= 2) tocEntries.push({level:block.level, text:plain(block.runs)});
    }
  }
  const tocSlots = [];
  // Índice con puntos guía; los números de página se rellenan al terminar la maquetación.
  function drawToc() {
    if (!tocEntries.length) return;
    ensure(80);
    drawLine(wrap([{t:'Índice'}], 17, width, 'b')[0], x0, top + 17, 17, colors.heading);
    top += 34;
    for (const entry of tocEntries) {
      const size = entry.level === 1 ? bodySize + 0.5 : bodySize - 0.5, indent = entry.level === 1 ? 0 : 16;
      ensure(22);
      const label = wrap([{t:entry.text.length > 80 ? entry.text.slice(0, 79) + '…' : entry.text}], size, width - indent - 40, entry.level === 1 ? 'b' : '')[0];
      const used = measure(label);
      drawLine(label, x0 + indent, top + size, size);
      const dotsFrom = x0 + indent + used + 6, dotsTo = x0 + width - 26;
      if (dotsTo > dotsFrom) ops.push(colors.muted + ' RG 0.6 w [0.5 3] 0 d ' + dotsFrom.toFixed(2) + ' ' + y(top + size) + ' m ' + dotsTo.toFixed(2) + ' ' + y(top + size) + ' l S [] 0 d');
      tocSlots.push({ops, index:ops.length, top:top + size, size, x:x0 + width});
      ops.push('');
      top += size + 9;
    }
    top += 10;
    if (meta.cover) newPage(); else { rect(x0, top, width, .6, colors.line); top += 14; }
  }
  function drawCover() {
    rect(0, 0, 18, page.height, colors.heading);
    const lines = wrap([{t:docTitle}], 34, innerWidth - 40, 'b');
    let at = page.height * 0.3;
    for (const line of lines) { drawLine(line, page.margin + 20, at, 34, colors.heading); at += 44; }
    rect(page.margin + 20, at - 12, 70, 4, colors.heading);
    at += 18;
    if (meta.subtitle) for (const line of wrap([{t:meta.subtitle}], 16, innerWidth - 40)) { drawLine(line, page.margin + 20, at, 16, colors.muted); at += 22; }
    let foot = page.height - 150;
    for (const text of [meta.author, meta.date].filter(Boolean)) { drawLine(wrap([{t:text}], 12, innerWidth - 40)[0], page.margin + 20, foot, 12, colors.text); foot += 18; }
  }
  // Gráfico como imagen; sin lienzo se sustituye por una tabla con los mismos datos.
  function drawChartBlock(spec) {
    const w = width, h = Math.round(Math.min(Math.max(w * 0.56, 170), columnMode ? 250 : 300));
    const image = chartImage(spec, Math.round(w * 1.6), Math.round(h * 1.6), accentHex, 1.5);
    if (!image) return null;
    ensure(h + 14);
    const id = images.length + 1;
    images.push({id, width:image.width, height:image.height, data:image.data});
    ops.push('q ' + w.toFixed(2) + ' 0 0 ' + h.toFixed(2) + ' ' + x0.toFixed(2) + ' ' + y(top + h) + ' cm /Im' + id + ' Do Q');
    top += h + 14;
    return true;
  }
  newPage();
  if (meta.cover) { drawCover(); newPage(); if (meta.toc) drawToc(); }
  if (columns === 2 && (meta.cover || !first)) startColumns();
  let titled = Boolean(meta.cover);
  let previous = null;
  const paragraphGap = bodySize * 0.45;
  for (const block of blocks) {
    if (block.type === 'heading') {
      if (skipFirst && block === first) { skipFirst = false; continue; }
      const asTitle = block.level === 1 && !titled;
      if (block.level === 1) titled = true;
      const size = asTitle ? bodySize * 2.4 : block.level === 1 ? bodySize * 1.75 : block.level === 2 ? bodySize * 1.4 : bodySize * 1.15;
      const lead = size * 1.25;
      const full = asTitle && columns === 2;
      if (full) { columnMode = false; width = innerWidth; x0 = page.margin; }
      const lines = wrap(block.runs, size, width, 'b');
      const gapBefore = previous ? (asTitle ? 0 : size * 0.7) : 0;
      // El título no se queda solo al final de la página/columna: se reserva sitio para el bloque que le sigue.
      const next = blocks[blocks.indexOf(block) + 1];
      const reserve = !next || next.type === 'heading' ? 36 : next.type === 'chart' ? Math.min(Math.max(width * 0.56, 170), columnMode ? 250 : 300) + 14 : next.type === 'kpi' ? 80 : next.type === 'table' ? 80 : next.type === 'code' ? 50 : 40;
      ensure(gapBefore + lines.length * lead + reserve);
      top += gapBefore;
      if (!asTitle && block.level <= 2) headingLog.push({page:pages.length - 1});
      for (const line of lines) { drawLine(line, x0, top + size, size, colors.heading); top += lead; }
      if (asTitle) { rect(x0, top + 2, 56, 3, colors.heading); top += 14; } else top += 4;
      if (asTitle && meta.toc && !meta.cover) drawToc();
      if (full) startColumns();
    } else if (block.type === 'paragraph') {
      const lines = wrap(block.runs, bodySize, width);
      for (const [index, line] of lines.entries()) {
        ensure(leading);
        drawLine(line, x0, top + bodySize, bodySize, colors.text, justify && index < lines.length - 1 ? width : 0);
        top += leading;
        if (index === lines.length - 1) top += paragraphGap;
      }
    } else if (block.type === 'list') {
      const counters = [0, 0, 0];
      for (const item of block.items) {
        counters[item.level]++;
        counters.fill(0, item.level + 1);
        const indent = 14 + item.level * 18;
        const marker = block.ordered ? (item.level === 1 ? String.fromCharCode(96 + counters[1]) : counters[item.level]) + '.' : item.level ? '-' : '\u0095';
        const lines = wrap(item.runs, bodySize, width - indent - 16);
        ensure(leading);
        drawLine([{font:fonts.r, text:marker, width:0}], x0 + indent, top + bodySize, bodySize);
        lines.forEach((line, index) => { ensure(leading); drawLine(line, x0 + indent + 16, top + bodySize, bodySize, colors.text, justify && index < lines.length - 1 ? width - indent - 16 : 0); top += leading; });
        top += 2;
      }
      top += paragraphGap;
    } else if (block.type === 'code') {
      const size = Math.max(8, bodySize - 2), lead = size * 1.4;
      const lines = block.lines.flatMap(text => wrap([{t:text.length ? text : ' ', c:true}], size, width - 16));
      let index = 0;
      while (index < lines.length) {
        ensure(lead * 2 + 8);
        const fit = Math.max(1, Math.min(lines.length - index, Math.floor((bottom - top - 8) / lead)));
        rect(x0, top, width, fit * lead + 8, colors.code);
        for (let n = 0; n < fit; n++) drawLine(lines[index + n], x0 + 8, top + 4 + size + n * lead, size);
        top += fit * lead + 8;
        index += fit;
      }
      top += 6;
    } else if (block.type === 'callout') {
      const size = bodySize - 0.5, lead = size * 1.45, pad = 10;
      const hex = calloutColors[block.kind] || accentHex;
      const fill = rgb(hex, .92), bar = rgb(hex);
      for (const runsList of block.paragraphs) {
        const lines = wrap(runsList, size, width - pad * 2 - 6);
        let index = 0;
        while (index < lines.length) {
          ensure(lead * 2 + pad * 2);
          const fit = Math.max(1, Math.min(lines.length - index, Math.floor((bottom - top - pad * 2) / lead)));
          const height = fit * lead + pad * 2 - 4;
          rect(x0, top, width, height, fill);
          rect(x0, top, 3.5, height, bar);
          for (let n = 0; n < fit; n++) drawLine(lines[index + n], x0 + pad + 6, top + pad + size - 2 + n * lead, size);
          top += height + 6;
          index += fit;
        }
      }
      top += 6;
    } else if (block.type === 'kpi') {
      const perRow = Math.min(columnMode ? 2 : 4, block.items.length);
      const cardGap = 10, cardWidth = (width - cardGap * (perRow - 1)) / perRow, cardHeight = 64;
      for (let start = 0; start < block.items.length; start += perRow) {
        ensure(cardHeight + 10);
        block.items.slice(start, start + perRow).forEach((item, n) => {
          const x = x0 + n * (cardWidth + cardGap);
          rect(x, top, cardWidth, cardHeight, colors.callout);
          rect(x, top, 3, cardHeight, colors.heading);
          drawLine(wrap([{t:item.label}], bodySize - 2, cardWidth - 20)[0] || [], x + 12, top + 17, bodySize - 2, colors.muted);
          drawLine(wrap([{t:item.value}], bodySize * 1.9, cardWidth - 20, 'b')[0] || [], x + 12, top + 44, bodySize * 1.9, colors.heading);
          if (item.note) drawLine(wrap([{t:item.note}], bodySize - 2, cardWidth - 20, 'b')[0] || [], x + 12, top + 58, bodySize - 2, /^[-−]/.test(item.note) ? '0.70 0.15 0.20' : /^\+/.test(item.note) ? '0.07 0.47 0.36' : colors.muted);
        });
        top += cardHeight + 10;
      }
      top += 4;
    } else if (block.type === 'chart') {
      drawChartBlock(block.spec);
    } else if (block.type === 'pagebreak') {
      if (top > page.margin + 1 || column > 0) { if (columnMode) column = columns - 1; newPage(); }
    } else if (block.type === 'rule') {
      ensure(16);
      ops.push(colors.line + ' RG 0.8 w ' + x0 + ' ' + y(top + 6) + ' m ' + (x0 + width) + ' ' + y(top + 6) + ' l S');
      top += 16;
    } else if (block.type === 'table') {
      const size = Math.max(8, bodySize - 1.5), lead = size * 1.32, pad = 4.5;
      const count = block.header.length;
      const weights = Array.from({length:count}, (_, column) => Math.max(6, Math.min(36, Math.max(...[block.header, ...block.rows].map(row => Math.min(plain(row[column]).length, 36))))));
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      const minimum = Math.min(46, width / count);
      let columnWidths = weights.map(weight => Math.max(minimum, width * weight / total));
      const scale = width / columnWidths.reduce((sum, w) => sum + w, 0);
      columnWidths = columnWidths.map(w => w * scale);
      const layout = (row, head) => {
        const cells = row.map((cell, index) => wrap(cell, size, columnWidths[index] - pad * 2, head ? 'b' : ''));
        return {cells, height:Math.max(...cells.map(lines => lines.length)) * lead + pad * 2 - 1};
      };
      let rowNumber = 0;
      const drawRow = (row, head, prepared = layout(row, head), zebra = false) => {
        let x = x0;
        if (head) rect(x0, top, width, prepared.height, colors.head);
        else if (zebra) rect(x0, top, width, prepared.height, colors.zebra);
        prepared.cells.forEach((lines, index) => {
          stroke(x, top, columnWidths[index], prepared.height);
          lines.forEach((line, n) => drawLine(line, x + pad + align(measure(line), columnWidths[index] - pad * 2, block.align?.[index]), top + pad + size + n * lead, size));
          x += columnWidths[index];
        });
        top += prepared.height;
      };
      const draw = (row, head) => {
        const prepared = layout(row, head);
        if (top + prepared.height > bottom) { ensure(prepared.height + 1); drawRow(block.header, true); }
        drawRow(row, head, layout(row, head), rowNumber++ % 2 === 1);
      };
      ensure(layout(block.header, true).height + (block.rows[0] ? layout(block.rows[0], false).height : 0));
      drawRow(block.header, true);
      for (const row of block.rows) draw(row, false);
      top += 12;
    }
    previous = block;
  }
  // Números de página del índice (ya conocidos), marca de agua, encabezado y pie de página.
  tocSlots.forEach((slot, index) => {
    const target = headingLog[index];
    if (!target) return;
    const label = String(target.page + 1);
    slot.ops[slot.index] = 'BT /F1 ' + slot.size + ' Tf ' + baseColors.text + ' rg ' + (slot.x - textWidth('F1', label, slot.size)).toFixed(2) + ' ' + y(slot.top) + ' Td ' + literal(label) + ' Tj ET';
  });
  pages.forEach((content, index) => {
    const isCover = meta.cover && index === 0;
    if (meta.watermark && !isCover) {
      const text = winAnsi(String(meta.watermark).toUpperCase()).slice(0, 24);
      const size = Math.min(110, (Math.min(page.width, page.height) * 0.95) / Math.max(4, text.length * 0.62));
      const half = textWidth('F2', text, size) / 2, cos = Math.SQRT1_2;
      content.unshift('BT /F2 ' + size.toFixed(1) + ' Tf 0.90 0.89 0.93 rg ' + cos.toFixed(4) + ' ' + cos.toFixed(4) + ' ' + (-cos).toFixed(4) + ' ' + cos.toFixed(4) + ' ' + (page.width / 2 - half * cos + size * 0.18).toFixed(2) + ' ' + (page.height / 2 - half * cos - size * 0.18).toFixed(2) + ' Tm ' + literal(text) + ' Tj ET');
    }
    if (isCover) return;
    ops = content;
    if (meta.header) {
      const label = winAnsi(String(meta.header)).slice(0, 90);
      const w = textWidth('F1', label, 8.5);
      drawLine([{font:'F1', text:label, width:w}], page.width - page.margin - w, page.margin - 22, 8.5, colors.muted);
    }
    const footer = winAnsi(meta.footer || docTitle).slice(0, 70);
    drawLine([{font:'F1', text:footer, width:0}], page.margin, page.height - 30, 8.5, colors.muted);
    if (meta.pagenumbers !== false) {
      const label = 'Página ' + (index + 1) + ' de ' + pages.length;
      const w = textWidth('F1', winAnsi(label), 8.5);
      drawLine([{font:'F1', text:winAnsi(label), width:w}], page.width - page.margin - w, page.height - 30, 8.5, colors.muted);
    }
  });
  return {pages, docTitle, size:{width:page.width, height:page.height}, images, family:activeFamily};
}

export async function buildPdf(blocks, options) {
  const {pages, docTitle, size, images, family} = layoutPdf(blocks, options);
  // Ensamblado de objetos.
  const objects = [];
  const add = body => { objects.push(body); return objects.length; };
  const catalog = add('');
  const tree = add('');
  const names = fontNames();
  const fontIds = Object.keys(names).map(key => add('<< /Type /Font /Subtype /Type1 /BaseFont /' + names[key] + ' /Encoding /WinAnsiEncoding >>'));
  const imageIds = [];
  for (const image of images) {
    const rgbData = new Uint8Array(image.width * image.height * 3);
    for (let i = 0, j = 0; i < image.data.length; i += 4) { const alpha = image.data[i + 3] / 255; rgbData[j++] = Math.round(image.data[i] * alpha + 255 * (1 - alpha)); rgbData[j++] = Math.round(image.data[i + 1] * alpha + 255 * (1 - alpha)); rgbData[j++] = Math.round(image.data[i + 2] * alpha + 255 * (1 - alpha)); }
    const stream = await deflate(rgbData);
    imageIds.push(add({stream, extra:'/Type /XObject /Subtype /Image /Width ' + image.width + ' /Height ' + image.height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8'}));
  }
  const resources = '<< /Font << ' + Object.keys(names).map((key, index) => '/' + key + ' ' + fontIds[index] + ' 0 R').join(' ') + ' >>' +
    (images.length ? ' /XObject << ' + images.map((image, index) => '/Im' + image.id + ' ' + imageIds[index] + ' 0 R').join(' ') + ' >>' : '') + ' >>';
  const kids = [];
  for (const content of pages) {
    const data = await deflate(latin1(content.join('\n')));
    const stream = add({stream:data});
    kids.push(add('<< /Type /Page /Parent ' + tree + ' 0 R /MediaBox [0 0 ' + size.width + ' ' + size.height + '] /Resources ' + resources + ' /Contents ' + stream + ' 0 R >>'));
  }
  const info = add('<< /Title ' + utf16(docTitle) + ' /Producer (Gemma 2.1 Astra) /Creator (Gemma 2.1 Astra) >>');
  objects[catalog - 1] = '<< /Type /Catalog /Pages ' + tree + ' 0 R >>';
  objects[tree - 1] = '<< /Type /Pages /Kids [' + kids.map(id => id + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>';
  const parts = [latin1('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n')];
  const offsets = [];
  let length = parts[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunks = typeof body === 'string' ? [latin1(index + 1 + ' 0 obj\n' + body + '\nendobj\n')] :
      [latin1(index + 1 + ' 0 obj\n<< ' + (body.extra ? body.extra + ' ' : '') + '/Length ' + body.stream.length + ' /Filter /FlateDecode >>\nstream\n'), body.stream, latin1('\nendstream\nendobj\n')];
    for (const chunk of chunks) { parts.push(chunk); length += chunk.length; }
  });
  const xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + catalog + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + length + '\n%%EOF\n';
  parts.push(latin1(xref));
  return new Blob(parts, {type:'application/pdf'});
}
