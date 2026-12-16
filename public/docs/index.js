import { parseDocumentFull, plain, safeName } from './markdown.js';
import { buildDocx } from './docx.js';
import { buildPptx } from './pptx.js';
import { buildPdf } from './pdf.js';

export const formats = {
  pdf: {extension:'pdf', label:'PDF'},
  docx: {extension:'docx', label:'Word'},
  pptx: {extension:'pptx', label:'PowerPoint'}
};

export async function buildFile(format, name, markdown) {
  if (!formats[format]) throw new Error('Formato de archivo no compatible.');
  const {meta, blocks} = parseDocumentFull(markdown);
  const heading = blocks.find(block => block.type === 'heading');
  const title = (meta.title || (heading ? plain(heading.runs) : safeName(name).replace(/-/g, ' '))).slice(0, 120);
  const builder = {pdf:buildPdf, docx:buildDocx, pptx:buildPptx}[format];
  const blob = await builder(blocks, {title, name, meta});
  return {blob, filename:safeName(name || title) + '.' + formats[format].extension};
}
