import { createZip } from './zip.js';
import { esc, header, relationships } from './xml.js';
import { plain, calloutColors } from './markdown.js';
import { chartImage, canvasPng, chartAsTable, canDrawCharts } from './chart.js';

const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const height = 6858000;
let width = 12192000, left = 609600, bodyWidth = 10972800;
let purple = '3B1F9E', accent = '4B2BB5', ink = '25222F', titleInk = '3B1F9E', dark = false;
const darken = hex => hex.match(/../g).map(part => Math.round(parseInt(part, 16) * .78).toString(16).padStart(2, '0')).join('').toUpperCase();

const runs = (items, size, color, bold = false) => items.map(run =>
  '<a:r><a:rPr lang="es-ES" sz="' + size + '"' + (run.b || bold ? ' b="1"' : '') + (run.i ? ' i="1"' : '') + ' dirty="0"><a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill>' +
  (run.c ? '<a:latin typeface="Consolas"/>' : '') + '</a:rPr><a:t>' + esc(run.t) + '</a:t></a:r>').join('');

function paragraph(item, size) {
  const marker = item.bullet === false ? '<a:buNone/>' : '<a:buFont typeface="Arial"/><a:buChar char="' + (item.level ? '–' : '•') + '"/>';
  const indent = item.bullet === false ? 0 : 285750;
  return '<a:p><a:pPr marL="' + (item.level * 380000 + indent) + '" indent="' + (-indent) + '"><a:spcBef><a:spcPts val="' + (item.heading ? 900 : 500) + '"/></a:spcBef>' + marker + '</a:pPr>' +
    runs(item.runs, item.heading ? size + 200 : size, item.color || (item.heading ? titleInk : ink), item.heading) + '</a:p>';
}

const shape = (id, name, ph, x, y, w, h, content, extra = '') =>
  '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + name + '"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>' + ph + '</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + w + '" cy="' + h + '"/></a:xfrm></p:spPr>' +
  '<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" ' + extra + '><a:normAutofit/></a:bodyPr><a:lstStyle/>' + content + '</p:txBody></p:sp>';
const rectangle = (id, x, y, w, h, color) =>
  '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="Decoración ' + id + '"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + w + '" cy="' + h + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>' +
  '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-ES"/></a:p></p:txBody></p:sp>';

function tableFrame(id, block, y) {
  const columns = block.header.length;
  const col = Math.floor(bodyWidth / columns);
  const size = columns > 4 ? 1200 : 1400;
  const line = (side, color) => '<a:ln' + side + ' w="6350"><a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill></a:ln' + side + '>';
  const border = dark ? '4A4458' : 'B9B2D6';
  const cell = (content, head, index) => '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>' + (block.align?.[index] && block.align[index] !== 'left' ? '<a:pPr algn="' + (block.align[index] === 'right' ? 'r' : 'ctr') + '"/>' : '') + runs(content, size, head ? 'FFFFFF' : ink, head) + '</a:p></a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720">' +
    line('L', border) + line('R', border) + line('T', border) + line('B', border) + '<a:solidFill><a:srgbClr val="' + (head ? accent : dark ? '24202D' : 'FFFFFF') + '"/></a:solidFill></a:tcPr></a:tc>';
  const rowHeight = 400000;
  const rows = [block.header, ...block.rows];
  return '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="' + id + '" name="Tabla ' + id + '"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>' +
    '<p:xfrm><a:off x="' + left + '" y="' + y + '"/><a:ext cx="' + col * columns + '" cy="' + rowHeight * rows.length + '"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>' +
    Array.from({length:columns}, () => '<a:gridCol w="' + col + '"/>').join('') + '</a:tblGrid>' +
    rows.map((row, index) => '<a:tr h="' + rowHeight + '">' + row.map((content, column) => cell(content, index === 0, column)).join('') + '</a:tr>').join('') + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
}

// Tarjetas de cifras: un rectángulo con etiqueta, valor y variación por indicador.
function kpiCards(id, items, y) {
  const perRow = Math.min(4, items.length), gap = 180000, w = Math.floor((bodyWidth - gap * (perRow - 1)) / perRow), h = 1150000;
  const shapes = [];
  items.forEach((item, index) => {
    const x = left + (index % perRow) * (w + gap), top = y + Math.floor(index / perRow) * (h + gap);
    const noteColor = /^[-−]/.test(item.note) ? 'D9534F' : /^\+/.test(item.note) ? '2EA47A' : '8A8A99';
    shapes.push('<p:sp><p:nvSpPr><p:cNvPr id="' + (id + index) + '" name="Indicador ' + (index + 1) + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + x + '" y="' + top + '"/><a:ext cx="' + w + '" cy="' + h + '"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 8000"/></a:avLst></a:prstGeom><a:solidFill><a:srgbClr val="' + (dark ? '2A2633' : 'F4F1FB') + '"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="' + accent + '"/></a:solidFill></a:ln></p:spPr>' +
      '<p:txBody><a:bodyPr wrap="square" lIns="137160" tIns="91440" rIns="91440" bIns="45720" anchor="ctr"/><a:lstStyle/>' +
      '<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' + runs([{t:item.label}], 1300, '8A8A99') + '</a:p>' +
      '<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' + runs([{t:item.value}], 3000, dark ? 'FFFFFF' : titleInk, true) + '</a:p>' +
      (item.note ? '<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' + runs([{t:item.note}], 1300, noteColor, true) + '</a:p>' : '') + '</p:txBody></p:sp>');
  });
  return {xml:shapes.join(''), height:Math.ceil(items.length / perRow) * (h + gap)};
}
const picture = (id, relId, x, y, w, h, name) => '<p:pic><p:nvPicPr><p:cNvPr id="' + id + '" name="' + esc(name) + '" descr="' + esc(name) + '"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="' + relId + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + w + '" cy="' + h + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';

// Reparte el contenido de cada sección en diapositivas con una cantidad razonable de texto.
export function slidesFrom(blocks, name) {
  const slides = [];
  let deckTitle = null, subtitle = null, current = null;
  const open = title => { current = {title, items:[], tables:[]}; slides.push(current); };
  for (const block of blocks) {
    if (block.type === 'heading' && block.level === 1 && deckTitle === null && !slides.length) { deckTitle = plain(block.runs); continue; }
    if (block.type === 'heading' && block.level <= 2) { open(plain(block.runs)); continue; }
    if (!current) {
      if (block.type === 'paragraph' && subtitle === null) { subtitle = plain(block.runs); continue; }
      open(deckTitle || name);
    }
    if (block.type === 'heading') current.items.push({runs:block.runs, level:0, bullet:false, heading:true});
    else if (block.type === 'paragraph') current.items.push({runs:block.runs, level:0, bullet:false});
    else if (block.type === 'list') for (const item of block.items) current.items.push({runs:block.ordered ? [{t:(current.items.filter(entry => entry.numbered).length + 1) + '. '}, ...item.runs] : item.runs, level:Math.min(1, item.level), numbered:block.ordered, bullet:!block.ordered});
    else if (block.type === 'callout') for (const runsList of block.paragraphs) current.items.push({runs:runsList.map(run => ({...run, i:true})), level:0, bullet:false, color:calloutColors[block.kind]});
    else if (block.type === 'chart') current.items.push({chart:block.spec});
    else if (block.type === 'kpi') current.items.push({kpi:block.items});
    else if (block.type === 'code') current.items.push({runs:[{t:block.lines.join(' ⏎ '), c:true}], level:0, bullet:false});
    else if (block.type === 'table') { current.items.push({table:block}); }
  }
  const pages = [];
  for (const slide of slides) {
    let page = {title:slide.title, items:[], lines:0};
    const flush = () => { if (page.items.length) pages.push(page); page = {title:slide.title, items:[], lines:0}; };
    // Un subtítulo no se queda solo al final de una diapositiva: pasa a la siguiente con su contenido.
    const breakPage = () => { const carry = page.items.at(-1)?.heading ? page.items.pop() : null; flush(); if (carry) { page.items.push(carry); page.lines += 2; } };
    for (const item of slide.items) {
      if (item.table) {
        const rows = item.table.rows;
        for (let start = 0; start < Math.max(rows.length, 1); start += 8) {
          const chunk = rows.slice(start, start + 8);
          const cost = chunk.length * 1.3 + 2;
          if (page.lines + cost > 11 && page.items.length) breakPage();
          page.items.push({table:{...item.table, rows:chunk}});
          page.lines += cost;
          if (start + 8 < rows.length) flush();
        }
        continue;
      }
      const lines = item.chart ? 9 : item.kpi ? Math.ceil(item.kpi.length / 4) * 2.5 : Math.ceil(plain(item.runs).length / (item.level ? 70 : 78)) + (item.heading ? 1 : 0);
      if (page.lines + lines > 11 && page.items.length) breakPage();
      page.items.push(item);
      page.lines += lines;
    }
    flush();
  }
  const counts = new Map();
  for (const page of pages) counts.set(page.title, (counts.get(page.title) || 0) + 1);
  const seen = new Map();
  for (const page of pages) if (counts.get(page.title) > 1) { const n = (seen.get(page.title) || 0) + 1; seen.set(page.title, n); if (n > 1) page.title += ' (' + n + ')'; }
  return {deckTitle: deckTitle || (pages.length ? null : name), subtitle, pages: pages.length || deckTitle === null ? pages : []};
}

// Estructura de la presentación (portada, índice y diapositivas); la comparten el generador y la vista previa.
export function planDeck(blocks, {title, meta = {}}) {
  const deck = slidesFrom(blocks, meta.title || title);
  if (meta.toc && deck.pages.length > 2) {
    const titles = [...new Set(deck.pages.map(page => page.title.replace(/ \(\d+\)$/, '')))].slice(0, 9);
    deck.pages.unshift({title:'Contenido', items:titles.map((text, index) => ({runs:[{t:/^\d+(?:\.\d+)*\.?\s/.test(text) ? text : (index + 1) + '. ' + text}], level:0, bullet:false})), lines:0});
  }
  return deck;
}

export async function buildPptx(blocks, {title, meta = {}}) {
  accent = meta.accent || '4B2BB5';
  purple = darken(accent);
  dark = Boolean(meta.dark);
  ink = dark ? 'ECE8F5' : '25222F';
  titleInk = dark ? 'FFFFFF' : purple;
  width = meta.ratio === '4:3' ? 9144000 : 12192000;
  left = meta.ratio === '4:3' ? 457200 : 609600;
  bodyWidth = width - left * 2;
  if (!canDrawCharts()) blocks = blocks.map(block => block.type === 'chart' ? chartAsTable(block.spec) : block);
  const media = [];
  const deck = planDeck(blocks, {title, meta});
  const footer = meta.footer || meta.title || title;
  const slideNumber = (id, number) => '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="Pie"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="' + left + '" y="6400800"/><a:ext cx="' + bodyWidth + '" cy="320040"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="r"/><a:r><a:rPr lang="es-ES" sz="1000"><a:solidFill><a:srgbClr val="8A8A99"/></a:solidFill></a:rPr><a:t>' + esc(footer) + '   ·   </a:t></a:r><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="es-ES" sz="1000"><a:solidFill><a:srgbClr val="8A8A99"/></a:solidFill></a:rPr><a:t>' + number + '</a:t></a:fld></a:p></p:txBody></p:sp>';
  const slides = [];
  const cover = deck.deckTitle || title;
  slides.push('<p:sld ' + A + '><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + purple + '"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    rectangle(4, left, 3429000, 1371600, 54864, 'FFFFFF') +
    shape(2, 'Título', '<p:ph type="title"/>', left, 1371600, bodyWidth, 1971600, '<a:p><a:pPr algn="l"/>' + runs([{t:cover}], 4400, 'FFFFFF', true) + '</a:p>', 'anchor="b"') +
    shape(3, 'Subtítulo', '<p:ph type="body" idx="1"/>', left, 3640000, bodyWidth, 1200000, '<a:p><a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' + runs([{t:deck.subtitle || 'Gemma 2.1 Astra'}], 2000, 'E2D8FF') + '</a:p>') +
    '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>');
  for (const page of deck.pages) {
    let y = 1463040;
    const content = [];
    let id = 4;
    const text = [];
    let placeholder = true;
    const flushText = () => {
      if (!text.length) return;
      const size = text.length > 8 ? 1800 : 2000;
      const lines = text.reduce((sum, item) => sum + Math.ceil(plain(item.runs).length / (item.level ? 70 : 78)) + (item.heading ? 0.5 : 0), 0);
      const box = Math.min(6309360 - y, Math.max(600000, Math.round(lines * 340000 + text.length * 110000 + 120000)));
      content.push(shape(id++, 'Contenido', placeholder ? '<p:ph idx="1"/>' : '', left, y, bodyWidth, box, text.map(item => paragraph(item, size)).join('')));
      placeholder = false;
      y += box + 60000;
      text.length = 0;
    };
    for (const item of page.items) {
      if (item.table) { flushText(); content.push(tableFrame(id++, item.table, y)); y += 400000 * (item.table.rows.length + 1) + 200000; }
      else if (item.kpi) { flushText(); const cards = kpiCards(id, item.kpi, y); id += item.kpi.length; content.push(cards.xml); y += cards.height + 120000; }
      else if (item.chart) {
        flushText();
        const image = chartImage(item.chart, 720, 400, accent, 2);
        if (!image) { content.push(tableFrame(id++, chartAsTable(item.chart), y)); y += 400000 * (item.chart.labels.length + 1) + 200000; continue; }
        const mediaIndex = media.length + 1;
        media.push({name:'ppt/media/chart' + mediaIndex + '.png', data:await canvasPng(image.canvas), slide:slides.length + 1});
        const h = Math.min(4300000, 6309360 - y), w = Math.round(h * 720 / 400) > bodyWidth ? bodyWidth : Math.round(h * 720 / 400), hh = Math.round(w * 400 / 720);
        content.push(picture(id++, 'rIdImg' + mediaIndex, left + Math.round((bodyWidth - w) / 2), y, w, hh, 'Gráfico: ' + (item.chart.title || mediaIndex)));
        y += hh + 120000;
      }
      else text.push(item);
    }
    flushText();
    slides.push('<p:sld ' + A + '><p:cSld>' + (dark ? '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="15131C"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' : '') + '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
      rectangle(10, 0, 0, 182880, height, accent) +
      shape(2, 'Título', '<p:ph type="title"/>', left, 365760, bodyWidth, 914400, '<a:p>' + runs([{t:page.title}], 3000, titleInk, true) + '</a:p>', 'anchor="ctr"') +
      content.join('') + slideNumber(90, slides.length + 1) + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>');
  }
  const color = (tag, value) => '<a:' + tag + '><a:srgbClr val="' + value + '"/></a:' + tag + '>';
  const theme = header + '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Astra"><a:themeElements><a:clrScheme name="Astra"><a:dk1>' + '<a:srgbClr val="25222F"/>' + '</a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="3B1F9E"/></a:dk2><a:lt2><a:srgbClr val="F4F1FB"/></a:lt2>' +
    ['4B2BB5', '9653EE', '6135CB', 'A996FF', '7346E7', 'CE99FF'].map((value, index) => color('accent' + (index + 1), value)).join('') + color('hlink', '4B2BB5') + color('folHlink', '6135CB') + '</a:clrScheme>' +
    '<a:fontScheme name="Astra"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="Astra"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>';
  const placeholders = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>' +
    shape(2, 'Título', '<p:ph type="title"/>', left, 365760, bodyWidth, 914400, '<a:p><a:r><a:rPr lang="es-ES"/><a:t>Título</a:t></a:r></a:p>') +
    shape(3, 'Contenido', '<p:ph idx="1"/>', left, 1463040, bodyWidth, 4846320, '<a:p><a:pPr lvl="0"/><a:r><a:rPr lang="es-ES"/><a:t>Texto</a:t></a:r></a:p>');
  const master = header + '<p:sldMaster ' + A + '><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>' + placeholders + '</p:spTree></p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3000" b="1"><a:solidFill><a:srgbClr val="' + purple + '"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:lvl1pPr></p:titleStyle>' +
    '<p:bodyStyle><a:lvl1pPr marL="0" indent="0"><a:defRPr sz="2000"><a:solidFill><a:srgbClr val="' + ink + '"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:lvl1pPr></p:bodyStyle>' +
    '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:srgbClr val="' + ink + '"/></a:solidFill></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>';
  const layout = header + '<p:sldLayout ' + A + ' type="obj" preserve="1"><p:cSld name="Título y contenido"><p:spTree>' + placeholders + '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>';
  const presentation = header + '<p:presentation ' + A + '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' +
    slides.map((_, index) => '<p:sldId id="' + (256 + index) + '" r:id="rId' + (3 + index) + '"/>').join('') + '</p:sldIdLst><p:sldSz cx="' + width + '" cy="' + height + '"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>';
  const types = header + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + (media.length ? '<Default Extension="png" ContentType="image/png"/>' : '') +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    slides.map((_, index) => '<Override PartName="/ppt/slides/slide' + (index + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>').join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  const core = header + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + esc(title) + '</dc:title><dc:creator>Gemma 2.1 Astra</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>';
  const files = [
    {name:'[Content_Types].xml', data:types},
    {name:'_rels/.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/officeDocument', 'ppt/presentation.xml'], ['rId2', 'package/2006/relationships/metadata/core-properties', 'docProps/core.xml']])},
    {name:'docProps/core.xml', data:core},
    {name:'ppt/presentation.xml', data:presentation},
    {name:'ppt/_rels/presentation.xml.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'officeDocument/2006/relationships/theme', 'theme/theme1.xml'], ...slides.map((_, index) => ['rId' + (3 + index), 'officeDocument/2006/relationships/slide', 'slides/slide' + (index + 1) + '.xml'])])},
    {name:'ppt/slideMasters/slideMaster1.xml', data:master},
    {name:'ppt/slideMasters/_rels/slideMaster1.xml.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'officeDocument/2006/relationships/theme', '../theme/theme1.xml']])},
    {name:'ppt/slideLayouts/slideLayout1.xml', data:layout},
    {name:'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/slideMaster', '../slideMasters/slideMaster1.xml']])},
    {name:'ppt/theme/theme1.xml', data:theme}
  ];
  slides.forEach((slide, index) => {
    files.push({name:'ppt/slides/slide' + (index + 1) + '.xml', data:header + slide});
    const images = media.map((item, mediaIndex) => item.slide === index + 1 ? ['rIdImg' + (mediaIndex + 1), 'officeDocument/2006/relationships/image', '../media/chart' + (mediaIndex + 1) + '.png'] : null).filter(Boolean);
    files.push({name:'ppt/slides/_rels/slide' + (index + 1) + '.xml.rels', data:relationships([['rId1', 'officeDocument/2006/relationships/slideLayout', '../slideLayouts/slideLayout1.xml'], ...images])});
  });
  for (const item of media) files.push({name:item.name, data:item.data});
  return createZip(files, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
}
