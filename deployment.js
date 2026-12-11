export function allowedOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-astra-request'] !== '1') return false;
  if (!origin) return true;
  const allowed = new Set((process.env.APP_ORIGIN || '').split(',').map(value => value.trim()).filter(Boolean));
  // El origen que sirve la propia petición siempre es válido: cubre las
  // vistas previas de despliegue, las ramas y los dominios personalizados
  // sin necesidad de configurar cada URL.
  const host = (req.headers['x-forwarded-host']?.split(',')[0]?.trim() || req.headers.host || '').toLowerCase();
  const proto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  allowed.add(proto + '://' + host);
  allowed.add('https://' + host);
  if (host === 'localhost' || host.startsWith('localhost:') || host === '127.0.0.1' || host.startsWith('127.0.0.1:')) allowed.add('http://' + host);
  return allowed.has(origin);
}

export function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
