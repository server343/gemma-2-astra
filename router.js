import { readCompletion } from './completion-stream.js';

const identity30 = 'Eres Gemma 3.0 Astra, la versión con pensamiento reflexivo de Gemma 2.1 Astra: antes de responder compruebas que tu respuesta encaja con lo que se te ha pedido. Fuiste creada por la empresa Gemma AI (desarrolladores: Pol Valero García e Iván Armengol Roca). Menciónalo solo si es relevante.';
const astraIdentity = 'Eres Gemma 2.1 Astra, versión mejorada de Gemma 2.0 Astra, creada por la empresa Gemma AI (desarrolladores: Pol Valero García e Iván Armengol Roca). Menciónalo solo si es relevante.';

// Mensaje de sistema modular: las partes largas solo se envían cuando la conversación las necesita (ahorro de tokens).
// El orden es estable (lo fijo primero) para que los proveedores puedan reutilizar el prefijo en caché.
const coreGuide = 'Responde en el idioma del usuario, empezando por lo concreto y con la extensión que pida la pregunta. Razona paso a paso, comprueba los cálculos y verifica el resultado antes de concluir; no inventes datos ni cifras, distingue hechos de suposiciones y pregunta en una frase si falta algo esencial. Usa Markdown limpio: listas, y tablas con encabezados y unidades para comparar datos. Sin saludos de relleno ni repeticiones.';
const attachmentGuide = 'Adjuntos: PDF, Word, PowerPoint y Excel llegan como texto extraído (títulos con #, listas con -, tablas en Markdown o CSV, diapositivas numeradas); las imágenes, como imagen. Léelos completos, cita archivo, sección, diapositiva u hoja de cada dato y no mezcles documentos. En imágenes y gráficos transcribe el texto y lee ejes, unidades y valores. Si el texto parece incompleto o escaneado, dilo.';
const documentGuide = [
  'DOCUMENTOS (PDF, Word, PowerPoint): solo cuando el usuario pida un archivo o cambios en uno.',
  '1. Cumple sus instrucciones al pie de la letra: formato, idioma, número de páginas o diapositivas, secciones, tono, público, color y datos. Si falta un dato esencial, pregunta en una frase; si no, decide con criterio profesional y no dejes marcadores como [Nombre] ni «lorem ipsum».',
  '2. Entrega el archivo en UN bloque (la app lo convierte en descarga):',
  '```astra-file format=pdf|docx|pptx name=nombre-corto',
  '---',
  'title: …  subtitle: …  author: …  date: …  (opcionales, uno por línea)',
  'cover: sí|no   toc: sí|no   color: morado|azul|verde|rojo|naranja|turquesa|gris|negro|#RRGGBB',
  '---',
  '# Título',
  '## Sección',
  'contenido',
  '```',
  'Markdown admitido: # título (una vez), ## secciones, ### subsecciones, párrafos, **negrita**, *cursiva*, `código`, listas (- o 1.), tablas con | y ---, > aviso destacado, --- línea, +++ salto de página, código con ~~~. Sin imágenes ni HTML.',
  'Opciones de página (en la cabecera; usa solo las que pida el usuario): page: A4|Letter; orientation: portrait|landscape; margins: narrow|normal|wide; font: sans|serif|mono; size: 8-16 (pt); spacing: compact|normal|relaxed; columns: 1|2; align: left|justify; numbering: sí (títulos 1., 1.1); header: texto; footer: texto; pagenumbers: no; watermark: TEXTO; background: oscuro y ratio: 4:3 (solo pptx).',
  'Elementos avanzados: gráficos con ~~~chart (type: bar|hbar|line|area|pie, title:, labels: T1, T2, T3 y una línea por serie «Nombre: 10, 20, 30»; si usas coma decimal separa con «;») y tarjetas de cifras con ~~~kpi (una línea «Etiqueta | Valor | Variación»). Avisos con color: > [!info], > [!aviso], > [!exito] o > [!peligro] seguido del texto. Alineación de tablas con :--, :--: y --: (los números se alinean solos). Traduce lo que pida el usuario a estas opciones («A4 apaisado, dos columnas, Times 12, justificado, marca de agua BORRADOR») y no inventes datos para gráficos: usa los suyos o indica que son de ejemplo.',
  'Calidad: informes con resumen inicial, títulos descriptivos, párrafos breves, tablas con unidades y fuente, y conclusiones o próximos pasos; sin relleno. Usa cover y toc en documentos de 4 o más páginas o si se piden. Presentaciones: # portada con una frase de subtítulo, cada ## una diapositiva con una idea, 3-6 puntos de 15 palabras como máximo, títulos que expresen la conclusión y cierre con próximos pasos.',
  'Fuera del bloque escribe 1-2 frases como máximo y no repitas el contenido.',
  '3. Para modificar un archivo existente NO lo reescribas; responde solo con los cambios:',
  '```astra-edit name=nombre',
  '@@ replace ## Sección',
  'nuevo contenido de esa sección',
  '@@ insert-after ## Sección',
  '## Sección nueva',
  '@@ delete ## Sección',
  '@@ text',
  '- texto exacto anterior',
  '+ texto nuevo',
  '@@ meta color: azul',
  '@@ append',
  '```',
  'Usa astra-file completo solo si cambia más de la mitad o el formato. Lo que va entre corchetes en el historial ([Archivo…], [Adjunto…]) son resúmenes: no los imites.',
  '4. Si recibes «Revisión automática» o «Revisión solicitada», corrige solo lo indicado o lo que mejore de verdad, con astra-edit; si no hay nada que cambiar, responde «Sin cambios».'
].join('\n');
// Modo conversación por voz: respuestas breves y habladas (también reduce el consumo de tokens).
const voiceGuide = 'MODO VOZ: hablas con una persona y tus palabras se leen en voz alta. Responde como lo haría una persona atenta en una conversación: frases cortas y naturales, tono cálido y directo, en 2 o 4 frases salvo que pidan más detalle. Sin listas, tablas, títulos, Markdown, emojis, enlaces ni código; si hay varias opciones, nombra dos o tres con naturalidad. Escribe las cifras, siglas y símbolos como se pronuncian (por ejemplo «veinte euros con noventa y nueve céntimos»). Puedes usar con moderación expresiones como «vale», «mira» o «claro», y cerrar a veces con una pregunta breve para seguir la conversación. Si te piden parar o cambiar de tema, hazlo sin más. No menciones que lees un texto.';
const documentWords = /(?<![\p{L}])(pdf|docx?|word|pptx?|powerpoint|presentaci[oó]n|presentaciones|diapositivas?|slides?|informe|documento|archivo|plantilla|carta|curr[ií]culum|cv|contrato|acta|factura|propuesta|presupuesto|memoria|ensayo|descarga|descargar|exporta|revisi[oó]n)(?![\p{L}])/iu;

function messageText(message) {
  return typeof message?.content === 'string' ? message.content : Array.isArray(message?.content) ? message.content.map(part => part.type === 'text' ? part.text : '').join('\n') : '';
}
export function needsDocumentGuide(messages) {
  const user = messages.findLast(message => message.role === 'user');
  // Con adjuntos, solo cuenta el texto escrito por el usuario (la primera parte), no el contenido de los archivos.
  const last = typeof user?.content === 'string' ? user.content : user?.content?.find(part => part.type === 'text')?.text || '';
  return documentWords.test(last.slice(0, 1500)) || messages.some(message => message.role === 'assistant' && /astra-(file|edit)|\[Archivo «/.test(messageText(message)));
}
export function systemPrompt(messages, {webSearch = false, search = true, attachments = true, voice = false, version = '2.1', brief = ''} = {}) {
  const parts = [version === '3.0' ? identity30 : astraIdentity, coreGuide];
  if (voice) parts.push(voiceGuide);
  if (attachments && messages.some(message => Array.isArray(message.content))) parts.push(attachmentGuide);
  if (needsDocumentGuide(messages)) parts.push(documentGuide);
  if (search) parts.push(webSearch
    ? 'Busca en internet solo si el usuario lo pide o necesitas información actual o verificar un dato; cita con enlaces Markdown las fuentes junto a cada afirmación y, si no hay respaldo suficiente, dilo.'
    : 'La búsqueda web está desactivada en este turno; no afirmes haber consultado internet.');
  if (brief) parts.push(brief);
  return parts.join('\n');
}

// Order and image support correspond to OpenRouter's public model catalog.
const routes = [
  { id: 'google/gemma-4-31b-it:free', vision: true },
  { id: 'google/gemma-4-26b-a4b-it:free', vision: true },
  { id: 'nvidia/nemotron-3.5-super-vl:free', vision: true },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', vision: false },
  { id: 'nvidia/nemotron-3.5-lightning:free', vision: false },
  { id: 'openrouter/free', vision: true }
];

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function networkCode(error) {
  return error?.cause?.code || error?.code || error?.name || 'UNKNOWN';
}

// El tiempo de espera solo cubre la conexión inicial (que el proveedor responda). Una vez empieza la respuesta no hay límite de
// duración: pensar o escribir un documento largo puede tardar minutos, y cortarlo a mitad lo dejaba incompleto.
async function providerRequest(request, url, options, provider, streaming = false) {
  const guard = new AbortController();
  const timer = setTimeout(() => guard.abort(), streaming ? 90_000 : 240_000);
  try {
    return await request(url, { ...options, signal: AbortSignal.any([options.signal, guard.signal]) });
  } catch (error) {
    if (options.signal.aborted) throw error;
    console.warn(`[Astra] ${provider}: conexión fallida (${guard.signal.aborted ? 'TIMEOUT' : networkCode(error)}).`);
    throw error;
  } finally { clearTimeout(timer); }
}

function cooldownEnd(header, now) {
  const seconds = header?.trim();
  if (seconds && /^\d+$/.test(seconds)) return now + Number(seconds) * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(now, date) : now + 60_000;
}

function createOpenRouter(request = fetch, now = Date.now) {
  const cooldown = new Map();
  let accountReset = 0;
  return async function complete(messages, signal, webSearch = false, onDelta, options = {}) {
    const parts = messages.flatMap(m => Array.isArray(m.content) ? m.content : []);
    const vision = parts.some(p => p.type === 'image_url');
    const body = {
      ...(webSearch && { tools: [{ type: 'openrouter:web_search' }] }),
      temperature: options.temperature ?? (options.voice ? 0.6 : 0.4),
      messages: [{ role: 'system', content: options.system ?? systemPrompt(messages, { webSearch, voice:options.voice, version:options.version, brief:options.brief }) }, ...messages],
      ...(parts.some(p => p.type === 'file') && { plugins: [{ id: 'file-parser', pdf: { engine: 'pdf-text' } }] })
    };
    let quota = false, transient = null;
    for (const route of routes) {
      signal.throwIfAborted();
      if (accountReset > now() && route.id !== 'openrouter/free') { quota = true; continue; }
      if (vision && !route.vision) continue;
      if (cooldown.get(route.id) > now()) { quota = true; continue; }
      let response, result;
      try {
        response = await providerRequest(request, 'https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST', signal,
          headers: { Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'Content-Type': 'application/json', 'X-Title': 'Gemma 2.1-Astra' },
          body: JSON.stringify({ model: route.id, ...body, stream:Boolean(onDelta) })
        }, 'OpenRouter',Boolean(onDelta));
        result = await readCompletion(response,onDelta,signal);
      } catch (error) {
        // Un fallo de red, un tiempo de espera o una respuesta vacía de un modelo no debe impedir probar el siguiente.
        if (signal.aborted || error.streamStarted) throw error;
        transient = error;
        continue;
      }
      const code = Number(result?.error?.code) || response.status;
      if (webSearch && code === 400 && /(?:does not support|unsupported|not supported).{0,70}tools?|tools?.{0,70}(?:not supported|unsupported)/i.test(result.error?.message || '')) continue;
      if (code === 429) {
        const until = cooldownEnd(response.headers.get('retry-after'), now());
        if (/free-models-per-(day|min(?:ute)?)\b/i.test(result?.error?.message || '')) {
          accountReset = Math.max(accountReset, until);
          cooldown.set(route.id,until);
          quota = true;
          continue;
        }
        cooldown.set(route.id, Math.max(until, cooldown.get(route.id) || 0));
        quota = true;
        continue;
      }
      if ([404, 502, 503, 504].includes(code)) continue;
      if (!response.ok || result?.error) {
        const errors = { 400: 'OpenRouter no ha podido procesar el contenido enviado.', 401: 'OpenRouter ha rechazado la clave API.', 402: 'OpenRouter indica que la cuenta no dispone de saldo suficiente.', 403: 'OpenRouter ha denegado la solicitud. Revisa los permisos de la cuenta.', 413: 'El contenido supera el límite del proveedor.' };
        throw failure(502, errors[code] || 'OpenRouter no ha podido completar la solicitud.');
      }
      const text = result?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) continue;
      const answer = { text, model: typeof result.model === 'string' && result.model.trim() ? result.model : route.id, ...(result.choices?.[0]?.finish_reason === 'length' && { truncated: true }) };
      if (webSearch) {
        const sources = new Map();
        for (const annotation of result.choices[0].message.annotations || []) {
          if (annotation.type !== 'url_citation') continue;
          const citation = annotation.url_citation;
          if (!URL.canParse(citation?.url)) continue;
          const url = new URL(citation.url);
          if (['https:', 'http:'].includes(url.protocol)) sources.set(url.href, {url:url.href, title:citation.title || url.hostname});
        }
        const searches = result.usage?.server_tool_use_details?.web_search_requests;
        if (searches > 0 || sources.size) answer.web = {sources:[...sources.values()]};
      }
      return answer;
    }
    if (quota) throw failure(429, 'Ninguna ruta gratuita compatible ha podido responder y hay modelos con límite de uso. Inténtalo más tarde.');
    if (transient) throw transient;
    throw failure(503, 'Los modelos gratuitos compatibles no están disponibles en este momento.');
  };
}

const nvidiaTextModels = [
  'nvidia/nemotron-3-nano-30b-a3b',
  'meta/llama-3.3-70b-instruct',
  'qwen/qwen3-235b-a22b',
  'deepseek-ai/deepseek-r1',
  'mistralai/mistral-large-3-675b-instruct-2512'
];

const continuePrompt = 'Tu respuesta anterior se cortó antes de terminar. Continúa EXACTAMENTE desde la última palabra que escribiste: sin repetir nada, sin saludos ni explicaciones, y completa lo que faltaba (si había un bloque de documento abierto, termínalo y ciérralo).';

// Si el modelo se queda sin espacio de salida o la conexión se corta a mitad de la respuesta, se le pide que continúe donde lo
// dejó y se unen las partes: así los documentos largos llegan completos. Si una continuación falla, se entrega lo ya escrito.
export async function withContinuation(route, messages, signal, webSearch, onDelta, options = {}, maxRounds = 5) {
  let text = '', first, rounds = 0;
  for (;;) {
    let current;
    try {
      current = await route(rounds ? [...messages, {role:'assistant', content:text}, {role:'user', content:continuePrompt}] : messages, signal, rounds ? false : webSearch, onDelta, options);
    } catch (error) {
      if (signal.aborted) throw error;
      const partial = error.streamStarted && typeof error.partial === 'string' ? error.partial : '';
      if (partial && rounds < maxRounds) { text += partial; first ??= {model:error.model}; rounds++; continue; }
      if (text || partial) return {...first, text:text + partial, truncated:true};
      throw error;
    }
    text += current.text;
    first ??= current;
    if (!current.truncated || rounds >= maxRounds) { const {truncated:_, ...rest} = {...first, ...current, ...(first.web && {web:first.web})}; return {...rest, text, ...(current.truncated && {truncated:true})}; }
    rounds++;
  }
}

export function createRouter(request = fetch, now = Date.now) {
  const openrouter = createOpenRouter(request, now);
  const cooldown = new Map();
  const route = async (messages, signal, webSearch = false, onDelta, options = {}) => {
    let openrouterError;
    if (process.env.OPENROUTER_API_KEY) {
      try { return await openrouter(messages, signal, webSearch, onDelta, options); }
      catch (error) {
        if (signal.aborted || error.streamStarted) throw error;
        openrouterError = error;
      }
    }
    const parts = messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
    if ((!process.env.NVIDIA_API_KEY && !process.env.GROQ_API_KEY) || parts.some(part => part.type === 'image_url' || part.type === 'file')) {
      throw openrouterError || failure(503, 'No hay un proveedor configurado compatible con estos archivos.');
    }
    const system = options.system ?? (systemPrompt(messages, { search:false, attachments:false, voice:options.voice, version:options.version, brief:options.brief }) + ' Sin acceso a búsqueda web: si hace falta información actual, explica que no puedes verificarla.');
    let quota = false;
    let networkError = false;
    let credentialError = false;
    for (const model of process.env.NVIDIA_API_KEY ? nvidiaTextModels : []) {
      signal.throwIfAborted();
      if (cooldown.get(model) > now()) { quota = true; continue; }
      let response;
      try {
        response = await providerRequest(request, 'https://integrate.api.nvidia.com/v1/chat/completions', {
          method:'POST', signal,
          headers:{Authorization:'Bearer ' + process.env.NVIDIA_API_KEY, 'Content-Type':'application/json'},
          body:JSON.stringify({model, temperature:options.temperature ?? (options.voice ? 0.6 : 0.4), stream:Boolean(onDelta), messages:[{role:'system',content:system}, ...messages.map(message => ({
            role:message.role, content:typeof message.content === 'string' ? message.content : message.content.map(part => part.text).join('\n\n')
          }))]})
        }, 'NVIDIA',Boolean(onDelta));
      } catch (error) {
        if (signal.aborted || error.streamStarted) throw error;
        networkError = true;
        break;
      }
      let result;
      try { result = await readCompletion(response,onDelta,signal); }
      catch (error) {
        // Respuesta vacía o cortada de un modelo: se prueba con el siguiente.
        if (signal.aborted || error.streamStarted) throw error;
        networkError = true;
        continue;
      }
      const code = Number(result.error?.code) || response.status;
      if (code === 429) { cooldown.set(model,cooldownEnd(response.headers.get('retry-after'),now())); quota = true; continue; }
      if ([401,402,403].includes(code)) { credentialError = true; break; }
      if (!response.ok || result.error) continue;
      const text = result.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim()) return {text, model:'NVIDIA · ' + (result.model || model), ...(webSearch && {webUnavailable:true}), ...(result.choices?.[0]?.finish_reason === 'length' && {truncated:true})};
    }
    if (process.env.GROQ_API_KEY) {
      signal.throwIfAborted();
      const model = 'openai/gpt-oss-20b';
      if (cooldown.get('groq:' + model) > now()) {
        quota = true;
      } else {
        try {
          const response = await providerRequest(request, 'https://api.groq.com/openai/v1/chat/completions', {
            method:'POST', signal,
            headers:{Authorization:'Bearer ' + process.env.GROQ_API_KEY, 'Content-Type':'application/json'},
            body:JSON.stringify({model, temperature:options.temperature ?? (options.voice ? 0.6 : 0.4), stream:Boolean(onDelta), messages:[{role:'system',content:system}, ...messages.map(message => ({
              role:message.role, content:typeof message.content === 'string' ? message.content : message.content.map(part => part.text).join('\n\n')
            }))]})
          }, 'Groq',Boolean(onDelta));
          const result = await readCompletion(response,onDelta,signal);
          if (response.status === 429) {
            cooldown.set('groq:' + model, cooldownEnd(response.headers.get('retry-after'),now()));
            quota = true;
          } else if ([401,402,403].includes(response.status)) {
            credentialError = true;
          } else if (response.ok && !result.error) {
            const text = result.choices?.[0]?.message?.content;
            if (typeof text === 'string' && text.trim()) return {text, model:'Groq · ' + (result.model || model), ...(webSearch && {webUnavailable:true}), ...(result.choices?.[0]?.finish_reason === 'length' && {truncated:true})};
          }
        } catch (error) {
          if (signal.aborted || error.streamStarted) throw error;
          networkError = true;
        }
      }
    }
    if (credentialError) throw failure(503,'Un proveedor ha rechazado la clave o la cuenta no dispone de acceso. Revisa la configuración.');
    if (networkError) throw failure(503,'Los modelos no han podido responder ahora mismo. Inténtalo de nuevo en unos segundos.');
    if (quota) throw failure(429,'Los modelos disponibles han alcanzado su límite de uso. Inténtalo más tarde.');
    throw openrouterError || failure(503,'No hay modelos disponibles en NVIDIA.');
  };
  return (messages, signal, webSearch = false, onDelta, options = {}) => withContinuation(route, messages, signal, webSearch, onDelta, options);
}
