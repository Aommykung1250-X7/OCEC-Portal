import { reviewPdf } from './uploadFixtures.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import { getPool, transaction } from '../server/db.js';
import { migrate } from '../server/migrate.js';
import { readBucketObject, storeMockBucketUpload } from '../server/objectBucket.js';
import { cleanupStagedUploads, consumeStagedFile, prepareStagedFile, registerStagedUploadRoutes } from '../server/stagedUploads.js';

const testUrl = process.env.TEST_DATABASE_URL;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const pdf = reviewPdf();

if (!testUrl) {
  test('staged upload tests require a disposable local PostgreSQL database', { skip: 'Use TEST_DATABASE_URL' }, () => {});
} else {
  const db = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) || !db.pathname.toLowerCase().includes('test')
    || (process.env.DATABASE_URL && process.env.DATABASE_URL !== testUrl)) {
    throw new Error('TEST_DATABASE_URL must match the connection and point to a local test database');
  }
  process.env.DATABASE_URL = testUrl;
  const app = Fastify();
  let owner;
  let differentOwner;
  let mockDirectory;
  const envNames = ['NODE_ENV', 'PORTAL_STAGED_UPLOADS_ENABLED', 'PORTAL_BUCKET_MOCK_DIR'];
  const oldEnv = Object.fromEntries(envNames.map((key) => [key, process.env[key]]));

  async function createOwner() {
    const id = randomUUID();
    const user = await getPool().query(`INSERT INTO users(google_sub,email,display_name)
      VALUES($1,$2,'Staging Test Owner') RETURNING id`, [id, `${id}@example.test`]);
    const token = randomBytes(32).toString('base64url');
    await getPool().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [digest(token), user.rows[0].id]);
    return { id: user.rows[0].id, cookie: `ocec_session=${token}` };
  }

  async function grant({
    cookie = owner.cookie, bytes = pdf, kind = 'slip', mimeType = 'application/pdf',
    purpose = 'registration', replacementToken, ...override
  } = {}) {
    return app.inject({
      method: 'POST', url: '/api/uploads/staged', headers: { cookie },
      payload: { purpose, kind, fileName: 'test-document.pdf', mimeType, byteLength: bytes.length, sha256: digest(bytes), replacementToken, ...override },
    });
  }

  async function stage(input) {
    const result = await grant(input);
    assert.equal(result.statusCode, 200, result.body);
    const signed = result.json();
    const uploaded = await app.inject({
      method: 'PUT', url: signed.url, headers: signed.headers, payload: input?.bytes || pdf,
    });
    assert.equal(uploaded.statusCode, 204, uploaded.body);
    return signed.id;
  }

  async function expire(ids) {
    await getPool().query("UPDATE staged_uploads SET expires_at=now()-interval '6 minutes' WHERE id=ANY($1::uuid[])", [ids]);
  }

  test.before(async () => {
    mockDirectory = await mkdtemp(join(tmpdir(), 'ocec-staged-test-'));
    Object.assign(process.env, { NODE_ENV: 'test', PORTAL_STAGED_UPLOADS_ENABLED: 'true', PORTAL_BUCKET_MOCK_DIR: mockDirectory });
    await migrate({ silent: true });
    owner = await createOwner();
    differentOwner = await createOwner();
    registerStagedUploadRoutes(app);
    await app.ready();
  });

  test.after(async () => {
    await app.close();
    await getPool().end();
    if (mockDirectory) await rm(mockDirectory, { force: true, recursive: true });
    for (const key of envNames) {
      if (oldEnv[key] === undefined) delete process.env[key];
      else process.env[key] = oldEnv[key];
    }
  });

  test('grant requires an owner and bounds size, MIME and signed PUT headers before sealing', async () => {
    assert.equal((await grant({ cookie: '' })).statusCode, 401);
    assert.equal((await grant({ kind: 'photo' })).statusCode, 400);
    assert.equal((await grant({ byteLength: 10 * 1024 * 1024 + 1 })).statusCode, 400);
    const minted = await grant();
    assert.equal(minted.statusCode, 200, minted.body);
    assert.equal(minted.headers['cache-control'], 'no-store');
    const signed = minted.json();
    const { rows: [ttl] } = await getPool().query(
      'SELECT extract(epoch from expires_at - now())::int AS seconds FROM staged_uploads WHERE id=$1', [signed.id]);
    assert.ok(ttl.seconds > 7170 && ttl.seconds <= 7200);
    assert.ok(new Date(signed.expiresAt).getTime() - Date.now() <= 300000);
    const alteredLength = await app.inject({ method: 'PUT', url: signed.url, headers: signed.headers, payload: pdf.subarray(1) });
    assert.equal(alteredLength.statusCode, 403);
    const alteredBytes = await app.inject({ method: 'PUT', url: signed.url, headers: signed.headers, payload: Buffer.alloc(pdf.length) });
    assert.equal(alteredBytes.statusCode, 400);
    await assert.rejects(
      prepareStagedFile({ uploadId: signed.id, ownerId: owner.id, kind: 'slip' }),
      { code: 'STAGED_UPLOAD_MISSING' },
    );
    const fakePdf = Buffer.from('%PDF-1.7\ncorrupt staging content\n%%EOF');
    const fakeId = await stage({ bytes: fakePdf });
    await assert.rejects(
      prepareStagedFile({ uploadId: fakeId, ownerId: owner.id, kind: 'slip' }),
      { code: 'INVALID_STAGED_UPLOAD' },
    );
  });

  test('prepared bytes are bound to their owner and kind and retained across transaction rollback', async () => {
    const uploadId = await stage();
    const input = { uploadId, ownerId: owner.id, kind: 'slip' };
    await assert.rejects(prepareStagedFile({ ...input, ownerId: differentOwner.id }), { code: 'STAGED_UPLOAD_EXPIRED' });
    await assert.rejects(prepareStagedFile({ ...input, kind: 'photo' }), { code: 'STAGED_UPLOAD_EXPIRED' });
    const [prepared, concurrent] = await Promise.all([prepareStagedFile(input), prepareStagedFile(input)]);
    assert.deepEqual(concurrent, prepared);
    const changed = Buffer.from('%PDF-1.7\nchanged staging content\n%%EOF');
    // Even a privileged rewrite to the incoming object cannot alter the sealed copy.
    await storeMockBucketUpload(`ocec/incoming/${uploadId}`, changed, 'application/pdf', digest(changed));
    assert.deepEqual(await readBucketObject(prepared.key, pdf.length), pdf);
    await assert.rejects(transaction(async (client) => {
      await consumeStagedFile(client, prepared);
      throw new Error('rollback this submission');
    }), /rollback this submission/);
    await transaction((client) => consumeStagedFile(client, prepared));
    await assert.rejects(transaction((client) => consumeStagedFile(client, prepared)), { code: 'STAGED_UPLOAD_CONSUMED' });
    assert.deepEqual(await prepareStagedFile(input), prepared);

    const abandonedId = await stage();
    const abandoned = await prepareStagedFile({ ...input, uploadId: abandonedId });
    await expire([uploadId, abandonedId]);
    assert.deepEqual(await cleanupStagedUploads(), { attempted: 2, failures: 0 });
    await assert.rejects(readBucketObject(`ocec/incoming/${uploadId}`, pdf.length), { code: 'BUCKET_OBJECT_NOT_FOUND' });
    await assert.rejects(readBucketObject(abandoned.key, pdf.length), { code: 'BUCKET_OBJECT_NOT_FOUND' });
    await assert.rejects(prepareStagedFile({ ...input, uploadId: abandonedId }), { code: 'STAGED_UPLOAD_EXPIRED' });
    assert.deepEqual(await readBucketObject(prepared.key, pdf.length), pdf);
    assert.deepEqual(await cleanupStagedUploads(), { attempted: 0, failures: 0 });
  });

  test('replacement grants require an active token and can only be sealed within its scope', async () => {
    const pool = getPool();
    const applicant = await pool.query(`INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
      VALUES('QA','Applicant','2015-01-01','QA School','qa@example.test','0812345678') RETURNING id`);
    const application = await pool.query(`INSERT INTO applications(applicant_id,owner_user_id,source,status,registration_total_satang)
      VALUES($1,$2,'self','slip_issue',75500) RETURNING id`, [applicant.rows[0].id, owner.id]);
    const payment = await pool.query('INSERT INTO payments(application_id,expected_satang) VALUES($1,75500) RETURNING id', [application.rows[0].id]);
    const replacementToken = randomBytes(32).toString('base64url');
    const otherToken = randomBytes(32).toString('base64url');
    await pool.query(`INSERT INTO slip_replacement_tokens(token_hash,payment_id,recipient_email,expires_at)
      VALUES($1,$2,'qa@example.test',now()+interval '1 hour')`, [digest(replacementToken), payment.rows[0].id]);
    const replacement = { purpose: 'slip-replacement', cookie: '', replacementToken };
    assert.equal((await grant({ ...replacement, replacementToken: otherToken })).statusCode, 410);
    assert.equal((await grant({ ...replacement, kind: 'photo' })).statusCode, 400);
    const uploadId = await stage(replacement);
    await assert.rejects(prepareStagedFile({ uploadId, replacementToken: otherToken, kind: 'slip' }), { code: 'STAGED_UPLOAD_EXPIRED' });
    const prepared = await prepareStagedFile({ uploadId, replacementToken, kind: 'slip' });
    assert.equal(prepared.ownerScope, `replacement:${digest(replacementToken)}`);
    await pool.query('UPDATE slip_replacement_tokens SET used_at=now() WHERE token_hash=$1', [digest(replacementToken)]);
    assert.equal((await grant(replacement)).statusCode, 410);
  });
}
