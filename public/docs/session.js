// Estado de los documentos a lo largo de la conversación y compactación del historial que se envía al modelo.
import { extractBlocks } from './artifacts.js';
import { applyEdits, listHeadings } from './edits.js';
import { reviewDocument } from './review.js';

const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.type === 'text' ? part.text : '').join('\n') : '';
export const requestText = message => String(message?.prompt ?? textOf(message?.content)).slice(0, 1500);

// Recorre los mensajes y reconstruye, para cada respuesta, qué documentos creó o modificó y en qué estado quedaron.
// partialLast: el último mensaje aún se está escribiendo (los bloques sin cerrar se ignoran).
export function resolveDocuments(messages, {partialLast = false} = {}) {
  const state = new Map();
  let lastName = null;
  let lastRequest = '';
  return messages.map((message, index) => {
    if (message.role === 'user') { if (!message.auto) lastRequest = requestText(message); return {docs:[]}; }
    const {text, blocks} = extractBlocks(textOf(message.content), {final:!(partialLast && index === messages.length - 1)});
    const docs = [];
    for (const block of blocks) {
      if (block.kind === 'file') {
        const name = block.name || lastName || 'documento';
        const kind = state.has(name) ? 'updated' : 'created';
        state.set(name, {format:block.format, markdown:block.body});
        lastName = name;
        docs.push({name, format:block.format, markdown:block.body, kind, truncated:block.truncated, errors:[], request:lastRequest});
      } else {
        const name = block.name && state.has(block.name) ? block.name : lastName;
        const current = name && state.get(name);
        if (!current) { docs.push({name:block.name || 'documento', kind:'edit-failed', errors:['No hay ningún documento previo al que aplicar los cambios.'], request:lastRequest}); continue; }
        const result = applyEdits(current.markdown, block.body);
        if (result.applied) state.set(name, {format:current.format, markdown:result.markdown});
        lastName = name;
        docs.push({name, format:current.format, markdown:state.get(name).markdown, kind:result.applied ? 'edited' : 'edit-failed', applied:result.applied, errors:result.errors, truncated:block.truncated, request:lastRequest});
      }
    }
    return {docs, text};
  });
}

// Revisión local de lo que creó o cambió una respuesta; los errores de las ediciones cuentan como problemas.
export function reviewMessage(entry) {
  return (entry?.docs || []).map(doc => {
    if (!doc.markdown) return {doc, review:{summary:'', issues:doc.errors.map(message => ({level:'error', code:'edit-failed', message})), errors:doc.errors.map(message => ({level:'error', code:'edit-failed', message})), warnings:[]}};
    const review = reviewDocument(doc, {request:doc.request, truncated:doc.truncated});
    const failures = doc.errors.map(message => ({level:'error', code:'edit-failed', message}));
    return {doc, review:{...review, issues:[...failures, ...review.issues], errors:[...failures, ...review.errors]}};
  });
}

export function reviewPrompt(items, {manual = false, name} = {}) {
  const problems = items.flatMap(item => item.review.issues.map(issue => (item.review.errors.includes(issue) ? '• ' : '• (aviso) ') + issue.message));
  if (manual) return 'Revisión solicitada de «' + name + '». Comprueba si cumple mis instrucciones originales, es claro, coherente y profesional (estructura, datos, tono, formato).' + (problems.length ? ' Avisos automáticos:\n' + problems.join('\n') : '') + '\nResponde solo con un bloque astra-edit con las mejoras concretas (máximo 6 cambios, sin repetir el documento). Si ya está bien, responde «Sin cambios».';
  return 'Revisión automática de «' + (items[0]?.doc.name || name) + '». Corrige solo esto con un bloque astra-edit (sin repetir el documento completo):\n' + problems.join('\n') + '\nSi el documento está truncado, termina con @@ append. Si un aviso no aplica, ignóralo y responde «Sin cambios».';
}

// ---- Compactación del historial (ahorro de tokens) ----
const stub = (kind, name) => '[' + (kind === 'edit' ? 'Cambios aplicados a «' : 'Archivo «') + name + (kind === 'edit' ? '».]' : '» generado; versión anterior omitida.]');
const attachmentStub = names => '[Adjunto' + (names.length > 1 ? 's' : '') + ' «' + names.join('», «') + '» omitido' + (names.length > 1 ? 's' : '') + ' del historial para ahorrar tokens; si hace falta, pide que se vuelva a adjuntar.]';

export function estimateTokens(messages) {
  let chars = 0;
  for (const message of messages) {
    if (typeof message.content === 'string') chars += message.content.length;
    else for (const part of message.content || []) chars += part.type === 'text' ? part.text.length : part.type === 'image_url' ? 4000 : 6000;
  }
  return Math.ceil(chars / 3.6);
}

export function compactForModel(messages, {keepAttachments = 2, textBudget = 60_000} = {}) {
  const resolved = resolveDocuments(messages);
  // Último mensaje que toca cada documento: solo ahí se envía la versión completa y vigente.
  const lastTouch = new Map();
  const finalState = new Map();
  resolved.forEach((entry, index) => entry.docs.forEach(doc => { if (doc.markdown) { lastTouch.set(doc.name, index); finalState.set(doc.name, doc); } }));
  const withAttachments = messages.map((message, index) => message.role === 'user' && Array.isArray(message.content) && message.content.some(part => part.type !== 'text' || part.text.length > 8000) ? index : -1).filter(index => index >= 0);
  const keep = new Set(withAttachments.slice(-keepAttachments));
  let out = messages.map((message, index) => {
    if (message.role === 'assistant') {
      const docs = resolved[index].docs;
      if (!docs.length) return {role:message.role, content:textOf(message.content)};
      const {text} = extractBlocks(textOf(message.content), {final:true});
      const parts = [text];
      const seen = new Set();
      for (const doc of docs) {
        if (seen.has(doc.name)) continue;
        seen.add(doc.name);
        const state = finalState.get(doc.name);
        if (state && lastTouch.get(doc.name) === index) parts.push('```astra-file format=' + state.format + ' name=' + doc.name + '\n' + state.markdown.trimEnd() + '\n```');
        else parts.push(stub(doc.kind === 'edited' || doc.kind === 'edit-failed' ? 'edit' : 'file', doc.name));
      }
      return {role:message.role, content:parts.filter(Boolean).join('\n\n')};
    }
    if (Array.isArray(message.content) && withAttachments.includes(index) && !keep.has(index)) {
      const names = [];
      const parts = message.content.flatMap(part => {
        if (part.type === 'text' && part.text.length <= 8000) return [part];
        names.push(part.type === 'text' ? part.text.split('\n', 1)[0].slice(0, 60) : part.file?.filename || 'imagen');
        return [];
      });
      parts.push({type:'text', text:attachmentStub(names)});
      return {role:message.role, content:parts};
    }
    return {role:message.role, content:message.content};
  });
  // Presupuesto de texto: se descartan los turnos más antiguos, nunca el último ni el que contiene el documento vigente.
  const pinned = new Set([out.length - 1, ...[...lastTouch.values()]]);
  const size = message => typeof message.content === 'string' ? message.content.length : message.content.reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0);
  let total = out.reduce((sum, message) => sum + size(message), 0);
  const dropped = new Set();
  for (let index = 0; index < out.length - 1 && total > textBudget; index++) {
    if (pinned.has(index)) continue;
    total -= size(out[index]);
    dropped.add(index);
  }
  if (dropped.size) {
    out = out.filter((_, index) => !dropped.has(index));
    while (out.length > 1 && out[0].role === 'assistant') out.shift();
    out.unshift({role:'user', content:'[Se omitieron mensajes antiguos de la conversación para ahorrar tokens.]'}, {role:'assistant', content:'Entendido.'});
    if (out[2]?.role === 'user' && out[1].role === 'assistant') { /* alternancia correcta */ }
  }
  return out;
}

export {listHeadings};
