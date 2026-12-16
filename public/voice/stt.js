// Adapter contract: start(), finish(), cancel(); callbacks onState/onText/onError (+ onInterim opcional).
// Se puede sustituir esta clase por un adaptador WebSocket o de reconocimiento del navegador sin tocar el chat ni la voz.
import { SpeechDetector, silenceTarget, hardSilenceLimit, shouldSpeculate, cleanTranscript } from './endpoint.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class TurnSTT {
  constructor({request,onState,onText,onError,onInterim,getContext,getLanguage}) {
    Object.assign(this,{request,onState,onText,onError,onInterim,getContext,getLanguage});
    this.generation = 0;
    this.resetSpec();
  }
  resetSpec() { this.spec = {text:'', at:-1, inFlight:false, count:0, handledAt:-1, promise:null}; this.voiceSeq = 0; }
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
      this.analyser.smoothingTimeConstant = 0.2;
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
      this.chunks = []; this.size = 0; this.heard = false; this.resetSpec();
      this.recorder.ondataavailable = ({data})=>{ if (generation !== this.generation) return; this.chunks.push(data); this.size += data.size; if (this.size > 2_900_000) this.finish(); };
      this.recorder.onerror = ()=>this.fail(new Error('Se interrumpió la grabación.'));
      this.recorder.onstop = ()=>{ void this.transcribe(generation); };
      this.recorder.start(250);
      this.onState('listening');
      this.detector = new SpeechDetector();
      const samples = new Float32Array(this.analyser.fftSize);
      const spectrum = new Float32Array(this.analyser.frequencyBinCount);
      const binHz = this.context.sampleRate / this.analyser.fftSize;
      const lowBin = Math.round(250 / binHz), highBin = Math.round(3800 / binHz), topBin = Math.min(spectrum.length - 1, Math.round(8000 / binHz));
      const started = performance.now();
      this.level = 0;
      this.timer = setInterval(()=>{
        this.analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum,n)=>sum+n*n,0)/samples.length);
        this.analyser.getFloatFrequencyData(spectrum);
        let total = 0, speech = 0;
        for (let bin = 2; bin <= topBin; bin++) { const power = 10 ** (spectrum[bin] / 10); total += power; if (bin >= lowBin && bin <= highBin) speech += power; }
        const now = performance.now();
        const state = this.detector.update(rms, total > 0 ? speech / total : 0, now);
        this.level = Math.min(1, rms * 5);
        if (state.voiced) this.voiceSeq++;
        this.heard = state.heard;
        // Transcripción anticipada durante una pausa: si el usuario sigue hablando se descarta; si no, ya está lista.
        if (state.heard && shouldSpeculate({silenceMs:state.silenceMs, speechMs:state.speechMs, inFlight:this.spec.inFlight, count:this.spec.count, handledAt:this.spec.handledAt, lastVoiceAt:this.voiceSeq})) void this.speculate(generation, this.voiceSeq);
        // La espera depende de si lo dicho parece una frase completa (punto o interrogación) o inacabada (coma, «y», «porque»...).
        const transcript = this.spec.at === this.voiceSeq ? this.spec.text : '';
        if ((state.heard && (state.silenceMs >= silenceTarget({transcript, speechMs:state.speechMs}) || state.silenceMs >= hardSilenceLimit)) || now-started > 30_000) this.finish();
        else if (!state.heard && now-started > 9000) this.fail(new Error('No he detectado voz. Acerca el micrófono y vuelve a intentarlo.'));
      },40);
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
    this.finalSeq = this.voiceSeq;
    this.recorder.stop();
    this.release();
    this.onState('transcribing');
  }
  async blobToBase64(blob) {
    return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(new Error('No se pudo leer el audio.'));reader.readAsDataURL(blob);});
  }
  // Envía audio al servidor y devuelve el texto. speculative: petición anticipada (no muestra errores).
  async send(blob, generation, speculative = false) {
    const audio = await this.blobToBase64(blob);
    if (generation !== this.generation) return '';
    const controller = new AbortController();
    if (!speculative) this.abort = controller;
    const body = {audio, mime:blob.type.split(';')[0], speculative, language:this.getLanguage?.() || undefined, context:this.getContext?.() || undefined};
    const response = await this.request('/api/transcribe',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data = await response.json().catch(()=>({}));
    if (generation !== this.generation) return '';
    if (!response.ok) throw Object.assign(new Error(data.error || 'No he entendido el audio. Vuelve a intentarlo.'), {status:response.status});
    return cleanTranscript(data.text);
  }
  async speculate(generation, seq) {
    const spec = this.spec;
    spec.inFlight = true; spec.count++; spec.handledAt = seq;
    spec.promise = (async () => {
      try {
        this.recorder?.requestData?.();
        await sleep(90);
        if (generation !== this.generation) return;
        const blob = new Blob(this.chunks.slice(), {type:this.recorder?.mimeType || 'audio/webm'});
        if (blob.size < 2000 || blob.size > 2_900_000) return;
        const text = await this.send(blob, generation, true);
        if (generation !== this.generation || this.spec !== spec) return;
        spec.text = text; spec.at = seq;
        if (text) this.onInterim?.(text);
      } catch (error) { if (error.status === 429 || error.status === 503) spec.count = 99; /* sin cuota: se usa solo la transcripción final */ }
      finally { spec.inFlight = false; }
    })();
    return spec.promise;
  }
  async transcribe(generation) {
    if (generation !== this.generation) return;
    try {
      if (!this.heard) throw new Error('No he detectado voz. Vuelve a intentarlo.');
      const spec = this.spec;
      // Si ya se transcribió este mismo audio durante la pausa (o está a punto de terminar), se usa sin repetir la petición.
      if (spec.inFlight && spec.promise) await Promise.race([spec.promise, sleep(1500)]);
      if (generation !== this.generation) return;
      if (spec.text && spec.at === this.finalSeq) { this.chunks = []; this.onText(spec.text); return; }
      const blob = new Blob(this.chunks,{type:this.recorder.mimeType}); this.chunks = [];
      if (blob.size > 2_900_000) throw new Error('Audio demasiado largo. Graba un turno más corto.');
      const text = await this.send(blob, generation);
      if (generation !== this.generation) return;
      if (!text.trim()) throw new Error('No he entendido el audio. Vuelve a intentarlo.');
      this.onText(text.trim());
    } catch (error) { if (generation === this.generation) this.fail(error); }
  }
  fail(error) { this.cancel(); this.onError(error.message); }
  cancel() {
    this.generation++;
    this.abort?.abort();
    if (this.recorder?.state === 'recording') { this.recorder.onstop = null; this.recorder.stop(); }
    this.release(); this.chunks = []; this.resetSpec();
  }
}
