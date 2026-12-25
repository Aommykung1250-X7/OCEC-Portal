import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { app } from '../server/index.js';
import { getPool } from '../server/db.js';
import { migrate } from '../server/migrate.js';

test('team report columns are shared between admins, versioned, and inaccessible to applicants', {
  skip: !process.env.TEST_DATABASE_URL && 'Use npm run test:db',
}, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.includes('test'));
  process.env.DATABASE_URL = url.href;
  app.log.level = 'silent';
  t.after(async () => {
    await app.close();
    await getPool().end();
  });
  await migrate({ silent: true });
  const path = '/api/admin/reports/templates';
  const emails = [0, 1, 2].map(() => randomUUID() + '@example.test');
  process.env.ADMIN_EMAILS = emails.slice(0, 2).join(',');
  const [author, teammate, applicant] = await Promise.all(emails.map(async email => {
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const hash = createHash('sha256').update(token).digest('hex');
    await getPool().query(`WITH u AS (
      INSERT INTO users(google_sub,email,display_name) VALUES($1,$1,'Test') RETURNING id
    ) INSERT INTO sessions(token_hash,user_id,expires_at) SELECT $2,id,now()+interval '1 hour' FROM u`, [email, hash]);
    return (method, payload, suffix = '') => app.inject({
      method, url: path + suffix, payload, headers: { cookie: 'ocec_session=' + token },
    });
  }));
  const input = { name: randomUUID(), columns: ['grade', 'first', 'school'] };
  assert.equal((await applicant('GET')).statusCode, 403);
  assert.equal((await applicant('POST', input)).statusCode, 403);
  const created = await author('POST', { ...input, filters: { year: '2026' } });
  assert.equal(created.statusCode, 200);
  const item = created.json();
  const suffix = '/' + item.id;
  assert.deepEqual((await teammate('GET')).json().templates.find(t => t.id === item.id),
    { ...input, id: item.id, revision: 1 });
  const change = { ...input, columns: ['last'], revision: 1 };
  assert.equal((await teammate('PUT', change, suffix)).statusCode, 200);
  assert.equal((await author('PUT', change, suffix)).statusCode, 409);
  assert.equal((await teammate('DELETE', { revision: 2 }, suffix)).statusCode, 200);
  assert.ok(!(await author('GET')).json().templates.some(t => t.id === item.id));
});
