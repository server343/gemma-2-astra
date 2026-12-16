import test from 'node:test';
import assert from 'node:assert/strict';
import { PRO_PRICE_EUR, priceIn, pricesFor, currencyForCountry, regionFromLocale, regionFromTimeZone, supportedCurrencies, fallbackRates } from './public/pricing.js';
import { planFor, limitsFor, countryFromRequest, createRatesLoader, pricingResponse } from './plans.js';
import { createApi } from './netlify/lib/api.js';

test('PRO costs 20.99 EUR and the other currencies are rounded equivalents', () => {
  assert.equal(PRO_PRICE_EUR, 20.99);
  assert.equal(priceIn('EUR'), 20.99);
  assert.equal(priceIn('USD', {USD:1.1}), 23.1);
  assert.equal(priceIn('JPY', {JPY:160}), 3360);       // sin decimales, 3 cifras significativas
  assert.equal(priceIn('COP', {COP:4400}), 92400);
  assert.equal(priceIn('MXN', {MXN:21.3}), 447);
  assert.equal(priceIn('USD', {}), null);
  const prices = pricesFor(fallbackRates);
  assert.deepEqual(Object.keys(prices), supportedCurrencies);
  for (const [currency, value] of Object.entries(prices)) assert.ok(value > 0 && Math.abs(value / fallbackRates[currency] / PRO_PRICE_EUR - 1) < 0.06, currency + ' ' + value);
});

test('country decides the currency, with euro for the eurozone and dollars as the fallback', () => {
  for (const [country, currency] of Object.entries({ES:'EUR', DE:'EUR', BG:'EUR', US:'USD', GB:'GBP', MX:'MXN', AR:'ARS', CO:'COP', CL:'CLP', BR:'BRL', JP:'JPY', CH:'CHF', EC:'USD', PA:'USD', es:'EUR'})) assert.equal(currencyForCountry(country), currency, country);
  assert.equal(currencyForCountry('ZZ'), 'USD');
  assert.equal(currencyForCountry(null), 'EUR');
  assert.equal(regionFromLocale('es-MX'), 'MX');
  assert.equal(regionFromLocale('en_GB'), 'GB');
  assert.equal(regionFromLocale('es'), null);
  assert.equal(regionFromTimeZone('America/Bogota'), 'CO');
  assert.equal(regionFromTimeZone('Mars/Base'), null);
});

test('plans: PRO is granted by e-mail list and has higher limits', () => {
  const env = {ASTRA_PRO_EMAILS:' Ana@Example.com, otro@example.com '};
  assert.equal(planFor('ana@example.com', env), 'pro');
  assert.equal(planFor(' ANA@example.com', env), 'pro');
  assert.equal(planFor('nadie@example.com', env), 'free');
  assert.equal(planFor('ana@example.com', {}), 'free');
  assert.ok(limitsFor('pro').chatPerMinute > limitsFor('free').chatPerMinute);
  assert.ok(limitsFor('pro').filesPerMessage > limitsFor('free').filesPerMessage);
  assert.equal(limitsFor('desconocido'), limitsFor('free'));
});

test('the visitor country is read from the hosting provider headers', () => {
  const headers = values => name => values[name];
  assert.equal(countryFromRequest(headers({'cf-ipcountry':'mx'})), 'MX');
  assert.equal(countryFromRequest(headers({'x-vercel-ip-country':'AR'})), 'AR');
  assert.equal(countryFromRequest(headers({}), {geo:{country:{code:'CL'}}}), 'CL');
  assert.equal(countryFromRequest(headers({'cf-ipcountry':'XX'})), null);
  assert.equal(countryFromRequest(headers({'cf-ipcountry':'T1', 'x-country-code':'ES'})), 'ES');
  assert.equal(countryFromRequest(headers({'cf-ipcountry':'<script>'})), null);
  assert.equal(countryFromRequest(headers({})), null);
});

test('exchange rates are fetched live, cached, and fall back to approximate ones', async () => {
  let calls = 0, clock = 0;
  const live = async () => { calls++; return new Response(JSON.stringify({result:'success', rates:{USD:1.25, JPY:170, EUR:1}}), {status:200}); };
  const loader = createRatesLoader({fetchImpl:live, now:() => clock});
  const first = await loader();
  assert.equal(first.live, true);
  assert.equal(first.rates.USD, 1.25);
  assert.equal(first.rates.GBP, fallbackRates.GBP, 'las monedas que faltan usan el respaldo');
  await loader(); assert.equal(calls, 1);
  clock += 13 * 3600_000; await loader(); assert.equal(calls, 2);

  let failures = 0;
  const broken = createRatesLoader({fetchImpl:async () => { failures++; throw new Error('sin red'); }, now:() => clock});
  const offline = await broken();
  assert.equal(offline.live, false);
  assert.equal(offline.rates.USD, fallbackRates.USD);
  await broken(); assert.equal(failures, 1, 'no se reintenta en cada petición');
  assert.equal((await createRatesLoader({fetchImpl:async () => new Response('{"result":"error"}'), now:() => clock})()).live, false);
  assert.equal((await createRatesLoader({enabled:false, fetchImpl:async () => { throw new Error('no debe llamarse'); }})()).live, false);

  const body = await pricingResponse({country:'MX', loadRates:loader});
  assert.deepEqual([body.country, body.currency, body.rates, body.prices.EUR, body.prices.USD, body.pro], ['MX', 'MXN', 'live', 20.99, 26.2, {amount:20.99, currency:'EUR', period:'month'}]);
});

function memoryStore() {
  const rows = new Map(); let version = 0;
  return {
    async get(key) { return rows.get(key)?.data ?? null; },
    async getWithMetadata(key) { return rows.get(key) ?? null; },
    async setJSON(key, data, options = {}) {
      const current = rows.get(key);
      if ((options.onlyIfNew && current) || (options.onlyIfMatch && options.onlyIfMatch !== current?.etag)) return {modified:false};
      rows.set(key, {data:structuredClone(data), etag:String(++version)});
      return {modified:true};
    },
    async delete(key) { rows.delete(key); },
    async *list({prefix}) { yield {blobs:[...rows.keys()].filter(key => key.startsWith(prefix)).map(key => ({key}))}; }
  };
}

test('the API exposes the plan, prices by country and enforces plan limits', async () => {
  process.env.ASTRA_PRO_EMAILS = 'pro@example.com';
  const rates = createRatesLoader({enabled:false});
  const api = createApi({getStore:(store => () => store)(memoryStore()), complete:async () => ({text:'ok'}), rates});
  const call = (path, method = 'GET', body, cookie, headers = {}, geo) => api(new Request('https://astra.example/api/' + path, {method, headers:{'Content-Type':'application/json', 'X-Astra-Request':'1', ...(cookie && {Cookie:cookie}), ...headers}, ...(body && {body:JSON.stringify(body)})}), {ip:'1.2.3.4', geo});
  const pricing = await (await call('pricing', 'GET', undefined, undefined, {'x-vercel-ip-country':'GB'})).json();
  assert.deepEqual([pricing.country, pricing.currency, pricing.prices.GBP, pricing.limits.pro.chatPerMinute], ['GB', 'GBP', 18.3, 60]);
  assert.equal((await (await call('pricing', 'GET', undefined, undefined, {}, {country:{code:'JP'}})).json()).currency, 'JPY');
  assert.equal((await (await call('pricing')).json()).currency, 'EUR');

  const register = async email => { const r = await call('register', 'POST', {email, password:'clave-segura-2026'}); return {cookie:r.headers.get('set-cookie').split(';')[0], user:(await r.json()).user}; };
  const free = await register('free@example.com'), pro = await register('pro@example.com');
  assert.equal(free.user.plan, 'free');
  assert.equal(pro.user.plan, 'pro');
  assert.equal((await (await call('session', 'GET', undefined, pro.cookie)).json()).user.plan, 'pro');
  const withFiles = count => ({messages:[{role:'user', content:[{type:'text', text:'mira'}, ...Array.from({length:count}, (_, i) => ({type:'text', text:'f' + i + '.txt\nhola'}))]}]});
  assert.equal((await call('chat', 'POST', withFiles(3), free.cookie)).status, 200);
  const denied = await call('chat', 'POST', withFiles(4), free.cookie);
  assert.equal(denied.status, 403);
  assert.match((await denied.json()).error, /hasta 3 archivos.*PRO.*6/);
  assert.equal((await call('chat', 'POST', withFiles(6), pro.cookie)).status, 200);
  let freeStatuses = [];
  for (let i = 0; i < 20; i++) freeStatuses.push((await call('chat', 'POST', {messages:[{role:'user', content:'hola'}]}, free.cookie)).status);
  assert.ok(freeStatuses.includes(429), 'el plan gratuito se limita');
  let proLimited = false;
  for (let i = 0; i < 30; i++) if ((await call('chat', 'POST', {messages:[{role:'user', content:'hola'}]}, pro.cookie)).status === 429) proLimited = true;
  assert.equal(proLimited, false, 'PRO admite más mensajes por minuto');
  delete process.env.ASTRA_PRO_EMAILS;
});
