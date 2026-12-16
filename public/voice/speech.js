// Fachada de voz: usa la voz natural del servidor si está configurada y, si falla o no existe, la del navegador.
import { SpeechQueue } from './tts.js';
import { NeuralSpeechQueue, WebAudioEngine } from './neural.js';

export class Speech {
  constructor({request, onSpeaking, onIdle, onError, synth, Utterance, engine = new WebAudioEngine()}) {
    this.request = request;
    this.callbacks = {onSpeaking, onIdle, onError};
    this.native = new SpeechQueue({onSpeaking, onIdle, onError, synth, Utterance});
    this.engine = engine;
    this.neural = null; this.config = null; this.turn = null; this.downUntil = 0;
    this.onNotice = null;
  }
  async init() {
    try {
      if (!this.engine.supported) return;
      const response = await this.request('/api/voice');
      const config = response.ok ? await response.json() : null;
      if (!config?.neural || !config.voices?.length) return;
      this.config = config;
      this.neural = new NeuralSpeechQueue({
        request:this.request, engine:this.engine, ...this.callbacks,
        onFallback:({texts, closed}) => {
          this.downUntil = Date.now() + 60_000;
          this.native.begin();
          for (const text of texts) this.native.push(text + ' ');
          if (closed) this.native.finish();
          this.turn = this.native;
          this.onNotice?.('La voz natural no está disponible ahora mismo; uso la voz del navegador.');
        }
      });
      this.neural.voice = config.voices[0].id;
    } catch {}
  }
  get supported() { return this.native.supported || Boolean(this.neural); }
  get active() { return Boolean(this.native.active || this.neural?.active); }
  get mode() { return this.neural && Date.now() > this.downUntil ? 'neural' : 'native'; }
  unlock() { if (this.neural) this.engine.unlock(); }
  begin() { this.turn = this.mode === 'neural' ? this.neural : this.native; this.turn.begin(); }
  push(text) { this.turn?.push(text); }
  finish() { this.turn?.finish(); }
  stopSpeaking() { this.native.stopSpeaking(); this.neural?.stopSpeaking(); }
  setSpeed(value) { this.native.speed = value; if (this.neural) this.neural.speed = value; }
  setVoice({native, neural}) { if (native !== undefined) this.native.voiceName = native; if (neural && this.neural) this.neural.voice = neural; }
  // Nivel de audio (0 a 1) para animar el indicador de voz.
  level() {
    if (this.turn === this.neural && this.neural) return this.engine.level();
    return this.native.active ? 0.35 + 0.25 * Math.sin(performance.now() / 140) : 0;
  }
}
