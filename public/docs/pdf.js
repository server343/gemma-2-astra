// Generador PDF propio con fuentes estándar (Helvetica y Courier), sin dependencias.
import { plain } from './markdown.js';

const regular = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const bold = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
const specials = {'€':0x80,'‚':0x82,'ƒ':0x83,'„':0x84,'…':0x85,'†':0x86,'‡':0x87,'ˆ':0x88,'‰':0x89,'Š':0x8a,'‹':0x8b,'Œ':0x8c,'Ž':0x8e,'‘':0x91,'’':0x92,'“':0x93,'”':0x94,'•':0x95,'–':0x96,'—':0x97,'˜':0x98,'™':0x99,'š':0x9a,'›':0x9b,'œ':0x9c,'ž':0x9e,'Ÿ':0x9f};
const replacements = {'→':'->','←':'<-','↔':'<->','≥':'>=','≤':'<=','≈':'~','≠':'!=','−':'-','‐':'-','‑':'-',' ':' ',' ':' ',' ':' ','✓':'v','✔':'v','★':'*','·':'·','▪':'•','◦':'o'};
const fonts = {r:'F1', b:'F2', i:'F3', bi:'F4', c:'F5'};
const fontNames = {F1:'Helvetica', F2:'Helvetica-Bold', F3:'Helvetica-Oblique', F4:'Helvetica-BoldOblique', F5:'Courier'};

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
function charWidth(font, char) {
  if (font === 'F5') return 600;
  const code = char.charCodeAt(0);
  const table = font === 'F2' || font === 'F4' ? bold : regular;
  if (code >= 32 && code < 127) return table[code - 32];
  if (code === 0x95) return 350;
  if (code === 0x96) return 556;
  if (code === 0x97) return 1000;
  if (code === 0x93 || code === 0x94 || code === 0x91 || code === 0x92) return 333;
  if (code >= 0xc0 && code <= 0xff) {
    const base = char.normalize('NFD')[0];
    const baseCode = base.charCodeAt(0);
    if (baseCode >= 32 && baseCode < 127 && base !== char) return table[baseCode - 32];
  }
  return 556;
}
const textWidth = (font, text, size) => { let sum = 0; for (const char of text) sum += charWidth(font, char); return sum * size / 1000; };
const literal = text => '(' + text.replace(/[\\()]/g, '\\$&') + ')';

const page = {width:595.28, height:841.89, margin:56, footer:36};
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

// Maquetación: devuelve las páginas como listas de operaciones PDF (también las usa la vista previa).
export function layoutPdf(blocks, {title, meta = {}}) {
  const accentHex = meta.accent || '4B2BB5';
  const colors = {...baseColors, heading:rgb(accentHex), head:rgb(accentHex, .88), callout:rgb(accentHex, .93)};
  const pages = [];
  let ops, top;
  const innerWidth = page.width - page.margin * 2;
  const bottom = page.height - page.margin - 8;
  const newPage = () => { ops = []; pages.push(ops); top = page.margin; };
  const ensure = height => { if (top + height > bottom) newPage(); };
  const y = value => (page.height - value).toFixed(2);
  const drawLine = (line, x, baseline, size, color = colors.text) => {
    let cursor = x;
    for (const segment of line) {
      if (segment.text) ops.push('BT /' + segment.font + ' ' + size + ' Tf ' + color + ' rg ' + cursor.toFixed(2) + ' ' + y(baseline) + ' Td ' + literal(segment.text) + ' Tj ET');
      cursor += segment.width;
    }
  };
  const rect = (x, top0, width, height, color) => ops.push(color + ' rg ' + x.toFixed(2) + ' ' + y(top0 + height) + ' ' + width.toFixed(2) + ' ' + height.toFixed(2) + ' re f');
  const stroke = (x, top0, width, height) => ops.push(colors.line + ' RG 0.6 w ' + x.toFixed(2) + ' ' + y(top0 + height) + ' ' + width.toFixed(2) + ' ' + height.toFixed(2) + ' re S');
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
    drawLine(wrap([{t:'Índice'}], 17, innerWidth, 'b')[0], page.margin, top + 17, 17, colors.heading);
    top += 34;
    for (const entry of tocEntries) {
      const size = entry.level === 1 ? 11.5 : 10.5, indent = entry.level === 1 ? 0 : 16;
      ensure(22);
      const label = wrap([{t:entry.text.length > 80 ? entry.text.slice(0, 79) + '…' : entry.text}], size, innerWidth - indent - 40, entry.level === 1 ? 'b' : '')[0];
      const used = label.reduce((sum, segment) => sum + segment.width, 0);
      drawLine(label, page.margin + indent, top + size, size);
      const dotsFrom = page.margin + indent + used + 6, dotsTo = page.width - page.margin - 26;
      if (dotsTo > dotsFrom) ops.push(colors.muted + ' RG 0.6 w [0.5 3] 0 d ' + dotsFrom.toFixed(2) + ' ' + y(top + size) + ' m ' + dotsTo.toFixed(2) + ' ' + y(top + size) + ' l S [] 0 d');
      tocSlots.push({ops, index:ops.length, top:top + size, size});
      ops.push('');
      top += size + 9;
    }
    top += 10;
    if (meta.cover) newPage(); else rect(page.margin, top, innerWidth, .6, colors.line), top += 14;
  }
  function drawCover() {
    rect(0, 0, 18, page.height, colors.heading);
    const lines = wrap([{t:docTitle}], 34, innerWidth - 40, 'b');
    let at = 250;
    for (const line of lines) { drawLine(line, page.margin + 20, at, 34, colors.heading); at += 44; }
    rect(page.margin + 20, at - 12, 70, 4, colors.heading);
    at += 18;
    if (meta.subtitle) for (const line of wrap([{t:meta.subtitle}], 16, innerWidth - 40)) { drawLine(line, page.margin + 20, at, 16, colors.muted); at += 22; }
    let foot = page.height - 150;
    for (const text of [meta.author, meta.date].filter(Boolean)) { drawLine(wrap([{t:text}], 12, innerWidth - 40)[0], page.margin + 20, foot, 12, colors.text); foot += 18; }
  }
  newPage();
  if (meta.cover) { drawCover(); newPage(); if (meta.toc) drawToc(); }
  let titled = Boolean(meta.cover);
  let previous = null;
  for (const block of blocks) {
    if (block.type === 'heading') {
      if (skipFirst && block === first) { skipFirst = false; continue; }
      const asTitle = block.level === 1 && !titled;
      if (block.level === 1) titled = true;
      const size = asTitle ? 26 : [0, 19, 15, 12.5][block.level];
      const leading = size * 1.25;
      const lines = wrap(block.runs, size, innerWidth, 'b');
      const gap = previous ? (asTitle ? 0 : size * 0.7) : 0;
      ensure(gap + lines.length * leading + 36);
      top += gap;
      if (!asTitle && block.level <= 2) headingLog.push({page:pages.length - 1});
      for (const line of lines) { drawLine(line, page.margin, top + size, size, colors.heading); top += leading; }
      if (asTitle) { rect(page.margin, top + 2, 56, 3, colors.heading); top += 14; } else top += 4;
      if (asTitle && meta.toc && !meta.cover) drawToc();
    } else if (block.type === 'paragraph') {
      const size = 11, leading = 15.5;
      const lines = wrap(block.runs, size, innerWidth);
      for (const [index, line] of lines.entries()) {
        if (top + leading > bottom) newPage();
        drawLine(line, page.margin, top + size, size);
        top += leading;
        if (index === lines.length - 1) top += 5;
      }
    } else if (block.type === 'list') {
      const size = 11, leading = 15.5;
      const counters = [0, 0, 0];
      for (const item of block.items) {
        counters[item.level]++;
        counters.fill(0, item.level + 1);
        const indent = 14 + item.level * 18;
        const marker = block.ordered ? (item.level === 1 ? String.fromCharCode(96 + counters[1]) : counters[item.level]) + '.' : item.level ? '-' : '\u0095';
        const lines = wrap(item.runs, size, innerWidth - indent - 16);
        ensure(leading);
        drawLine([{font:fonts.r, text:marker, width:0}], page.margin + indent, top + size, size);
        for (const line of lines) {
          if (top + leading > bottom) newPage();
          drawLine(line, page.margin + indent + 16, top + size, size);
          top += leading;
        }
        top += 2;
      }
      top += 5;
    } else if (block.type === 'code') {
      const size = 9, leading = 12.5;
      const lines = block.lines.flatMap(text => wrap([{t:text.length ? text : ' ', c:true}], size, innerWidth - 16));
      let index = 0;
      while (index < lines.length) {
        ensure(leading * 2 + 8);
        const fit = Math.max(1, Math.min(lines.length - index, Math.floor((bottom - top - 8) / leading)));
        rect(page.margin, top, innerWidth, fit * leading + 8, colors.code);
        for (let n = 0; n < fit; n++) drawLine(lines[index + n], page.margin + 8, top + 4 + size + n * leading, size);
        top += fit * leading + 8;
        index += fit;
      }
      top += 6;
    } else if (block.type === 'callout') {
      const size = 10.5, leading = 15, pad = 10;
      for (const runsList of block.paragraphs) {
        const lines = wrap(runsList, size, innerWidth - pad * 2 - 6);
        let index = 0;
        while (index < lines.length) {
          ensure(leading * 2 + pad * 2);
          const fit = Math.max(1, Math.min(lines.length - index, Math.floor((bottom - top - pad * 2) / leading)));
          const height = fit * leading + pad * 2 - 4;
          rect(page.margin, top, innerWidth, height, colors.callout);
          rect(page.margin, top, 3.5, height, colors.heading);
          for (let n = 0; n < fit; n++) drawLine(lines[index + n], page.margin + pad + 6, top + pad + size - 2 + n * leading, size);
          top += height + 6;
          index += fit;
        }
      }
      top += 6;
    } else if (block.type === 'pagebreak') {
      if (top > page.margin + 1) newPage();
    } else if (block.type === 'rule') {
      ensure(16);
      ops.push(colors.line + ' RG 0.8 w ' + page.margin + ' ' + y(top + 6) + ' m ' + (page.width - page.margin) + ' ' + y(top + 6) + ' l S');
      top += 16;
    } else if (block.type === 'table') {
      const size = 9.5, leading = 12.5, pad = 4.5;
      const columns = block.header.length;
      const weights = Array.from({length:columns}, (_, column) => Math.max(6, Math.min(36, Math.max(...[block.header, ...block.rows].map(row => Math.min(plain(row[column]).length, 36))))));
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      const minimum = Math.min(46, innerWidth / columns);
      let widths = weights.map(weight => Math.max(minimum, innerWidth * weight / total));
      const scale = innerWidth / widths.reduce((sum, width) => sum + width, 0);
      widths = widths.map(width => width * scale);
      const layout = (row, head) => {
        const cells = row.map((cell, column) => wrap(cell, size, widths[column] - pad * 2, head ? 'b' : ''));
        return {cells, height:Math.max(...cells.map(lines => lines.length)) * leading + pad * 2 - 1};
      };
      const draw = (row, head) => {
        const {cells, height} = layout(row, head);
        if (top + height > bottom) { newPage(); drawRow(block.header, true); }
        drawRow(row, head, layout(row, head), rowNumber++ % 2 === 1);
      };
      let rowNumber = 0;
      const drawRow = (row, head, prepared = layout(row, head), zebra = false) => {
        let x = page.margin;
        if (head) rect(page.margin, top, innerWidth, prepared.height, colors.head);
        else if (zebra) rect(page.margin, top, innerWidth, prepared.height, colors.zebra);
        prepared.cells.forEach((lines, column) => {
          stroke(x, top, widths[column], prepared.height);
          lines.forEach((line, n) => drawLine(line, x + pad, top + pad + size + n * leading, size));
          x += widths[column];
        });
        top += prepared.height;
      };
      ensure(layout(block.header, true).height + (block.rows[0] ? layout(block.rows[0], false).height : 0));
      drawRow(block.header, true);
      for (const row of block.rows) draw(row, false);
      top += 12;
    }
    previous = block;
  }
  // Números de página del índice (ya conocidos) y pie de página.
  tocSlots.forEach((slot, index) => {
    const target = headingLog[index];
    if (!target) return;
    const label = String(target.page + 1);
    slot.ops[slot.index] = 'BT /F1 ' + slot.size + ' Tf ' + baseColors.text + ' rg ' + (page.width - page.margin - textWidth('F1', label, slot.size)).toFixed(2) + ' ' + y(slot.top) + ' Td ' + literal(label) + ' Tj ET';
  });
  pages.forEach((content, index) => {
    if (meta.cover && index === 0) return;
    ops = content;
    const label = 'Página ' + (index + 1) + ' de ' + pages.length;
    const width = textWidth('F1', winAnsi(label), 8.5);
    drawLine([{font:'F1', text:winAnsi(label), width}], page.width - page.margin - width, page.height - 30, 8.5, colors.muted);
    drawLine([{font:'F1', text:winAnsi(meta.footer || docTitle).slice(0, 70), width:0}], page.margin, page.height - 30, 8.5, colors.muted);
  });
  return {pages, docTitle, size:{width:page.width, height:page.height}};
}

export async function buildPdf(blocks, options) {
  const {pages, docTitle} = layoutPdf(blocks, options);
  // Ensamblado de objetos.
  const objects = [];
  const add = body => { objects.push(body); return objects.length; };
  const catalog = add('');
  const tree = add('');
  const fontIds = Object.keys(fontNames).map(key => add('<< /Type /Font /Subtype /Type1 /BaseFont /' + fontNames[key] + ' /Encoding /WinAnsiEncoding' + ' >>'));
  const resources = '<< /Font << ' + Object.keys(fontNames).map((key, index) => '/' + key + ' ' + fontIds[index] + ' 0 R').join(' ') + ' >> >>';
  const kids = [];
  for (const content of pages) {
    const data = await deflate(latin1(content.join('\n')));
    const stream = add({stream:data});
    kids.push(add('<< /Type /Page /Parent ' + tree + ' 0 R /MediaBox [0 0 ' + page.width + ' ' + page.height + '] /Resources ' + resources + ' /Contents ' + stream + ' 0 R >>'));
  }
  const info = add('<< /Title ' + utf16(docTitle) + ' /Producer (Gemma 2.1 Astra) /Creator (Gemma 2.1 Astra) >>');
  objects[catalog - 1] = '<< /Type /Catalog /Pages ' + tree + ' 0 R >>';
  objects[tree - 1] = '<< /Type /Pages /Kids [' + kids.map(id => id + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>';
  const parts = [latin1('%PDF-1.4\n%âãÏÓ\n')];
  const offsets = [];
  let length = parts[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunks = typeof body === 'string' ? [latin1(index + 1 + ' 0 obj\n' + body + '\nendobj\n')] :
      [latin1(index + 1 + ' 0 obj\n<< /Length ' + body.stream.length + ' /Filter /FlateDecode >>\nstream\n'), body.stream, latin1('\nendstream\nendobj\n')];
    for (const chunk of chunks) { parts.push(chunk); length += chunk.length; }
  });
  const xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' + catalog + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + length + '\n%%EOF\n';
  parts.push(latin1(xref));
  return new Blob(parts, {type:'application/pdf'});
}
