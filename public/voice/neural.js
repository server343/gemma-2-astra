// Voz neuronal: cada frase se sintetiza en el servidor (/api/speak), se descarga por adelantado mientras suena
// la anterior y se reproduce con Web Audio, sin cortes ni esperas entre frases.
import { sentenceEnd, spokenText, phraseEnd } from './tts.js';

export class WebAudioEngine {
  constructor(Context = globalThis.AudioContext || globalThis.webkitAudioContext) { this.Context = Context; this.ctx = null; this.source = null; }
  get supported() { return Boolean(this.Context); }
  // Debe llamarse dentro de un gesto del usuario (pulsar el micrófono) para que el navegador permita el audio.
  unlock() {
    if (!this.Context) return;
    if (!this.ctx) {
      this.ctx = new this.Context();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.ctx.destination);
      this.samples = new Float32Array(this.analyser.fftSize);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }
  decode(bytes) { return this.ctx.decodeAudioData(bytes); }
  play(buffer, onEnded) {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);
    source.onended = onEnded;
    this.source = source;
    source.start();
  }
  stop() {
    const source = this.source;
    this.source = null;
    if (!source) return;
    source.onended = null;
    try { source.stop(); } catch {}
    try { source.disconnect(); } catch {}
  }
  level() {
    if (!this.analyser || !this.source) return 0;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const value of this.samples) sum += value * value;
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 4);
  }
}

const hasWords = text => /[\p{L}\p{N}]/u.test(text);

export class NeuralSpeechQueue {
  constructor({request, engine, onSpeaking, onIdle, onError, onFallback, prefetch = 2, extra = {}}) {
    Object.assign(this, {request, engine, onSpeaking, onIdle, onError, onFallback, prefetch, extra});
    this.items = []; this.buffer = ''; this.generation = 0; this.closed = true; this.playing = false;
    this.voice = ''; this.speed = 1; this.abort = new AbortController(); this.firstFlush = true;
  }
  get supported() { return this.engine.supported; }
  get active() { return this.playing || this.items.length > 0; }
  begin() { this.stopSpeaking(); this.closed = false; this.firstFlush = true; }
  push(text) {
    if (this.closed) return;
    this.buffer += text;
    let end;
    while ((end = sentenceEnd(this.buffer))) { this.enqueue(this.buffer.slice(0, end)); this.buffer = this.buffer.slice(end); }
    // La primera frase sale en cuanto hay una cláusula completa, para empezar a hablar antes.
    if (this.firstFlush && !this.items.length && !this.playing && this.buffer.length > 90) {
      const clause = [...this.buffer.slice(0, 200).matchAll(/[,;:]\s/g)].at(-1);
      if (clause && clause.index > 45) { this.enqueue(this.buffer.slice(0, clause.index + 1)); this.buffer = this.buffer.slice(clause.index + 1); }
    }
    while (this.buffer.length > 320) { const end = phraseEnd(this.buffer, 320); this.enqueue(this.buffer.slice(0, end)); this.buffer = this.buffer.slice(end); }
  }
  enqueue(raw) {
    let clean = spokenText(raw);
    while (clean.length > 300) { const end = phraseEnd(clean, 300); this.add(clean.slice(0, end)); clean = clean.slice(end).trim(); }
    this.add(clean);
    this.pump();
  }
  add(text) {
    if (!hasWords(text)) return;
    this.firstFlush = false;
    this.items.push({text, gap:/[.!?…]["»”')\]]*$/.test(text) ? 150 : 50});
  }
  finish() {
    if (this.closed && !this.buffer) { if (!this.active) this.onIdle(); return; }
    this.enqueue(this.buffer); this.buffer = ''; this.closed = true;
    if (!this.active) this.onIdle();
  }
  fetchAudio(item) {
    const generation = this.generation, signal = this.abort.signal;
    item.audio = (async () => {
      const response = await this.request('/api/speak', {method:'POST', signal, headers:{'Content-Type':'application/json'}, body:JSON.stringify({...this.extra, text:item.text, voice:this.voice || undefined, speed:this.speed})});
      if (!response.ok) throw Object.assign(new Error('speak ' + response.status), {status:response.status});
      const bytes = await response.arrayBuffer();
      if (generation !== this.generation) throw new Error('cancelado');
      return this.engine.decode(bytes);
    })();
    item.audio.catch(() => {}); // el error se trata al reproducir esa frase
  }
  pump() {
    for (const item of this.items.slice(0, this.prefetch + (this.playing ? 0 : 1))) if (!item.audio) this.fetchAudio(item);
    if (!this.playing && this.items.length) void this.playNext();
  }
  async playNext() {
    const generation = this.generation;
    this.playing = true;
    const item = this.items[0];
    let buffer;
    try { buffer = await item.audio; }
    catch (error) {
      if (generation !== this.generation) return;
      this.fail();
      return;
    }
    if (generation !== this.generation) return;
    this.items.shift();
    this.pump(); // descarga las siguientes mientras suena esta
    this.onSpeaking();
    try {
      this.engine.play(buffer, () => {
        if (generation !== this.generation) return;
        setTimeout(() => {
          if (generation !== this.generation) return;
          this.playing = false;
          if (this.items.length) void this.playNext(); else if (this.closed) this.onIdle();
        }, item.gap);
      });
    } catch { this.fail(); }
  }
  // Si el servidor no puede sintetizar, el resto de la respuesta se lee con la voz del navegador.
  fail() {
    const texts = this.items.map(item => item.text), closed = this.closed;
    this.stopSpeaking();
    if (this.onFallback) this.onFallback({texts, closed});
    else { this.onError('No se pudo reproducir la voz. Puedes seguir leyendo la respuesta.'); this.onIdle(); }
  }
  stopSpeaking() {
    this.generation++;
    this.abort.abort(); this.abort = new AbortController();
    this.engine.stop();
    this.items = []; this.buffer = ''; this.closed = true; this.playing = false;
  }
}
