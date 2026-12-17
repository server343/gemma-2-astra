// Gemma 3.0 Astra: pensamiento reflexivo. Los modelos son los mismos; la diferencia es el proceso:
// 1) borrador, 2) revisión (comprobaciones automáticas + un revisor que compara con lo pedido) y
// 3) versión mejorada solo si hace falta. Nunca se pierde el borrador: si algo falla, se entrega tal cual.
import { checkConstraints } from './precision.js';

const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.type === 'text' ? part.text : part.type === 'image_url' ? '[imagen adjunta]' : '[archivo adjunto]').join('\n') : '';
const clip = (text, max) => text.length > max ? text.slice(0, max) + '…' : text;
const userRequest = messages => { const last = messages.findLast(message => message.role === 'user'); return typeof last?.content === 'string' ? last.content : last?.content?.find(part => part.type === 'text')?.text || ''; };

const reviewerSystem = 'Eres el revisor de calidad de Gemma 3.0 Astra. Compara la petición del usuario con el borrador de respuesta y comprueba SOLO esto: 1) responde exactamente a lo que se pidió, sin dejarse partes; 2) cumple las restricciones (formato, longitud, idioma, número de elementos, tono); 3) los datos, cálculos y razonamientos son correctos y coherentes (recalcula las operaciones); 4) no inventa hechos, cifras, citas ni fuentes; 5) es claro y está bien organizado, sin relleno. Responde únicamente con JSON: {"cumple":true|false,"puntuacion":0-10,"problemas":["frase breve"]}. "cumple" es true solo si no hay problemas relevantes. Máximo 5 problemas, concretos y accionables. No reescribas la respuesta.';

// La reflexión cuesta tiempo y tokens: se omite en mensajes triviales y en documentos (que ya tienen su propia revisión).
export function shouldReflect(messages, draft) {
  if (/```astra-(?:file|edit)/.test(draft)) return false;
  const request = userRequest(messages);
  const attachments = Array.isArray(messages.at(-1)?.content) && messages.at(-1).content.length > 1;
  return attachments || request.length >= 40 || draft.length >= 350 || /\d/.test(request);
}

function parseReview(raw) {
  const match = /\{[\s\S]*\}/.exec(String(raw || ''));
  if (!match) return null;
  try {
    const value = JSON.parse(match[0]);
    const issues = Array.isArray(value.problemas) ? value.problemas.filter(item => typeof item === 'string' && item.trim()).map(item => clip(item.trim(), 220)).slice(0, 5) : [];
    const score = Number(value.puntuacion);
    return {ok:value.cumple === true && issues.length === 0 && (!Number.isFinite(score) || score >= 7), score:Number.isFinite(score) ? score : null, issues};
  } catch { return null; }
}

export function reviewPrompt(messages, draft, findings) {
  const history = messages.slice(-5, -1).map(message => (message.role === 'user' ? 'Usuario: ' : 'Astra: ') + clip(textOf(message.content), 700)).join('\n');
  return [
    'PETICIÓN DEL USUARIO:\n' + clip(textOf(messages.at(-1)?.content), 2500),
    history && 'CONTEXTO PREVIO:\n' + history,
    'BORRADOR DE LA RESPUESTA:\n<<<\n' + clip(draft, 7000) + '\n>>>',
    findings.length && 'COMPROBACIONES AUTOMÁTICAS (ya verificadas):\n- ' + findings.join('\n- ')
  ].filter(Boolean).join('\n\n');
}

export function improvementPrompt(issues) {
  return 'REVISIÓN INTERNA (no la menciones): tu respuesta anterior tiene estos problemas:\n- ' + issues.join('\n- ') + '\nEscribe ahora la respuesta final definitiva para el usuario: corrige esos problemas, conserva lo que estaba bien, responde en el mismo idioma y formato y no menciones que es una corrección.';
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Envuelve el enrutador de modelos con el proceso reflexivo. Mantiene su misma firma.
export function withReflection(complete, {now = Date.now, budgetMs = 40_000} = {}) {
  return async function reflective(messages, signal, webSearch = false, onDelta, options = {}) {
    const started = now();
    const base = {...options, version:'3.0'};
    // 1) Borrador (sin enviarlo al usuario). Las señales de estado (búsqueda web) sí se reenvían.
    const collector = Object.assign(() => {}, {status:state => onDelta?.status?.(state)});
    const draft = await complete(messages, signal, webSearch, collector, base);
    const deliver = async (reflection, text = draft.text) => {
      if (onDelta) for (let index = 0; index < text.length; index += 48) { signal.throwIfAborted(); onDelta(text.slice(index, index + 48)); if (text.length > 400) await pause(6); }
      return {...draft, text, reflection};
    };
    if (!shouldReflect(messages, draft.text) || options.voice) return deliver({verdict:'direct'});
    try {
      onDelta?.status?.('reflecting');
      const request = userRequest(messages);
      const findings = checkConstraints(request, draft.text);
      let issues = findings.slice(), score = null;
      // 2) Revisión con IA, salvo que las comprobaciones automáticas ya hayan encontrado un fallo claro.
      if (!findings.length && now() - started < budgetMs) {
        const review = await complete([{role:'user', content:reviewPrompt(messages, draft.text, findings)}], signal, false, undefined, {version:'3.0', system:reviewerSystem, temperature:0.1});
        const verdict = parseReview(review.text);
        if (!verdict) return deliver({verdict:'unchecked'});
        issues = verdict.issues; score = verdict.score;
        if (verdict.ok) return deliver({verdict:'ok', score});
      }
      if (!issues.length || now() - started > budgetMs + 12_000) return deliver({verdict:'ok', score});
      // 3) Versión mejorada, que sí se muestra por fragmentos.
      onDelta?.status?.('improving');
      const improved = await complete([...messages, {role:'assistant', content:draft.text}, {role:'user', content:improvementPrompt(issues)}], signal, false, onDelta, {...base});
      if (!improved?.text?.trim()) return deliver({verdict:'unchecked'});
      return {...draft, ...improved, web:draft.web ?? improved.web, reflection:{verdict:'improved', score, issues}};
    } catch (error) {
      if (signal.aborted || error.streamStarted) throw error;
      return deliver({verdict:'unchecked'}); // la revisión falló: se entrega el borrador
    }
  };
}
