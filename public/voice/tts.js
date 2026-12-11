export function spokenText(text) {
  return text.replace(/```[\s\S]*?```/g,' ').replace(/!?\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/https?:\/\/\S+/g,' ')
    .replace(/[#*_`>|~]/g,' ').replace(/\s+/g,' ').trim();
}

// Native speech synthesis owns the audio output; only one utterance is active.
export class SpeechQueue {
  constructor({onSpeaking,onIdle,onError,synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance}) {
    Object.assign(this,{onSpeaking,onIdle,onError,synth,Utterance});
    this.queue = []; this.buffer = ''; this.generation = 0; this.closed = false;
  }
  get supported() { return Boolean(this.synth && this.Utterance); }
  begin() { this.stopSpeaking(); this.closed = false; }
  push(text) {
    if (this.closed || !this.supported) return;
    this.buffer += text;
    let match;
    while ((match = /[.!?](?:\s|$)|\n/.exec(this.buffer))) {
      const end = match.index+match[0].length;
      // Wait for more text when a chunk ends at punctuation (abbreviations aside).
      if (end === this.buffer.length && !/\s/.test(match[0])) break;
      this.enqueue(this.buffer.slice(0,end)); this.buffer = this.buffer.slice(end);
    }
    while (this.buffer.length > 240) {
      const end = this.buffer.lastIndexOf(' ',240) > 40 ? this.buffer.lastIndexOf(' ',240) : 240;
      this.enqueue(this.buffer.slice(0,end)); this.buffer = this.buffer.slice(end);
    }
  }
  enqueue(text) {
    let clean = spokenText(text);
    while(clean.length > 220) {
      const space = clean.lastIndexOf(' ',220);
      const end = space > 40 ? space : 220;
      this.queue.push(clean.slice(0,end)); clean = clean.slice(end).trim();
    }
    if(clean)this.queue.push(clean);
    this.play();
  }
  finish() { this.enqueue(this.buffer); this.buffer = ''; this.closed = true; if (!this.active && !this.queue.length) this.onIdle(); }
  play() {
    if (this.active || !this.queue.length || !this.supported) return;
    this.active = true;
    const generation = this.generation;
    const utterance = new this.Utterance(this.queue.shift());
    utterance.lang = document.documentElement.lang || 'es-ES';
    utterance.voice = this.synth.getVoices().find(voice=>voice.lang.toLowerCase().startsWith(utterance.lang.split('-')[0])) || null;
    this.current = utterance;
    const complete = error => {
      if (generation !== this.generation) return;
      clearTimeout(this.watchdog); this.active = false; this.current = null;
      if (error) { this.stopSpeaking(); this.onError('No se pudo reproducir la voz. Puedes seguir leyendo la respuesta.'); this.onIdle(); return; }
      if (this.queue.length) this.play(); else if(this.closed) this.onIdle();
    };
    utterance.onend = ()=>complete(); utterance.onerror = ()=>complete(true);
    this.watchdog = setTimeout(()=>complete(true),45_000);
    this.onSpeaking();
    try { this.synth.speak(utterance); } catch { complete(true); }
  }
  stopSpeaking() {
    this.generation++; clearTimeout(this.watchdog);
    this.queue = []; this.buffer = ''; this.closed = true; this.active = false; this.current = null;
    this.synth?.cancel();
  }
}
