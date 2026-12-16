// Edición por secciones: el modelo envía solo lo que cambia en lugar de repetir todo el documento.
const normalise = text => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[*_`#]/g, '').replace(/^\s*\d+(?:\.\d+)*[.)]?\s+/, '').replace(/\s+/g, ' ').trim();

// Encabezados del documento ignorando el contenido de bloques de código.
export function listHeadings(lines) {
  const headings = [];
  let fence = null;
  lines.forEach((line, index) => {
    const mark = /^\s*(```|~~~)/.exec(line);
    if (mark) { fence = fence === mark[1] ? null : fence || mark[1]; return; }
    if (fence) return;
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) headings.push({index, level:heading[1].length, text:heading[2], key:normalise(heading[2])});
  });
  return headings;
}

function findSection(lines, reference) {
  const headings = listHeadings(lines);
  const wanted = /^(#{1,6})\s+(.*)$/.exec(reference.trim());
  const key = normalise(wanted ? wanted[2] : reference);
  if (!key) return {error:'No se indicó la sección.', headings};
  let matches = headings.filter(heading => heading.key === key);
  if (!matches.length) matches = headings.filter(heading => heading.key.startsWith(key) || (key.length > 6 && heading.key.includes(key)));
  if (wanted && matches.length > 1) matches = matches.filter(heading => heading.level === wanted[1].length).concat(matches).slice(0, 1);
  if (!matches.length) return {error:'No existe la sección «' + reference.trim() + '». Secciones disponibles: ' + headings.filter(heading => heading.level <= 3).map(heading => heading.text).slice(0, 25).join(' | ') + '.', headings};
  const start = matches[0];
  const next = headings.find(heading => heading.index > start.index && heading.level <= start.level);
  return {start:start.index, end:next ? next.index : lines.length, level:start.level, headings};
}

function parseOperations(body) {
  const operations = [];
  let current = null;
  for (const line of String(body).replace(/\r\n?/g, '\n').split('\n')) {
    const header = /^@@\s*([\w-]+)\s*(.*)$/.exec(line);
    if (header) { current = {op:header[1].toLowerCase(), arg:header[2].trim(), lines:[]}; operations.push(current); }
    else if (current) current.lines.push(line);
  }
  for (const operation of operations) while (operation.lines.length && !operation.lines.at(-1).trim()) operation.lines.pop();
  return operations;
}

export function applyEdits(markdown, body) {
  let lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  const errors = [];
  let applied = 0;
  const operations = parseOperations(body);
  if (!operations.length) return {markdown, applied, errors:['El bloque de cambios no contiene operaciones (@@ replace, @@ delete, @@ insert-after, @@ text...).']};
  for (const operation of operations) {
    const {op, arg} = operation;
    if (op === 'append') { lines = [...lines, '', ...operation.lines]; applied++; continue; }
    if (op === 'meta') {
      const pair = /^([\w-]+)\s*:\s*(.*)$/.exec(arg || operation.lines[0] || '');
      if (!pair) { errors.push('Cambio de opciones no válido: ' + arg); continue; }
      const text = lines.join('\n');
      const front = /^\s*---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
      const entry = pair[1] + ': ' + pair[2];
      if (front) {
        const own = new RegExp('^' + pair[1] + '\\s*:.*$', 'mi');
        const inner = own.test(front[1]) ? front[1].replace(own, entry) : front[1] + '\n' + entry;
        lines = (text.slice(0, front.index) + '---\n' + inner + '\n---\n' + text.slice(front.index + front[0].length)).split('\n');
      } else lines = ['---', entry, '---', ...lines];
      applied++;
      continue;
    }
    if (op === 'text') {
      const pairs = [];
      for (const line of operation.lines) {
        if (line.startsWith('- ')) pairs.push({old:[line.slice(2)], next:[], mode:'old'});
        else if (line.startsWith('+ ') && pairs.length) { pairs.at(-1).next.push(line.slice(2)); pairs.at(-1).mode = 'new'; }
        else if (pairs.length) pairs.at(-1)[pairs.at(-1).mode === 'old' ? 'old' : 'next'].push(line);
      }
      if (!pairs.length) { errors.push('Cambio de texto sin pares «- antes / + después».'); continue; }
      let text = lines.join('\n');
      for (const pair of pairs) {
        const from = pair.old.join('\n');
        const at = from ? text.indexOf(from) : -1;
        if (at < 0) { errors.push('No se encontró el texto «' + from.slice(0, 60) + '».'); continue; }
        text = text.slice(0, at) + pair.next.join('\n') + text.slice(at + from.length);
        applied++;
      }
      lines = text.split('\n');
      continue;
    }
    if (!['replace', 'delete', 'insert-after', 'insert-before'].includes(op)) { errors.push('Operación desconocida: @@ ' + op); continue; }
    const section = findSection(lines, arg);
    if (section.error) { errors.push(section.error); continue; }
    const content = operation.lines.slice();
    if (op === 'delete') lines.splice(section.start, section.end - section.start);
    else if (op === 'replace') {
      if (!/^\s*#{1,6}\s/.test(content[0] || '')) content.unshift(lines[section.start], ...(content[0]?.trim() ? [''] : []));
      lines.splice(section.start, section.end - section.start, ...content, '');
    } else if (op === 'insert-after') lines.splice(section.end, 0, ...(lines[section.end - 1]?.trim() ? [''] : []), ...content, '');
    else lines.splice(section.start, 0, ...content, '');
    applied++;
  }
  return {markdown:lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+/, '').trimEnd() + '\n', applied, errors};
}
