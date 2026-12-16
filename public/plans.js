// Planes y precios: detecta el país, elige la moneda y muestra el precio de PRO.
import { PRO_PRICE_EUR, supportedCurrencies, currencyForCountry, regionFromLocale, regionFromTimeZone, pricesFor, fallbackRates } from './pricing.js';

const $ = selector => document.querySelector(selector);
const currencyKey = 'astra-currency';
const locale = (navigator.languages?.find(value => /^es\b/i.test(value)) || navigator.language || 'es-ES');
let pricing = null;
let loading = null;
let plan = null; // null: sin sesión iniciada
let currency = null;

const money = (amount, code, where = code === 'EUR' ? 'es-ES' : locale) => new Intl.NumberFormat(where, {style:'currency', currency:code, minimumFractionDigits:Number.isInteger(amount) ? 0 : 2, maximumFractionDigits:2}).format(amount);
const countryName = code => { try { return new Intl.DisplayNames(['es'], {type:'region'}).of(code); } catch { return code; } };
const currencyName = code => { try { return new Intl.DisplayNames(['es'], {type:'currency'}).of(code); } catch { return code; } };

// País: primero lo que indica el servidor; si no, el idioma del navegador y, por último, la zona horaria.
function detectCountry(serverCountry) {
  if (serverCountry) return {country:serverCountry, source:'server'};
  for (const language of navigator.languages || [navigator.language]) {
    const region = regionFromLocale(language);
    if (region) return {country:region, source:'language'};
  }
  let zone = null;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
  const region = regionFromTimeZone(zone);
  return region ? {country:region, source:'timezone'} : {country:null, source:'none'};
}

function chosenCurrency(detected) {
  let stored = null;
  try { stored = window.astraConsent?.allows('preferences') ? localStorage.getItem(currencyKey) : null; } catch {}
  if (stored && supportedCurrencies.includes(stored)) return stored;
  return supportedCurrencies.includes(detected) ? detected : 'USD';
}

async function loadPricing() {
  if (pricing) return pricing;
  loading ||= (async () => {
    let body = null;
    try {
      const response = await fetch('/api/pricing', {headers:{'X-Astra-Request':'1'}, credentials:'same-origin'});
      if (response.ok) body = await response.json();
    } catch {}
    // Si el servidor no responde, se usan los precios aproximados incluidos en la web.
    body ||= {country:null, currency:null, prices:pricesFor(fallbackRates), rates:'approximate', updated:null, limits:null};
    const found = detectCountry(body.country);
    body.detected = found;
    body.currency = found.country ? currencyForCountry(found.country) : 'EUR';
    pricing = body;
    return body;
  })();
  return loading;
}

function render() {
  if (!pricing) return;
  const amount = pricing.prices[currency] ?? PRO_PRICE_EUR;
  $('#proPrice').textContent = money(amount, currency);
  $('#freeCurrency').textContent = currency;
  $('#proConverted').textContent = currency === 'EUR'
    ? 'Facturación mensual. Cancela cuando quieras.'
    : 'Equivalente a ' + money(PRO_PRICE_EUR, 'EUR') + ' al mes' + (pricing.rates === 'live' ? ', al cambio de hoy.' : ' (cambio aproximado).');
  const {country, source} = pricing.detected;
  $('#plansRegionNote').textContent = country
    ? 'País detectado: ' + countryName(country) + (source === 'server' ? '' : ' (según tu idioma o zona horaria)') + '.'
    : 'No hemos podido detectar tu país; mostramos euros.';
  $('#plansFine').textContent = 'Precio base: ' + money(PRO_PRICE_EUR, 'EUR') + ' al mes.' + (currency === 'EUR' ? '' : ' En ' + currencyName(currency).toLowerCase() + ' se muestra un importe equivalente' + (pricing.updated ? ' calculado el ' + pricing.updated : '') + '.') + ' El importe final y los impuestos aplicables se confirmarán al pagar.';
  const limits = pricing.limits;
  if (limits) {
    $('[data-free-files]').textContent = limits.free.filesPerMessage; $('[data-pro-files]').textContent = limits.pro.filesPerMessage;
    $('[data-free-rate]').textContent = limits.free.chatPerMinute; $('[data-pro-rate]').textContent = limits.pro.chatPerMinute;
  }
  $('#currencySelect').value = currency;
}

function renderPlan() {
  const pro = plan === 'pro';
  document.body.dataset.plan = plan || 'guest';
  const label = $('#accountPlan');
  if (label) label.textContent = pro ? 'Plan PRO' : 'Plan Gratis';
  $('#planFree .plan-current').hidden = plan !== 'free';
  $('#planPro .plan-current').hidden = !pro;
  $('#planPro .plan-badge').hidden = pro;
  $('#upgradeButton').hidden = pro;
  $('#upgradeNote').hidden = pro;
  const pill = $('#plansPill');
  if (pill) pill.hidden = pro;
}

async function open() {
  const dialog = $('#plansDialog');
  document.body.classList.remove('mobile-side');
  if (!dialog.open) dialog.showModal();
  const select = $('#currencySelect');
  if (!select.options.length) {
    for (const code of supportedCurrencies) select.add(new Option(code + ' · ' + currencyName(code), code));
  }
  await loadPricing();
  currency ||= chosenCurrency(pricing.currency);
  renderPlan();
  render();
}

$('#currencySelect').onchange = event => {
  currency = event.target.value;
  window.astraConsent?.store(currencyKey, currency);
  render();
};
$('#plansClose').onclick = () => $('#plansDialog').close();
$('#plansDialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
$('#plansOpen').onclick = open;
document.addEventListener('click', event => {
  if (event.target.closest('[data-open-plans]')) { event.preventDefault(); void open(); }
});
// app.js avisa del plan de la cuenta al iniciar o cerrar sesión.
document.addEventListener('astra-plan', event => { plan = event.detail?.plan === 'pro' ? 'pro' : event.detail?.plan === 'free' ? 'free' : null; renderPlan(); });
document.addEventListener('astra-consent-change', () => {
  if (window.astraConsent?.allows('preferences') && currency) window.astraConsent.store(currencyKey, currency);
});
renderPlan();
