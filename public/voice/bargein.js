// Interrupción hablando: mientras Astra habla se vigila el micrófono (con cancelación de eco) y, si se detecta
// voz sostenida, se detiene la respuesta y se empieza a escuchar. Se recomienda usar auriculares.
export function createVoiceDetector({minMs = 380, margin = 3.6, floorMs = 600, minThreshold = 0.05} = {}) {
  let start = null, floor = 1, voicedSince = null, threshold = minThreshold;
  // Devuelve true cuando hay voz sostenida por encima del ruido (y del eco residual).
  return function update(rms, now) {
    if (start === null) start = now;
    if (now - start < floorMs) { floor = Math.min(floor, rms); threshold = Math.max(minThreshold, floor * margin * 2); return false; }
    if (rms > threshold) { voicedSince ??= now; return now - voicedSince >= minMs; }
    voicedSince = null;
    return false;
  };
}

export class BargeIn {
  constructor({onVoice}) { this.onVoice = onVoice; this.generation = 0; }
  async start() {
    this.stop();
    const generation = this.generation;
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) return;
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      if (generation !== this.generation) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      this.context = new Context();
      const source = this.context.createMediaStreamSource(stream);
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const detect = createVoiceDetector();
      this.timer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        if (detect(rms, performance.now())) { this.stop(); this.onVoice(); }
      }, 40);
    } catch { /* sin permiso de micrófono: la interrupción sigue disponible con el botón */ }
  }
  stop() {
    this.generation++;
    clearInterval(this.timer);
    this.stream?.getTracks().forEach(track => track.stop());
    void this.context?.close().catch(() => {});
    this.stream = this.context = this.timer = null;
  }
}
