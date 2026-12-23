import { nameFixture } from './nameFixture.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import { getPool } from '../server/db.js';
import { processIntegrationJob } from '../server/integrationWorker.js';
import { decryptQueuedEmailText } from '../server/integrationQueue.js';
import { readBucketObject } from '../server/objectBucket.js';
import { seed } from '../server/seed.js';
import { installMockGoogleWorkspace } from './e2e/google-workspace-mock.js';
import { paymentSlipDisplayName, paymentSlipFileNameBase } from '../server/paymentSlipFiles.js';

const isolatedUrl = process.env.TEST_DATABASE_URL;
const roundId = 'bbb-heat-2569';
const site = 'https://portal.example.test';
const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function pngFixture(size) {
  const payloadLength = size - tinyPng.length - 12;
  const chunk = Buffer.alloc(payloadLength + 12, 0x3c);
  chunk.writeUInt32BE(payloadLength);
  chunk.write('qaST', 4, 'ascii');
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([tinyPng.subarray(0, -12), chunk, tinyPng.subarray(-12)]);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function multipartFile(options) {
  const boundary = options.headers['content-type'].split('boundary=').at(-1);
  const bytes = Buffer.from(options.body);
  const marker = Buffer.from('\r\n\r\n');
  const firstStart = bytes.indexOf(marker) + marker.length;
  const firstEnd = bytes.indexOf(`\r\n--${boundary}\r\n`, firstStart);
  const secondStart = bytes.indexOf(marker, firstEnd) + marker.length;
  return {
    meta: JSON.parse(bytes.subarray(firstStart, firstEnd).toString('utf8')),
    buffer: bytes.subarray(secondStart, bytes.indexOf(`\r\n--${boundary}--`, secondStart)),
  };
}

if (!isolatedUrl) {
  test('OCEC-06/17 load tests', { skip: 'Run with npm run test:db' }, () => {});
} else {
  const database = new URL(isolatedUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) || !database.pathname.startsWith('/ocec_test_')
    || process.env.DATABASE_URL !== isolatedUrl || process.env.NODE_ENV !== 'test') throw new Error('A disposable local database is required');

  let app;
  let bucketDir;
  let ownerCookie;
  let adminCookie;
  let gradeId;
  let centerId;
  let health = 'outage';
  let slowUploadStarted;
  let uploadedCount = 0;
  let nextId = 0;
  let originalFetch;
  const files = new Map();

  async function session(name, admin = false) {
    const pool = getPool();
    const { rows: [user] } = await pool.query('INSERT INTO users(google_sub,email,display_name,is_admin) VALUES ($1,$2,$1,$3) RETURNING id',
      [name, `${name}@ocec.test`, admin]);
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 hour')",
      [sha256(token), user.id]);
    return `ocec_session=${token}`;
  }

  async function stage(kind, buffer, replacementToken) {
    const issued = await app.inject({
      method: 'POST', url: '/api/uploads/staged', headers: { cookie: ownerCookie },
      payload: {
        purpose: replacementToken ? 'slip-replacement' : 'registration', kind, fileName: `${kind}.png`, mimeType: 'image/png',
        byteLength: buffer.length, sha256: sha256(buffer), ...(replacementToken ? { replacementToken } : {}),
      },
    });
    assert.equal(issued.statusCode, 200);
    const grant = issued.json();
    const put = await app.inject({ method: 'PUT', url: grant.url, headers: { ...grant.headers, 'content-length': buffer.length }, payload: buffer });
    assert.equal(put.statusCode, 204, put.body);
    return { uploadId: grant.id };
  }

  function candidate(tag, certificatePhoto) {
    return {
      applicant: {
        firstNameEn: 'QA', lastNameEn: nameFixture(tag), dateOfBirth: '2016-01-01', schoolName: 'QA Example School',
        contactEmail: `${tag}@example.test`, contactPhone: '0812345678',
      },
      items: [{ roundId, gradeId, centerId, format: 'paper' }],
      ...(certificatePhoto ? { certificatePhoto } : {}),
    };
  }

  function submit(payload, key = randomUUID(), url = '/api/applications/submit') {
    return app.inject({ method: 'POST', url, headers: { cookie: ownerCookie, 'idempotency-key': key }, payload });
  }

  async function getSlip(paymentId) {
    return (await getPool().query('SELECT * FROM payment_slips WHERE payment_id=$1 ORDER BY version DESC LIMIT 1', [paymentId])).rows[0];
  }

  async function processUpload(uploadId, kind = 'drive.transfer_upload') {
    const pool = getPool();
    await pool.query("UPDATE integration_jobs SET next_attempt_at=now()+interval '2 hours' WHERE status<>'completed'");
    const targeted = await pool.query(`UPDATE integration_jobs SET next_attempt_at=now()
      WHERE payload->>'uploadId'=$1 AND kind=$2 AND status<>'completed'`, [uploadId, kind]);
    assert.equal(targeted.rowCount, 1);
    assert.equal(await processIntegrationJob(), true);
  }

  async function measure(name, execute, t) {
    let peakRss = process.memoryUsage.rss();
    const sample = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage.rss()); }, 15);
    const start = performance.now();
    try {
      return await execute();
    } finally {
      clearInterval(sample);
      peakRss = Math.max(peakRss, process.memoryUsage.rss());
      const response = await app.inject({ method: 'GET', url: '/api/admin/integrations/metrics', headers: { cookie: adminCookie } });
      assert.equal(response.statusCode, 200, response.body);
      const { timingsMs, databasePool, queue } = response.json();
      t.diagnostic(JSON.stringify({ name, elapsedMs: Math.round(performance.now() - start), peakRss, timingsMs, databasePool, queue }));
    }
  }

  test.before(async () => {
    process.env.PORTAL_STAGED_UPLOADS_ENABLED = 'true';
    bucketDir = await mkdtemp(join(tmpdir(), 'ocec-staged-load-'));
    process.env.PORTAL_BUCKET_MOCK_DIR = bucketDir;
    ({ app } = await import('../server/index.js'));
    app.log.level = 'silent';
    await seed();
    ownerCookie = await session('load-owner');
    adminCookie = await session('admin', true);
    const pool = getPool();
    gradeId = (await pool.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
    centerId = (await pool.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;
    await pool.query("UPDATE exam_rounds SET open_date=current_date-1,close_date=current_date+1,active=true,final_manually_closed=false WHERE id=$1", [roundId]);
    process.env.APP_ORIGIN = site;
    originalFetch = globalThis.fetch;
    await installMockGoogleWorkspace();
    const google = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const target = new URL(url);
      if (target.hostname !== 'www.googleapis.com') return google(url, options);
      if (health === 'outage' && target.pathname.includes('/drive/')) return Response.json({ error: 'mock outage' }, { status: 503 });
      if (target.pathname === '/drive/v3/files/generateIds') return Response.json({ ids: [`staged-drive-${++nextId}`] });
      if (target.pathname === '/upload/drive/v3/files') {
        const { meta, buffer } = multipartFile(options);
        if (health === 'slow') {
          slowUploadStarted?.();
          await delay(1500, undefined, { signal: options.signal });
        }
        files.set(meta.id, buffer);
        uploadedCount += 1;
        return Response.json({ id: meta.id });
      }
      if (target.searchParams.get('alt') === 'media') {
        const contents = files.get(target.pathname.split('/').at(-1));
        return contents ? new Response(contents) : new Response(null, { status: 404 });
      }
      return google(url, options);
    };
  });

  test.after(async () => {
    if (originalFetch) globalThis.fetch = originalFetch;
    if (app) await app.close();
    if (bucketDir) await rm(bucketDir, { recursive: true, force: true });
    await getPool().end();
  });

  test('invalid English names are rejected before submission and queue admission', async () => {
    const slip = await stage('slip', tinyPng);
    const person = candidate('invalid');
    person.applicant.middleNameEn = 'John123';
    for (const suffix of ['', '/queue']) {
      const individual = await submit({ ...person, slip }, randomUUID(), '/api/applications/submit' + suffix);
      const group = await submit({ applicants: [candidate('valid'), person], source: 'manual', slip }, randomUUID(), '/api/school-batches/submit' + suffix);
      for (const response of [individual, group]) {
        assert.equal(response.statusCode, 400, response.body);
        assert.match(response.body, /ชื่อกลางเป็นภาษาอังกฤษเท่านั้น/);
      }
    }
  });

  test('OCEC-06/13: submit and preview during Drive outage, replay safely, replace slip, and recover', async () => {
    const bytes = pngFixture(50 * 1024);
    const slip = await stage('slip', bytes);
    const payload = { ...candidate('outage'), slip };
    const key = randomUUID();
    const [response, concurrent] = await Promise.all([submit(payload, key), submit(payload, key)]);
    assert.equal(response.statusCode, 201, response.body);
    assert.equal(concurrent.statusCode, 201, concurrent.body);
    assert.deepEqual(concurrent.json(), response.json());
    const { application } = response.json();
    assert.deepEqual((await submit(payload, key)).json(), response.json());
    assert.equal((await submit({ ...candidate('changed'), slip }, key)).statusCode, 409);
    const pool = getPool();
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM payments WHERE application_id=$1', [application.id])).rows[0].n, 1);
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM integration_jobs WHERE dedupe_key=$1', [`application-submitted:${application.id}`])).rows[0].n, 1);
    const v1 = await getSlip(application.paymentId);
    assert.equal(v1.drive_file_id, null);
    const preview = await app.inject({ method: 'GET', url: `/api/admin/payment-slips/${v1.id}`, headers: { cookie: adminCookie } });
    assert.deepEqual(preview.rawPayload, bytes);
    await processUpload(slip.uploadId);
    assert.equal((await getSlip(application.paymentId)).drive_file_id, null);

    const flagged = await app.inject({ method: 'PATCH', url: `/api/admin/applications/${application.id}/review`, headers: { cookie: adminCookie },
      payload: { decision: 'slip_issue', reason: 'QA replacement', paymentId: application.paymentId } });
    assert.equal(flagged.statusCode, 200, flagged.body);
    const { rows: [mail] } = await pool.query("SELECT payload FROM integration_jobs WHERE dedupe_key LIKE $1", [`slip-replacement:${application.paymentId}:%`]);
    const email = decryptQueuedEmailText(mail.payload.encryptedText);
    const token = new URL(email.match(/https:\/\/\S+/)[0]).searchParams.get('token');
    assert.ok(token);
    const newBytes = pngFixture(60 * 1024);
    const replacement = await stage('slip', newBytes, token);
    const replacementRequest = { token, slip: replacement };
    const replacementKey = randomUUID();
    const submitReplacement = () => submit(replacementRequest, replacementKey, '/api/slip-replacements/submit');
    const replaced = await submitReplacement();
    assert.equal(replaced.statusCode, 200, replaced.body);
    assert.deepEqual((await submitReplacement()).json(), replaced.json());
    const v2 = await getSlip(application.paymentId);
    assert.equal(v2.version, 2);
    const approve = (file) => app.inject({ method: 'PATCH', url: `/api/admin/applications/${application.id}/review`, headers: { cookie: adminCookie },
      payload: { decision: 'approve', paymentId: application.paymentId, slipId: file.id, slipVersion: file.version } });
    assert.equal((await approve(v1)).statusCode, 409);
    assert.equal((await approve(v2)).statusCode, 409);
    const newPreview = await app.inject({ method: 'GET', url: `/api/admin/payment-slips/${v2.id}`, headers: { cookie: adminCookie } });
    assert.deepEqual(newPreview.rawPayload, newBytes);
    const approved = await approve(v2);
    assert.equal(approved.statusCode, 200, approved.body);

    health = 'ok';
    await processUpload(replacement.uploadId);
    const persisted = await getSlip(application.paymentId);
    assert.ok(persisted.drive_file_id);
    const { rows: [stored] } = await pool.query('SELECT * FROM staged_uploads WHERE id=$1', [replacement.uploadId]);
    assert.equal(stored.bucket_deleted_at, null);
    assert.deepEqual(await readBucketObject(stored.object_key, newBytes.length), newBytes);
    await processUpload(replacement.uploadId, 'bucket.delete_upload');
    await assert.rejects(readBucketObject(stored.object_key, newBytes.length), { code: 'BUCKET_OBJECT_NOT_FOUND' });
    const drivePreview = await app.inject({ method: 'GET', url: `/api/admin/payment-slips/${v2.id}`, headers: { cookie: adminCookie } });
    assert.deepEqual(drivePreview.rawPayload, newBytes);
    assert.deepEqual((await submitReplacement()).json(), replaced.json());
  });

  test('OCEC-17: 24 concurrent submissions while a Drive upload waits 1.5 seconds', async (t) => {
    const bytes = pngFixture(1024 * 1024);
    const backgroundSlip = await stage('slip', bytes);
    assert.equal((await submit({ ...candidate('background'), slip: backgroundSlip })).statusCode, 201);
    const submissions = [];
    for (let index = 0; index < 24; index += 1) submissions.push({ ...candidate(`burst${index}`), slip: await stage('slip', bytes) });
    health = 'slow';
    let ready;
    const started = new Promise((resolve) => { ready = resolve; });
    slowUploadStarted = ready;
    await measure('24 submissions / Drive 1500ms', async () => {
      const transfer = processUpload(backgroundSlip.uploadId);
      await Promise.race([started, transfer.then(() => { throw new Error('mock did not reach slow Drive upload'); })]);
      const results = await Promise.all(submissions.map((body) => submit(body)));
      await transfer;
      assert.deepEqual(results.map((result) => result.statusCode), Array(24).fill(201), results.filter((result) => result.statusCode !== 201).map((result) => result.body).join(' '));
      assert.equal(new Set(results.map((result) => result.json().application.id)).size, 24);
    }, t);
    health = 'ok';
    assert.equal(uploadedCount, 2);
  });

  test('OCEC-17: 100 school applicants with one 1 MiB photo each and a 3 MiB slip', async (t) => {
    const photo = pngFixture(1024 * 1024);
    const slip = await stage('slip', pngFixture(3 * 1024 * 1024));
    const applicants = [];
    for (let index = 0; index < 100; index += 4) {
      applicants.push(...await Promise.all(Array.from({ length: 4 }, async (_, offset) => (
        candidate(`school${index + offset}`, await stage('photo', photo))
      ))));
    }
    await measure('100 school applicants / 103 MiB', async () => {
      const payload = { schoolName: 'QA Example School', applicants, slip, source: 'manual' };
      const key = randomUUID();
      const response = await submit(payload, key, '/api/school-batches/submit');
      assert.equal(response.statusCode, 201, response.body);
      assert.equal(response.json().batch.applicationIds.length, 100);
      const repeated = await submit(payload, key, '/api/school-batches/submit');
      assert.deepEqual(repeated.json(), response.json());
      const { batch } = response.json();
      const pool = getPool();
      const { rows: [counts] } = await pool.query(`SELECT
        (SELECT count(*)::integer FROM payments WHERE school_batch_id=$1) AS payments,
        (SELECT count(*)::integer FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id
          JOIN applications a ON a.id=ai.application_id WHERE a.school_batch_id=$1 AND cp.staged_upload_id IS NOT NULL) AS photos`, [batch.id]);
      assert.deepEqual(counts, { payments: 1, photos: 100 });
    }, t);
  });

  test('OCEC-06/17: 24 concurrent submissions with the same name and 10,000 same-year slips', async (t) => {
    const pool = getPool();
    await pool.query(`WITH people AS (
      INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
      SELECT 'Historic','QA'||n,'2016-01-01','Historic School','history'||n||'@example.test','0812345678'
      FROM generate_series(1,10000) n RETURNING id
    ), apps AS (
      INSERT INTO applications(applicant_id,owner_user_id,source,registration_total_satang,status)
      SELECT people.id,u.id,'self',75500,'approved' FROM people CROSS JOIN users u WHERE u.google_sub='load-owner' RETURNING applications.id
    ), bills AS (
      INSERT INTO payments(application_id,expected_satang,status) SELECT id,75500,'confirmed' FROM apps RETURNING id
    )
    INSERT INTO payment_slips(payment_id,drive_file_id,file_name,mime_type)
    SELECT id,'historic-'||id::text,'Historical Slip.png','image/png' FROM bills`);
    await pool.query('ANALYZE applicants, applications, payments, payment_slips');
    const batch = [];
    for (let index = 1; index <= 24; index += 1) {
      const person = candidate(`Collision${index}`);
      person.applicant.lastNameEn = 'SameName';
      person.applicant.dateOfBirth = `2016-01-${String(index).padStart(2, '0')}`;
      batch.push({ ...person, slip: await stage('slip', tinyPng) });
    }
    const submitted = await Promise.all(batch.map(async (body) => {
      const start = performance.now();
      const response = await submit(body);
      assert.equal(response.statusCode, 201, response.body);
      return { paymentId: response.json().application.paymentId, ms: performance.now() - start };
    }));
    const { rows } = await pool.query('SELECT file_name FROM payment_slips WHERE payment_id=ANY($1::uuid[])', [submitted.map(({ paymentId }) => paymentId)]);
    const expected = Array.from({ length: 24 }, (_, index) => `QA SameName${index ? '_' + index : ''}.png`).sort();
    assert.deepEqual(rows.map(({ file_name }) => file_name).sort(), expected);
    const durations = submitted.map(({ ms }) => ms).sort((a, b) => a - b);
    t.diagnostic(JSON.stringify({ history: 10000, concurrent: 24, sameNameP95Ms: durations[Math.ceil(durations.length * 0.95) - 1] }));
  });

  test('slip name lookup works with the restricted search path used by PostgreSQL index maintenance', async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path = pg_catalog, pg_temp');
      const { rows: [row] } = await client.query(
        "SELECT public.applicant_payment_slip_name_lookup('QA', '', 'Example', '', '') AS key",
      );
      assert.equal(row.key, 'qa example');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  test('indexed name filtering agrees with existing filenames and falls back for other Unicode', async () => {
    for (const [firstNameEn, middleNameEn, lastNameEn] of [
      ['  QA', ' A  B ', 'Demo '], ['..A<B', 'C\\D', 'E. '], ['', '', ''], ['ชื่อ', '', 'ทดสอบ'],
      ['A'.repeat(149), '', 'Z'], ['ＱＡ', '', 'Demo'], ['Chloé', '', 'Example'],
    ]) {
      const { rows: [row] } = await getPool().query(`SELECT applicant_payment_slip_name_lookup($1,$2,$3,'','') AS key`,
        [firstNameEn, middleNameEn, lastNameEn]);
      const base = paymentSlipFileNameBase(paymentSlipDisplayName({ firstNameEn, middleNameEn, lastNameEn }), 'image/png');
      if (/[Ｑé]/u.test(firstNameEn)) assert.equal(row.key, null);
      else assert.equal(row.key, base);
    }
  });
}
