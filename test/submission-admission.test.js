import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import Fastify from 'fastify';
import { submissionAdmission } from '../server/submissionAdmission.js';

test('OCEC-17 rejects a saturated upload before starting its body parser and releases the slot', async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  let parsed = 0;
  let release;
  const holding = new Promise((resolve) => { release = resolve; });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, async (_request, body) => {
    parsed += 1;
    return body;
  });
  app.post('/submit', { onRequest: submissionAdmission({ maxInFlight: 1, maxPerIp: 1 }) },
    async (request) => {
      if (request.body.toString() === 'hold') {
        app.server.emit('test-slot-held');
        await holding;
      }
      return { stored: true };
    });
  const upload = (payload) => app.inject({
    method: 'POST', url: '/submit', headers: { 'content-type': 'application/octet-stream' }, payload,
  });
  const entered = once(app.server, 'test-slot-held');
  const first = Promise.resolve(upload('hold'));
  await entered;
  try {
    const rejected = await upload('second');
    assert.equal(rejected.statusCode, 429);
    assert.equal(rejected.headers['retry-after'], '3');
    assert.equal(parsed, 1);
  } finally {
    release();
  }
  assert.equal((await first).statusCode, 200);
  assert.equal((await upload('retry')).statusCode, 200);
  assert.equal(parsed, 2);
});
