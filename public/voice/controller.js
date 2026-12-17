import { TurnSTT } from './stt.js';
import { Speech } from './speech.js';
import { BargeIn } from './bargein.js';

const settingsKey = 'astra-voice';

export class VoiceController {
  constructor({request,submit,interrupt,error,context}) {
    Object.assign(this,{submit,interrupt,error});
    const $ = selector => document.querySelector(selector);
    this.status = $('#voiceStatus'); this.mic = $('#voiceMic'); this.panel = $('#voicePanel'); this.close = $('#voiceClose'); this.stop = $('#voiceStop');
    this.continuous = $('#voiceContinuous'); this.sound = $('#voiceSound'); this.live = $('#voiceTranscript');
    this.orb = $('#voiceOrb'); this.engineLabel = $('#voiceEngine'); this.voiceSelect = $('#voiceVoice'); this.speed = $('#voiceSpeed'); this.speedValue = $('#voiceSpeedValue'); this.barge = $('#voiceBarge'); this.language = $('#voiceLanguage'); this.advancedBox = $('#voiceAdvanced'); this.advancedHint = $('#voiceAdvancedHint');
    this.tts = new Speech({request,onSpeaking:()=>this.state('speaking'),onIdle:()=>this.idle(),onError:error});
    this.tts.onNotice = message => { error(message); this.refreshEngine(); };
    this.bargeIn = new BargeIn({onVoice:()=>{ this.bargeActive = false; void this.listen(); }});
    this.stt = new TurnSTT({request,getContext:()=>context?.() || '',getLanguage:()=>this.language.value,onInterim:text=>{ if(this.phase==='listening'){ this.live.hidden = false; this.live.textContent = text + ' …'; } },onState:state=>this.state(state),onError:message=>{this.reset();error(message);},onText:text=>{
      this.live.textContent = text; this.live.hidden = false; this.state('thinking'); this.submit(text);
    }});
    this.mic.onclick = ()=>{
      this.tts.unlock();
      this.panel.hidden = false; this.startOrb();
      this.mic.setAttribute('aria-expanded','true');
      if (this.phase === 'listening') { this.stt.finish(); return; }
      if (this.phase === 'permission' || this.phase === 'transcribing') { this.reset(); return; }
      void this.listen();
    };
    this.close.onclick = ()=>{ this.reset(); this.mic.focus(); };
    this.stop.onclick = ()=>{ this.tts.stopSpeaking(); this.mutedTurn = true; this.state(this.generating?'thinking':'idle'); if(!this.generating)this.idle(); };
    this.sound.onchange = ()=>{ if(!this.sound.checked) { this.tts.stopSpeaking(); this.mutedTurn=true; if(this.generating)this.state('thinking'); else this.idle(); } };
    this.continuous.onchange = ()=>{if(!this.continuous.checked)clearTimeout(this.restart);};
    this.speed.oninput = ()=>{ this.applySettings(); this.saveSettings(); };
    this.voiceSelect.onchange = ()=>{ this.applySettings(); this.saveSettings(); };
    this.language.onchange = ()=>this.saveSettings();
    this.advancedBox.onchange = ()=>{ this.tts.advancedEnabled = this.advancedBox.checked; this.saveSettings(); this.refreshEngine(); };
    this.barge.onchange = ()=>{ this.saveSettings(); if(!this.barge.checked){ this.bargeActive = false; this.bargeIn.stop(); } };
    if (!this.tts.supported) { this.sound.checked = false; this.sound.disabled = true; this.sound.title = 'Síntesis de voz no disponible en este navegador'; }
    this.loadSettings();
    void this.tts.init().then(()=>{ this.populateVoices(); this.applySettings(); this.refreshEngine(); if (this.tts.supported) { this.sound.disabled = false; } });
    globalThis.speechSynthesis?.addEventListener?.('voiceschanged',()=>this.populateVoices());
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.reset();});
    window.addEventListener('pagehide',()=>this.reset());
    this.state('idle');
    this.populateVoices(); this.refreshEngine();
  }
  // ---- Ajustes (se guardan solo con el permiso de cookies de preferencias) ----
  loadSettings() {
    try {
      const saved = window.astraConsent?.allows('preferences') ? JSON.parse(localStorage.getItem(settingsKey) || 'null') : null;
      this.saved = saved && typeof saved === 'object' ? saved : {};
    } catch { this.saved = {}; }
    if (Number(this.saved.speed) >= 0.8 && Number(this.saved.speed) <= 1.2) this.speed.value = String(this.saved.speed);
    this.barge.checked = Boolean(this.saved.barge);
    this.advancedBox.checked = Boolean(this.saved.advanced);
    if (['es','ca','en','auto'].includes(this.saved.language)) this.language.value = this.saved.language;
    this.speedValue.textContent = Number(this.speed.value).toFixed(2).replace('.', ',') + '×';
  }
  saveSettings() {
    this.saved = {...this.saved, speed:Number(this.speed.value), barge:this.barge.checked, language:this.language.value, advanced:this.advancedBox.checked, [this.tts.baseMode === 'neural' ? 'neuralVoice' : 'nativeVoice']:this.voiceSelect.value};
    window.astraConsent?.store(settingsKey, JSON.stringify(this.saved));
  }
  populateVoices() {
    const select = this.voiceSelect;
    const neural = this.tts.baseMode === 'neural';
    const options = neural
      ? this.tts.config.voices.map(voice => ({value:voice.id, label:voice.name}))
      : (globalThis.speechSynthesis?.getVoices?.() || []).filter(voice => /^es\b/i.test(voice.lang)).map(voice => ({value:voice.name, label:voice.name.replace(/^Microsoft\s+/i, '') + (/natural|online/i.test(voice.name) ? ' · natural' : '')}));
    const wanted = (neural ? this.saved?.neuralVoice : this.saved?.nativeVoice) || select.value;
    select.replaceChildren(new Option(neural ? 'Voz predeterminada' : 'Automática (la mejor disponible)', ''));
    for (const option of options) select.add(new Option(option.label, option.value));
    select.value = options.some(option => option.value === wanted) ? wanted : '';
    select.disabled = !options.length && !neural;
  }
  applySettings() {
    const speed = Number(this.speed.value);
    this.speedValue.textContent = speed.toFixed(2).replace('.', ',') + '×';
    this.tts.setSpeed(speed);
    this.tts.setVoice({native:this.tts.baseMode === 'neural' ? undefined : this.voiceSelect.value, neural:this.tts.baseMode === 'neural' ? this.voiceSelect.value || this.tts.config?.voices?.[0]?.id : undefined});
  }
  refreshEngine() {
    const mode = this.tts.mode;
    // El Modo Avanzado solo se puede activar si el servidor lo ofrece.
    this.tts.advancedEnabled = this.advancedBox.checked && this.tts.advancedAvailable;
    this.advancedBox.disabled = !this.tts.advancedAvailable;
    this.advancedHint.textContent = this.tts.advancedAvailable ? 'Una IA de voz gratuita de OpenRouter lee en voz alta, palabra por palabra, la respuesta que redacta la IA de texto. Puede ser más lenta o no estar disponible; si falla, Astra usa la voz normal.' : 'No disponible: el servidor no tiene configurada la clave de OpenRouter.';
    const current = this.tts.mode;
    this.engineLabel.textContent = this.tts.supported ? (current === 'advanced' ? 'Modo Avanzado (Beta)' : current === 'neural' ? 'Voz natural' : 'Voz del navegador') : 'Sin voz disponible';
    this.engineLabel.dataset.engine = current === 'native' ? 'native' : 'neural';
    this.populateVoices();
    this.applySettings();
  }
  // ---- Indicador animado: sigue el volumen del micrófono o de la voz de Astra ----
  startOrb() {
    if (this.raf) return;
    this.level = 0;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tick = () => {
      let target = 0;
      if (this.phase === 'listening') target = this.stt.level || 0;
      else if (this.phase === 'speaking') target = this.tts.level();
      else if (this.phase === 'thinking' || this.phase === 'transcribing') target = 0.2 + 0.1 * Math.sin(performance.now() / 260);
      this.level += ((reduced ? 0 : target) - this.level) * 0.3;
      this.orb.style.setProperty('--level', this.level.toFixed(3));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  stopOrb() { cancelAnimationFrame(this.raf); this.raf = null; this.orb.style.setProperty('--level', '0'); }
  state(phase) {
    this.phase = phase;
    const labels = {idle:'Inactivo',permission:'Permite el micrófono…',listening:'Escuchando…',transcribing:'Transcribiendo…',thinking:'Pensando…',speaking:'Hablando…'};
    this.status.textContent = labels[phase];
    this.status.dataset.state = phase;
    this.orb.dataset.state = phase;
    this.mic.setAttribute('aria-pressed',String(phase==='listening'));
    this.mic.setAttribute('aria-label',phase==='listening'?'Enviar audio':phase==='permission'||phase==='transcribing'?'Cancelar audio':'Hablar con Astra o interrumpir');
    this.mic.title = this.mic.getAttribute('aria-label');
    this.stop.disabled = !this.tts.active && !this.generating;
    // Interrumpir hablando: solo mientras habla Astra y si el usuario lo ha activado.
    if (phase === 'speaking' && this.barge.checked && this.voiceTurn) { if (!this.bargeActive) { this.bargeActive = true; void this.bargeIn.start(); } }
    else if (this.bargeActive) { this.bargeActive = false; this.bargeIn.stop(); }
  }
  async listen() {
    this.token = (this.token || 0)+1;
    clearTimeout(this.restart);
    this.interrupt(); this.tts.stopSpeaking(); this.generating = false; this.voiceTurn = true;
    this.panel.hidden = false; this.startOrb();
    this.live.hidden = false; this.live.textContent = 'Habla con naturalidad. Envía con el micrófono o espera al silencio.';
    await this.stt.start();
  }
  begin(voice = false) {
    this.token = (this.token || 0)+1;
    clearTimeout(this.restart); this.stt.cancel(); this.tts.begin(); this.voiceTurn = voice;
    this.generating = true; this.mutedTurn = !voice || !this.sound.checked;
    this.state('thinking');
    return this.token;
  }
  chunk(text,token) { if(token===this.token && !this.mutedTurn)this.tts.push(text); }
  finish(token) { if(token!==this.token)return; this.generating = false; if(!this.mutedTurn)this.tts.finish(); else this.idle(); }
  idle() {
    if (this.generating) {this.state('thinking');return;}
    this.state('idle');
    if(this.voiceTurn && this.continuous.checked && !document.hidden) {clearTimeout(this.restart);this.restart=setTimeout(()=>{void this.listen();},450);}
  }
  reset() {
    this.token = (this.token || 0)+1;
    clearTimeout(this.restart); this.continuous.checked = false; this.voiceTurn = false; this.generating = false;
    this.bargeActive = false; this.bargeIn.stop();
    this.stt.cancel(); this.tts.stopSpeaking(); this.live.hidden = true; this.live.textContent = ''; this.state('idle');
    this.panel.hidden = true; this.mic.setAttribute('aria-expanded','false'); this.stopOrb();
  }
}
