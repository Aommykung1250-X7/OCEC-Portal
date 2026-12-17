import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../server/index.js';
import { getPool } from '../server/db.js';
import { proxyPolicy } from '../server/config.js';
import { seed } from '../server/seed.js';

const url = process.env.TEST_DATABASE_URL;
test('OCEC-02 public lookup keeps names literal and separates client quotas behind trusted ingress', {
  skip: url ? false : 'Requires a disposable local test database',
}, async t => {
  const target = new URL(url);
  assert.equal(process.env.DATABASE_URL, url);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) && target.pathname.includes('test'));
  t.after(() => getPool().end());
  await seed();
  const trustedProxies = proxyPolicy({
    APP_ORIGIN: 'https://portal.example', RAILWAY_PUBLIC_DOMAIN: 'portal.example', RAILWAY_TRUST_EDGE: 'true',
  });
  const app = buildApp({ logger: false, trustedProxies });
  t.after(() => app.close());
  const search = (ip, candidateName) => app.inject({
    method: 'POST', url: '/api/public/final-eligibility/search', remoteAddress: '100.64.0.2',
    headers: { 'x-forwarded-for': ip }, payload: { candidateName },
  });
  const name = "O'Connor & Smith";
  for (let index = 0; index < 15; index++) {
    const result = await search('198.51.100.1', name);
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.json(), { choices: [] });
  }
  const blocked = await search('198.51.100.1', name.toUpperCase());
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers['retry-after'], '900');
  assert.equal((await search('198.51.100.2', name)).statusCode, 200);
  for (let index = 0; index < 44; index++) {
    assert.equal((await search('198.51.100.1', 'Test applicant ' + index)).statusCode, 200);
  }
  assert.equal((await search('198.51.100.1', 'Another applicant')).statusCode, 429);
  assert.equal((await search('198.51.100.2', 'Another applicant')).statusCode, 200);
});
