// Precio del plan PRO y su equivalente en otras monedas. Módulo compartido por el servidor y el navegador.
export const PRO_PRICE_EUR = 20.99;

const groups = {
  EUR:'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK AD MC SM VA ME XK',
  USD:'US PR EC SV PA GT HN NI DO BO PY VE CR PS GU VI AS', GBP:'GB GG IM JE', CAD:'CA', AUD:'AU', NZD:'NZ', CHF:'CH LI',
  JPY:'JP', CNY:'CN', INR:'IN', BRL:'BR', MXN:'MX', ARS:'AR', CLP:'CL', COP:'CO', PEN:'PE', UYU:'UY',
  SEK:'SE', NOK:'NO', DKK:'DK', PLN:'PL', CZK:'CZ', HUF:'HU', RON:'RO', TRY:'TR', ZAR:'ZA', AED:'AE', SAR:'SA',
  ILS:'IL', KRW:'KR', SGD:'SG', HKD:'HK', TWD:'TW', THB:'TH', MYR:'MY', IDR:'ID', PHP:'PH', VND:'VN',
  NGN:'NG', EGP:'EG', MAD:'MA', UAH:'UA'
};
export const currencyOfCountry = {};
for (const [currency, countries] of Object.entries(groups)) for (const country of countries.split(' ')) currencyOfCountry[country] = currency;

// Tipos de cambio de respaldo (unidades por 1 EUR), orientativos; el servidor usa tipos actuales cuando puede obtenerlos.
export const fallbackRates = {
  EUR:1, USD:1.16, GBP:0.87, CAD:1.6, AUD:1.78, NZD:2.0, CHF:0.93, JPY:180, CNY:8.3, INR:100, BRL:6.3, MXN:21.3, ARS:1700,
  CLP:1080, COP:4400, PEN:3.9, UYU:46, SEK:11, NOK:11.8, DKK:7.46, PLN:4.25, CZK:24.3, HUF:385, RON:5.1, TRY:49, ZAR:20,
  AED:4.26, SAR:4.35, ILS:3.8, KRW:1700, SGD:1.5, HKD:9.05, TWD:36, THB:37.5, MYR:4.8, IDR:19400, PHP:68, VND:30500,
  NGN:1700, EGP:55, MAD:10.7, UAH:48
};
export const supportedCurrencies = Object.keys(fallbackRates);

export const currencyForCountry = country => currencyOfCountry[String(country || '').toUpperCase()] || (country ? 'USD' : 'EUR');
const digits = currency => { try { return new Intl.NumberFormat('en', {style:'currency', currency}).resolvedOptions().maximumFractionDigits; } catch { return 2; } };

// Equivalente al precio base: el euro se mantiene exacto; el resto se redondea a un importe cómodo.
export function priceIn(currency, rates = fallbackRates) {
  if (currency === 'EUR') return PRO_PRICE_EUR;
  const rate = Number(rates[currency]);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const raw = PRO_PRICE_EUR * rate;
  if (raw >= 1000) { const step = 10 ** (Math.floor(Math.log10(raw)) - 2); return Math.round(raw / step) * step; }
  return digits(currency) === 0 || raw >= 100 ? Math.round(raw) : Math.round(raw * 10) / 10;
}
export function pricesFor(rates = fallbackRates) {
  const prices = {};
  for (const currency of supportedCurrencies) { const value = priceIn(currency, rates); if (value) prices[currency] = value; }
  return prices;
}

// Respaldo en el navegador cuando el servidor no puede deducir el país.
export function regionFromLocale(locale) {
  const match = /^[a-z]{2,3}[-_]([A-Za-z]{2})\b/.exec(String(locale || ''));
  return match ? match[1].toUpperCase() : null;
}
const zones = {
  'Europe/Madrid':'ES', 'Atlantic/Canary':'ES', 'Europe/Paris':'FR', 'Europe/Berlin':'DE', 'Europe/Rome':'IT', 'Europe/Lisbon':'PT', 'Europe/Amsterdam':'NL', 'Europe/Brussels':'BE', 'Europe/Vienna':'AT', 'Europe/Dublin':'IE', 'Europe/Athens':'GR', 'Europe/Helsinki':'FI',
  'Europe/London':'GB', 'Europe/Zurich':'CH', 'Europe/Stockholm':'SE', 'Europe/Oslo':'NO', 'Europe/Copenhagen':'DK', 'Europe/Warsaw':'PL', 'Europe/Prague':'CZ', 'Europe/Budapest':'HU', 'Europe/Bucharest':'RO', 'Europe/Sofia':'BG', 'Europe/Istanbul':'TR', 'Europe/Kyiv':'UA', 'Europe/Kiev':'UA',
  'America/New_York':'US', 'America/Chicago':'US', 'America/Denver':'US', 'America/Los_Angeles':'US', 'America/Phoenix':'US', 'America/Anchorage':'US', 'Pacific/Honolulu':'US', 'America/Toronto':'CA', 'America/Vancouver':'CA', 'America/Halifax':'CA', 'America/Edmonton':'CA',
  'America/Mexico_City':'MX', 'America/Monterrey':'MX', 'America/Cancun':'MX', 'America/Bogota':'CO', 'America/Lima':'PE', 'America/Santiago':'CL', 'America/Argentina/Buenos_Aires':'AR', 'America/Buenos_Aires':'AR', 'America/Montevideo':'UY', 'America/Sao_Paulo':'BR', 'America/Caracas':'VE', 'America/Guayaquil':'EC', 'America/Panama':'PA', 'America/Costa_Rica':'CR', 'America/La_Paz':'BO', 'America/Asuncion':'PY', 'America/Guatemala':'GT', 'America/Santo_Domingo':'DO',
  'Asia/Tokyo':'JP', 'Asia/Seoul':'KR', 'Asia/Shanghai':'CN', 'Asia/Hong_Kong':'HK', 'Asia/Taipei':'TW', 'Asia/Singapore':'SG', 'Asia/Bangkok':'TH', 'Asia/Kuala_Lumpur':'MY', 'Asia/Jakarta':'ID', 'Asia/Manila':'PH', 'Asia/Ho_Chi_Minh':'VN', 'Asia/Kolkata':'IN', 'Asia/Calcutta':'IN', 'Asia/Dubai':'AE', 'Asia/Riyadh':'SA', 'Asia/Jerusalem':'IL',
  'Australia/Sydney':'AU', 'Australia/Melbourne':'AU', 'Australia/Brisbane':'AU', 'Australia/Perth':'AU', 'Pacific/Auckland':'NZ', 'Africa/Johannesburg':'ZA', 'Africa/Lagos':'NG', 'Africa/Cairo':'EG', 'Africa/Casablanca':'MA'
};
export const regionFromTimeZone = zone => zones[zone] || null;
