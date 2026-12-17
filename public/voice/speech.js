// Fachada de voz. Orden de preferencia: Modo Avanzado (si está activado) > voz natural del servidor > voz del navegador.
// Cada nivel pasa al siguiente automáticamente si falla.
import { SpeechQueue } from './tts.js';
import { NeuralSpeechQueue, WebAudioEngine } from './neural.js';

export class Speech {
  constructor({request, onSpeaking, onIdle, onError, synth, Utterance, engine = new WebAudioEngine()}) {
    this.request = request;
    this.callbacks = {onSpeaking, onIdle, onError};
    this.native = new SpeechQueue({onSpeaking, onIdle, onError, synth, Utterance});
    this.engine = engine;
    this.neural = null; this.advanced = null; this.config = null; this.turn = null;
    this.downUntil = 0; this.advancedDownUntil = 0; this.advancedEnabled = false;
    this.onNotice = null;
  }
  async init() {
    try {
      if (!this.engine.supported) return;
      const response = await this.request('/api/voice');
      const config = response.ok ? await response.json() : null;
      if (!config) return;
      this.config = config;
      if (config.neural && config.voices?.length) {
        this.neural = new NeuralSpeechQueue({
          request:this.request, engine:this.engine, ...this.callbacks,
          onFallback:payload => this.fallback(payload, 'La voz de Astra no está disponible ahora mismo; uso la voz del navegador, que puede sonar distinta.', 'neural')
        });
        this.neural.voice = config.voices[0].id;
      }
      if (config.advanced?.available) {
        // Modo Avanzado: el servidor pide a la IA de voz que lea tal cual el texto que ya ha redactado la IA de texto.
        this.advanced = new NeuralSpeechQueue({
          request:this.request, engine:this.engine, ...this.callbacks, extra:{advanced:true}, prefetch:1,
          onFallback:payload => this.fallback(payload, 'El Modo Avanzado no está disponible ahora mismo; uso la voz normal.', 'advanced')
        });
      }
    } catch {}
  }
  // El resto de la respuesta pasa al siguiente motor disponible.
  fallback({texts, closed}, notice, from) {
    if (from === 'advanced') this.advancedDownUntil = Date.now() + 60_000; else this.downUntil = Date.now() + 20_000; // la voz de Astra se reintenta pronto: es la misma en todos los navegadores
    const next = this.neuralUsable ? this.neural : this.native;
    next.begin();
    for (const text of texts) next.push(text + ' ');
    if (closed) next.finish();
    this.turn = next;
    this.onNotice?.(notice);
  }
  get neuralUsable() { return Boolean(this.neural) && Date.now() > this.downUntil; }
  get advancedUsable() { return this.advancedEnabled && Boolean(this.advanced) && Date.now() > this.advancedDownUntil; }
  get advancedAvailable() { return Boolean(this.advanced); }
  get supported() { return this.native.supported || Boolean(this.neural) || Boolean(this.advanced); }
  get active() { return Boolean(this.native.active || this.neural?.active || this.advanced?.active); }
  // Voz base (sin contar el Modo Avanzado): la que se elige en la lista de voces.
  get baseMode() { return this.neuralUsable ? 'neural' : 'native'; }
  get mode() { return this.advancedUsable ? 'advanced' : this.baseMode; }
  unlock() { if (this.neural || this.advanced) this.engine.unlock(); }
  begin() { this.turn = this.advancedUsable ? this.advanced : this.neuralUsable ? this.neural : this.native; this.turn.begin(); }
  push(text) { this.turn?.push(text); }
  finish() { this.turn?.finish(); }
  stopSpeaking() { this.native.stopSpeaking(); this.neural?.stopSpeaking(); this.advanced?.stopSpeaking(); }
  setSpeed(value) { this.native.speed = value; if (this.neural) this.neural.speed = value; if (this.advanced) this.advanced.speed = value; }
  setVoice({native, neural}) { if (native !== undefined) this.native.voiceName = native; if (neural && this.neural) this.neural.voice = neural; }
  // Nivel de audio (0 a 1) para animar el indicador de voz.
  level() {
    if (this.turn && this.turn !== this.native) return this.engine.level();
    return this.native.active ? 0.35 + 0.25 * Math.sin(performance.now() / 140) : 0;
  }
}
