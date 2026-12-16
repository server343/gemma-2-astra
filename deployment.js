export function allowedOrigin(req) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-astra-request'] !== '1') return false;
  return true;
}

export function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

// Detrás de un proxy (Render, Fly...) todas las peticiones llegan desde la misma dirección:
// se usa la cabecera X-Forwarded-For, saltando TRUST_PROXY_HOPS entradas desde la derecha.
export function clientAddress(req) {
  // Render y otros proveedores delante de Cloudflare indican la dirección real del visitante en estas cabeceras.
  const direct = String(req.headers['cf-connecting-ip'] || req.headers['true-client-ip'] || '').trim();
  if (direct) return direct;
  const hops = Math.max(1, Number(process.env.TRUST_PROXY_HOPS || 1));
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(part => part.trim()).filter(Boolean);
  return forwarded.length ? forwarded[Math.max(0, forwarded.length - hops)] : req.socket?.remoteAddress || 'local';
}
