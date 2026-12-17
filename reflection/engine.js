// Gemma 3.0 Astra: motor de reflexión. Los modelos son los mismos; cambia el proceso:
//   1) analizar la petición (intención, requisitos, profundidad)   2) borrador guiado por esos requisitos
//   3) verificadores automáticos (aritmética, código, formato, idioma, medidas…)   4) revisor con IA (criterios + checklist)
//   5) hasta N rondas de mejora, cada candidato se vuelve a verificar y se entrega el mejor (nunca peor que el borrador).
// Nunca se pierde el borrador: si algo falla, se entrega tal cual. Cada decisión queda en un rastro que ve el usuario.
import { analyzeRequest, briefFor } from './analyze.js';
import { runChecks, candidateScore } from './checks.js';
import { reviewerSystem, solverSystem, reviewPrompt, improvementPrompt, parseReview, solverAnswer, textOf } from './prompts.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const isDocument = text => /```astra-(?:file|edit)/.test(text);

export function withReflection(complete, {now = Date.now, budgetMs = 45_000, maxRounds = 2, breakerFailures = 3, breakerMs = 120_000, log = () => {}} = {}) {
  const breaker = {failures:0, openUntil:0}; // circuito: si el revisor falla varias veces seguidas, se usa solo la verificación automática
  return async function reflective(messages, signal, webSearch = false, onDelta, options = {}) {
    const started = now();
    const stages = [];
    const timed = async (name, work) => { const begin = now(); try { return await work(); } finally { stages.push({name, ms:now() - begin}); } };
    const elapsed = () => now() - started;
    // El presupuesto solo cuenta la revisión: el borrador (pensar y escribir, p. ej. un documento largo) no tiene límite de tiempo.
    let reviewFrom = started;
    const spent = () => now() - reviewFrom;
    const analysis = analyzeRequest(messages, {depth:options.depth});
    let depth = analysis.depth;
    const trace = base => ({depth, intent:analysis.intent, ms:elapsed(), stages, ...base});

    // Saludos y voz: sin revisión, la respuesta se emite directamente.
    if (options.voice || analysis.depth === 'none') {
      const result = await complete(messages, signal, webSearch, onDelta, {...options, version:'3.0'});
      return {...result, reflection:trace({verdict:'direct'})};
    }

    // 1) Borrador guiado por el brief; no se envía al usuario, pero sí las señales de estado (búsqueda web).
    const collector = Object.assign(() => {}, {status:state => onDelta?.status?.(state)});
    const draft = await timed('borrador', () => complete(messages, signal, webSearch, collector, {...options, version:'3.0', brief:briefFor(analysis)}));
    const deliver = async (reflection, result = draft) => {
      if (onDelta) for (let index = 0; index < result.text.length; index += 48) { signal.throwIfAborted(); onDelta(result.text.slice(index, index + 48)); if (result.text.length > 400) await pause(6); }
      return {...draft, ...result, web:draft.web ?? result.web, reflection};
    };
    reviewFrom = now();
    // Una petición corta puede dar una respuesta larga: entonces también merece la revisión con IA.
    if (depth === 'light' && (draft.text.length >= 350 || analysis.attachments)) depth = 'standard';
    if (isDocument(draft.text)) return deliver(trace({verdict:'direct'})); // los documentos ya tienen su propia revisión

    try {
      onDelta?.status?.('reflecting');
      const sources = draft.web?.sources || [];
      const verify = text => runChecks({request:analysis.request, draft:text, analysis, sources});
      const first = await timed('verificación', async () => verify(draft.text));
      const errors = first.findings.filter(item => item.severity === 'error');
      let issues = errors.map(item => item.message), score = null, criteria, checklist, review = null;

      // 2) Revisor con IA (solo si la verificación automática no encontró ya un fallo claro y hay presupuesto).
      const reviewerOpen = breaker.openUntil <= now();
      if (!errors.length && depth !== 'light' && reviewerOpen && spent() < budgetMs) {
        let solver;
        if (depth === 'deep' && (analysis.intent === 'math' || analysis.needsMath) && spent() < budgetMs * 0.6) {
          try { solver = solverAnswer((await timed('cálculo independiente', () => complete(messages, signal, false, undefined, {version:'3.0', system:solverSystem, temperature:0.1}))).text); } catch (error) { if (signal.aborted) throw error; }
        }
        try {
          const raw = await timed('revisión', () => complete([{role:'user', content:reviewPrompt(messages, draft.text, {analysis, findings:first.findings, solver})}], signal, false, undefined, {version:'3.0', system:reviewerSystem, temperature:0.1}));
          review = parseReview(raw.text);
          if (review) breaker.failures = 0; else throw new Error('Respuesta del revisor ilegible');
        } catch (error) {
          if (signal.aborted) throw error;
          if (++breaker.failures >= breakerFailures) { breaker.openUntil = now() + breakerMs; breaker.failures = 0; log('Revisor desactivado temporalmente: ' + error.message); }
        }
        if (review) { issues = review.issues.map(item => item.message); score = review.score; criteria = review.criteria; checklist = review.checklist; }
      }
      const checks = first.checks;
      const llmFailed = !review && !errors.length && depth !== 'light';
      if (!issues.length) return deliver(trace({verdict:llmFailed ? 'unchecked' : 'ok', score, criteria, checklist, checks, rounds:0, warnings:first.findings.filter(item => item.severity === 'warn').map(item => item.message)}));

      // 3) Rondas de mejora: cada candidato se re-verifica; solo se entrega si no empeora el borrador.
      let best = {result:draft, text:draft.text, findings:first.findings, value:candidateScore(first.findings), improved:false};
      let pending = issues.slice(), rounds = 0, current = draft.text, latestChecks = first.checks;
      while (rounds < maxRounds && pending.length && spent() < budgetMs + 15_000) {
        rounds++;
        onDelta?.status?.('improving');
        const improved = await timed('mejora ' + rounds, () => complete([...messages, {role:'assistant', content:current}, {role:'user', content:improvementPrompt(pending)}], signal, false, collector, {version:'3.0', brief:briefFor(analysis)}));
        if (!improved?.text?.trim()) break;
        const verified = verify(improved.text);
        const candidate = {result:improved, text:improved.text, findings:verified.findings, value:candidateScore(verified.findings), improved:true};
        const blocked = isDocument(improved.text);
        // Con fallos objetivos solo vale una versión que los reduzca; con observaciones del revisor, también a igualdad (las corrige además).
        if (!blocked && (candidate.value > best.value || (candidate.value === best.value && !errors.length))) { best = candidate; latestChecks = verified.checks; }
        pending = verified.findings.filter(item => item.severity === 'error').map(item => item.message);
        current = improved.text;
        if (blocked) break;
      }
      const remaining = best.findings.filter(item => item.severity === 'error').map(item => item.message);
      const fixed = best.improved ? issues.filter(issue => !remaining.includes(issue)) : [];
      const verdict = best.improved ? (remaining.length ? 'kept' : 'improved') : 'kept';
      return deliver(trace({verdict, score, criteria, checklist, checks:latestChecks, issues, fixed, remaining, rounds}), best.result);
    } catch (error) {
      if (signal.aborted || error.streamStarted) throw error;
      log('Reflexión interrumpida: ' + error.message);
      return deliver(trace({verdict:'unchecked'})); // la revisión falló: se entrega el borrador
    }
  };
}
