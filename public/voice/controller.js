import { TurnSTT } from './stt.js';
import { SpeechQueue } from './tts.js';

export class VoiceController {
  constructor({request,submit,interrupt,error}) {
    Object.assign(this,{submit,interrupt,error});
    this.status = document.querySelector('#voiceStatus');
    this.mic = document.querySelector('#voiceMic');
    this.panel = document.querySelector('#voicePanel');
    this.close = document.querySelector('#voiceClose');
    this.stop = document.querySelector('#voiceStop');
    this.continuous = document.querySelector('#voiceContinuous');
    this.sound = document.querySelector('#voiceSound');
    this.live = document.querySelector('#voiceTranscript');
    this.tts = new SpeechQueue({onSpeaking:()=>this.state('speaking'),onIdle:()=>this.idle(),onError:error});
    this.stt = new TurnSTT({request,onState:state=>this.state(state),onError:message=>{this.reset();error(message);},onText:text=>{
      this.live.textContent = text; this.live.hidden = false; this.state('thinking'); this.submit(text);
    }});
    this.mic.onclick = ()=>{
      this.panel.hidden = false;
      this.mic.setAttribute('aria-expanded','true');
      if (this.phase === 'listening') { this.stt.finish(); return; }
      if (this.phase === 'permission' || this.phase === 'transcribing') { this.reset(); return; }
      void this.listen();
    };
    this.close.onclick = ()=>{ this.reset(); this.mic.focus(); };
    this.stop.onclick = ()=>{ this.tts.stopSpeaking(); this.mutedTurn = true; this.state(this.generating?'thinking':'idle'); if(!this.generating)this.idle(); };
    this.sound.onchange = ()=>{ if(!this.sound.checked) { this.tts.stopSpeaking(); this.mutedTurn=true; if(this.generating)this.state('thinking'); else this.idle(); } };
    this.continuous.onchange = ()=>{if(!this.continuous.checked)clearTimeout(this.restart);};
    if (!this.tts.supported) { this.sound.checked = false; this.sound.disabled = true; this.sound.title = 'Síntesis de voz no disponible en este navegador'; }
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.reset();});
    window.addEventListener('pagehide',()=>this.reset());
    this.state('idle');
  }
  state(phase) {
    this.phase = phase;
    const labels = {idle:'Inactivo',permission:'Permite el micrófono…',listening:'Escuchando…',transcribing:'Transcribiendo…',thinking:'Pensando…',speaking:'Hablando…'};
    this.status.textContent = labels[phase];
    this.status.dataset.state = phase;
    this.mic.setAttribute('aria-pressed',String(phase==='listening'));
    this.mic.setAttribute('aria-label',phase==='listening'?'Enviar audio':phase==='permission'||phase==='transcribing'?'Cancelar audio':'Hablar con Astra o interrumpir');
    this.mic.title = this.mic.getAttribute('aria-label');
    this.stop.disabled = !this.tts.active && !this.generating;
  }
  async listen() {
    this.token = (this.token || 0)+1;
    clearTimeout(this.restart);
    this.interrupt(); this.tts.stopSpeaking(); this.generating = false; this.voiceTurn = true;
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
    this.stt.cancel(); this.tts.stopSpeaking(); this.live.hidden = true; this.live.textContent = ''; this.state('idle');
    this.panel.hidden = true; this.mic.setAttribute('aria-expanded','false');
  }
}
