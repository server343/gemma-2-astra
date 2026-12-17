// Verificadores automáticos de la respuesta (sin IA): cada uno busca un tipo de fallo objetivo.
import vm from 'node:vm';
import { checkConstraints } from '../precision.js';
import { detectLanguage } from './language.js';
import { verifyArithmetic } from './arithmetic.js';

const withoutCode = text => String(text).replace(/```[\s\S]*?```/g, ' ');
const languageNames = {es:'español', en:'inglés', fr:'francés', de:'alemán', it:'italiano', pt:'portugués', ca:'catalán'};

const checkers = [
  {id:'constraints', name:'Medidas pedidas (palabras, frases, elementos)', run:({request, draft}) => checkConstraints(request, draft).map(message => ({severity:'error', message}))},
  {id:'language', name:'Idioma de la respuesta', run:({analysis, draft}) => {
    const expected = analysis.language;
    const prose = withoutCode(draft);
    const heard = detectLanguage(prose);
    if (!expected.lang || !heard.lang || heard.words < 12 || heard.lang === expected.lang) return [];
    if (!expected.explicit && heard.confidence < 0.1) return [];
    return [{severity:'error', message:'La respuesta está en ' + (languageNames[heard.lang] || heard.lang) + ' y debería estar en ' + (languageNames[expected.lang] || expected.lang) + '.'}];
  }},
  {id:'arithmetic', name:'Operaciones aritméticas', run:({draft}) => verifyArithmetic(draft).wrong.map(item => ({severity:'error', message:item.message})), applicable:({draft}) => /\d\s*[-+×x*/÷^%]\s*\d.*=|%\s*de\s*\d/.test(draft)},
  {id:'code', name:'Sintaxis del código', run:({draft}) => {
    const findings = [];
    for (const match of draft.matchAll(/```(\w+)?\n([\s\S]*?)```/g)) {
      const language = (match[1] || '').toLowerCase(), code = match[2];
      if (language === 'json') { try { JSON.parse(code); } catch (error) { findings.push({severity:'error', message:'El bloque JSON no es válido: ' + String(error.message).slice(0, 80) + '.'}); } }
      else if (['js', 'javascript', 'node'].includes(language) && !/^\s*(import|export)\b/m.test(code)) {
        try { new vm.Script('(async function(){\n' + code + '\n})'); } catch (error) { if (error instanceof SyntaxError) findings.push({severity:'error', message:'El código JavaScript tiene un error de sintaxis: ' + String(error.message).slice(0, 80) + '.'}); }
      }
    }
    return findings;
  }, applicable:({draft}) => /```(?:json|js|javascript|node)\b/i.test(draft)},
  {id:'format-json', name:'Formato JSON pedido', applicable:({analysis}) => analysis.requirements.some(item => item.check === 'json'), run:({draft}) => {
    const body = /```(?:json)?\s*\n([\s\S]*?)```/.exec(draft)?.[1] ?? draft;
    try { JSON.parse(body.trim()); return []; } catch { return [{severity:'error', message:'Se pidió JSON y la respuesta no es un JSON válido.'}]; }
  }},
  {id:'structure', name:'Estructura Markdown', run:({draft}) => {
    const findings = [];
    if ((draft.match(/^\s*```/gm) || []).length % 2) findings.push({severity:'error', message:'Hay un bloque de código sin cerrar.'});
    const tables = draft.split('\n').reduce((groups, line) => { if (/^\s*\|.*\|\s*$/.test(line)) { (groups.at(-1)?.open ? groups.at(-1) : groups[groups.push({rows:[], open:true}) - 1]).rows.push(line); } else if (groups.at(-1)) groups.at(-1).open = false; return groups; }, []);
    for (const table of tables) { const counts = new Set(table.rows.map(row => row.trim().replace(/^\||\|$/g, '').split('|').length)); if (counts.size > 1) { findings.push({severity:'warn', message:'Una tabla tiene filas con distinto número de columnas.'}); break; } }
    return findings;
  }},
  {id:'repetition', name:'Repeticiones', run:({draft}) => {
    const sentences = withoutCode(draft).split(/(?<=[.!?])\s+|\n+/).map(part => part.trim().toLowerCase()).filter(part => part.length >= 25);
    const counts = new Map();
    for (const sentence of sentences) counts.set(sentence, (counts.get(sentence) || 0) + 1);
    if ([...counts.values()].some(count => count >= 3)) return [{severity:'error', message:'La respuesta repite la misma frase varias veces.'}];
    const words = (withoutCode(draft).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
    if (words.length >= 80) { const grams = new Map(); for (let i = 0; i + 5 <= words.length; i++) { const key = words.slice(i, i + 5).join(' '); grams.set(key, (grams.get(key) || 0) + 1); } const repeated = [...grams.values()].filter(count => count > 1).length / Math.max(1, grams.size); if (repeated > 0.3) return [{severity:'error', message:'Una parte importante de la respuesta está repetida.'}]; }
    return [];
  }},
  {id:'placeholders', name:'Marcadores sin rellenar', run:({draft}) => /\[(?:nombre|fecha|empresa|tu |su |insertar|inserta|completar|aquí|xxx|texto|cargo|ciudad)[^\]\n]{0,40}\]|lorem ipsum|\bTODO\b|\bTBD\b|\bX{3,}\b|\{\{[^}\n]*\}\}/i.test(withoutCode(draft)) ? [{severity:'error', message:'Quedan marcadores sin rellenar (por ejemplo «[Nombre]» o «lorem ipsum»).'}] : []},
  {id:'truncation', name:'Respuesta completa', run:({draft}) => {
    const body = draft.trimEnd();
    if (body.length < 300 || /```\s*$/.test(body) || /(?:^|\n)\s*(?:[-*•]|\d+[.)])\s.*$/.test(body.split('\n').at(-1)) || /^#/.test(body.split('\n').at(-1))) return [];
    return /[\p{L}\p{N},;:(]$/u.test(body) ? [{severity:'warn', message:'La respuesta parece cortada: termina sin punto final.'}] : [];
  }},
  {id:'links', name:'Enlaces verificables', applicable:({draft}) => /https?:\/\//.test(withoutCode(draft)), run:({request, draft, sources = []}) => {
    const known = new Set([...(request.match(/https?:\/\/[^\s)\]>"']+/g) || []), ...sources.map(source => source.url)].map(url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }));
    const unknown = [...new Set((withoutCode(draft).match(/https?:\/\/[^\s)\]>"']+/g) || []).map(url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }))].filter(host => host && !known.has(host));
    return unknown.length ? [{severity:'warn', message:'La respuesta incluye enlaces que no se han podido verificar (' + unknown.slice(0, 3).join(', ') + ') y podrían ser inventados.'}] : [];
  }}
];

// Ejecuta los verificadores aplicables. Un fallo interno de un verificador nunca detiene a los demás.
export function runChecks({request, draft, analysis, sources}) {
  const checks = [], findings = [];
  for (const checker of checkers) {
    try {
      if (checker.applicable && !checker.applicable({request, draft, analysis})) continue;
      const found = checker.run({request, draft, analysis, sources}).map(item => ({...item, id:checker.id, source:'auto'}));
      findings.push(...found);
      checks.push({id:checker.id, name:checker.name, status:found.some(item => item.severity === 'error') ? 'fail' : found.length ? 'warn' : 'ok'});
    } catch { checks.push({id:checker.id, name:checker.name, status:'skipped'}); }
  }
  return {checks, findings};
}
// Puntuación de un candidato (0-100) con sus hallazgos automáticos: sirve para elegir entre borrador y versión mejorada.
export const candidateScore = findings => Math.max(0, 100 - 25 * findings.filter(item => item.severity === 'error').length - 6 * findings.filter(item => item.severity === 'warn').length);
