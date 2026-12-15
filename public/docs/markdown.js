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
const isSeparator = line => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('-');

export function parseDocument(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const blocks = [];
  let paragraph = [];
  const flush = () => { if (paragraph.length) blocks.push({type:'paragraph', runs:parseInline(paragraph.join(' '))}); paragraph = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      flush();
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) code.push(lines[i]);
      blocks.push({type:'code', lines:code});
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { flush(); blocks.push({type:'heading', level:Math.min(3, heading[1].length), runs:parseInline(heading[2])}); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); blocks.push({type:'rule'}); continue; }
    if (line.includes('|') && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(splitRow(lines[i]));
      i--;
      const width = Math.max(header.length, ...rows.map(row => row.length));
      const fit = row => Array.from({length:width}, (_, index) => parseInline(row[index] || ''));
      blocks.push({type:'table', header:fit(header), rows:rows.slice(0, 500).map(fit)});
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
    paragraph.push(line.trim().replace(/^>\s?/, ''));
  }
  flush();
  return blocks;
}

export function safeName(name, fallback = 'documento') {
  const base = clip(String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-'), 60);
  return base || fallback;
}
