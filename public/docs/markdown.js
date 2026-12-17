import { parseChart } from './chart.js';
// Markdown reducido -> bloques que comparten los generadores de PDF, Word y PowerPoint.
const clip = (value, max) => String(value).slice(0, max);

export function parseInline(text) {
  const runs = [];
  const pattern = /(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) runs.push({t:text.slice(last, match.index)});
    const token = match[0];
    if (token.startsWith('***')) runs.push({t:token.slice(3, -3), b:true, i:true});
    else if (token.startsWith('**') || token.startsWith('__')) runs.push({t:token.slice(2, -2), b:true});
    else if (token.startsWith('`')) runs.push({t:token.slice(1, -1), c:true});
    else if (token.startsWith('[')) { const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token); runs.push({t:link[1] + (link[1] === link[2] ? '' : ' (' + link[2] + ')')}); }
    else runs.push({t:token.slice(1, -1), i:true});
    last = match.index + token.length;
  }
  if (last < text.length) runs.push({t:text.slice(last)});
  return runs.length ? runs : [{t:''}];
}
export const plain = runs => runs.map(run => run.t).join('');

const splitRow = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.replace(/\\\|/g, '|').trim());
const isSeparator = line => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line) && line.includes('-') && line.includes('|');

const colorNames = {
  morado:'4B2BB5', violeta:'4B2BB5', purple:'4B2BB5', azul:'1F4FBF', blue:'1F4FBF', verde:'13795B', green:'13795B',
  rojo:'B3261E', red:'B3261E', naranja:'C2570C', orange:'C2570C', turquesa:'0E7490', teal:'0E7490', cian:'0E7490',
  gris:'3F4655', gray:'3F4655', grey:'3F4655', negro:'22252E', black:'22252E', rosa:'B4236B', pink:'B4236B', marron:'8A5A2B', dorado:'9A7410'
};
export const defaultAccent = '4B2BB5';
export function accentColor(value) {
  const text = String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const hex = /^#?([0-9a-f]{6})$/.exec(text);
  return hex ? hex[1].toUpperCase() : colorNames[text] || defaultAccent;
}
const truthy = value => /^(s[ií]|si|yes|true|1|on|activado)$/i.test(String(value ?? '').trim());

// Cabecera opcional ---clave: valor--- al principio del documento.
export function splitFrontMatter(markdown) {
  const text = String(markdown).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const match = /^\s*---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  const meta = {};
  if (!match || !/^[\w\-áéíóúñ ]+:/m.test(match[1])) return {meta:normalizeMeta({}), body:text};
  for (const line of match[1].split('\n')) {
    const pair = /^\s*([\w\-áéíóúñü ]+?)\s*:\s*(.*?)\s*$/.exec(line);
    if (pair) meta[pair[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s_-]+/g, '')] = pair[2].replace(/^["']|["']$/g, '');
  }
  return {meta:normalizeMeta(meta), body:text.slice(match[0].length)};
}
const oneOf = (value, options, fallback) => { const clean = String(value ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return Object.entries(options).find(([, words]) => words.includes(clean))?.[0] || fallback; };
function normalizeMeta(raw) {
  const pick = (...keys) => keys.map(key => raw[key]).find(value => value !== undefined && value !== '');
  const size = Number(String(pick('size', 'tamano', 'tamanotexto', 'tamanodefuente', 'fontsize') ?? '').replace(',', '.'));
  const columns = Number(pick('columns', 'columnas'));
  return {
    title:pick('title', 'titulo'), subtitle:pick('subtitle', 'subtitulo'), author:pick('author', 'autor'), date:pick('date', 'fecha'),
    footer:pick('footer', 'pie'), cover:truthy(pick('cover', 'portada')), toc:truthy(pick('toc', 'indice', 'index')),
    accent:accentColor(pick('color', 'colour', 'accent', 'tema', 'theme')),
    // Diseño de página
    page:oneOf(pick('page', 'pagina', 'hoja', 'papel', 'pagesize'), {letter:['letter', 'carta', 'us letter'], a4:['a4']}, 'a4'),
    orientation:oneOf(pick('orientation', 'orientacion'), {landscape:['landscape', 'horizontal', 'apaisado', 'apaisada'], portrait:['portrait', 'vertical']}, 'portrait'),
    margins:oneOf(pick('margins', 'margenes'), {narrow:['narrow', 'estrechos', 'estrecho', 'reducidos', 'pequenos'], wide:['wide', 'amplios', 'anchos', 'grandes'], normal:['normal', 'estandar']}, 'normal'),
    font:oneOf(pick('font', 'fuente', 'tipografia', 'letra'), {serif:['serif', 'serifa', 'times', 'times new roman', 'romana', 'georgia', 'garamond', 'cambria', 'clasica'], mono:['mono', 'monoespaciada', 'courier', 'consolas'], sans:['sans', 'arial', 'helvetica', 'calibri', 'moderna', 'sin serifa']}, 'sans'),
    size:size >= 8 && size <= 16 ? size : 0,
    spacing:oneOf(pick('spacing', 'interlineado', 'espaciado'), {compact:['compact', 'compacto', 'sencillo', 'estrecho'], relaxed:['relaxed', 'amplio', 'doble', 'holgado', 'espacioso'], normal:['normal']}, 'normal'),
    columns:columns === 2 ? 2 : 1,
    align:oneOf(pick('align', 'alineacion', 'texto'), {justify:['justify', 'justificado', 'justificada'], left:['left', 'izquierda']}, 'left'),
    numbering:truthy(pick('numbering', 'numeracion', 'numerar')),
    header:pick('header', 'encabezado', 'cabecera'),
    pagenumbers:pick('pagenumbers', 'numerosdepagina', 'numeracionpaginas', 'paginacion') === undefined ? true : truthy(pick('pagenumbers', 'numerosdepagina', 'numeracionpaginas', 'paginacion')),
    watermark:pick('watermark', 'marcadeagua', 'marca'),
    dark:oneOf(pick('background', 'fondo'), {dark:['dark', 'oscuro', 'negro']}, 'light') === 'dark',
    ratio:oneOf(pick('ratio', 'proporcion', 'formato'), {'4:3':['4:3', '4/3', 'estandar']}, '16:9')
  };
}

export function parseDocument(markdown) {
  const {body} = splitFrontMatter(markdown);
  return parseBlocks(body);
}
// Documento completo: opciones de la cabecera + bloques.
export function parseDocumentFull(markdown) {
  const {meta, body} = splitFrontMatter(markdown);
  const blocks = parseBlocks(body);
  if (meta.numbering) numberHeadings(blocks, Boolean(meta.cover));
  return {meta, blocks};
}

// Numeración de títulos («1.», «1.1»): el primer título de nivel 1 es el del documento y no se numera.
function numberHeadings(blocks, coverUsesTitle) {
  const counters = [0, 0, 0];
  let seenTitle = false;
  for (const block of blocks) {
    if (block.type !== 'heading') continue;
    if (block.level === 1 && !seenTitle) { seenTitle = true; continue; }
    const index = Math.max(0, Math.min(2, block.level === 1 ? 0 : block.level - 2));
    counters[index]++; counters.fill(0, index + 1);
    block.runs = [{t:counters.slice(0, index + 1).join('.') + (index === 0 ? '. ' : ' ')}, ...block.runs];
  }
}

const calloutKinds = {info:'info', informacion:'info', nota:'note', note:'note', warning:'warning', aviso:'warning', advertencia:'warning', atencion:'warning', cuidado:'warning', success:'success', exito:'success', ok:'success', tip:'success', consejo:'success', danger:'danger', peligro:'danger', error:'danger', importante:'danger', riesgo:'danger'};
export const calloutColors = {info:'1F4FBF', warning:'B7791F', success:'13795B', danger:'B3261E'};

function parseBlocks(source) {
  const lines = String(source).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const blocks = [];
  let paragraph = [];
  const flush = () => { if (paragraph.length) blocks.push({type:'paragraph', runs:parseInline(paragraph.join(' '))}); paragraph = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    const fence = /^\s*(```|~~~)\s*(\w+)?/.exec(line);
    if (fence) {
      flush();
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
      const kind = (fence[2] || '').toLowerCase();
      if (kind === 'chart' || kind === 'grafico' || kind === 'gráfico') { const spec = parseChart(code); if (spec) blocks.push({type:'chart', spec}); else blocks.push({type:'code', lines:code}); continue; }
      if (kind === 'kpi' || kind === 'cifras') {
        const items = code.map(row => row.split('|').map(part => part.trim())).filter(parts => parts[0] && parts[1]).slice(0, 12).map(([label, value, note]) => ({label, value, note:note || ''}));
        if (items.length) { blocks.push({type:'kpi', items}); continue; }
      }
      blocks.push({type:'code', lines:code});
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flush(); blocks.push({type:'heading', level:Math.min(3, heading[1].length), runs:parseInline(heading[2])}); continue; }
    if (/^\s*\+{3,}\s*$/.test(line)) { flush(); blocks.push({type:'pagebreak'}); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); blocks.push({type:'rule'}); continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const quote = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''));
      i--;
      let text = quote.join('\n'), kind = 'note';
      // «> [!aviso] texto»: avisos con color propio (info, aviso, éxito, peligro, nota).
      const tag = /^\s*\[!(\w+)\]\s*/.exec(text);
      if (tag) { kind = calloutKinds[tag[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')] || 'note'; text = text.slice(tag[0].length); }
      blocks.push({type:'callout', kind, paragraphs:text.split(/\n{2,}|\n(?=\s*[-*]\s)/).map(part => part.replace(/\n/g, ' ').trim()).filter(Boolean).map(parseInline)});
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const marks = splitRow(lines[i + 1]);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(splitRow(lines[i]));
      i--;
      const width = Math.max(header.length, ...rows.map(row => row.length));
      const fit = row => Array.from({length:width}, (_, index) => parseInline(row[index] || ''));
      const explicit = Array.from({length:width}, (_, index) => { const mark = marks[index] || ''; return mark.startsWith(':') && mark.endsWith(':') ? 'center' : mark.endsWith(':') ? 'right' : mark.startsWith(':') ? 'left' : null; });
      // Sin marca explícita, las columnas numéricas se alinean a la derecha.
      const numeric = index => { const cells = rows.map(row => (row[index] || '').trim()).filter(Boolean); return cells.length >= 2 && cells.filter(cell => /^[-+−]?\s?[\d.,]+\s?(?:%|€|\$|£|[kKMG]\b|pp|x)?$/.test(cell)).length / cells.length >= 0.8; };
      const align = explicit.map((value, index) => value || (index > 0 && numeric(index) ? 'right' : 'left'));
      blocks.push({type:'table', header:fit(header), rows:rows.slice(0, 500).map(fit), align});
      continue;
    }
    const item = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const ordered = /\d/.test(item[2]);
      const items = [];
      for (; i < lines.length; i++) {
        const next = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (!next) break;
        if (items.length && next[1].length < 2 && /\d/.test(next[2]) !== ordered) break;
        items.push({level:Math.min(2, Math.floor(next[1].length / 2)), runs:parseInline(next[3])});
      }
      i--;
      blocks.push({type:'list', ordered, items});
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

export function safeName(name, fallback = 'documento') {
  const base = clip(String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-'), 60);
  return base || fallback;
}
