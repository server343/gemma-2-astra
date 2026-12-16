// OpenAI-compatible SSE parser shared by every configured LLM provider.
export async function readCompletion(response, onDelta, signal) {
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
    const result = await response.json().catch(() => ({}));
    const text = result.choices?.[0]?.message?.content;
    if (result.usage?.server_tool_use_details?.web_search_requests > 0 || result.choices?.[0]?.message?.annotations?.some(item=>item.type==='url_citation')) onDelta?.status?.('searching');
    if (response.ok && !result.error && typeof text === 'string') onDelta?.(text);
    return result;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', text = '', model, usage, finished = false;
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
    if (choice?.finish_reason) finished = true;
    if (delta?.annotations) annotations.push(...delta.annotations);
    if (typeof delta?.content === 'string' && delta.content) {
      text += delta.content;
      onDelta?.(delta.content);
    }
  };
  try {
    while (true) {
      signal?.throwIfAborted();
      const {done,value} = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value,{stream:true});
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) { event(buffer.slice(0,end).replace(/\r$/, '')); buffer = buffer.slice(end+1); }
      if (buffer.length > 1_000_000) throw new Error('Fragmento de respuesta demasiado grande.');
      if (done) break;
    }
    if (buffer.trim()) event(buffer);
    if (!finished || !text.trim()) throw new Error('El proveedor cerró la respuesta antes de terminar.');
    return {model,usage,choices:[{message:{content:text,annotations}}]};
  } catch (error) {
    if (text) error.streamStarted = true;
    throw error;
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}

export function chatStream(complete, messages, signal, timeout = 50_000, options = {}) {
  const controller = new AbortController();
  const combined = AbortSignal.any([signal,controller.signal,AbortSignal.timeout(timeout)]);
  const encoder = new TextEncoder();
  let closed = false;
  return new ReadableStream({
    start(output) {
      const send = value => { if (!closed) output.enqueue(encoder.encode(JSON.stringify(value)+'\n')); };
      const finish = () => { if (!closed) { closed = true; output.close(); } };
      combined.addEventListener('abort',()=>{ send({type:'error',error:'Respuesta detenida o tiempo de espera agotado.'}); finish(); },{once:true});
      const onDelta = delta=>send({type:'delta',text:delta});
      onDelta.status = state=>send({type:'status',state});
      Promise.resolve().then(()=>complete(messages,combined,true,onDelta,options))
        .then(result=>{ send({type:'done',...result}); })
        .catch(error=>{ send({type:'error',error:error.status ? error.message : 'La respuesta se interrumpió. Vuelve a intentarlo.'}); })
        .finally(finish);
    },
    cancel() { closed = true; controller.abort(); }
  });
}
