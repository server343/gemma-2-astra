// Extracción de texto de documentos Word, PowerPoint y Excel (OOXML) en el navegador.
import { readZip } from './zip.js';

export const maxExtractedText = 150_000;
const entities = {amp:'&', lt:'<', gt:'>', quot:'"', apos:"'"};
const unescapeXml = value => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code) => {
  if (code[0] !== '#') return entities[code.toLowerCase()];
  const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  try { return String.fromCodePoint(point); } catch { return ''; }
});
const numeric = (a, b) => Number(a.match(/(\d+)\.xml$/)?.[1] || 0) - Number(b.match(/(\d+)\.xml$/)?.[1] || 0);
const clean = text => text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

function runsText(xml, tag) {
  const pattern = new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>|<w:tab\\s*/>|<w:br\\s*/>|<a:br\\s*/>', 'g');
  let out = '';
  for (const match of xml.matchAll(pattern)) out += match[1] !== undefined ? unescapeXml(match[1]) : /tab/.test(match[0]) ? '\t' : '\n';
  return out;
}

function docxText(xml) {
  const body = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, table => {
    const rows = [...table.matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g)].map(row =>
      '| ' + [...row[0].matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)].map(cell =>
        [...cell[0].matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)].map(p => runsText(p[0], 'w:t')).join(' ').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
      ).join(' | ') + ' |');
    if (rows.length) rows.splice(1, 0, '|' + ' --- |'.repeat(Math.max(1, rows[0].split(' | ').length)));
    return '<w:p><w:r><w:t>' + rows.join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</w:t></w:r></w:p>';
  });
  const lines = [];
  for (const match of body.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)) {
    const paragraph = match[0];
    const text = runsText(paragraph, 'w:t').replace(/ /g, ' ');
    if (!text.trim()) { lines.push(''); continue; }
    const style = /<w:pStyle w:val="([^"]+)"/.exec(paragraph)?.[1] || '';
    const level = /^(?:Heading|Ttulo|Título|Titulo)\s*(\d)$/i.exec(style)?.[1];
    if (/^Title$/i.test(style)) lines.push('# ' + text.trim());
    else if (level) lines.push('#'.repeat(Math.min(6, Number(level) + 1)) + ' ' + text.trim());
    else if (/<w:numPr>/.test(paragraph)) lines.push('- ' + text.trim());
    else lines.push(text);
  }
  return clean(lines.join('\n'));
}

function pptxSlide(xml) {
  const paragraphs = [];
  for (const shape of xml.matchAll(/<p:(?:sp|graphicFrame)[\s>][\s\S]*?<\/p:(?:sp|graphicFrame)>/g)) {
    if (/<a:tbl>/.test(shape[0])) {
      for (const row of shape[0].matchAll(/<a:tr[\s>][\s\S]*?<\/a:tr>/g)) {
        paragraphs.push('| ' + [...row[0].matchAll(/<a:tc[\s>][\s\S]*?<\/a:tc>/g)].map(cell => runsText(cell[0], 'a:t').replace(/\s+/g, ' ').trim()).join(' | ') + ' |');
      }
      continue;
    }
    for (const paragraph of shape[0].matchAll(/<a:p[\s>][\s\S]*?<\/a:p>/g)) {
      const text = runsText(paragraph[0], 'a:t').trim();
      if (text) paragraphs.push(text);
    }
  }
  return paragraphs;
}

async function pptxText(zip) {
  const slides = zip.names().filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort(numeric);
  const out = [];
  for (const [index, name] of slides.entries()) {
    const [title, ...rest] = pptxSlide(await zip.text(name));
    out.push('## Diapositiva ' + (index + 1) + (title ? ': ' + title : ''), ...rest.map(line => line.startsWith('|') ? line : '- ' + line));
    const notes = await zip.text('ppt/notesSlides/notesSlide' + name.match(/(\d+)\.xml$/)[1] + '.xml');
    if (notes) {
      const text = pptxSlide(notes).filter(line => !/^\d+$/.test(line)).join(' ');
      if (text) out.push('Notas del orador: ' + text);
    }
    out.push('');
  }
  return clean(out.join('\n'));
}

function columnIndex(reference) {
  let n = 0;
  for (const char of /^[A-Z]+/i.exec(reference)?.[0].toUpperCase() || 'A') n = n * 26 + char.charCodeAt(0) - 64;
  return n - 1;
}
const csvCell = value => /[",\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;

async function xlsxText(zip) {
  const shared = [];
  const sharedXml = await zip.text('xl/sharedStrings.xml');
  if (sharedXml) for (const item of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(runsText(item[1], 't'));
  const workbook = await zip.text('xl/workbook.xml') || '';
  const rels = await zip.text('xl/_rels/workbook.xml.rels') || '';
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map(match => [/\bId="([^"]+)"/.exec(match[0])?.[1], /\bTarget="([^"]+)"/.exec(match[0])?.[1]]));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map(match => ({
    name: unescapeXml(/\bname="([^"]*)"/.exec(match[0])?.[1] || ''),
    path: (() => { const target = targets.get(/\br:id="([^"]+)"/.exec(match[0])?.[1]); return target ? (target.startsWith('/') ? target.slice(1) : 'xl/' + target) : null; })()
  })).filter(sheet => sheet.path && zip.has(sheet.path));
  if (!sheets.length) zip.names().filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort(numeric).forEach((path, index) => sheets.push({name:'Hoja ' + (index + 1), path}));
  const out = [];
  for (const sheet of sheets) {
    out.push('## Hoja: ' + sheet.name);
    const xml = await zip.text(sheet.path);
    let rows = 0;
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (++rows > 2000) { out.push('(Se omiten las filas siguientes.)'); break; }
      const cells = [];
      for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const type = /\bt="([^"]+)"/.exec(cell[1])?.[1];
        const reference = /\br="([^"]+)"/.exec(cell[1])?.[1];
        const inner = cell[2] || '';
        let value = '';
        if (type === 's') value = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1])] ?? '';
        else if (type === 'inlineStr') value = runsText(inner, 't');
        else value = unescapeXml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] || '');
        const column = reference ? columnIndex(reference) : cells.length;
        while (cells.length < column) cells.push('');
        cells[column] = csvCell(String(value).replace(/\s*\n\s*/g, ' '));
      }
      if (cells.some(Boolean)) out.push(cells.join(','));
    }
    out.push('');
  }
  return clean(out.join('\n'));
}

export const officeTypes = /\.(docx|pptx|xlsx)$/i;
export const legacyTypes = /\.(doc|ppt|xls|odt|odp|ods|rtf|pages|key|numbers)$/i;

export async function extractOfficeText(name, buffer) {
  const zip = readZip(buffer);
  let text;
  if (/\.docx$/i.test(name)) {
    if (!zip.has('word/document.xml')) throw new Error(name + ' no parece un documento Word válido.');
    text = docxText(await zip.text('word/document.xml'));
    for (const part of zip.names().filter(item => /^word\/(footnotes|endnotes)\.xml$/.test(item))) {
      const notes = docxText(await zip.text(part));
      if (notes) text += '\n\n' + (part.includes('foot') ? 'Notas al pie:' : 'Notas finales:') + '\n' + notes;
    }
  } else if (/\.pptx$/i.test(name)) text = await pptxText(zip);
  else text = await xlsxText(zip);
  if (!text) throw new Error(name + ' no contiene texto que se pueda leer.');
  const truncated = text.length > maxExtractedText;
  return (truncated ? text.slice(0, maxExtractedText) + '\n\n[Contenido recortado: el documento es más largo de lo que se puede enviar.]' : text);
}
