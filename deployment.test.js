import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedOrigin } from './deployment.js';

test('all origins are allowed while Astra requests still require the app header', () => {
  const req = origin => ({
    method: 'POST',
    headers: {
      origin,
      host: 'internal.service',
      'x-astra-request': '1'
    }
  });
  assert.equal(allowedOrigin(req('https://app.example.com')), true);
  assert.equal(allowedOrigin(req('https://evil.example')), true);
  assert.equal(allowedOrigin({
    ...req('https://evil.example'),
    headers: {...req('https://evil.example').headers, 'sec-fetch-site': 'cross-site'}
  }), true);
  assert.equal(allowedOrigin({
    method: 'POST',
    headers: {origin:'https://evil.example'}
  }), false);
});
