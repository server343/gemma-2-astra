// Prompts del proceso reflexivo y análisis tolerante de las respuestas del revisor.
export const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.type === 'text' ? part.text : part.type === 'image_url' ? '[imagen adjunta]' : '[archivo adjunto]').join('\n') : '';
export const clip = (text, max) => String(text).length > max ? String(text).slice(0, max) + '…' : String(text);

export const reviewerSystem = 'Eres el revisor de calidad de Gemma 3.0 Astra. Recibes la petición del usuario, un borrador y, a veces, comprobaciones automáticas y un cálculo independiente. Evalúa el borrador con rigor y sin complacencia. Criterios (0-10 cada uno): relevancia (responde a lo pedido), completitud (no deja partes sin contestar), exactitud (datos, cálculos y razonamientos correctos; si hay un RESULTADO INDEPENDIENTE, compáralo con el del borrador), instrucciones (cumple formato, longitud, idioma, tono y número de elementos pedidos) y claridad (bien organizado, sin relleno). Marca como problema solo lo que sea un fallo real; no inventes problemas ni pidas cambios de estilo. Gravedad: "alta" (respuesta incorrecta o incumple lo pedido), "media" (falta algo o hay imprecisión relevante), "baja" (mejora menor). Si hay una lista de REQUISITOS, indica para cada uno si se cumple. Responde únicamente con JSON: {"puntuacion":0-10,"criterios":{"relevancia":0-10,"completitud":0-10,"exactitud":0-10,"instrucciones":0-10,"claridad":0-10},"problemas":[{"gravedad":"alta|media|baja","texto":"frase breve y concreta"}],"checklist":[{"requisito":"texto","cumplido":true|false}]}. Máximo 6 problemas. No reescribas la respuesta.';

export const solverSystem = 'Resuelve el problema del usuario por tu cuenta, de forma independiente, con cuidado y comprobando cada operación. Sé breve: muestra solo los pasos esenciales y termina SIEMPRE con una última línea con el formato «RESULTADO: <respuesta final concisa>».';

export function reviewPrompt(messages, draft, {analysis, findings = [], solver} = {}) {
  const history = messages.slice(-5, -1).map(message => (message.role === 'user' ? 'Usuario: ' : 'Astra: ') + clip(textOf(message.content), 600)).join('\n');
  const requirements = analysis?.requirements?.length > 1 ? analysis.requirements.map((item, index) => (index + 1) + '. ' + item.text).join('\n') : '';
  return [
    'PETICIÓN DEL USUARIO:\n' + clip(textOf(messages.at(-1)?.content), 2500),
    history && 'CONTEXTO PREVIO:\n' + history,
    requirements && 'REQUISITOS (checklist):\n' + requirements,
    'BORRADOR DE LA RESPUESTA:\n<<<\n' + clip(draft, 7000) + '\n>>>',
    findings.length && 'COMPROBACIONES AUTOMÁTICAS (ya verificadas):\n- ' + findings.map(item => item.message).join('\n- '),
    solver && 'RESULTADO INDEPENDIENTE (calculado aparte, sin ver el borrador):\n' + clip(solver, 600)
  ].filter(Boolean).join('\n\n');
}

export function improvementPrompt(issues) {
  return 'REVISIÓN INTERNA (no la menciones): tu respuesta anterior tiene estos problemas:\n- ' + issues.join('\n- ') + '\nEscribe ahora la respuesta final definitiva para el usuario: corrige esos problemas, conserva lo que estaba bien, responde en el mismo idioma y formato y no menciones que es una corrección.';
}

const severities = {alta:'high', media:'medium', baja:'low', high:'high', medium:'medium', low:'low', grave:'high', critica:'high', crítica:'high'};
const criteriaKeys = ['relevancia', 'completitud', 'exactitud', 'instrucciones', 'claridad'];
const clamp = value => { const number = Number(value); return Number.isFinite(number) ? Math.min(10, Math.max(0, number)) : null; };

// Interpreta el JSON del revisor (acepta también el formato antiguo {cumple, problemas:[texto]}). Devuelve null si no se entiende.
export function parseReview(raw) {
  const match = /\{[\s\S]*\}/.exec(String(raw || ''));
  if (!match) return null;
  let value;
  try { value = JSON.parse(match[0]); } catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const problems = (Array.isArray(value.problemas) ? value.problemas : []).map(item => {
    if (typeof item === 'string') return item.trim() ? {severity:'medium', message:clip(item.trim(), 220)} : null;
    const message = String(item?.texto ?? item?.problema ?? item?.mensaje ?? '').trim();
    return message ? {severity:severities[String(item.gravedad ?? 'media').toLowerCase()] || 'medium', message:clip(message, 220)} : null;
  }).filter(Boolean).slice(0, 6);
  const criteria = {};
  for (const key of criteriaKeys) { const score = clamp(value.criterios?.[key]); if (score !== null) criteria[key] = score; }
  const checklist = (Array.isArray(value.checklist) ? value.checklist : []).filter(item => item && typeof item.requisito === 'string').map(item => ({text:clip(item.requisito, 160), ok:item.cumplido !== false})).slice(0, 12);
  let score = clamp(value.puntuacion);
  if (score === null && Object.keys(criteria).length) score = Object.values(criteria).reduce((sum, item) => sum + item, 0) / Object.keys(criteria).length;
  if (score === null && value.cumple === undefined && !problems.length && !Object.keys(criteria).length) return null; // JSON sin contenido útil
  const blocking = problems.filter(item => item.severity !== 'low');
  const unmet = checklist.filter(item => !item.ok).map(item => ({severity:'medium', message:'No cumple el requisito: ' + item.text}));
  const issues = [...blocking, ...unmet.filter(item => !blocking.some(problem => problem.message.toLowerCase().includes(item.message.slice(-20).toLowerCase())))].slice(0, 6);
  const ok = value.cumple !== false && !issues.length && (score === null || score >= 7);
  return {ok, score:score === null ? null : Math.round(score * 10) / 10, criteria, checklist, issues, minor:problems.filter(item => item.severity === 'low')};
}

export const solverAnswer = text => /RESULTADO\s*:\s*(.+)/i.exec(String(text || ''))?.[1]?.trim().slice(0, 300) || null;
