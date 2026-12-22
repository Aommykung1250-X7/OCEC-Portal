import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../server/index.js';

function fixture(t, options = {}) {
  const app = buildApp({ logger: false, ...options });
  t.after(() => app.close());
  return app;
}

test('direct connections use the socket address for per-client limits', async (t) => {
  const app = fixture(t, { trustedProxies: false });
  app.get('/api/test/ip', async request => request.ip);
  const response = await app.inject({ url: '/api/test/ip', remoteAddress: '192.0.2.7',
    headers: { 'x-forwarded-for': '192.0.2.44' } });
  assert.equal(response.body, '192.0.2.7');
});

test('trusted ingress stops at the first untrusted client', async (t) => {
  const app = fixture(t, { trustedProxies: ['192.0.2.7/32'] });
  app.get('/api/test/ip', async request => request.ip);
  const response = await app.inject({ url: '/api/test/ip', remoteAddress: '192.0.2.7',
    headers: { 'x-forwarded-for': '192.0.2.44, 198.51.100.8' } });
  assert.equal(response.body, '198.51.100.8');
});

test('OCEC-09 constraint errors preserve status without database details in responses or logs', async (t) => {
  const lines = [];
  const app = fixture(t, { logger: { stream: { write: line => lines.push(line) } } });
  app.get('/api/test/db/:code', async request => {
    throw Object.assign(new Error('private_constraint_name'), { code: request.params.code });
  });
  for (const [code, status] of [['23505',409], ['23503',400], ['23514',400]]) {
    const response = await app.inject('/api/test/db/' + code);
    assert.equal(response.statusCode, status);
    assert.doesNotMatch(response.body + lines.join(''), /private_constraint_name/);
  }
});

test('admin responses prevent storage and cross-origin framing', async (t) => {
  const app = fixture(t);
  const response = await app.inject('/api/admin/applications');
  assert.equal(response.statusCode, 401);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'self'/);
});

test('browser writes reject foreign origins before logout and allow the portal', async (t) => {
  const app = fixture(t, { appOrigin: 'https://portal.example' });
  const logout = headers => app.inject({ method: 'POST', url: '/api/auth/logout', headers });
  for (const headers of [{ origin: 'https://other.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
    const response = await logout(headers);
    assert.equal(response.statusCode, 403);
    assert.equal(response.headers['set-cookie'], undefined);
  }
  assert.equal((await logout({ origin: 'https://portal.example' })).statusCode, 200);
});

test('HTTPS origins set Secure on session and Final cookies regardless of scheme case', async (t) => {
  const { finalGrantCookie } = await import('../server/finalEligibility.js');
  const previous = process.env.APP_ORIGIN;
  t.after(() => {
    if (previous === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previous;
  });
  process.env.APP_ORIGIN = 'HTTPS://portal.example';
  const app = fixture(t);
  const response = await app.inject({ method: 'POST', url: '/api/auth/logout' });
  for (const cookie of [response.headers['set-cookie'], finalGrantCookie('test')]) {
    assert.match(cookie, /; Secure/);
    assert.match(cookie, /; HttpOnly; SameSite=Lax/);
  }
});

test('OCEC-12 only the owner and administrators can access an account application', async () => {
  const { canAccessApplication } = await import('../server/applicationAccess.js');
  const application = { owner_user_id: 'owner', contact_email: 'shared@example.test' };
  assert.equal(canAccessApplication(application, null), false);
  assert.equal(canAccessApplication(application, { id: 'other', email: application.contact_email }), false);
  assert.equal(canAccessApplication(application, { id: 'owner' }), true);
  assert.equal(canAccessApplication(application, { id: 'admin', is_admin: true }), true);
});

test('HTML responses restrict framing and public cache overrides still work', async (t) => {
  const app = fixture(t);
  app.get('/test-page', async (_, reply) => reply.type('text/html').send('<p>Portal</p>'));
  app.get('/api/test/public', async (_, reply) => reply.header('Cache-Control', 'public, max-age=60').send('ok'));
  const page = await app.inject('/test-page');
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'self'/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal((await app.inject('/api/test/public')).headers['cache-control'], 'public, max-age=60');
});

test('HTTPS deployment sets HSTS and restricts scripts to the portal', async t => {
  const app = fixture(t, { appOrigin: 'https://portal.example' });
  const result = await app.inject('/api/auth/me');
  assert.equal(result.headers['strict-transport-security'], 'max-age=31536000');
  assert.match(result.headers['content-security-policy'], /script-src 'self'(;|$)/);
  const local = fixture(t, { appOrigin: 'http://localhost:3001' });
  assert.equal((await local.inject('/api/auth/me')).headers['strict-transport-security'], undefined);
});

test('proxy settings accept specific addresses and reject global or malformed ranges', async () => {
  const { trustedProxyAddresses } = await import('../server/config.js');
  assert.deepEqual(trustedProxyAddresses(''), []);
  assert.deepEqual(trustedProxyAddresses('192.0.2.1, 2001:db8::/48'), ['192.0.2.1', '2001:db8::/48']);
  for (const spec of ['0.0.0.0/0', '::/0', 'true', '192.0.2.1/33', '192.0.2.1,', '::1/129']) {
    assert.throws(() => trustedProxyAddresses(spec), /TRUSTED_PROXY_CIDRS/);
  }
});

test('Railway one-hop trust requires an explicit opt-in and matching public origin', async t => {
  const { proxyPolicy } = await import('../server/config.js');
  const env = { APP_ORIGIN: 'https://portal.example', RAILWAY_PUBLIC_DOMAIN: 'portal.example' };
  assert.equal(proxyPolicy(env), false);
  env.RAILWAY_TRUST_EDGE = 'true';
  assert.equal(proxyPolicy({ ...env, APP_ORIGIN: 'https://other.example' }), false);
  assert.deepEqual(proxyPolicy({ ...env, TRUSTED_PROXY_CIDRS: '192.0.2.1' }), ['192.0.2.1']);
  const trust = proxyPolicy(env);
  assert.equal(trust('192.0.2.1', 0), false);
  assert.equal(trust('100.64.0.2', 1), false);
  assert.equal(trust('::ffff:100.64.0.2', 0), true);
  const app = fixture(t, { trustedProxies: proxyPolicy(env) });
  app.get('/api/test/ip', async request => request.ip);
  const result = await app.inject({ url: '/api/test/ip', remoteAddress: '100.64.0.2',
    headers: { 'x-forwarded-for': '192.0.2.44, 198.51.100.8' } });
  assert.equal(result.body, '198.51.100.8');
});

test('production font preloads serve WOFF2 with immutable caching through Fastify', async (t) => {
  const { existsSync } = await import('node:fs');
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) return t.skip('Build the frontend first');
  const app = fixture(t);
  const html = await app.inject('/');
  const fonts = [...html.body.matchAll(/href="(\/assets\/[^"]+\.woff2)"/g)];
  assert.equal(fonts.length, 2);
  for (const [, url] of fonts) {
    const file = await app.inject(url);
    assert.equal(file.statusCode, 200);
    assert.equal(file.rawPayload.subarray(0, 4).toString(), 'wOF2');
    assert.match(file.headers['cache-control'], /immutable/);
  }
});
