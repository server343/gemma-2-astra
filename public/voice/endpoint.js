// Detección de voz y de fin de turno. Son funciones puras (sin micrófono ni red) para poder probarlas.

// Detector de voz: umbral adaptativo sobre el ruido de fondo, histéresis y comprobación de que la energía está
// en la banda de la voz (250-3800 Hz), para no confundir ruidos de fondo, soplidos o teclas con habla.
export class SpeechDetector {
  constructor({minThreshold = 0.016, maxThreshold = 0.06, speechBand = 0.42, calibrationMs = 400} = {}) {
    Object.assign(this, {minThreshold, maxThreshold, speechBand, calibrationMs});
    this.elapsed = 0; this.quietest = 1;
    this.noise = null; this.voiced = false; this.speechMs = 0; this.silenceMs = 0; this.heard = false; this.frames = 0; this.last = null;
  }
  get threshold() { return Math.min(this.maxThreshold, Math.max(this.minThreshold, (this.noise ?? 0.006) * 3.2)); }
  // rms: volumen 0-1; band: parte de la energía que cae en la banda de la voz (0-1); dt: ms desde la muestra anterior.
  update(rms, band, now) {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(200, now - this.last));
    this.last = now;
    this.frames++;
    // Primeros instantes: solo se mide el ruido de fondo (el valor más bajo), sin decidir si hay voz.
    if (this.elapsed < this.calibrationMs) {
      this.elapsed += dt; this.quietest = Math.min(this.quietest, rms); this.noise = this.quietest;
      return {voiced:false, heard:false, speechMs:0, silenceMs:0};
    }
    const threshold = this.threshold;
    // Histéresis: para empezar hace falta superar el umbral; para seguir basta el 60 %.
    const loud = rms > (this.voiced ? threshold * 0.6 : threshold);
    const speechLike = band >= this.speechBand || rms > threshold * 3.5;
    const voiced = loud && speechLike;
    // El ruido de fondo se aprende de los instantes sin voz (más deprisa al principio).
    if (!voiced) this.noise = this.noise === null ? rms : this.noise + (rms - this.noise) * (this.frames < 20 ? 0.25 : 0.04);
    if (voiced) { this.speechMs += dt; this.silenceMs = 0; if (this.speechMs >= 180) this.heard = true; }
    else if (this.heard || this.voiced) this.silenceMs += dt;
    this.voiced = voiced;
    return {voiced, heard:this.heard, speechMs:this.speechMs, silenceMs:this.silenceMs};
  }
}

const incompleteEnders = new Set(['y', 'e', 'o', 'u', 'ni', 'pero', 'porque', 'que', 'de', 'del', 'con', 'sin', 'para', 'por', 'a', 'al', 'en', 'como', 'si', 'aunque', 'cuando', 'entonces', 'pues', 'sino', 'mientras', 'donde', 'cual', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'mi', 'tu', 'su', 'mis', 'tus', 'sus', 'es', 'está', 'son', 'eh', 'em', 'este', 'esto', 'bueno', 'sobre', 'entre', 'hacia', 'hasta', 'desde', 'según', 'ante', 'tras', 'durante', 'cómo', 'qué', 'quién', 'cuál', 'dónde', 'cuándo', 'lo', 'le', 'me', 'te', 'se', 'nos', 'and', 'but', 'the', 'of', 'to', 'in', 'with', 'for', 'que', 'i', 'a', 'amb', 'per', 'els', 'les']);

// ¿Parece que la frase está terminada? Whisper puntúa bien: un punto o una interrogación final indican que sí.
export function classifyTurn(text) {
  const clean = String(text || '').trim();
  if (!clean) return 'unknown';
  if (/(?:…|\.{3})["»”')\]]*$/.test(clean)) return 'incomplete';
  if (/[,;:–—-]["»”')\]]*$/.test(clean)) return 'incomplete';
  if (/^¿/.test(clean) && !/\?["»”')\]]*$/.test(clean)) return 'incomplete';
  if (/[.!?]["»”')\]]*$/.test(clean)) return 'complete';
  const last = clean.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).at(-1);
  return incompleteEnders.has(last) ? 'incomplete' : 'unknown';
}

export const wordCount = text => (String(text || '').match(/[\p{L}\p{N}]+/gu) || []).length;

// Silencio (ms) que hay que esperar antes de dar el turno por terminado.
export function silenceTarget({transcript, speechMs}) {
  const kind = classifyTurn(transcript);
  if (kind === 'complete') return wordCount(transcript) <= 2 ? 480 : 650;
  if (kind === 'incomplete') return 1700;
  return speechMs < 1200 ? 1150 : 950; // sin transcripción: las frases cortas esperan un poco más
}
export const hardSilenceLimit = 2300;

// Cuándo lanzar una transcripción anticipada mientras el usuario hace una pausa.
export function shouldSpeculate({silenceMs, speechMs, inFlight, count, handledAt, lastVoiceAt}) {
  return !inFlight && count < 3 && speechMs >= 500 && silenceMs >= 420 && handledAt !== lastVoiceAt;
}

// Limpieza de la transcripción: elimina bucles de repetición que Whisper genera con ruido.
export function cleanTranscript(text) {
  let out = String(text || '').replace(/\s+/g, ' ').trim();
  out = out.replace(/(\b[\p{L}\p{N}']+(?:\s+[\p{L}\p{N}']+){0,5}?)(?:[\s,.]+\1\b){3,}/giu, '$1');
  return out;
}
