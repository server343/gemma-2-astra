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

test('the Dockerfile copies every server-side module that server.js imports (directly or transitively)', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const { dirname, join, normalize } = await import('node:path');
  const docker = readFileSync(new URL('./Dockerfile', import.meta.url), 'utf8');
  const copied = docker.split('\n').filter(line => line.startsWith('COPY ') && !line.includes('--from')).flatMap(line => {
    const parts = line.split(/\s+/).slice(1, -1);
    return parts;
  });
  const covers = file => copied.some(entry => entry === file || (entry.endsWith('/') && file.startsWith(entry.replace(/^\.\//, ''))));
  const seen = new Set(), missing = [], queue = ['server.js'];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!covers(file)) missing.push(file);
    for (const match of readFileSync(new URL('./' + file, import.meta.url), 'utf8').matchAll(/(?:from\s+|import\s*\()\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = normalize(join(dirname(file), match[1])).replace(/\\/g, '/');
      if (existsSync(new URL('./' + target, import.meta.url))) queue.push(target);
    }
  }
  assert.deepEqual(missing, [], 'faltan en el Dockerfile: ' + missing.join(', '));
});
