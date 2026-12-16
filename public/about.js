// Esquema interactivo de propagación local entre neuronas vecinas.
(() => {
  const nodes = [...document.querySelectorAll('.nn')];
  const links = [...document.querySelectorAll('.nl')];
  const caption = document.querySelector('#networkCaption');
  const count = document.querySelector('#networkCount');
  const play = document.querySelector('#networkPlay');
  if (!nodes.length || !caption) return;
  const captions = [
    'Paso 0 · Origen: una neurona recibe la entrada y es la única activa.',
    'Paso 1 · La señal pasa solo a su vecina directa. Nadie más la ve todavía.',
    'Paso 2 · Esa vecina reparte la señal entre las tres neuronas con las que está conectada.',
    'Paso 3 · Cada una combina lo que recibe con su propio estado y lo reenvía, sin consultar a toda la red.',
    'Paso 4 · La neurona de salida integra las señales: la información ha cruzado la red con pasos locales.'
  ];
  let step = 0, timer = null;
  function show(next) {
    step = Math.max(0, Math.min(4, next));
    for (const node of nodes) {
      const at = Number(node.dataset.step);
      node.classList.toggle('is-current', at === step);
      node.classList.toggle('is-done', at < step);
    }
    for (const link of links) link.classList.toggle('is-lit', Number(link.dataset.step) <= step);
    caption.textContent = captions[step];
    count.textContent = step;
  }
  function stop() { clearInterval(timer); timer = null; play.textContent = '▶ Reproducir'; play.setAttribute('aria-pressed', 'false'); }
  function start() {
    if (step >= 4) show(0);
    play.textContent = '❚❚ Pausar';
    play.setAttribute('aria-pressed', 'true');
    timer = setInterval(() => { if (step >= 4) return stop(); show(step + 1); }, 1300);
  }
  play.onclick = () => timer ? stop() : start();
  document.querySelector('#networkNext').onclick = () => { stop(); show(step + 1); };
  document.querySelector('#networkPrev').onclick = () => { stop(); show(step - 1); };
  document.querySelector('#networkReset').onclick = () => { stop(); show(0); };
  document.querySelector('#aboutDialog').addEventListener('close', stop);
  show(0);
})();
