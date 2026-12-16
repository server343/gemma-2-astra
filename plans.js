// Tipos de usuario (Gratis y PRO), límites de cada plan, detección del país y precios por moneda.
import { PRO_PRICE_EUR, fallbackRates, pricesFor, currencyForCountry } from './public/pricing.js';

export const plans = {
  free:{id:'free', name:'Gratis', chatPerMinute:20, filesPerMessage:3, speakPerMinute:40, sttPerMinute:30},
  pro:{id:'pro', name:'PRO', chatPerMinute:60, filesPerMessage:6, speakPerMinute:120, sttPerMinute:90}
};
export const limitsFor = plan => plans[plan] || plans.free;

// Hasta que existan los pagos, las cuentas PRO se conceden con ASTRA_PRO_EMAILS (correos separados por comas).
export function planFor(email, env = process.env) {
  const list = String(env.ASTRA_PRO_EMAILS || '').split(',').map(item => item.trim().toLowerCase()).filter(Boolean);
  return list.includes(String(email).trim().toLowerCase()) ? 'pro' : 'free';
}

// País del visitante según las cabeceras que añaden Cloudflare, Netlify, Vercel, AWS CloudFront o Google.
const countryHeaders = ['cf-ipcountry', 'x-nf-country', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-appengine-country', 'x-country-code', 'fly-client-country'];
export function countryFromRequest(getHeader, context = {}) {
  const candidates = [context?.geo?.country?.code, ...countryHeaders.map(name => getHeader(name))];
  for (const value of candidates) {
    const code = String(value || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && !['XX', 'T1', 'ZZ'].includes(code)) return code;
  }
  return null;
}

// Tipos de cambio actuales (se renuevan cada 12 horas); si no hay red, se usan los de respaldo.
export function createRatesLoader({fetchImpl = fetch, now = Date.now, enabled = process.env.ASTRA_FX !== 'off', ttl = 12 * 3600_000} = {}) {
  let cached = null;
  return async function load() {
    if (cached && now() - cached.fetchedAt < ttl) return cached;
    let result = {rates:fallbackRates, updated:null, live:false};
    if (enabled) {
      try {
        const response = await fetchImpl('https://open.er-api.com/v6/latest/EUR', {signal:AbortSignal.timeout(4000)});
        const body = response.ok ? await response.json() : null;
        if (body?.result === 'success' && Number(body.rates?.USD) > 0) {
          result = {rates:{...fallbackRates, ...Object.fromEntries(Object.keys(fallbackRates).filter(code => Number(body.rates[code]) > 0).map(code => [code, Number(body.rates[code])])), EUR:1}, updated:new Date(now()).toISOString().slice(0, 10), live:true};
        }
      } catch {}
    }
    cached = {...result, fetchedAt:result.live ? now() : now() - ttl + 10 * 60_000}; // si falla, se reintenta en 10 minutos
    return cached;
  };
}

export async function pricingResponse({country, loadRates}) {
  const {rates, updated, live} = await loadRates();
  return {
    country, currency:currencyForCountry(country),
    pro:{amount:PRO_PRICE_EUR, currency:'EUR', period:'month'},
    prices:pricesFor(rates), rates:live ? 'live' : 'approximate', updated,
    limits:{free:plans.free, pro:plans.pro}
  };
}
