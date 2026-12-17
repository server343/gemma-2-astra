// Gráficos: se describen en el documento con un bloque ~~~chart y se dibujan como imagen (en el navegador).
// Sin lienzo (por ejemplo en pruebas) los generadores los sustituyen por una tabla con los mismos datos.
const typeNames = {
  bar:'bar', barra:'bar', barras:'bar', columnas:'bar', columna:'bar', hbar:'hbar', 'barras-horizontales':'hbar', horizontal:'hbar', 'barras horizontales':'hbar',
  line:'line', linea:'line', lineas:'line', 'línea':'line', 'líneas':'line', area:'area', 'área':'area',
  pie:'pie', circular:'pie', tarta:'pie', pastel:'pie', donut:'pie', rosca:'pie'
};
const number = (text, decimalComma) => { let value = String(text).trim().replace(/[\s%€$£]/g, ''); value = decimalComma ? value.replace(/\./g, '').replace(',', '.') : value.replace(/,/g, ''); const parsed = Number(value); return value !== '' && Number.isFinite(parsed) ? parsed : null; };

// Líneas «clave: valor» -> especificación. Series: «Nombre: 10, 20, 30» (o con «;» si usan coma decimal).
export function parseChart(lines) {
  const spec = {type:'bar', title:'', labels:[], series:[], unit:'', stacked:false, donut:false};
  for (const raw of lines) {
    const match = /^\s*([^:]+?)\s*:\s*(.*?)\s*$/.exec(raw);
    if (!match) continue;
    const key = match[1].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(), value = match[2];
    if (['tipo', 'type'].includes(key)) { spec.type = typeNames[value.toLowerCase()] || typeNames[value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')] || 'bar'; spec.donut = /donut|rosca/i.test(value); }
    else if (['titulo', 'title'].includes(key)) spec.title = value;
    else if (['unidad', 'unit', 'unidades'].includes(key)) spec.unit = value;
    else if (['apilado', 'apiladas', 'stacked'].includes(key)) spec.stacked = /^(s[ií]|si|yes|true|1)$/i.test(value);
    else if (['etiquetas', 'labels', 'x', 'categorias', 'ejex'].includes(key)) spec.labels = value.split(value.includes(';') ? ';' : ',').map(item => item.trim()).filter(Boolean);
    else {
      const semicolon = value.includes(';');
      const values = value.split(semicolon ? ';' : ',').map(item => number(item, semicolon));
      if (values.length && values.every(item => item !== null)) spec.series.push({name:match[1].trim(), values});
    }
  }
  const length = Math.max(0, ...spec.series.map(item => item.values.length));
  while (spec.labels.length < length) spec.labels.push(String(spec.labels.length + 1));
  spec.labels = spec.labels.slice(0, length);
  spec.series = spec.series.map(item => ({...item, values:item.values.slice(0, length)})).slice(0, 8);
  if (spec.type === 'pie') spec.series = spec.series.slice(0, 1);
  return spec.series.length && length ? spec : null;
}

export function palette(accent = '4B2BB5') {
  return ['#' + accent, '#E4813A', '#1F9DB4', '#B4236B', '#4F9D4D', '#C9A227', '#6B7280', '#7C3AED'];
}
const compact = value => { const abs = Math.abs(value); if (abs >= 1e9) return +(value / 1e9).toFixed(1) + ' G'; if (abs >= 1e6) return +(value / 1e6).toFixed(1) + ' M'; if (abs >= 1e4) return +(value / 1e3).toFixed(1) + ' k'; return String(+value.toFixed(2)).replace('.', ','); };
function niceScale(min, max, ticks = 5) {
  if (min === max) { max = min + 1; }
  const span = max - min, raw = span / ticks, magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(item => item * magnitude).find(item => item >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  return {lo, hi, step};
}

// Dibuja el gráfico en un contexto 2D de lienzo (ancho x alto en píxeles lógicos).
export function drawChart(ctx, width, height, spec, {accent = '4B2BB5', font = 'Helvetica, Arial, sans-serif'} = {}) {
  const colors = palette(accent);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'middle';
  let top = 14;
  if (spec.title) { ctx.fillStyle = '#1f1c28'; ctx.font = 'bold 15px ' + font; ctx.textAlign = 'center'; ctx.fillText(spec.title, width / 2, 18); top = 38; }
  const multi = spec.series.length > 1 || spec.type === 'pie';
  const legendItems = spec.type === 'pie' ? spec.labels : spec.series.map(item => item.name);
  // Leyenda inferior.
  let bottom = height - 10;
  if (multi) {
    ctx.font = '12px ' + font; ctx.textAlign = 'left';
    const widths = legendItems.map(name => ctx.measureText(name).width + 28);
    let x = Math.max(12, (width - widths.reduce((a, b) => a + b, 0)) / 2), y = height - 14;
    legendItems.forEach((name, index) => { if (x + widths[index] > width - 8) { x = 12; y -= 18; } ctx.fillStyle = colors[index % colors.length]; ctx.fillRect(x, y - 5, 10, 10); ctx.fillStyle = '#3f4655'; ctx.fillText(name, x + 15, y); x += widths[index]; });
    bottom = y - 14;
  }
  if (spec.type === 'pie') {
    const values = spec.series[0].values.map(value => Math.max(0, value)), total = values.reduce((a, b) => a + b, 0) || 1;
    const radius = Math.max(20, Math.min((width - 40) / 2, (bottom - top) / 2) - 6), cx = width / 2, cy = top + (bottom - top) / 2;
    let angle = -Math.PI / 2;
    values.forEach((value, index) => {
      const slice = value / total * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, radius, angle, angle + slice); ctx.closePath(); ctx.fillStyle = colors[index % colors.length]; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      if (slice > 0.22) { const mid = angle + slice / 2; ctx.fillStyle = '#fff'; ctx.font = 'bold 12px ' + font; ctx.textAlign = 'center'; ctx.fillText(Math.round(value / total * 100) + ' %', cx + Math.cos(mid) * radius * 0.65, cy + Math.sin(mid) * radius * 0.65); }
      angle += slice;
    });
    if (spec.donut) { ctx.beginPath(); ctx.arc(cx, cy, radius * 0.48, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); }
    return;
  }
  const horizontal = spec.type === 'hbar';
  const stacked = spec.stacked && (spec.type === 'bar' || horizontal);
  const sums = spec.labels.map((_, i) => spec.series.reduce((sum, item) => sum + Math.max(0, item.values[i] || 0), 0));
  const all = spec.series.flatMap(item => item.values);
  const dataMax = stacked ? Math.max(...sums) : Math.max(...all), dataMin = stacked ? 0 : Math.min(0, ...all);
  const {lo, hi, step} = niceScale(dataMin, dataMax);
  ctx.font = '11px ' + font;
  const tickLabels = []; for (let value = lo; value <= hi + step / 2; value += step) tickLabels.push(value);
  const labelWidth = Math.max(...tickLabels.map(value => ctx.measureText(compact(value) + spec.unit).width), 20);
  const catWidth = horizontal ? Math.min(width * 0.28, Math.max(...spec.labels.map(label => ctx.measureText(label).width), 20)) : 0;
  const left = (horizontal ? catWidth + 14 : labelWidth + 16), right = width - 14, plotTop = top + 4, plotBottom = bottom - (horizontal ? 18 : 22);
  const plotW = right - left, plotH = plotBottom - plotTop;
  const scale = value => horizontal ? left + (value - lo) / (hi - lo) * plotW : plotBottom - (value - lo) / (hi - lo) * plotH;
  ctx.strokeStyle = '#e4e1ec'; ctx.lineWidth = 1; ctx.fillStyle = '#6b7080';
  for (const value of tickLabels) {
    const position = scale(value);
    ctx.beginPath();
    if (horizontal) { ctx.moveTo(position, plotTop); ctx.lineTo(position, plotBottom); } else { ctx.moveTo(left, position); ctx.lineTo(right, position); }
    ctx.stroke();
    ctx.textAlign = horizontal ? 'center' : 'right';
    if (horizontal) ctx.fillText(compact(value) + spec.unit, position, plotBottom + 12); else ctx.fillText(compact(value) + spec.unit, left - 6, position);
  }
  const count = spec.labels.length, band = (horizontal ? plotH : plotW) / count;
  ctx.fillStyle = '#3f4655'; ctx.font = '11px ' + font;
  spec.labels.forEach((label, index) => {
    const center = (horizontal ? plotTop : left) + band * (index + 0.5);
    ctx.textAlign = horizontal ? 'right' : 'center';
    let text = label; const limit = horizontal ? catWidth : band - 4;
    while (text.length > 3 && ctx.measureText(text).width > limit) text = text.slice(0, -2) + '…';
    if (horizontal) ctx.fillText(text, left - 6, center); else ctx.fillText(text, center, plotBottom + 14);
  });
  if (spec.type === 'bar' || horizontal) {
    const n = stacked ? 1 : spec.series.length, inner = band * 0.72, each = inner / n, zero = scale(Math.max(lo, 0));
    spec.labels.forEach((_, index) => {
      let offset = 0;
      spec.series.forEach((item, s) => {
        const value = item.values[index] || 0;
        ctx.fillStyle = colors[s % colors.length];
        const start = (horizontal ? plotTop : left) + band * index + (band - inner) / 2 + (stacked ? 0 : each * s);
        if (stacked) { const from = scale(offset), to = scale(offset + Math.max(0, value)); horizontal ? ctx.fillRect(from, start, to - from, each) : ctx.fillRect(start, to, each, from - to); offset += Math.max(0, value); }
        else { const end = scale(value); horizontal ? ctx.fillRect(Math.min(zero, end), start, Math.abs(end - zero), each - 2) : ctx.fillRect(start, Math.min(zero, end), each - 2, Math.abs(zero - end)); }
        if (!stacked && spec.series.length * count <= 24) { ctx.fillStyle = '#3f4655'; ctx.font = '10px ' + font; const end = scale(value); if (horizontal) { ctx.textAlign = 'left'; ctx.fillText(compact(value), Math.max(end, zero) + 4, start + each / 2 - 1); } else { ctx.textAlign = 'center'; ctx.fillText(compact(value), start + each / 2, Math.min(zero, end) - 7); } }
      });
    });
  } else {
    spec.series.forEach((item, s) => {
      const color = colors[s % colors.length];
      const points = item.values.map((value, index) => [left + band * (index + 0.5), scale(value)]);
      if (spec.type === 'area') { ctx.beginPath(); ctx.moveTo(points[0][0], scale(Math.max(lo, 0))); points.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.lineTo(points.at(-1)[0], scale(Math.max(lo, 0))); ctx.closePath(); ctx.globalAlpha = 0.18; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.beginPath(); points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke();
      for (const [x, y] of points) { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2; ctx.stroke(); }
    });
  }
}

// Imagen del gráfico: datos RGBA y, si se pide, PNG. Devuelve null si no hay lienzo disponible (Node).
function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') { const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; return canvas; }
  return null;
}
export const canDrawCharts = () => typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined';
export function chartImage(spec, width, height, accent, scale = 2) {
  const canvas = makeCanvas(Math.round(width * scale), Math.round(height * scale));
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  drawChart(ctx, width, height, spec, {accent});
  return {canvas, width:canvas.width, height:canvas.height, data:ctx.getImageData(0, 0, canvas.width, canvas.height).data};
}
export async function canvasPng(canvas) {
  if (canvas.convertToBlob) return new Uint8Array(await (await canvas.convertToBlob({type:'image/png'})).arrayBuffer());
  return new Uint8Array(await (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer());
}
// Tabla equivalente (respaldo cuando no se puede dibujar).
export function chartAsTable(spec) {
  const cell = text => [{t:String(text)}];
  return {type:'table', header:[cell(''), ...spec.series.map(item => cell(item.name))], rows:spec.labels.map((label, index) => [cell(label), ...spec.series.map(item => cell(String(item.values[index]).replace('.', ',')))]), align:['left', ...spec.series.map(() => 'right')]};
}
