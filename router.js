import { readCompletion } from './completion-stream.js';

const astraIdentity = 'Eres Gemma 2.1 Astra, una versión mejorada de Gemma 2.0 Astra, que a su vez mejoró Gemma 1.0 Astra. Te creó el grupo de código abierto Gemma AI. Tus desarrolladores son Pol Valero García e Iván Armengol Roca. Explica estos datos cuando sean relevantes para la pregunta.';

// Instrucciones comunes a todos los proveedores. La API no cambia: solo mejora lo que reciben los mismos modelos.
const reasoningGuide = [
  'Razonamiento: antes de responder, identifica qué se pide exactamente, qué datos hay y qué falta. En problemas de varios pasos (cálculo, lógica, código, planificación, análisis de datos) descompón el problema, razona paso a paso, comprueba cada operación y verifica el resultado final con otro método, un caso de prueba o una estimación de orden de magnitud antes de escribirlo.',
  'Si la pregunta es ambigua en un detalle menor, elige la interpretación más razonable y decláralo en una frase; si la ambigüedad cambia el resultado de forma importante, pregunta. Distingue hechos, inferencias y suposiciones. No inventes datos, citas ni cifras. Muestra solo el razonamiento necesario para que el usuario pueda comprobar la respuesta y termina con la conclusión clara.'
].join('\n');
const attachmentGuide = 'Adjuntos: pueden ser PDF, documentos Word, presentaciones PowerPoint, hojas de cálculo Excel e imágenes. Word, PowerPoint y Excel llegan como texto extraído (los títulos con #, las listas con -, las tablas en Markdown o CSV y las diapositivas numeradas). Léelos completos antes de responder, cita el archivo, la sección, la diapositiva o la hoja de donde sale cada dato y no mezcles documentos distintos. En imágenes, describe lo relevante, transcribe el texto visible y, en gráficos y tablas, lee ejes, unidades y valores. Si el texto extraído parece incompleto, desordenado o escaneado, indícalo en lugar de suponer.';
const fileGuide = [
  'Creación de archivos: si el usuario te pide un PDF, un documento Word o una presentación PowerPoint (o un informe, carta, contrato, CV, guion o similar en esos formatos), escribe el contenido completo y final dentro de un único bloque con esta forma exacta, y la aplicación lo convertirá en un archivo descargable:',
  '```astra-file format=pdf name=nombre-corto-del-archivo',
  '# Título del documento',
  '(contenido en Markdown)',
  '```',
  'Usa format=pdf, format=docx o format=pptx. Dentro del bloque solo se admite este Markdown: # título del documento (una vez), ## secciones, ### subsecciones, párrafos, **negrita**, *cursiva*, `código`, listas con - o 1., tablas con | y --- como separador, --- como línea y bloques de código con ~~~ (nunca con tres tildes inversas). En format=pptx, # es la portada (con una frase de subtítulo debajo), cada ## es una diapositiva y cada diapositiva debe tener pocas frases breves o viñetas, no párrafos largos. No añadas imágenes ni HTML.',
  'Fuera del bloque escribe solo una o dos frases (qué contiene el archivo y cualquier aviso importante), sin repetir el contenido. Genera el bloque solo cuando se pida un archivo; no lo uses para respuestas normales. Si falta información esencial, pregúntala antes. Cuando el usuario pida cambios en un archivo anterior, devuelve el documento completo actualizado en un bloque nuevo.'
].join('\n');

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

async function providerRequest(request, url, options, provider, streaming = false) {
  const timeout = AbortSignal.timeout(streaming ? 45_000 : 20_000);
  try {
    return await request(url, { ...options, signal: AbortSignal.any([options.signal, timeout]) });
  } catch (error) {
    if (options.signal.aborted) throw error;
    console.warn(`[Astra] ${provider}: conexión fallida (${timeout.aborted ? 'TIMEOUT' : networkCode(error)}).`);
    throw error;
  }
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
  return async function complete(messages, signal, webSearch = false, onDelta) {
    const parts = messages.flatMap(m => Array.isArray(m.content) ? m.content : []);
    const vision = parts.some(p => p.type === 'image_url');
    const body = {
      ...(webSearch && { tools: [{ type: 'openrouter:web_search' }] }),
      temperature: 0.4,
      messages: [{ role: 'system', content: [
        astraIdentity,
        'Responde en el idioma y con el formato solicitados.',
        reasoningGuide,
        attachmentGuide,
        'Empieza por la respuesta concreta. Ajusta la extensión a la pregunta. En informes largos, abre con un breve resumen de hallazgos y organiza los detalles bajo títulos descriptivos.',
        'Usa Markdown legible: párrafos breves, listas numeradas para secuencias y tablas para comparar datos homogéneos. En cada tabla incluye encabezados, unidades y una fila por elemento. Mantén criterios y precisión numérica consistentes.',
        'Comprueba que las conclusiones concuerdan con los datos. Señala la información ausente sin inventar cifras. Evita repetir el resumen, los saludos de relleno y los encabezados vacíos.',
        fileGuide,
        webSearch
          ? 'Busca en internet cuando el usuario lo solicite o cuando necesites información actualizada o verificar un dato. Para consultas que puedas responder sin buscar, responde directamente. Cuando uses la búsqueda, cita con enlaces Markdown las fuentes junto a las afirmaciones que respaldan. Si no encuentras respaldo suficiente, indícalo.'
          : 'La búsqueda web está desactivada para este turno. No afirmes haber consultado internet en tiempo real.'
      ].join('\n') }, ...messages],
      ...(parts.some(p => p.type === 'file') && { plugins: [{ id: 'file-parser', pdf: { engine: 'pdf-text' } }] })
    };
    let quota = false;
    for (const route of routes) {
      signal.throwIfAborted();
      if (accountReset > now() && route.id !== 'openrouter/free') { quota = true; continue; }
      if (vision && !route.vision) continue;
      if (cooldown.get(route.id) > now()) { quota = true; continue; }
      const response = await providerRequest(request, 'https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal,
        headers: { Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'Content-Type': 'application/json', 'X-Title': 'Gemma 2.1-Astra' },
        body: JSON.stringify({ model: route.id, ...body, stream:Boolean(onDelta) })
      }, 'OpenRouter',Boolean(onDelta));
      const result = await readCompletion(response,onDelta,signal);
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
      const answer = { text, model: typeof result.model === 'string' && result.model.trim() ? result.model : route.id };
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

export function createRouter(request = fetch, now = Date.now) {
  const openrouter = createOpenRouter(request, now);
  const cooldown = new Map();
  return async (messages, signal, webSearch = false, onDelta) => {
    let openrouterError;
    if (process.env.OPENROUTER_API_KEY) {
      try { return await openrouter(messages, signal, webSearch, onDelta); }
      catch (error) {
        if (signal.aborted || error.streamStarted) throw error;
        openrouterError = error;
      }
    }
    const parts = messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
    if ((!process.env.NVIDIA_API_KEY && !process.env.GROQ_API_KEY) || parts.some(part => part.type === 'image_url' || part.type === 'file')) {
      throw openrouterError || failure(503, 'No hay un proveedor configurado compatible con estos archivos.');
    }
    const system = [astraIdentity, 'Responde en el idioma del usuario con claridad y usa los archivos de texto adjuntos como fuente (incluido el texto extraído de Word, PowerPoint y Excel).', reasoningGuide, fileGuide, 'No tienes acceso a búsqueda web en este turno. Si la información actual es necesaria, explica que no puedes verificarla.'].join('\n');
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
          body:JSON.stringify({model, temperature:0.4, stream:Boolean(onDelta), messages:[{role:'system',content:system}, ...messages.map(message => ({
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
        if (signal.aborted || error.streamStarted) throw error;
        networkError = true;
        break;
      }
      const code = Number(result.error?.code) || response.status;
      if (code === 429) { cooldown.set(model,cooldownEnd(response.headers.get('retry-after'),now())); quota = true; continue; }
      if ([401,402,403].includes(code)) { credentialError = true; break; }
      if (!response.ok || result.error) continue;
      const text = result.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim()) return {text, model:'NVIDIA · ' + (result.model || model), ...(webSearch && {webUnavailable:true})};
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
            body:JSON.stringify({model, temperature:0.4, stream:Boolean(onDelta), messages:[{role:'system',content:system}, ...messages.map(message => ({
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
            if (typeof text === 'string' && text.trim()) return {text, model:'Groq · ' + (result.model || model), ...(webSearch && {webUnavailable:true})};
          }
        } catch (error) {
          if (signal.aborted || error.streamStarted) throw error;
          networkError = true;
        }
      }
    }
    if (credentialError) throw failure(503,'Un proveedor ha rechazado la clave o la cuenta no dispone de acceso. Revisa la configuración.');
    if (networkError) throw failure(503,'No se ha podido conectar con uno o varios proveedores. Comprueba la conexión e inténtalo de nuevo.');
    if (quota) throw failure(429,'Los modelos disponibles han alcanzado su límite de uso. Inténtalo más tarde.');
    throw openrouterError || failure(503,'No hay modelos disponibles en NVIDIA.');
  };
}
