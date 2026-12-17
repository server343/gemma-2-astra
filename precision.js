// Comprobaciones objetivas (sin IA) de lo que el usuario pidió: número de palabras, frases, elementos y formato.
const numberWords = {un:1, una:1, uno:1, dos:2, tres:3, cuatro:4, cinco:5, seis:6, siete:7, ocho:8, nueve:9, diez:10, once:11, doce:12};
const plainText = text => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const toNumber = value => /^\d+$/.test(value) ? Number(value) : numberWords[value] ?? null;
const countable = 'ideas?|ejemplos?|puntos?|pasos?|consejos?|razones|opciones|ventajas|desventajas|elementos|recomendaciones|conclusiones|preguntas|nombres|titulos|alternativas|etapas|fases|errores|beneficios|caracteristicas|motivos|trucos|tips|items|temas|frases cortas|hechos|datos';

// Qué medidas pidió el usuario.
export function extractConstraints(request) {
  const text = plainText(request).slice(0, 2000);
  const found = [];
  const mode = before => /(?:maximo|max\.?|hasta|no mas de|como mucho|menos de)\s*(?:de\s*)?$/.test(before) ? 'max' : /(?:minimo|al menos|no menos de|mas de)\s*(?:de\s*)?$/.test(before) ? 'min' : 'exact';
  for (const match of text.matchAll(/(\d{1,4})\s*palabras/g)) found.push({kind:'words', value:Number(match[1]), mode:mode(text.slice(Math.max(0, match.index - 24), match.index))});
  for (const match of text.matchAll(/\b(\d{1,2}|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(frases?|oraciones?)\b/g)) {
    const value = toNumber(match[1]);
    if (value) found.push({kind:'sentences', value, mode:mode(text.slice(Math.max(0, match.index - 24), match.index)), label:match[2]});
  }
  for (const match of text.matchAll(/\b(\d{1,2}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\s+(parrafos?)\b/g)) found.push({kind:'paragraphs', value:toNumber(match[1]), mode:mode(text.slice(Math.max(0, match.index - 24), match.index))});
  for (const match of text.matchAll(new RegExp('\\b(\\d{1,2}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\\s+(' + countable + ')\\b', 'g'))) {
    const value = toNumber(match[1]);
    if (value && value >= 2) found.push({kind:'items', value, mode:mode(text.slice(Math.max(0, match.index - 24), match.index)), label:match[2]});
  }
  if (/\bsin (?:listas|vinetas|enumeraciones)\b/.test(text)) found.push({kind:'no-lists'});
  if (/\bsin emojis?\b/.test(text)) found.push({kind:'no-emoji'});
  if (/\ben (?:una|1) tabla\b|\bhaz(?:me)? una tabla\b|\bcon una tabla\b/.test(text)) found.push({kind:'table'});
  return found;
}

// Medidas de la respuesta.
export function measureDraft(draft) {
  const clean = String(draft).replace(/```[\s\S]*?```/g, ' ');
  const lines = clean.split('\n');
  const listItems = lines.filter(line => /^\s*(?:[-*•+]|\d+[.)])\s+/.test(line)).length;
  const headings = lines.filter(line => /^#{2,4}\s+/.test(line)).length;
  const prose = clean.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/gm, '').replace(/^#{1,6}\s+/gm, '').replace(/[*_`>|~]/g, ' ');
  const words = (prose.match(/[\p{L}\p{N}]+/gu) || []).length;
  const sentences = prose.split(/(?<=[.!?…])\s+(?=[\p{Lu}¿¡"«\d])|\n{2,}/u).map(part => part.trim()).filter(part => /[\p{L}\p{N}]/u.test(part)).length;
  const paragraphs = clean.split(/\n{2,}/).map(part => part.trim()).filter(part => part && !/^\s*(?:[-*•+]|\d+[.)]|#|\|)/.test(part)).length;
  return {words, sentences, paragraphs, listItems, headings, hasTable:/^\s*\|.+\|\s*$/m.test(clean) && /\|\s*:?-{2,}/.test(clean), hasEmoji:/\p{Extended_Pictographic}/u.test(clean)};
}

export function checkConstraints(request, draft) {
  const wanted = extractConstraints(request);
  if (!wanted.length) return [];
  const measured = measureDraft(draft);
  const findings = [];
  const compare = (kind, label, actual, limit) => {
    const text = limit.mode === 'max' ? 'como máximo ' : limit.mode === 'min' ? 'al menos ' : '';
    const bad = limit.mode === 'max' ? actual > limit.value : limit.mode === 'min' ? actual < limit.value : kind === 'words' ? Math.abs(actual - limit.value) > Math.max(3, limit.value * 0.12) : actual !== limit.value;
    if (bad) findings.push('Se pidió ' + text + limit.value + ' ' + label + ' y la respuesta tiene ' + actual + '.');
  };
  for (const limit of wanted) {
    if (limit.kind === 'words') compare('words', 'palabras', measured.words, limit);
    else if (limit.kind === 'sentences') compare('sentences', limit.label || 'frases', measured.sentences, limit);
    else if (limit.kind === 'paragraphs') compare('paragraphs', 'párrafos', measured.paragraphs, limit);
    else if (limit.kind === 'items') { const actual = Math.max(measured.listItems, measured.headings); if (actual >= 2) compare('items', limit.label, actual, limit); }
    else if (limit.kind === 'no-lists' && measured.listItems) findings.push('Se pidió no usar listas ni viñetas y la respuesta las usa.');
    else if (limit.kind === 'no-emoji' && measured.hasEmoji) findings.push('Se pidió no usar emojis y la respuesta los incluye.');
    else if (limit.kind === 'table' && !measured.hasTable) findings.push('Se pidió una tabla y la respuesta no incluye ninguna.');
  }
  return findings;
}
