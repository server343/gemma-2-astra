// Reflexión previa: entender la petición antes de responder. Sin IA (rápido y gratis): intención, complejidad,
// requisitos explícitos (checklist) y profundidad de revisión.
import { extractConstraints } from '../precision.js';
import { expectedLanguage } from './language.js';

const flat = text => String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const clip = (text, max) => text.length > max ? text.slice(0, max - 1) + '…' : text;
const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.find(part => part.type === 'text')?.text || '' : '';
const languageNames = {es:'español', en:'inglés', fr:'francés', de:'alemán', it:'italiano', pt:'portugués', ca:'catalán'};

const intents = [
  ['greeting', text => text.length < 40 && /^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|gracias|muchas gracias|vale|ok|adios|que tal|hello|hi|thanks)\b/.test(text)],
  ['math', text => /\d\s*[-+×x*/÷^%]\s*\d/.test(text) || /(calcul|cuanto (es|son|suma|resta|cuesta|queda)|resuelv|ecuacion|porcentaje|raiz cuadrada|derivad|integral|probabilidad|promedio|media aritmetica|interes compuesto|descuento|iva\b|convierte|how much is|solve)/.test(text)],
  ['code', text => /```|(codigo|\bfunciones?\b|\bprograma\b|script|bug|python|javascript|typescript|\bjava\b|\bsql\b|\bhtml\b|\bcss\b|regex|algoritmo|\bapi\b|\bjson\b|\bbash\b|react|node\.?js|compila)/.test(text)],
  ['summary', text => /(resume|resumen|sintetiza|puntos clave|tl;dr)/.test(text)],
  ['writing', text => /(redacta|escribe|carta|correo|email|texto|articulo|poema|discurso|eslogan|slogan|descripcion|\bpost\b|guion|cuento|historia)/.test(text)],
  ['analysis', text => /(analiza|compara|evalua|ventajas|desventajas|pros y contras|diferencias entre|critica|opina|recomienda)/.test(text)],
  ['factual', text => /(que es|quien|cuando|donde|por que|como funciona|explica|explicame|definicion|capital de|cuantos|cuantas)/.test(text)]
];

export function analyzeRequest(messages, {depth} = {}) {
  const last = messages.findLast(message => message.role === 'user');
  const request = textOf(last?.content).trim();
  const lower = flat(request);
  const attachments = Array.isArray(last?.content) && last.content.length > 1;
  const detected = intents.filter(([, test]) => test(lower)).map(([name]) => name);
  const intent = detected[0] || 'general';
  const constraints = extractConstraints(request);
  const questions = (request.match(/[^?]*\?/g) || []).map(part => part.trim()).filter(part => part.length >= 8);
  const numbered = request.split('\n').filter(line => /^\s*\d+[.)]\s+\S/.test(line));
  let score = 0;
  if (request.length > 300) score += 2; else if (request.length > 120) score += 1;
  if (attachments) score += 2;
  if (questions.length >= 2) score += 1;
  if (numbered.length >= 2) score += 1;
  if (['math', 'code', 'analysis'].includes(intent)) score += 1;
  if (constraints.length >= 2) score += 1;
  const complexity = intent === 'greeting' ? 'trivial' : score <= 0 ? 'simple' : score <= 2 ? 'moderate' : 'complex';
  // En traducciones o preguntas sobre idiomas la respuesta mezcla lenguas a propósito: no se exige un idioma concreto.
  const language = /(traduc|como se dice|translate|significa|pronunci|\bidioma|vocabulario)/.test(lower) ? {lang:null, explicit:false} : expectedLanguage(request);

  // Checklist de requisitos explícitos.
  const requirements = [{id:'base', text:'Responder exactamente a lo que se pide, sin dejar partes sin contestar.'}];
  if (language.explicit && language.lang) requirements.push({id:'language', text:'Responder en ' + (languageNames[language.lang] || language.lang) + '.'});
  for (const item of constraints) {
    const mode = item.mode === 'max' ? 'como máximo ' : item.mode === 'min' ? 'al menos ' : '';
    const text = {words:mode + item.value + ' palabras', sentences:mode + item.value + ' ' + (item.label || 'frases'), paragraphs:mode + item.value + ' párrafos', items:item.value + ' ' + item.label, 'no-lists':'sin listas ni viñetas', 'no-emoji':'sin emojis', table:'incluir una tabla'}[item.kind];
    if (text) requirements.push({id:'constraint-' + item.kind, text:'Cumplir: ' + text + '.'});
  }
  const cues = [
    [/en formato json|como json|\bjson\b.*\b(devuelve|responde|salida)/, 'Devolver JSON válido.', 'json'],
    [/en formato csv/, 'Usar formato CSV.'], [/paso a paso/, 'Explicarlo paso a paso.'], [/con ejemplos?|pon(me)? ejemplos?/, 'Incluir ejemplos.'],
    [/con fuentes|cita(r)? (las )?fuentes|con referencias/, 'Citar fuentes.'], [/(breve|corto|conciso|resumido|en pocas palabras)/, 'Ser breve.'],
    [/(detallad[oa]|extens[oa]|a fondo|en profundidad|exhaustiv)/, 'Ser detallado y completo.'], [/(tono formal|formal\b|profesional)/, 'Usar un tono formal.'],
    [/(informal|coloquial|cercano|amigable)/, 'Usar un tono cercano.'], [/(sencill[oa]|para ninos|facil de entender|explicamelo como si)/, 'Explicarlo de forma sencilla.'],
    [/en (una )?tabla/, 'Presentarlo en una tabla.'], [/en (un )?solo parrafo|en un parrafo/, 'Responder en un solo párrafo.']
  ];
  for (const [test, text, check] of cues) if (test.test(lower)) requirements.push({id:check || 'cue-' + requirements.length, text, ...(check && {check})});
  if (questions.length >= 2) for (const question of questions.slice(0, 5)) requirements.push({id:'question-' + requirements.length, text:'Responder: «' + clip(question.replace(/^[^\p{L}¿]+/u, ''), 90) + '»'});
  else if (numbered.length >= 2) for (const line of numbered.slice(0, 6)) requirements.push({id:'step-' + requirements.length, text:'Atender: «' + clip(line.replace(/^\s*\d+[.)]\s+/, ''), 90) + '»'});

  let level = complexity === 'trivial' ? 'none' : complexity === 'simple' ? 'light' : 'standard';
  if (complexity !== 'trivial' && ((intent === 'math' && score >= 1) || (detected.includes('code') && score >= 2) || score >= 4)) level = 'deep';
  if (depth === 'deep' && complexity !== 'trivial') level = 'deep';
  return {request, intent, intents:detected, complexity, depth:level, language, requirements, attachments, needsMath:detected.includes('math'), hasCode:detected.includes('code') || /```/.test(request), score};
}

// Instrucciones breves que se añaden al borrador para que salga bien a la primera.
export function briefFor(analysis) {
  const extra = analysis.requirements.slice(1);
  const hints = {
    math:'Calcula paso a paso, comprueba cada operación y da el resultado final de forma explícita.',
    code:'El código debe ser correcto y completo; indica el lenguaje en cada bloque y explica lo esencial.',
    analysis:'Cubre todos los puntos pedidos con criterios claros y una conclusión.',
    factual:'No inventes datos; si no estás seguro de algo, dilo.',
    summary:'Conserva las ideas y cifras importantes sin añadir nada que no esté en el texto.'
  }[analysis.intent];
  if (!extra.length && !hints) return '';
  return 'Antes de responder, ten en cuenta:' + (extra.length ? '\nRequisitos del usuario: ' + extra.map((item, index) => (index + 1) + ') ' + item.text).join(' ') : '') + (hints ? '\n' + hints : '');
}
