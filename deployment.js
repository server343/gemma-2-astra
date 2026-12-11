export function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const expected = process.env.APP_ORIGIN || 'http://' + req.headers.host;
  return origin === expected;
}
