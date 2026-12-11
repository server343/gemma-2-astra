import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from './router.js';
// Every request is mocked: tests never need or use production credentials.
process.env.OPENROUTER_API_KEY = 'test-only';
delete process.env.NVIDIA_API_KEY;
delete process.env.GROQ_API_KEY;

const primary = 'google/gemma-4-31b-it:free';
const backup = 'google/gemma-4-26b-a4b-it:free';
const visual = 'nvidia/nemotron-3.5-super-vl:free';
const messages = [{ role: 'user', content: 'Hola' }];
const signal = new AbortController().signal;
const limit = () => Response.json({ error: { code: 429 } }, { status: 429, headers: { 'Retry-After': '10' } });
const success = model => Response.json({ model, choices: [{ message: { content: 'Hola' } }] });

test('mantiene el orden, respeta Retry-After y recupera el principal', async () => {
  const calls = [];
  let time = 0;
  const complete = createRouter(async (_, options) => {
    const { model } = JSON.parse(options.body);
    calls.push(model);
    return calls.length === 1 ? limit() : success(model);
  }, () => time);
  assert.equal((await complete(messages, signal)).model, backup);
  await complete(messages, signal);
  time = 10_000;
  await complete(messages, signal);
  assert.deepEqual(calls, [primary, backup, backup, primary]);
});

for (const images of [true, false]) {
  test('recorre las rutas compatibles y atribuye el modelo real con imágenes=' + images, async () => {
    const calls = [];
    const parts = [{ type: 'file', file: { filename: 'prueba.pdf', file_data: 'data:application/pdf;base64,JVBERg==' } }];
    if (images) parts.push({type:'image_url', image_url:{url:'data:image/png;base64,iVBORw=='}});
    const history = [{ role: 'user', content: parts }, { role: 'assistant', content: 'OK' }, ...messages];
    const complete = createRouter(async (_, options) => {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.messages.slice(1), history);
      assert.equal(body.plugins[0].pdf.engine, 'pdf-text');
      calls.push(body.model);
      return body.model === 'openrouter/free' ? success('provider/actual') : limit();
    });
    assert.deepEqual(await complete(history, signal), { text:'Hola', model:'provider/actual' });
    assert.deepEqual(calls, [primary, backup, visual, ...(images ? [] : ['nvidia/nemotron-3-ultra-550b-a55b:free','nvidia/nemotron-3.5-lightning:free']), 'openrouter/free']);
  });
}

test('detiene el turno ante cuota de cuenta y errores de credenciales', async () => {
  for (const code of [429, 401, 402, 403]) {
    let calls = 0;
    const complete = createRouter(async () => {
      calls++;
      return Response.json({ error: { code, message: 'Rate limit exceeded: free-models-per-day.' } }, { status: code });
    });
    await assert.rejects(complete(messages, signal));
    if (code === 429) await assert.rejects(complete(messages, signal), { status:429 });
    assert.equal(calls, code === 429 ? 2 : 1);
  }
});

test('devuelve 429 al agotar todas las rutas', async () => {
  let calls = 0;
  const complete = createRouter(async () => { calls++; return limit(); });
  await assert.rejects(complete(messages, signal), { status:429 });
  await assert.rejects(complete(messages, signal), { status:429 });
  assert.equal(calls, 6);
});

test('ofrece la búsqueda solo al activarla, también en la ruta de respaldo', async () => {
  const calls = [];
  const complete = createRouter(async (_, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    return calls.length === 2 ? limit() : success(body.model);
  });
  assert.equal((await complete(messages, signal)).web, undefined);
  assert.equal(calls[0].tools, undefined);
  assert.equal((await complete(messages, signal, true)).web, undefined);
  for (const body of calls.slice(1)) assert.deepEqual(body.tools, [{ type:'openrouter:web_search' }]);
  assert.equal(calls.length, 3);
});

test('conserva citas válidas únicas y distingue ejecución de disponibilidad', async () => {
  const cite = url => ({type:'url_citation', url_citation:{url,title:'Referencia'}});
  for (const [count, annotations, expected] of [
    [0, [], undefined],
    [1, [], {sources:[]}],
    [undefined, [cite('https://example.org/'), cite('https://example.org/'), cite('javascript:void(0)')],
      {sources:[{url:'https://example.org/',title:'Referencia'}]}]
  ]) {
    const complete = createRouter(async () => Response.json({
      choices:[{message:{content:'Texto con [enlace](https://example.org/)', annotations}}],
      usage:{server_tool_use_details:{web_search_requests:count}}
    }));
    assert.deepEqual((await complete(messages, signal, true)).web, expected);
  }
});
