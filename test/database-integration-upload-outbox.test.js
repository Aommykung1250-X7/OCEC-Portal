import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getPool, transaction } from '../server/db.js';
import { enqueueIntegrationJob } from '../server/integrationQueue.js';
import { processIntegrationJob } from '../server/integrationWorker.js';
import { readBucketObject, writeBucketObject } from '../server/objectBucket.js';
import { seed } from '../server/seed.js';

const testUrl = process.env.TEST_DATABASE_URL;
const sample = Buffer.from('local integration upload bytes');
const mimeType = 'image/png';

function encryptRefreshToken() {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY, 'base64'), iv);
  const payload = Buffer.concat([cipher.update('fake-workspace-refresh-token'), cipher.final()]);
  return [iv, cipher.getAuthTag(), payload].map((bytes) => bytes.toString('base64url')).join('.');
}

if (!testUrl) {
  test('OCEC-13 transfer outbox requires an isolated PostgreSQL database', { skip: 'Use npm run test:db' }, () => {});
} else {
  const { hostname, pathname } = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(hostname) || !pathname.includes('test') || process.env.DATABASE_URL !== testUrl) {
    throw new Error('Use a disposable local test database');
  }
  const previousFetch = globalThis.fetch;
  const previousBucket = process.env.PORTAL_BUCKET_MOCK_DIR;
  const mock = { nextId: 0, files: new Map(), uploads: [], renames: [], loseNextResponse: false, blockNextUpload: null, rateLimited: false };
  let tmp;
  let ownerId;
  let applicationId;
  let paymentId;

  test.before(async () => {
    await seed();
    tmp = await mkdtemp(join(tmpdir(), 'ocec-outbox-test-'));
    process.env.PORTAL_BUCKET_MOCK_DIR = tmp;
    const owner = await getPool().query("INSERT INTO users(google_sub,email,display_name) VALUES('outbox-owner','outbox@example.test','Outbox Owner') RETURNING id");
    ownerId = owner.rows[0].id;
    const applicant = await getPool().query(`INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
      VALUES('Outbox','Tester','2017-01-01','QA School','outbox@example.test','0812345678') RETURNING id`);
    applicationId = (await getPool().query(`INSERT INTO applications(applicant_id,owner_user_id,source,registration_total_satang)
      VALUES($1,$2,'self',100) RETURNING id`, [applicant.rows[0].id, ownerId])).rows[0].id;
    paymentId = (await getPool().query(`INSERT INTO payments(application_id,expected_satang) VALUES($1,100) RETURNING id`, [applicationId])).rows[0].id;
    await getPool().query(`INSERT INTO google_workspace_connection(singleton,account_email,encrypted_refresh_token,granted_scopes,
      slip_root_folder_id,certificate_photo_root_folder_id)
      VALUES(true,'outbox-provider@example.test',$1,ARRAY['https://www.googleapis.com/auth/drive.file'],'slip-root','photo-root')`, [encryptRefreshToken()]);
    globalThis.fetch = async (input, options = {}) => {
      const url = new URL(input);
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'demo', expires_in: 3600 });
      if (url.pathname === '/drive/v3/files/generateIds') return Response.json({ ids: [`drive-copy-${++mock.nextId}`] });
      if (url.pathname === '/drive/v3/files') return Response.json({ files: [{ id: 'mock-year-folder' }] });
      if (url.pathname === '/upload/drive/v3/files') {
        const boundary = options.headers['content-type'].split('boundary=')[1];
        const [, metadataPart, dataPart] = options.body.toString().split(`--${boundary}`);
        const metadata = JSON.parse(metadataPart.split('\r\n\r\n')[1]);
        mock.uploads.push(metadata.id);
        if (mock.rateLimited) return new Response(null, { status: 429, headers: { 'retry-after': '180' } });
        if (mock.blockNextUpload) {
          const blocked = mock.blockNextUpload;
          mock.blockNextUpload = null;
          blocked.started.resolve();
          await blocked.continue.promise;
        }
        if (mock.files.has(metadata.id)) return new Response(null, { status: 409 });
        mock.files.set(metadata.id, Buffer.from(dataPart.split('\r\n\r\n')[1].slice(0, -2)));
        if (mock.loseNextResponse) {
          mock.loseNextResponse = false;
          throw new Error('mock upload response lost after commit');
        }
        return Response.json({ id: metadata.id });
      }
      if (url.searchParams.get('alt') === 'media') {
        const id = url.pathname.split('/').at(-1);
        if (!mock.files.has(id)) return new Response(null, { status: 404 });
        return new Response(mock.files.get(id));
      }
      if (options.method === 'PATCH' && url.pathname.startsWith('/drive/v3/files/')) {
        const id = url.pathname.split('/').at(-1);
        const { name } = JSON.parse(options.body);
        mock.renames.push({ id, name });
        return Response.json({ id, name });
      }
      throw new Error(`Unexpected Google request ${url.pathname}`);
    };
  });

  test.after(async () => {
    globalThis.fetch = previousFetch;
    if (previousBucket === undefined) delete process.env.PORTAL_BUCKET_MOCK_DIR;
    else process.env.PORTAL_BUCKET_MOCK_DIR = previousBucket;
    if (tmp) await rm(tmp, { force: true, recursive: true });
    await getPool().end();
  });

  async function stageSlip(version) {
    const uploadId = randomUUID();
    const objectKey = `ocec/sealed/${uploadId}`;
    const checksum = createHash('sha256').update(sample).digest('hex');
    await writeBucketObject(objectKey, sample, mimeType);
    return transaction(async (client) => {
      await client.query(`INSERT INTO staged_uploads(id,owner_scope,kind,purpose,upload_key,object_key,file_name,mime_type,
        byte_length,sha256,expires_at,prepared_at,consumed_at)
        VALUES($1,'outbox-test','slip','registration',$2,$3,'sample.png',$4,$5,$6,now()+interval '1 hour',now(),now())`,
      [uploadId, `ocec/incoming/${uploadId}`, objectKey, mimeType, sample.length, checksum]);
      const { rows } = await client.query(`INSERT INTO payment_slips(payment_id,file_name,mime_type,version,staged_upload_id)
        VALUES($1,'sample.png',$2,$3,$4) RETURNING id`, [paymentId, mimeType, version, uploadId]);
      const targetId = rows[0].id;
      const jobId = await enqueueIntegrationJob(client, 'drive.transfer_upload', { uploadId, targetType: 'slip', targetId }, `drive-transfer:${uploadId}:slip:${targetId}`);
      return { uploadId, objectKey, targetId, jobId };
    });
  }

  const job = async (id) => (await getPool().query('SELECT * FROM integration_jobs WHERE id=$1', [id])).rows[0];
  const latestDriveId = async (target) => (await getPool().query('SELECT drive_file_id FROM payment_slips WHERE id=$1', [target])).rows[0].drive_file_id;
  const retryNow = async (id) => getPool().query("UPDATE integration_jobs SET next_attempt_at=now()-interval '1 second' WHERE id=$1", [id]);
  const cleanup = async (uploadId) => (await getPool().query("SELECT * FROM integration_jobs WHERE dedupe_key=$1", [`bucket-delete:${uploadId}`])).rows[0];

  test('lost Drive response reconciles one file, then Bucket cleanup retries independently', async () => {
    const staged = await stageSlip(1);
    mock.loseNextResponse = true;
    await processIntegrationJob();
    const failed = await job(staged.jobId);
    assert.equal(failed.status, 'failed');
    assert.match(failed.last_error, /response lost/);
    assert.equal(await latestDriveId(staged.targetId), null);
    assert.deepEqual(await readBucketObject(staged.objectKey, sample.length), sample);
    assert.equal(await cleanup(staged.uploadId), undefined);

    await retryNow(staged.jobId);
    await processIntegrationJob();
    assert.equal((await job(staged.jobId)).status, 'completed');
    assert.equal(await latestDriveId(staged.targetId), failed.payload.driveCandidateFileId);
    assert.deepEqual(mock.uploads, [failed.payload.driveCandidateFileId]);
    assert.deepEqual(await readBucketObject(staged.objectKey, sample.length), sample);

    await processIntegrationJob();
    assert.equal((await cleanup(staged.uploadId)).status, 'pending');
    const { loadAdminPaymentSlip } = await import('../server/applications.js');
    assert.deepEqual((await loadAdminPaymentSlip(staged.targetId)).content, sample);
    await getPool().query("UPDATE applications SET status='rejected' WHERE id=$1", [applicationId]);
    const file = join(tmp, staged.objectKey);
    await rename(file, `${file}.backup`);
    await mkdir(file);
    await processIntegrationJob();
    const failedCleanup = await cleanup(staged.uploadId);
    assert.equal(failedCleanup.status, 'failed');
    assert.equal((await getPool().query('SELECT bucket_deleted_at FROM staged_uploads WHERE id=$1', [staged.uploadId])).rows[0].bucket_deleted_at, null);

    await rm(file, { recursive: true });
    await rename(`${file}.backup`, file);
    await retryNow(failedCleanup.id);
    await processIntegrationJob();
    assert.equal((await cleanup(staged.uploadId)).status, 'completed');
    assert.deepEqual(mock.uploads, [failed.payload.driveCandidateFileId]);
    await assert.rejects(readBucketObject(staged.objectKey, sample.length), { code: 'BUCKET_OBJECT_NOT_FOUND' });
  });

  test('a reclaimed worker keeps the same file ID and fences the expired worker', async () => {
    const staged = await stageSlip(2);
    const started = Promise.withResolvers();
    const continuation = Promise.withResolvers();
    mock.blockNextUpload = { started, continue: continuation };
    const oldWorker = processIntegrationJob();
    try {
      await Promise.race([started.promise, oldWorker.then(() => assert.fail('first worker never reached the Drive upload'))]);
      const oldLease = await job(staged.jobId);
      assert.equal(oldLease.status, 'running');
      assert.ok(oldLease.payload.driveCandidateFileId);
      await getPool().query("UPDATE integration_jobs SET locked_at=now()-interval '2 minutes' WHERE id=$1", [staged.jobId]);
      await processIntegrationJob();
      assert.equal(await latestDriveId(staged.targetId), oldLease.payload.driveCandidateFileId);
      continuation.resolve();
      await oldWorker;
      const completed = await job(staged.jobId);
      assert.equal(completed.status, 'completed');
      assert.equal(completed.attempts, 2);
      assert.equal(completed.lease_token, null);
      assert.equal(completed.last_error, null);
      assert.deepEqual(mock.uploads.slice(-2), Array(2).fill(oldLease.payload.driveCandidateFileId));
      assert.equal(mock.files.size, 2);
      await processIntegrationJob();
      assert.equal((await cleanup(staged.uploadId)).status, 'completed');
    } finally {
      continuation.resolve();
      await oldWorker;
    }
  });

  test('Drive rate limits preserve the staged bytes and honor Retry-After', async () => {
    const staged = await stageSlip(3);
    mock.rateLimited = true;
    try {
      await processIntegrationJob();
      const delayed = await job(staged.jobId);
      assert.equal(delayed.status, 'failed');
      assert.match(delayed.last_error, /429/);
      assert.ok(new Date(delayed.next_attempt_at).getTime() - Date.now() > 175_000);
      assert.equal(await latestDriveId(staged.targetId), null);
      assert.deepEqual(await readBucketObject(staged.objectKey, sample.length), sample);
    } finally {
      mock.rateLimited = false;
    }
    await retryNow(staged.jobId);
    await processIntegrationJob();
    assert.ok(await latestDriveId(staged.targetId));
    await processIntegrationJob();
    assert.equal((await cleanup(staged.uploadId)).status, 'completed');
  });

  test('one student photo keeps its staged bytes until every round receives its verified Drive file', async () => {
    const uploadId = randomUUID();
    const objectKey = `ocec/sealed/${uploadId}`;
    const checksum = createHash('sha256').update(sample).digest('hex');
    await writeBucketObject(objectKey, sample, mimeType);
    const targets = await transaction(async (client) => {
      await client.query(`INSERT INTO staged_uploads(id,owner_scope,kind,purpose,upload_key,object_key,file_name,mime_type,
        byte_length,sha256,expires_at,prepared_at,consumed_at)
        VALUES($1,'outbox-test','photo','registration',$2,$3,'student.png',$4,$5,$6,now()+interval '1 hour',now(),now())`,
      [uploadId, `ocec/incoming/${uploadId}`, objectKey, mimeType, sample.length, checksum]);
      const { rows } = await client.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
        SELECT $1,r.id,(SELECT id FROM grade_catalog WHERE label='PRIMARY 2'),'paper',
          (SELECT id FROM exam_centers ORDER BY id LIMIT 1),100,'{}'::jsonb,'outbox-'||r.id
        FROM exam_rounds r WHERE r.id=ANY($2::text[]) ORDER BY r.id RETURNING id`,
      [applicationId, ['bbb-heat-2569', 'hkico-heat-2569']]);
      assert.equal(rows.length, 2);
      for (const { id } of rows) {
        await client.query(`INSERT INTO certificate_photos(application_item_id,file_name,mime_type,uploaded_by,staged_upload_id)
          VALUES($1,'student.png',$2,$3,$4)`, [id, mimeType, ownerId, uploadId]);
        await enqueueIntegrationJob(client, 'drive.transfer_upload', { uploadId, targetType: 'photo', targetId: id }, `drive-transfer:${uploadId}:photo:${id}`);
      }
      return rows.map((row) => row.id);
    });

    const started = Promise.withResolvers();
    const continuation = Promise.withResolvers();
    mock.blockNextUpload = { started, continue: continuation };
    const first = processIntegrationJob();
    try {
      await Promise.race([started.promise, first.then(() => assert.fail('the first photo never reached Drive'))]);
      await getPool().query("UPDATE application_items SET exam_number='00042' WHERE id=$1", [targets[0]]);
    } finally {
      continuation.resolve();
      await first;
    }
    assert.deepEqual(await readBucketObject(objectKey, sample.length), sample);
    assert.equal(await cleanup(uploadId), undefined);
    while (await processIntegrationJob()) {}
    const { rows: photos } = await getPool().query(`SELECT application_item_id,drive_file_id,file_name FROM certificate_photos
      WHERE staged_upload_id=$1`, [uploadId]);
    assert.equal(new Set(photos.map((photo) => photo.drive_file_id)).size, 2);
    assert.ok(photos.every((photo) => mock.files.has(photo.drive_file_id)));
    assert.match(photos.find((photo) => photo.application_item_id === targets[0]).file_name, /^00042_/);
    assert.match(mock.renames.at(-1).name, /^00042_/);
    assert.equal((await cleanup(uploadId)).status, 'completed');
    await assert.rejects(readBucketObject(objectKey, sample.length), { code: 'BUCKET_OBJECT_NOT_FOUND' });
  });
}
