// Almacén persistente para servidores sin disco (por ejemplo, Render gratuito).
// Habla con cualquier Redis compatible con la API REST de Upstash y ofrece la misma interfaz
// que Netlify Blobs, de modo que cuentas, sesiones y conversaciones usan el mismo código en los dos despliegues.
import { randomUUID } from 'node:crypto';

// Escritura condicional atómica: solo guarda si la versión (etag) actual coincide.
export const compareAndSet = "local cur=redis.call('GET',KEYS[1]); if not cur then return 0 end; local ok,doc=pcall(cjson.decode,cur); if not ok or doc.e~=ARGV[2] then return 0 end; if tonumber(ARGV[3])>0 then redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[3]) else redis.call('SET',KEYS[1],ARGV[1]) end; return 1";

const lifetime = key => key.startsWith('limits/') ? 180 : key.startsWith('sessions/') ? 8 * 86400 : 0;
const escapeGlob = text => text.replace(/[\\*?\[\]]/g, '\\$&');

export function createKvStore({url, token, prefix = 'astra:', fetchImpl = fetch}) {
  async function call(...command) {
    const response = await fetchImpl(url, {
      method:'POST',
      headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
      body:JSON.stringify(command),
      signal:AbortSignal.timeout(10_000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.error) throw Object.assign(new Error('Almacén no disponible'), {code:'KV_' + (response.status || 'ERROR')});
    return body.result;
  }
  const decode = raw => { const value = JSON.parse(raw); return {data:value.d, etag:value.e}; };
  return {
    async get(key) {
      const raw = await call('GET', prefix + key);
      return raw == null ? null : decode(raw).data;
    },
    async getWithMetadata(key) {
      const raw = await call('GET', prefix + key);
      return raw == null ? null : decode(raw);
    },
    async setJSON(key, data, options = {}) {
      const etag = randomUUID();
      const value = JSON.stringify({e:etag, d:data});
      const seconds = lifetime(key);
      if (options.onlyIfNew) {
        const result = await call('SET', prefix + key, value, 'NX', ...(seconds ? ['EX', String(seconds)] : []));
        return result === 'OK' ? {modified:true, etag} : {modified:false};
      }
      if (options.onlyIfMatch) {
        const result = await call('EVAL', compareAndSet, '1', prefix + key, value, options.onlyIfMatch, String(seconds));
        return Number(result) === 1 ? {modified:true, etag} : {modified:false};
      }
      await call('SET', prefix + key, value, ...(seconds ? ['EX', String(seconds)] : []));
      return {modified:true, etag};
    },
    async delete(key) { await call('DEL', prefix + key); },
    async *list({prefix:wanted = ''} = {}) {
      let cursor = '0';
      const seen = new Set();
      do {
        const [next, keys] = await call('SCAN', cursor, 'MATCH', escapeGlob(prefix + wanted) + '*', 'COUNT', '200');
        cursor = String(next);
        const blobs = keys.filter(key => !seen.has(key) && seen.add(key)).map(key => ({key:key.slice(prefix.length)}));
        if (blobs.length) yield {blobs};
      } while (cursor !== '0');
    }
  };
}

export function kvFromEnvironment(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  if (!URL.canParse(url) || (new URL(url).protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(new URL(url).hostname))) throw new Error('La URL del almacén (UPSTASH_REDIS_REST_URL) debe empezar por https://.');
  return createKvStore({url, token});
}
