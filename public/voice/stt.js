// Adapter contract: start(), finish(), cancel(); callbacks onState/onText/onError.
// Replace this class with a WebSocket or browser recognition adapter independently.
export class TurnSTT {
  constructor({request,onState,onText,onError}) { Object.assign(this,{request,onState,onText,onError}); this.generation = 0; }
  async start() {
    this.cancel();
    const generation = this.generation;
    try {
      if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('El micrófono necesita HTTPS o localhost.');
      if (!globalThis.MediaRecorder || !(globalThis.AudioContext || globalThis.webkitAudioContext)) throw new Error('Este navegador no permite grabar audio. Prueba Chrome, Edge o Safari actualizado.');
      this.onState('permission');
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1,sampleRate:{ideal:48000}}});
      if (generation !== this.generation) { stream.getTracks().forEach(track=>track.stop()); return; }
      this.stream = stream;
      await stream.getAudioTracks()[0]?.applyConstraints({echoCancellation:true,noiseSuppression:true,autoGainControl:true}).catch(()=>{});
      if (generation !== this.generation) return;
      this.context = new (globalThis.AudioContext || globalThis.webkitAudioContext)();
      await this.context.resume();
      if (generation !== this.generation) return;
      this.source = this.context.createMediaStreamSource(stream);
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.source.connect(this.analyser);
      // Para la grabación se limpia la señal (filtro de graves y compresión suave) y se mantiene la original para detectar la voz.
      let recordStream = stream;
      try {
        const highpass = this.context.createBiquadFilter(); highpass.type = 'highpass'; highpass.frequency.value = 90;
        const compressor = this.context.createDynamicsCompressor();
        Object.assign(compressor.threshold, {value:-28}); Object.assign(compressor.knee, {value:24}); Object.assign(compressor.ratio, {value:3}); Object.assign(compressor.attack, {value:0.005}); Object.assign(compressor.release, {value:0.2});
        const destination = this.context.createMediaStreamDestination();
        this.source.connect(highpass); highpass.connect(compressor); compressor.connect(destination);
        recordStream = destination.stream;
      } catch { recordStream = stream; }
      const mimeType = ['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(type=>MediaRecorder.isTypeSupported(type));
      this.recorder = new MediaRecorder(recordStream,mimeType?{mimeType,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000});
      this.chunks = []; this.size = 0; this.heard = false;
      this.recorder.ondataavailable = ({data})=>{ if (generation !== this.generation) return; this.chunks.push(data); this.size += data.size; if (this.size > 2_900_000) this.finish(); };
      this.recorder.onerror = ()=>this.fail(new Error('Se interrumpió la grabación.'));
      this.recorder.onstop = ()=>{ void this.transcribe(generation); };
      this.recorder.start(250);
      this.onState('listening');
      const samples = new Float32Array(this.analyser.fftSize);
      const started = performance.now(); let lastVoice = started, voiced = 0, quietest = 1, threshold = 0.018;
      this.level = 0;
      this.timer = setInterval(()=>{
        this.analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum,n)=>sum+n*n,0)/samples.length);
        const now = performance.now();
        this.level = Math.min(1, rms * 5);
        // El ruido de fondo se mide en el primer medio segundo (el valor más bajo) y fija el umbral de voz.
        if (now-started < 500) { quietest = Math.min(quietest, rms); threshold = Math.min(0.05, Math.max(0.018, quietest * 3.2)); }
        if (rms > threshold) { lastVoice = now; voiced += 50; if (voiced >= 150) this.heard = true; }
        // Turnos cortos esperan un poco más (la gente duda al empezar); los largos se cierran antes.
        const silence = voiced < 1200 ? 1150 : 900;
        if ((this.heard && now-lastVoice > silence) || now-started > 30_000) this.finish();
        else if (!this.heard && now-started > 9000) this.fail(new Error('No he detectado voz. Acerca el micrófono y vuelve a intentarlo.'));
      },50);
    } catch (error) {
      if (generation !== this.generation) return;
      const messages = {NotAllowedError:'Permiso de micrófono denegado. Actívalo en los permisos del navegador.',NotFoundError:'No se ha encontrado un micrófono.',NotReadableError:'El micrófono está ocupado o no se puede abrir.'};
      this.fail(new Error(messages[error.name] || error.message));
    }
  }
  release() {
    clearInterval(this.timer);
    this.source?.disconnect();
    void this.context?.close().catch(()=>{});
    this.stream?.getTracks().forEach(track=>track.stop());
    this.source = this.context = this.stream = null;
    this.level = 0;
  }
  finish() {
    if (this.recorder?.state !== 'recording') return;
    this.recorder.stop();
    this.release();
    this.onState('transcribing');
  }
  async transcribe(generation) {
    if (generation !== this.generation) return;
    try {
      if (!this.heard) throw new Error('No he detectado voz. Vuelve a intentarlo.');
      const blob = new Blob(this.chunks,{type:this.recorder.mimeType}); this.chunks = [];
      if (blob.size > 2_900_000) throw new Error('Audio demasiado largo. Graba un turno más corto.');
      const audio = await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(new Error('No se pudo leer el audio.'));reader.readAsDataURL(blob);});
      if (generation !== this.generation) return;
      this.abort = new AbortController();
      const response = await this.request('/api/transcribe',{method:'POST',signal:this.abort.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({audio,mime:blob.type.split(';')[0]})});
      const data = await response.json().catch(()=>({}));
      if (generation !== this.generation) return;
      if (!response.ok || !data.text?.trim()) throw new Error(data.error || 'No he entendido el audio. Vuelve a intentarlo.');
      this.onText(data.text.trim());
    } catch (error) { if (generation === this.generation) this.fail(error); }
  }
  fail(error) { this.cancel(); this.onError(error.message); }
  cancel() {
    this.generation++;
    this.abort?.abort();
    if (this.recorder?.state === 'recording') { this.recorder.onstop = null; this.recorder.stop(); }
    this.release(); this.chunks = [];
  }
}
