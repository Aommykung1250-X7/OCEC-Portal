import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createBucketUploadUrl } from '../server/objectBucket.js';

test('Railway PUT credentials sign the single object key, exact MIME, length, checksum and expiry', async (context) => {
  const settings = {
    PORTAL_BUCKET_ENDPOINT: 'https://t3.storageapi.dev',
    PORTAL_BUCKET_NAME: 'private-ocec-test',
    PORTAL_BUCKET_ACCESS_KEY_ID: 'not-a-real-access-key',
    PORTAL_BUCKET_SECRET_ACCESS_KEY: 'not-a-real-secret',
    PORTAL_BUCKET_REGION: 'auto',
    PORTAL_BUCKET_URL_STYLE: 'virtual',
    PORTAL_BUCKET_MOCK_DIR: '',
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const bytes = Buffer.from('%PDF-sample');
  const key = `ocec/incoming/${randomUUID()}`;
  const checksum = createHash('sha256').update(bytes);
  const sha256 = checksum.copy().digest('hex');
  const grant = await createBucketUploadUrl({
    key, sha256, mimeType: 'application/pdf', byteLength: bytes.length, seconds: 300,
  });
  const signed = new URL(grant.url);
  assert.equal(signed.origin, 'https://private-ocec-test.t3.storageapi.dev');
  assert.equal(signed.pathname, `/${key}`);
  assert.equal(signed.searchParams.get('X-Amz-Expires'), '300');
  assert.deepEqual(new Set(signed.searchParams.get('X-Amz-SignedHeaders').split(';')),
    new Set(['content-length', 'content-type', 'host', 'x-amz-checksum-sha256']));
  assert.deepEqual(grant.headers, { 'content-type': 'application/pdf', 'x-amz-checksum-sha256': checksum.digest('base64') });
});
