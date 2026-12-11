export function spokenText(text) {
  return text.replace(/```[\s\S]*?```/g,' ').replace(/!?\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/https?:\/\/\S+/g,' ')
    .replace(/\b([ad])\s*\.\s*c\b\.?/gi, (_, era) => era.toLowerCase() === 'a' ? 'antes de Cristo' : 'después de Cristo')
    .replace(/^\s*[-–—]{3,}\s*$/gm, '')
    .replace(/(\d)[–-](?=\d)/g, '$1 a ')
    .replace(/(^|[\s(=])[-−](?=\d)/g, '$1menos ')
    .replace(/(\d)\s+[-−]\s+(?=\d)/g, '$1 menos ')
    .replace(/^\s*[-–—]+\s*/gm, '').replace(/\s*[—–]\s*|\s+-\s+/g, ', ').replace(/[-‐‑]/g, ' ')
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/gm,'').replace(/([.!?:;])\s*\n+/g,'$1 ').replace(/\n+/g,'. ')
    .replace(/[#*_`>|~]/g,' ').replace(/\s+/g,' ').trim();
}

export function selectVoice(voices, language = 'es-ES') {
  const locale = language.toLowerCase();
  const compatible = voices.filter(voice=>voice.lang.toLowerCase().split('-')[0]===locale.split('-')[0]);
  const score = voice =>
    (/natural|neural|premium|enhanced/i.test(voice.name)?300:0) +
    (voice.lang.toLowerCase()===locale?100:0) +
    (/google|online/i.test(voice.name)?60:0) + (voice.default?10:0);
  return compatible.sort((a,b)=>score(b)-score(a))[0] || null;
}

export function sentenceEnd(text) {
  for (const match of text.matchAll(/[.!?]+["»”')\]]*(?=\s)|\n+/g)) {
    const prefix = text.slice(0,match.index+1);
    // The C of an era abbreviation may arrive in the next provider chunk.
    if (match[0] === '.' && /\b[ad]\s*\.$/i.test(prefix)) continue;
    if (match[0] === '.' && (/\b(?:sr|sra|srta|dr|dra|etc|aprox|pág|núm|ud|uds)\.$/i.test(prefix) || /\b[A-ZÁÉÍÓÚ]\.$/.test(prefix) || /^\s*\d+\.$/.test(prefix))) continue;
    return match.index+match[0].length;
  }
  return 0;
}

function phraseEnd(text, maximum = 360) {
  const slice = text.slice(0,maximum);
  const punctuation = [...slice.matchAll(/[,;:]\s/g)].at(-1);
  if(punctuation?.index > 80)return punctuation.index+1;
  const space = slice.lastIndexOf(' ');
  const end = space > 40 ? space : maximum;
  const era = /\b[ad]\s*\.?\s*$/i.exec(text.slice(0,end));
  return era && era.index > 40 ? era.index : end;
}

// Native speech synthesis owns the audio output; only one utterance is active.
export class SpeechQueue {
  constructor({onSpeaking,onIdle,onError,synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance}) {
    Object.assign(this,{onSpeaking,onIdle,onError,synth,Utterance});
    this.queue = []; this.buffer = ''; this.generation = 0; this.closed = false;
    this.synth?.getVoices(); // Start loading device voices before the LLM responds.
  }
  get supported() { return Boolean(this.synth && this.Utterance); }
  begin() { this.stopSpeaking(); this.closed = false; this.selectedVoice = undefined; this.voicesReady = false; }
  push(text) {
    if (this.closed || !this.supported) return;
    this.buffer += text;
    let end;
    while ((end = sentenceEnd(this.buffer))) {
      this.enqueue(this.buffer.slice(0,end)); this.buffer = this.buffer.slice(end);
    }
    while (this.buffer.length > 360) {
      const end = phraseEnd(this.buffer);
      this.enqueue(this.buffer.slice(0,end)); this.buffer = this.buffer.slice(end);
    }
  }
  enqueue(text) {
    let clean = spokenText(text);
    while(clean.length > 360) {
      const end = phraseEnd(clean);
      this.queue.push(clean.slice(0,end)); clean = clean.slice(end).trim();
    }
    if(clean)this.queue.push(clean);
    this.play();
  }
  finish() { this.enqueue(this.buffer); this.buffer = ''; this.closed = true; if (!this.active && !this.queue.length) this.onIdle(); }
  play() {
    if (this.active || this.waitingVoices || !this.queue.length || !this.supported) return;
    const language = document.documentElement.lang === 'es' ? 'es-ES' : document.documentElement.lang || 'es-ES';
    if (!this.voicesReady) {
      this.selectedVoice = selectVoice(this.synth.getVoices(),language);
      if (!this.selectedVoice && this.synth.addEventListener) {
        this.waitingVoices = true;
        const generation = this.generation;
        const ready = () => {
          this.cancelVoiceWait?.();
          if (generation !== this.generation) return;
          this.voicesReady = true; this.play();
        };
        const changed = ()=>{ if(selectVoice(this.synth.getVoices(),language))ready(); };
        const timer = setTimeout(ready,650);
        this.cancelVoiceWait = ()=>{ clearTimeout(timer); this.synth.removeEventListener('voiceschanged',changed); this.waitingVoices = false; this.cancelVoiceWait = null; };
        this.synth.addEventListener('voiceschanged',changed);
        return;
      }
      this.voicesReady = true;
    }
    if (this.selectedVoice === undefined || !this.selectedVoice) this.selectedVoice = selectVoice(this.synth.getVoices(),language);
    this.active = true;
    const generation = this.generation;
    const utterance = new this.Utterance(this.queue.shift());
    utterance.voice = this.selectedVoice;
    utterance.lang = utterance.voice?.lang || language;
    utterance.rate = 0.98;
    utterance.pitch = 1;
    utterance.volume = 1;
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
    this.cancelVoiceWait?.();
    this.generation++; clearTimeout(this.watchdog);
    this.queue = []; this.buffer = ''; this.closed = true; this.active = false; this.current = null;
    this.synth?.cancel();
  }
}
