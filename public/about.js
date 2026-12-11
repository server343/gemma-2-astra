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
