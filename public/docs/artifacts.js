// Detecta en la respuesta de Astra los bloques ```astra-file que describen un archivo para descargar.
import { formats } from './index.js';
import { safeName } from './markdown.js';

const closed = /(^|\n)[ \t]*```astra-file[ \t]*([^\n]*)\n([\s\S]*?)\n[ \t]*```[ \t]*(?=\n|$)/g;
const open = /(^|\n)[ \t]*```astra-file[^\n]*(?:\n[\s\S]*)?$/;

function attributes(text) {
  const result = {};
  for (const match of text.matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g)) result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4];
  const bare = /\b(pdf|docx|pptx)\b/i.exec(text);
  if (!result.format && bare) result.format = bare[1];
  return result;
}

export function extractFiles(text) {
  const files = [];
  let shown = String(text).replace(closed, (match, before, info, body) => {
    const attrs = attributes(info);
    const format = String(attrs.format || attrs.formato || attrs.type || '').toLowerCase().replace(/^\./, '');
    if (!formats[format] || !body.trim()) return match;
    files.push({format, name:safeName(attrs.name || attrs.nombre || attrs.file || attrs.filename), markdown:body});
    return before;
  });
  shown = shown.replace(open, (match, before) => before + '\n*Preparando el archivo…*');
  return {text:shown.replace(/\n{3,}/g, '\n\n').trim(), files};
}
