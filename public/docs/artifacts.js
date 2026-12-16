// Detecta en la respuesta de Astra los bloques ```astra-file (documento completo) y ```astra-edit (cambios).
import { formats } from './index.js';
import { safeName } from './markdown.js';

const closed = /(^|\n)[ \t]*```astra-(file|edit)\b[ \t]*([^\n]*)(?:\n([\s\S]*?))?\n[ \t]*```[ \t]*(?=\n|$)/g;
const open = /(^|\n)[ \t]*```astra-(file|edit)\b[ \t]*([^\n]*)(?:\n([\s\S]*))?$/;

function attributes(text) {
  const result = {};
  for (const match of text.matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g)) result[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4];
  const bare = /\b(pdf|docx|pptx)\b/i.exec(text);
  if (!result.format && bare) result.format = bare[1];
  return result;
}
function describe(kind, info, body, truncated = false) {
  const attrs = attributes(info);
  const format = String(attrs.format || attrs.formato || attrs.type || '').toLowerCase().replace(/^\./, '');
  const name = attrs.name || attrs.nombre || attrs.file || attrs.filename;
  if (kind === 'file' && (!formats[format] || !body.trim())) return null;
  return {kind, format:kind === 'file' ? format : undefined, name:name ? safeName(name) : undefined, body, truncated};
}

// final=false mientras llega el texto: un bloque abierto se oculta. final=true: se trata como respuesta cortada.
export function extractBlocks(text, {final = true} = {}) {
  const blocks = [];
  let shown = String(text).replace(closed, (match, before, kind, info, body = '') => {
    const block = describe(kind, info, body);
    if (!block) return match;
    blocks.push(block);
    return before;
  });
  shown = shown.replace(open, (match, before, kind, info, body = '') => {
    if (final) {
      const block = describe(kind, info, body, true);
      if (block) { blocks.push(block); return before; }
      return match;
    }
    return before + '\n*' + (kind === 'edit' ? 'Aplicando cambios…' : 'Preparando el archivo…') + '*';
  });
  return {text:shown.replace(/\n{3,}/g, '\n\n').trim(), blocks};
}
