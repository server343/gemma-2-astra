export default async () => Response.json({
  error: 'El servicio de cuentas y chat todavía no está configurado en este alojamiento. Contacta con el administrador.'
}, {
  status: 503,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
