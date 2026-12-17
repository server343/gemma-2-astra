export async function receiveChat(response, onDelta, signal, onStatus = ()=>{}) {
  if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const result = await response.json().catch(()=>({}));
    if (!response.ok || typeof result.text !== 'string') throw new Error(result.error || 'No se pudo obtener una respuesta.');
    onDelta(result.text); return result;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', result, length = 0;
  const process = line => {
    if(!line.trim())return;
    const event=JSON.parse(line);
    if(event.type==='error')throw new Error(event.error);
    if(event.type==='status' && typeof event.state==='string')onStatus(event.state);
    if(event.type==='delta' && typeof event.text==='string')onDelta(event.text);
    if(event.type==='done')result=event;
  };
  try {
    while(true) {
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      buffer+=done?decoder.decode():decoder.decode(value,{stream:true});
      length+=value?.byteLength || 0;
      if(length>8_000_000)throw new Error('Respuesta demasiado larga.');
      let end;while((end=buffer.indexOf('\n'))!==-1){process(buffer.slice(0,end));buffer=buffer.slice(end+1);}
      if(done)break;
    }
    if(buffer.trim())process(buffer);
    if(!result || typeof result.text!=='string')throw new Error('La respuesta se interrumpió antes de terminar.');
    return result;
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
