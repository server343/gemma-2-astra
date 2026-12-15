// Fictional scores belong only to the explicitly labelled academic scenario.
const scenario = [
  { name: 'Gemma', scores: { reasoning: 42, coding: 36, writing: 48 }, family: 'gemma' },
  { name: 'Gemma 1.0 Astra', scores: { reasoning: 66, coding: 61, writing: 70 }, family: 'gemma' },
  { name: 'Gemma 2.0 Astra', scores: { reasoning: 90, coding: 89, writing: 93 }, family: 'astra' },
  { name: 'Claude Sonnet 5.5', scores: { reasoning: 88, coding: 90, writing: 91 }, family: 'claude' },
  { name: 'Claude Opus 5.5', scores: { reasoning: 94, coding: 94, writing: 96 }, family: 'claude' }
];

const labels = { reasoning: 'Razonamiento', coding: 'Programación', writing: 'Redacción' };
const controls = [...document.querySelectorAll('[data-benchmark]')];
const rows = document.querySelector('#benchmarkRows');

function renderBenchmark(metric) {
  rows.replaceChildren();
  for (const model of scenario) {
    const row = document.createElement('li');
    row.className = 'benchmark-row benchmark-' + model.family;
    const name = document.createElement('span');
    name.className = 'benchmark-name';
    name.textContent = model.name;
    const track = document.createElement('span');
    track.className = 'benchmark-track';
    track.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.className = 'benchmark-fill';
    fill.style.width = model.scores[metric] + '%';
    track.append(fill);
    const score = document.createElement('span');
    score.className = 'benchmark-score';
    score.textContent = model.scores[metric];
    score.setAttribute('aria-label', model.scores[metric] + ' sobre 100, puntuación simulada');
    row.append(name, track, score);
    rows.append(row);
  }
  document.querySelector('#benchmarkCaption').textContent = labels[metric] + ' · puntuaciones simuladas';
  controls.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.benchmark === metric)));
}

controls.forEach((button, index) => {
  button.addEventListener('click', () => renderBenchmark(button.dataset.benchmark));
  button.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    let target = index;
    if (event.key === 'ArrowLeft') target = (index + controls.length - 1) % controls.length;
    if (event.key === 'ArrowRight') target = (index + 1) % controls.length;
    if (event.key === 'Home') target = 0;
    if (event.key === 'End') target = controls.length - 1;
    controls[target].focus();
    renderBenchmark(controls[target].dataset.benchmark);
  });
});

renderBenchmark('reasoning');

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
