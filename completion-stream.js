// OpenAI-compatible SSE parser shared by every configured LLM provider.
// idleMs: tiempo máximo SIN recibir nada del proveedor (no hay límite para pensar ni para escribir, solo para un corte de conexión).
export async function readCompletion(response, onDelta, signal, idleMs = 120_000) {
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
    const result = await response.json().catch(() => ({}));
    const text = result.choices?.[0]?.message?.content;
    if (result.usage?.server_tool_use_details?.web_search_requests > 0 || result.choices?.[0]?.message?.annotations?.some(item=>item.type==='url_citation')) onDelta?.status?.('searching');
    if (response.ok && !result.error && typeof text === 'string') onDelta?.(text);
    return result;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', text = '', model, usage, finished = false, finishReason;
  const annotations = [];
  const event = line => {
    if (!line.startsWith('data:')) return;
    const raw = line.slice(5).trim();
    if (raw === '[DONE]') { finished = true; return; }
    if (!raw) return;
    const chunk = JSON.parse(raw);
    if (chunk.error) throw new Error('El proveedor interrumpió la respuesta.');
    model = chunk.model || model;
    usage = chunk.usage || usage;
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;
    const searchCalls = delta?.tool_calls?.filter(call=>/web_search/.test(call.function?.name || call.type || ''));
    if (searchCalls?.length || delta?.annotations?.some(item=>item.type==='url_citation') || chunk.usage?.server_tool_use_details?.web_search_requests > 0) onDelta?.status?.('searching');
    if (choice?.finish_reason === 'error') throw new Error('El proveedor interrumpió la respuesta.');
    if (choice?.finish_reason) { finished = true; finishReason = choice.finish_reason; }
    if (delta?.annotations) annotations.push(...delta.annotations);
    if (typeof delta?.content === 'string' && delta.content) {
      text += delta.content;
      onDelta?.(delta.content);
    }
  };
  try {
    while (true) {
      signal?.throwIfAborted();
      const {done,value} = await nextChunk(reader, idleMs);
      buffer += done ? decoder.decode() : decoder.decode(value,{stream:true});
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) { event(buffer.slice(0,end).replace(/\r$/, '')); buffer = buffer.slice(end+1); }
      if (buffer.length > 1_000_000) throw new Error('Fragmento de respuesta demasiado grande.');
      if (done) break;
    }
    if (buffer.trim()) event(buffer);
    if (!finished || !text.trim()) throw new Error('El proveedor cerró la respuesta antes de terminar.');
    return {model,usage,choices:[{finish_reason:finishReason,message:{content:text,annotations}}]};
  } catch (error) {
    if (text) { error.streamStarted = true; error.partial = text; }
    throw error;
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}

function nextChunk(reader, idleMs) {
  let timer;
  const stalled = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('El proveedor dejó de responder.')), idleMs); });
  return Promise.race([reader.read(), stalled]).finally(() => clearTimeout(timer));
}

export function chatStream(complete, messages, signal, timeout = 50_000, options = {}) {
  const controller = new AbortController();
  const combined = AbortSignal.any([signal,controller.signal,AbortSignal.timeout(timeout)]);
  const encoder = new TextEncoder();
  let closed = false, beat;
  return new ReadableStream({
    start(output) {
      const send = value => { if (!closed) output.enqueue(encoder.encode(JSON.stringify(value)+'\n')); };
      const finish = () => { clearInterval(beat); if (!closed) { closed = true; output.close(); } };
      combined.addEventListener('abort',()=>{ send({type:'error',error:'Respuesta detenida o tiempo de espera agotado.'}); finish(); },{once:true});
      // Latido: durante el borrador y la revisión no sale texto; así ningún proxy cierra la conexión por inactividad.
      beat = setInterval(()=>send({type:'ping'}),10_000);
      const onDelta = delta=>send({type:'delta',text:delta});
      onDelta.status = state=>send({type:'status',state});
      Promise.resolve().then(()=>complete(messages,combined,true,onDelta,options))
        .then(result=>{ send({type:'done',...result}); })
        .catch(error=>{ send({type:'error',error:error.status ? error.message : 'La respuesta se interrumpió. Vuelve a intentarlo.'}); })
        .finally(finish);
    },
    cancel() { closed = true; clearInterval(beat); controller.abort(); }
  });
}
