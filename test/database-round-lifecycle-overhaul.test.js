import { publishedRight } from './publishFixture.js';
import { jpgBytes } from './uploadFixtures.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { app } from '../server/index.js';
import { getPool } from '../server/db.js';
import { migrate } from '../server/migrate.js';
import { migrationsDir, RELEASE_MIGRATIONS } from '../server/migrationsManifest.js';
import { seed } from '../server/seed.js';
import { loadCatalog } from '../server/catalog.js';
import { importResultRows, publishResultBatch, importFinalIds, applyFinalIds } from '../server/results.js';
import { processIntegrationJob } from '../server/integrationWorker.js';
import { retryIntegrationJob, integrationQueueStatus } from '../server/integrationQueue.js';
import { deleteExpiredRegistrationDrafts } from '../server/registrationDrafts.js';
import { installMockGoogleWorkspace } from './e2e/google-workspace-mock.js';

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  test('Round lifecycle, grade sets, temp links, photos, and Drive rename DB tests require disposable PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  const target = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(target.hostname) || !target.pathname.includes('test') || process.env.DATABASE_URL !== testUrl) {
    throw new Error('Use a disposable local test database');
  }

  app.log.level = 'silent';

  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
    0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54,
    0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00,
    0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  const slipPayload = { fileName: 'slip.png', mimeType: 'image/png', dataBase64: pngBytes.toString('base64') };
  const photoPng = { fileName: 'student.png', mimeType: 'image/png', dataBase64: pngBytes.toString('base64') };
  const photoJpg = { fileName: 'student.jpg', mimeType: 'image/jpeg', dataBase64: jpgBytes.toString('base64') };

  async function sessionCookie(userId) {
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    await getPool().query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '2 hours')",
      [createHash('sha256').update(token).digest('hex'), userId],
    );
    return `ocec_session=${token}`;
  }

  function bangkokOffsetDate(days) {
    const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  }

  let adminId, adminCookie, userAId, userACookie, userBId, userBCookie;
  let originalFetch;
  const drivePatches = [];
  let failNextDrivePatch = false;

  test.before(async () => {
    await seed();
    const db = getPool();
    const users = await db.query(
      `INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ('ov-admin','ov-admin@ocec.test','OV Admin',true),
        ('ov-user-a','student-a@ocec.test','Student A',false),
        ('ov-user-b','student-b@ocec.test','Student B',false)
       RETURNING id`,
    );
    [adminId, userAId, userBId] = users.rows.map((r) => r.id);
    process.env.ADMIN_EMAILS = 'ov-admin@ocec.test';
    [adminCookie, userACookie, userBCookie] = await Promise.all([
      sessionCookie(adminId),
      sessionCookie(userAId),
      sessionCookie(userBId),
    ]);

    originalFetch = globalThis.fetch;
    await installMockGoogleWorkspace(db, adminId);
    const mockFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const targetUrl = String(url);
      if (targetUrl.includes('/drive/v3/files/') && options.method === 'PATCH') {
        const body = options.body ? JSON.parse(String(options.body)) : {};
        if (failNextDrivePatch) {
          failNextDrivePatch = false;
          return new Response(JSON.stringify({ error: { message: 'Simulated Drive 503' } }), { status: 503 });
        }
        drivePatches.push({ url: targetUrl, name: body.name });
        const idMatch = targetUrl.match(/\/files\/([^?]+)/);
        return new Response(JSON.stringify({ id: decodeURIComponent(idMatch?.[1] || ''), name: body.name }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return mockFetch(url, options);
    };
  });

  test.after(async () => {
    if (originalFetch) globalThis.fetch = originalFetch;
    await app.close();
    await getPool().end();
  });

  test('yearly single-step creation creates Heat/Final (+ Final X for BBB) as drafts, preserves existing rounds, and auto-binds DB grade sets for all 5 competitions', async () => {
    const db = getPool();
    const cat0 = (await app.inject({ method: 'GET', url: '/api/catalog' })).json();

    for (const year of ['', '202', '20260', '20a26', '0000']) {
      const invalid = await app.inject({
        method: 'POST',
        url: '/api/admin/exams/yearly',
        headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${cat0.revision}"` },
        payload: { competitionId: 'bbb', year },
      });
      assert.equal(invalid.statusCode, 400, invalid.body);
    }

    // Use a dedicated legacy year so other suites' BBB 2569 fixtures cannot share this setup.
    const legacyHeatId = 'round-lifecycle-legacy-bbb-heat';
    await db.query(
      "INSERT INTO exam_rounds(id, competition_id, title, year, round_type) VALUES($1, 'bbb', 'BBB', '2634', 'HEAT')",
      [legacyHeatId],
    );
    const legacy = await app.inject({
      method: 'POST',
      url: '/api/admin/exams/yearly',
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${cat0.revision}"` },
      payload: { competitionId: 'bbb', year: '2091' },
    });
    assert.equal(legacy.statusCode, 201, legacy.body);
    const legacyBody = legacy.json();
    assert.deepEqual(legacyBody.existingRoundIds, [legacyHeatId]);
    assert.equal(legacyBody.exams.filter((e) => e.competitionId === 'bbb' && ['2634', '2091'].includes(e.year) && e.roundType === 'HEAT').length, 1);
    assert.equal(legacyBody.createdRoundIds.length, 2);
    assert.ok(legacyBody.createdRoundIds.every((id) => legacyBody.exams.find((exam) => exam.id === id)?.year === '2634'));

    // Create a separate year from scratch in Gregorian format.
    const resBbb = await app.inject({
      method: 'POST',
      url: '/api/admin/exams/yearly',
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${legacyBody.revision}"` },
      payload: { competitionId: 'bbb', year: '2028' },
    });
    assert.equal(resBbb.statusCode, 201, resBbb.body);
    const bbbBody = resBbb.json();
    assert.equal(bbbBody.createdRoundIds.length, 3);
    assert.equal(bbbBody.existingRoundIds.length, 0);

    const bbbHeat = bbbBody.exams.find((e) => e.competitionId === 'bbb' && e.year === '2028' && e.roundType === 'HEAT');
    const bbbFinal = bbbBody.exams.find((e) => e.competitionId === 'bbb' && e.year === '2028' && e.roundType === 'FINAL');
    const bbbFinalX = bbbBody.exams.find((e) => e.competitionId === 'bbb' && e.year === '2028' && e.roundType === 'FINAL_X');
    assert.ok(bbbHeat && bbbFinal && bbbFinalX);
    assert.equal(bbbHeat.lifecycle.status, 'draft');
    assert.equal(bbbFinal.lifecycle.status, 'draft');
    assert.equal(bbbFinalX.lifecycle.status, 'draft');
    assert.equal(bbbHeat.isOpen, false);
    assert.equal(bbbHeat.gradeOptions.length, 10);
    assert.equal(bbbHeat.gradeOptions[0], 'PRIMARY 1');
    assert.equal(bbbHeat.gradeOptions[9], 'SENIOR SECONDARY');
    assert.equal(bbbFinal.centerIds.length, 0);

    // Customize BBB Heat description, then re-run yearly creation for BBB 2028 -> preserves existing Heat, creates 0 new
    await db.query("UPDATE exam_rounds SET description='Preserved Custom Desc' WHERE id=$1", [bbbHeat.id]);
    const resBbbAgain = await app.inject({
      method: 'POST',
      url: '/api/admin/exams/yearly',
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${bbbBody.revision}"` },
      payload: { competitionId: 'bbb', year: '2028' },
    });
    assert.equal(resBbbAgain.statusCode, 201, resBbbAgain.body);
    assert.equal(resBbbAgain.json().createdRoundIds.length, 0);
    assert.equal(resBbbAgain.json().existingRoundIds.length, 3);
    const preserved = resBbbAgain.json().exams.find((e) => e.id === bbbHeat.id);
    assert.equal(preserved.description, 'Preserved Custom Desc');

    // Use a separate year so rounds created by other suites cannot satisfy this setup.
    const gradeRoundYear = '2087';
    let rev = resBbbAgain.json().revision;
    for (const [compId, expectedFirst, expectedLast, expectedCount] of [
      ['hkiso', 'PRIMARY 2', 'SENIOR SECONDARY', 9],
      ['hkico', 'PRIMARY 2 - Scratch', 'SENIOR SECONDARY - Python', 9],
      ['timo', 'PRIMARY 1', 'SENIOR SECONDARY', 10],
      ['hkimo', 'PRIMARY 1', 'SENIOR SECONDARY', 10],
    ]) {
      const r = await app.inject({
        method: 'POST',
        url: '/api/admin/exams/yearly',
        headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
        payload: { competitionId: compId, year: gradeRoundYear },
      });
      assert.equal(r.statusCode, 201, r.body);
      const body = r.json();
      rev = body.revision;
      assert.equal(body.createdRoundIds.length, 2, `${compId} should create Heat + Final only`);
      const heat = body.exams.find((e) => e.competitionId === compId && e.year === gradeRoundYear && e.roundType === 'HEAT');
      assert.equal(heat.gradeOptions.length, expectedCount);
      assert.equal(heat.gradeOptions[0], expectedFirst);
      assert.equal(heat.gradeOptions[expectedCount - 1], expectedLast);
    }

    // Verify HKISO rejects PRIMARY 1 on submission even if round is open
    const hkisoHeat = (await loadCatalog()).exams.find((e) => e.competitionId === 'hkiso' && e.year === gradeRoundYear && e.roundType === 'HEAT');
    const today = bangkokOffsetDate(0);
    const openHkiso = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${hkisoHeat.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
      payload: { action: 'confirm_schedule', openDate: today, closeDate: bangkokOffsetDate(5), examDate: bangkokOffsetDate(10), prices: { paperBased: 755, onlineExam: 655 } },
    });
    assert.equal(openHkiso.statusCode, 200, openHkiso.body);
    const p1Id = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
    const badGradeRes = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userACookie },
      payload: {
        applicant: { firstNameEn: 'Nicha', lastNameEn: 'Badgrade', dateOfBirth: '2017-05-01', schoolName: 'Test School', contactEmail: 'student-a@ocec.test', contactPhone: '0812345678', address: { address1: '1', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: hkisoHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [],
        source: 'self',
        slip: slipPayload,
      },
    });
    assert.equal(badGradeRes.statusCode, 400);
  });

  test('registration autosave keeps private photos, ignores slips, expires, and rejects stale saves', async () => {
    const url = '/api/registration-drafts/heat:2088';
    const snapshot = {
      step: 4, applicationSource: 'school', form: { firstName: 'Draft', slipFile: slipPayload },
      finalSelections: {}, certificatePhoto: null,
      schoolBatch: { activeId: 'first', applicants: [{ id: 'first', certificatePhoto: photoPng }], paymentSlipFile: slipPayload },
    };
    const request = (method, cookie, payload) => app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });
    assert.equal((await request('GET')).statusCode, 401);
    const initial = await request('PUT', userACookie, { snapshot, revision: null });
    assert.equal(initial.statusCode, 200, initial.body);
    const { revision, expiresAt } = initial.json().draft;
    assert.ok(Math.abs(Date.parse(expiresAt) - Date.now() - 7 * 86400000) < 60_000);
    assert.equal((await request('PUT', userACookie, { snapshot, revision: null })).statusCode, 409);
    const mine = await request('GET', userACookie);
    assert.match(mine.headers['cache-control'], /no-store/);
    assert.equal(mine.json().draft.snapshot.step, 4);
    assert.deepEqual(mine.json().draft.snapshot.schoolBatch.applicants[0].certificatePhoto, photoPng);
    assert.equal(mine.json().draft.snapshot.form.slipFile, undefined);
    assert.equal(mine.json().draft.snapshot.schoolBatch.paymentSlipFile, undefined);
    assert.deepEqual((await request('GET', userBCookie)).json(), { draft: null });
    assert.equal((await request('PUT', userBCookie, { snapshot, revision })).statusCode, 409);
    const updated = await request('PUT', userACookie, { snapshot: { ...snapshot, step: 3 }, revision });
    assert.equal(updated.statusCode, 200, updated.body);
    assert.notEqual(updated.json().draft.revision, revision);
    assert.equal((await request('PUT', userACookie, { snapshot, revision })).statusCode, 409);
    await getPool().query("UPDATE registration_drafts SET expires_at=now()-interval '1 hour' WHERE owner_id=$1 AND draft_key='heat:2088'", [userAId]);
    assert.deepEqual((await request('GET', userACookie)).json(), { draft: null });
    await deleteExpiredRegistrationDrafts();
    const { rowCount } = await getPool().query("SELECT 1 FROM registration_drafts WHERE owner_id=$1 AND draft_key='heat:2088'", [userAId]);
    assert.equal(rowCount, 0);
  });

  test('individual and school submissions reject phone numbers longer than ten digits', async () => {
    const candidate = {
      applicant: {
        firstNameEn: 'Example', lastNameEn: 'Student', dateOfBirth: '2017-01-01',
        schoolName: 'Test School', contactEmail: 'student-a@ocec.test', contactPhone: '08123456789',
      },
      items: [{ roundId: 'bbb-heat-2569', gradeId: 'unneeded-for-validation', format: 'paper' }],
    };
    for (const [url, payload] of [
      ['/api/applications/submit', { ...candidate, source: 'self', slip: slipPayload }],
      ['/api/school-batches/submit', { schoolName: 'Test School', source: 'manual', applicants: [candidate], slip: slipPayload }],
    ]) {
      const response = await app.inject({ method: 'POST', url, headers: { cookie: userACookie }, payload });
      assert.equal(response.statusCode, 400, response.body);
      assert.match(response.json().error, /contactPhone/);
    }
  });

  test('separate payment accounts for Heat vs Final, per-round shirt charts, optional Heat photos (individual & school batch), manual Heat numbering preview + soft-delete exclusion + Drive auto-rename with retry, and temporary registration links', async () => {
    const db = getPool();
    let catalog = await loadCatalog();
    const bbbHeat = catalog.exams.find((e) => e.competitionId === 'bbb' && e.year === '2028' && e.roundType === 'HEAT');
    const bbbFinal = catalog.exams.find((e) => e.competitionId === 'bbb' && e.year === '2028' && e.roundType === 'FINAL');
    const bbbFinalX = catalog.exams.find((e) => e.competitionId === 'bbb' && e.year === '2028' && e.roundType === 'FINAL_X');
    const p1Id = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
    const p2Id = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 2'")).rows[0].id;

    // 1. Configure separate payment accounts: Heat -> ocec-main-account, Final -> ocec-final-account
    const paySave = await app.inject({
      method: 'PUT',
      url: '/api/admin/payment-accounts',
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${catalog.revision}"` },
      payload: {
        paymentAccounts: [
          { id: 'ocec-main-account', bankName: 'Kasikorn Bank', accountName: 'OCEC Heat', accountNumber: '219-3-78805-2', category: 'president', showInHeatForm: true, showInFinalForm: false, active: true },
          { id: 'ocec-final-account', bankName: 'SCB', accountName: 'OCEC Final', accountNumber: '888-1-22222-3', category: 'other', showInHeatForm: false, showInFinalForm: true, active: true },
        ],
      },
    });
    assert.equal(paySave.statusCode, 200, paySave.body);
    let rev = paySave.json().revision;

    // 2. Draft BBB Heat rejects submission; saving draft still does NOT open
    const saveDraft = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${bbbHeat.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
      payload: {
        action: 'save_draft',
        openDate: bangkokOffsetDate(3),
        closeDate: bangkokOffsetDate(10),
        examDate: bangkokOffsetDate(20),
        centerIds: ['center-554', 'center-555'],
        prices: { paperBased: 755, onlineExam: 655 },
      },
    });
    assert.equal(saveDraft.statusCode, 200, saveDraft.body);
    assert.equal(saveDraft.json().exam.lifecycle.status, 'draft');
    rev = saveDraft.json().revision;

    // Confirm schedule (future openDate) -> status is 'scheduled'
    const confirmHeat = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${bbbHeat.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
      payload: { action: 'confirm_schedule' },
    });
    assert.equal(confirmHeat.statusCode, 200, confirmHeat.body);
    assert.equal(confirmHeat.json().exam.lifecycle.status, 'scheduled');
    assert.equal(confirmHeat.json().exam.isOpen, false);
    rev = confirmHeat.json().revision;

    // Open early with open_now -> status becomes 'open'
    const openEarly = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${bbbHeat.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
      payload: { action: 'open_now' },
    });
    assert.equal(openEarly.statusCode, 200, openEarly.body);
    assert.equal(openEarly.json().exam.lifecycle.status, 'open');
    assert.equal(openEarly.json().exam.isOpen, true);
    rev = openEarly.json().revision;

    // 3. Submit Heat individual WITH optional photo (center 554) and WITHOUT photo (center 555)
    const heatWithPhoto = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userACookie },
      payload: {
        applicant: { firstNameEn: 'Nicha', lastNameEn: 'Srisawat', dateOfBirth: '2016-01-10', schoolName: 'Srisawat School', contactEmail: 'student-a@ocec.test', contactPhone: '0812345678', address: { address1: '10', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [],
        source: 'self',
        slip: slipPayload,
        certificatePhoto: photoJpg,
      },
    });
    assert.equal(heatWithPhoto.statusCode, 201, heatWithPhoto.body);
    const appWithPhotoId = heatWithPhoto.json().application.id;
    const payRowHeat = (await db.query('SELECT payment_account_id FROM payments WHERE application_id=$1', [appWithPhotoId])).rows[0];
    assert.equal(payRowHeat.payment_account_id, 'ocec-main-account');
    const prePhotoRow = (await db.query('SELECT cp.file_name, cp.drive_file_id, ai.id AS item_id FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id WHERE ai.application_id=$1', [appWithPhotoId])).rows[0];
    assert.match(prePhotoRow.file_name, /^APP-[A-F0-9]{8}_Nicha_Srisawat\.jpg$/);

    // Submit Heat WITHOUT photo (optional)
    const heatNoPhoto = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userBCookie },
      payload: {
        applicant: { firstNameEn: 'Pim', lastNameEn: 'NoPhoto', dateOfBirth: '2016-02-10', schoolName: 'NoPhoto School', contactEmail: 'student-b@ocec.test', contactPhone: '0822222222', address: { address1: '11', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-555' }],
        pastPaperIds: [],
        source: 'self',
        slip: slipPayload,
      },
    });
    assert.equal(heatNoPhoto.statusCode, 201, heatNoPhoto.body);
    const rejectedAppId = heatNoPhoto.json().application.id;
    // Reject this one -> MUST be excluded from Heat numbering (CRIT-EXM-01 / BR-09)
    await db.query("UPDATE applications SET status='rejected', review_note='Test reject' WHERE id=$1", [rejectedAppId]);

    // Submit School Batch with 2 students: one WITH photo, one WITHOUT photo -> then admin-delete the second student!
    const schoolRes = await app.inject({
      method: 'POST',
      url: '/api/school-batches/submit',
      headers: { cookie: userACookie },
      payload: {
        schoolName: 'Batch Academy',
        source: 'manual',
        slip: slipPayload,
        applicants: [
          {
            applicant: { firstNameEn: 'Arun', lastNameEn: 'BatchPhoto', dateOfBirth: '2016-03-01', schoolName: 'Batch Academy', contactEmail: 'arun@batch.test', contactPhone: '0833333331', address: { address1: '1', city: 'BKK', province: 'BKK', postalCode: '10110' } },
            items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-554' }],
            pastPaperIds: [],
            certificatePhoto: photoPng,
          },
          {
            applicant: { firstNameEn: 'Deleted', lastNameEn: 'Student', dateOfBirth: '2016-03-02', schoolName: 'Batch Academy', contactEmail: 'del@batch.test', contactPhone: '0833333332', address: { address1: '1', city: 'BKK', province: 'BKK', postalCode: '10110' } },
            items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-554' }],
            pastPaperIds: [],
          },
        ],
      },
    });
    assert.equal(schoolRes.statusCode, 201, schoolRes.body);
    const [schoolKeptId, schoolDeletedId] = schoolRes.json().batch.applicationIds;
    const schoolBatchPay = (await db.query('SELECT payment_account_id FROM payments WHERE school_batch_id=$1', [schoolRes.json().batch.id])).rows[0];
    assert.equal(schoolBatchPay.payment_account_id, 'ocec-main-account');

    // Admin soft-delete schoolDeletedId (separate from rejected!)
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/applications/${schoolDeletedId}`,
      headers: { cookie: adminCookie },
      payload: { reason: 'Duplicate entry' },
    });
    assert.equal(delRes.statusCode, 200, delRes.body);

    // 4. Close Heat manually -> verify NO exam numbers were auto-generated
    const closeHeat = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${bbbHeat.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
      payload: { action: 'close_now' },
    });
    assert.equal(closeHeat.statusCode, 200, closeHeat.body);
    assert.equal(closeHeat.json().exam.lifecycle.status, 'closed');
    rev = closeHeat.json().revision;

    const assignedBeforeManual = (await db.query('SELECT count(*)::int AS c FROM application_items WHERE exam_round_id=$1 AND exam_number IS NOT NULL', [bbbHeat.id])).rows[0].c;
    assert.equal(assignedBeforeManual, 0, 'closing Heat must NOT auto-generate exam numbers');

    // Preview shows exact per-center counts (excluding deleted, draft, and rejected!)
    const previewRes = await app.inject({
      method: 'GET',
      url: `/api/admin/exams/${bbbHeat.id}/exam-numbers/preview`,
      headers: { cookie: adminCookie },
    });
    assert.equal(previewRes.statusCode, 200, previewRes.body);
    const preview = previewRes.json();
    assert.equal(preview.totalSubmitted, 2);
    assert.equal(preview.alreadyAssigned, 0);
    assert.equal(preview.toAssign, 2);
    assert.equal(preview.centers.find((c) => c.centerCode === '554').toAssign, 2);
    assert.equal(preview.centers.find((c) => c.centerCode === '555'), undefined);

    // Manual generate Heat exam numbers
    const genRes = await app.inject({
      method: 'POST',
      url: `/api/admin/exams/${bbbHeat.id}/exam-numbers`,
      headers: { cookie: adminCookie },
      payload: { confirm: true },
    });
    assert.equal(genRes.statusCode, 200, genRes.body);
    assert.equal(genRes.json().assigned, 2);
    assert.equal(genRes.json().renameJobsQueued, 2);

    // Verify neither rejected nor deleted got a number; pending/approved got sequential center numbers
    const rejectedExamNo = (await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [rejectedAppId])).rows[0].exam_number;
    const deletedExamNo = (await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [schoolDeletedId])).rows[0].exam_number;
    const nichaExamNo = (await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [appWithPhotoId])).rows[0].exam_number;
    const arunExamNo = (await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [schoolKeptId])).rows[0].exam_number;
    assert.equal(rejectedExamNo, null);
    assert.equal(deletedExamNo, null);
    assert.equal(arunExamNo, '5540001'); // Arun sorts before Nicha
    assert.equal(nichaExamNo, '5540002');

    // Repeat click is idempotent
    const genAgain = await app.inject({
      method: 'POST',
      url: `/api/admin/exams/${bbbHeat.id}/exam-numbers`,
      headers: { cookie: adminCookie },
      payload: { confirm: true },
    });
    assert.equal(genAgain.statusCode, 200);
    assert.equal(genAgain.json().assigned, 0);
    assert.equal(genAgain.json().alreadyAssigned, 2);

    // 5. Test Google Drive photo auto-rename job: failure + admin retry -> success!
    drivePatches.length = 0;
    failNextDrivePatch = true;
    // Drain jobs until both rename jobs have been attempted
    let renameJobFailedId = null;
    for (let i = 0; i < 15; i += 1) {
      const processed = await processIntegrationJob();
      if (!processed) break;
    }
    const qStatus = await integrationQueueStatus();
    const failedRename = qStatus.jobs.find((j) => j.kind === 'drive.rename_photo' && j.status === 'failed');
    assert.ok(failedRename, 'simulated Drive failure should surface as failed job');
    renameJobFailedId = failedRename.id;
    // Exam numbers remain intact despite Drive failure!
    assert.equal((await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [appWithPhotoId])).rows[0].exam_number, '5540002');

    // Retry failed Drive rename job -> succeeds!
    const retried = await retryIntegrationJob(renameJobFailedId, adminId);
    assert.ok(retried);
    for (let i = 0; i < 10; i += 1) {
      const processed = await processIntegrationJob();
      if (!processed) break;
    }
    const nichaPhotoAfter = (await db.query('SELECT file_name, drive_file_id FROM certificate_photos WHERE application_item_id=$1', [prePhotoRow.item_id])).rows[0];
    assert.equal(nichaPhotoAfter.file_name, '5540002_Nicha_Srisawat.jpg');
    assert.ok(drivePatches.some((p) => p.url.includes(prePhotoRow.drive_file_id) && p.name === '5540002_Nicha_Srisawat.jpg'));
    const arunPhotoAfter = (await db.query('SELECT cp.file_name FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id WHERE ai.application_id=$1', [schoolKeptId])).rows[0];
    assert.equal(arunPhotoAfter.file_name, '5540001_Arun_BatchPhoto.png');

    // 6. Temporary Registration Link on closed Heat round:
    //    - Public submit still rejected
    //    - Wrong user rejected (403)
    //    - Revoked & expired rejected
    //    - Failed submit does NOT consume link -> valid retry succeeds -> reuse rejected!
    const tempLinkCreate = await app.inject({
      method: 'POST',
      url: `/api/admin/exams/${bbbHeat.id}/temp-links`,
      headers: { cookie: adminCookie },
      payload: {
        recipientEmail: 'student-b@ocec.test',
        recipientName: 'Late Student',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      },
    });
    assert.equal(tempLinkCreate.statusCode, 201, tempLinkCreate.body);
    const restrictedToken = tempLinkCreate.json().token;

    // Public validate by wrong user -> 403
    const wrongUserVal = await app.inject({
      method: 'POST',
      url: '/api/temp-links/validate',
      headers: { cookie: userACookie },
      payload: { token: restrictedToken },
    });
    assert.equal(wrongUserVal.statusCode, 403);

    const openInvite = await app.inject({
      method: 'POST', url: `/api/admin/exams/${bbbHeat.id}/temp-links`,
      headers: { cookie: adminCookie },
      payload: { expiresAt: new Date(Date.now() + 3600_000).toISOString() },
    });
    assert.equal(openInvite.statusCode, 201, openInvite.body);
    const { token: tempToken, link: tempLinkObj } = openInvite.json();
    assert.equal(tempLinkObj.recipientEmail, '');
    assert.equal(tempLinkObj.recipientName, '');
    const anonymous = await app.inject({
      method: 'POST', url: '/api/temp-links/validate', payload: { token: tempToken },
    });
    assert.equal(anonymous.json().requiresSignIn, true);

    // Valid user validates -> 200
    const rightUserVal = await app.inject({
      method: 'POST',
      url: '/api/temp-links/validate',
      headers: { cookie: userBCookie },
      payload: { token: tempToken },
    });
    assert.equal(rightUserVal.statusCode, 200);
    assert.equal(rightUserVal.json().roundId, bbbHeat.id);

    // Failed attempt (invalid center 500 for paper format) must NOT consume temp link
    const failedAttempt = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userBCookie },
      payload: {
        applicant: { firstNameEn: 'Late', lastNameEn: 'Applicant', dateOfBirth: '2016-05-05', schoolName: 'Late School', contactEmail: 'student-b@ocec.test', contactPhone: '0899999999', address: { address1: '1', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-500' }],
        pastPaperIds: [],
        source: 'self',
        slip: slipPayload,
        tempLinkToken: tempToken,
      },
    });
    assert.equal(failedAttempt.statusCode, 400);
    assert.equal((await db.query('SELECT used_at FROM registration_invite_links WHERE id=$1', [tempLinkObj.id])).rows[0].used_at, null);

    // Valid retry succeeds while public round stays closed!
    const validTempSubmit = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userBCookie },
      payload: {
        applicant: { firstNameEn: 'Late', lastNameEn: 'Applicant', dateOfBirth: '2016-05-05', schoolName: 'Late School', contactEmail: 'student-b@ocec.test', contactPhone: '0899999999', address: { address1: '1', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [],
        source: 'self',
        slip: slipPayload,
        tempLinkToken: tempToken,
      },
    });
    assert.equal(validTempSubmit.statusCode, 201, validTempSubmit.body);
    assert.ok((await db.query('SELECT used_at FROM registration_invite_links WHERE id=$1', [tempLinkObj.id])).rows[0].used_at);

    // Reusing consumed link -> 409
    const reuseAttempt = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userBCookie },
      payload: {
        applicant: { firstNameEn: 'LateTwo', lastNameEn: 'Applicant', dateOfBirth: '2016-05-06', schoolName: 'Late School', contactEmail: 'student-b@ocec.test', contactPhone: '0899999999', address: { address1: '1', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: bbbHeat.id, gradeId: p1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [],
        source: 'self',
        slip: slipPayload,
        tempLinkToken: tempToken,
      },
    });
    assert.equal(reuseAttempt.statusCode, 409);

    // Incremental Heat numbering assigns ONLY the late applicant while preserving existing numbers!
    const genIncremental = await app.inject({
      method: 'POST',
      url: `/api/admin/exams/${bbbHeat.id}/exam-numbers`,
      headers: { cookie: adminCookie },
      payload: { confirm: true },
    });
    assert.equal(genIncremental.statusCode, 200);
    assert.equal(genIncremental.json().assigned, 1);
    assert.equal(genIncremental.json().alreadyAssigned, 2);
    assert.equal((await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [validTempSubmit.json().application.id])).rows[0].exam_number, '5540003');
    assert.equal((await db.query('SELECT exam_number FROM application_items WHERE application_id=$1', [appWithPhotoId])).rows[0].exam_number, '5540002');

    // Create another link and revoke it -> validation returns 410
    const revokable = await app.inject({
      method: 'POST',
      url: `/api/admin/exams/${bbbHeat.id}/temp-links`,
      headers: { cookie: adminCookie },
      payload: { recipientEmail: 'student-b@ocec.test', recipientName: 'Revoked User', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
    });
    assert.equal(revokable.statusCode, 201);
    const revokeRes = await app.inject({
      method: 'POST',
      url: `/api/admin/temp-links/${revokable.json().link.id}/revoke`,
      headers: { cookie: adminCookie },
    });
    assert.equal(revokeRes.statusCode, 200);
    const valRevoked = await app.inject({
      method: 'POST',
      url: '/api/temp-links/validate',
      headers: { cookie: userBCookie },
      payload: { token: revokable.json().token },
    });
    assert.equal(valRevoked.statusCode, 410);

    // 7. Final round prerequisite, per-round shirt chart, venue name, Final payment account, & Final ID auto-rename!
    // Publish Heat results for Nicha (1ST AWARD -> eligible for BBB Final)
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [appWithPhotoId]);
    await importResultRows(bbbHeat.id, 'bbb-heat-2026.xlsx', [
      { candidateNo: '5540002', grade: 'PRIMARY 1', schoolName: 'Srisawat School', candidateName: 'Nicha Srisawat', award: '1ST AWARD' },
    ], adminId);
    const pubHeat = await publishResultBatch(bbbHeat.id, adminId);
    assert.equal(pubHeat.eligibleForFinal, 1);
    // Publishing results alone MUST NOT open the draft Final round!
    assert.equal(pubHeat.openedFinalRounds, 0);
    const finalAfterPub = (await loadCatalog()).exams.find((e) => e.id === bbbFinal.id);
    assert.equal(finalAfterPub.lifecycle.status, 'draft');
    assert.equal(finalAfterPub.isOpen, false);

    // Upload per-round shirt chart ONLY on bbbFinal (isolated from bbbFinalX!)
    const chartUp = await app.inject({
      method: 'PUT',
      url: `/api/admin/exams/${bbbFinal.id}/shirt-images/chart`,
      headers: { cookie: adminCookie },
      payload: { mimeType: 'image/png', dataBase64: pngBytes.toString('base64') },
    });
    assert.equal(chartUp.statusCode, 200, chartUp.body);
    const chartGet = await app.inject({ method: 'GET', url: `/api/exams/${bbbFinal.id}/shirt-images/chart` });
    assert.equal(chartGet.statusCode, 200);
    const chartOther = await app.inject({ method: 'GET', url: `/api/exams/${bbbFinalX.id}/shirt-images/chart` });
    assert.equal(chartOther.statusCode, 404);

    // Configure Final with venueName + package prices and confirm schedule
    const confirmFinal = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${bbbFinal.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${rev}"` },
      payload: {
        action: 'confirm_schedule',
        openDate: bangkokOffsetDate(0),
        closeDate: bangkokOffsetDate(5),
        examDate: bangkokOffsetDate(30),
        venueName: 'Centara Grand Bangkok',
        packagePrices: { onsite_ceremony: 7900, online: 4500 },
        guestPrice: 4500,
      },
    });
    assert.equal(confirmFinal.statusCode, 200, confirmFinal.body);
    assert.equal(confirmFinal.json().exam.lifecycle.status, 'open');
    assert.equal(confirmFinal.json().exam.venueName, 'Centara Grand Bangkok');

    // An unbound link cannot expose another account's published result or prefill.
    await db.query('UPDATE exam_rounds SET final_manually_closed=true WHERE id=$1', [bbbFinal.id]);
    const finalInvite = await app.inject({
      method: 'POST', url: `/api/admin/exams/${bbbFinal.id}/temp-links`,
      headers: { cookie: adminCookie },
      payload: { recipientName: 'Nicha Srisawat', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
    });
    assert.equal(finalInvite.statusCode, 400);
    const proof=await publishedRight(db,bbbFinal.id,userAId,'Nicha Srisawat');
    const examNo=(await db.query('SELECT exam_no FROM result_entries WHERE version_id=$1',[proof.sourceResultVersionId])).rows[0].exam_no;
    const latePreview=await app.inject({method:'POST',url:`/api/admin/exams/${bbbFinal.id}/temp-links/preview`,
      headers:{cookie:adminCookie},payload:{examNo}});
    assert.equal(latePreview.statusCode,200,latePreview.body);
    assert.equal(latePreview.json().name,'Nicha Srisawat');
    assert.equal(latePreview.json().grade,'PRIMARY 1');
    const late=await app.inject({method:'POST',url:`/api/admin/exams/${bbbFinal.id}/temp-links`,
      headers:{cookie:adminCookie},payload:{recipientName:'Nicha Srisawat',examNo,...proof,expiresAt:new Date(Date.now()+3600000).toISOString()}});
    assert.equal(late.statusCode,201,late.body);
    const tempLinkToken=late.json().token;
    const lookup=(cookie,no)=>app.inject({method:'POST',url:'/api/applications/final-eligibility/lookup',
      headers:{cookie},payload:{targetRoundId:bbbFinal.id,examNo:no,candidateName:"Nicha Srisawat",tempLinkToken}});
    assert.deepEqual((await lookup(userBCookie,examNo)).json(),{status:'contact_admin'});
    assert.deepEqual((await lookup(userACookie,'wrong')).json(),{status:'contact_admin'});
    assert.equal((await lookup(userACookie,examNo)).json().status,'verified');

    // Submit Final application choosing new grade PRIMARY 2, with required photo & shirt size
    const finalSubmit = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: userACookie },
      payload: {
        applicant: { firstNameEn: 'Nicha', lastNameEn: 'Srisawat', dateOfBirth: '2016-01-10', schoolName: 'Srisawat School', contactEmail: 'student-a@ocec.test', contactPhone: '0812345678', address: { address1: '10', city: 'BKK', province: 'BKK', postalCode: '10110' } },
        items: [{ roundId: bbbFinal.id, gradeId: p2Id, format: 'paper', packageCode: 'onsite_ceremony', shirtSize: 'M', guests: [] }],
        pastPaperIds: [],
        source: 'final',
        ...proof, tempLinkToken,
        slip: slipPayload,
        certificatePhoto: photoPng,
      },
    });
    assert.equal(finalSubmit.statusCode, 201, finalSubmit.body);
    const finalAppId = finalSubmit.json().application.id;
    assert.equal((await lookup(userACookie,examNo)).statusCode,409);
    await db.query('UPDATE exam_rounds SET final_manually_closed=false WHERE id=$1', [bbbFinal.id]);
    // Verify Final payment uses Final payment account!
    const payRowFinal = (await db.query('SELECT payment_account_id FROM payments WHERE application_id=$1', [finalAppId])).rows[0];
    assert.equal(payRowFinal.payment_account_id, 'ocec-final-account');

    // Apply Final ID -> enqueues drive.rename_photo -> renames Drive file to F2026001_Nicha_Srisawat.png!
    await importFinalIds(bbbFinal.id, 'final-ids.xlsx', [
      { candidateNo: 'F2026001', grade: 'PRIMARY 2', schoolName: 'Srisawat School', candidateName: 'Nicha Srisawat' },
    ], adminId);
    const applied = await applyFinalIds(bbbFinal.id, adminId);
    assert.equal(applied.applied, true);
    assert.equal(applied.renameJobsQueued, 1);
    for (let i = 0; i < 10; i += 1) {
      const processed = await processIntegrationJob();
      if (!processed) break;
    }
    const finalPhotoRow = (await db.query('SELECT cp.file_name, cp.drive_file_id FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id WHERE ai.application_id=$1', [finalAppId])).rows[0];
    assert.equal(finalPhotoRow.file_name, 'F2026001_Nicha_Srisawat.png');
    assert.ok(drivePatches.some((p) => p.url.includes(finalPhotoRow.drive_file_id) && p.name === 'F2026001_Nicha_Srisawat.png'));

    // Replacing Final photo AFTER exam number exists uses <examNumber>_First_Last.<ext> immediately, while deleting Final photo is blocked (409)
    const finalItemId = (await db.query('SELECT id FROM application_items WHERE application_id=$1', [finalAppId])).rows[0].id;
    const replacePhoto = () => app.inject({
      method: 'POST',
      url: `/api/applications/${finalAppId}/certificate-photo`,
      headers: { cookie: userACookie },
      payload: { itemId: finalItemId, ...photoJpg },
    });
    assert.equal((await replacePhoto()).statusCode,409);
    await db.query("UPDATE applications SET status='approved',approved_at=now() WHERE id=$1",[finalAppId]);
    await db.query("UPDATE exam_rounds SET edit_close_date=current_date+1 WHERE id IN (SELECT exam_round_id FROM application_items WHERE application_id=$1)",[finalAppId]);
    const replaceFinalPhoto = await replacePhoto();
    assert.equal(replaceFinalPhoto.statusCode, 200, replaceFinalPhoto.body);
    const replacedRow = (await db.query('SELECT file_name FROM certificate_photos WHERE application_item_id=$1', [finalItemId])).rows[0];
    assert.equal(replacedRow.file_name, 'F2026001_Nicha_Srisawat.jpg');

    const delFinalPhoto = await app.inject({
      method: 'DELETE',
      url: `/api/applications/${finalAppId}/certificate-photo?itemId=${finalItemId}`,
      headers: { cookie: userACookie },
    });
    assert.equal(delFinalPhoto.statusCode, 409);

    // Expired temp link is rejected cleanly
    const expCreate = await app.inject({
      method: 'POST',
      url: `/api/admin/exams/${bbbHeat.id}/temp-links`,
      headers: { cookie: adminCookie },
      payload: { recipientEmail: 'student-b@ocec.test', recipientName: 'Expired User', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
    });
    assert.equal(expCreate.statusCode, 201);
    await db.query("UPDATE registration_invite_links SET expires_at = now() - interval '5 minutes' WHERE id=$1", [expCreate.json().link.id]);
    const expVal = await app.inject({
      method: 'POST',
      url: '/api/temp-links/validate',
      headers: { cookie: userBCookie },
      payload: { token: expCreate.json().token },
    });
    assert.equal(expVal.statusCode, 410);

    // Reopen closed Heat round with new close date -> opens for all eligible public applicants
    const latestRev = (await loadCatalog()).revision;
    const reopenHeat = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${bbbHeat.id}`,
      headers: { cookie: adminCookie, 'if-match': `"catalog-rev-${latestRev}"` },
      payload: { action: 'reopen', closeDate: bangkokOffsetDate(7) },
    });
    assert.equal(reopenHeat.statusCode, 200, reopenHeat.body);
    assert.equal(reopenHeat.json().exam.lifecycle.status, 'open');
    assert.equal(reopenHeat.json().exam.isOpen, true);
  });

  test('migration 026 upgrades an existing 025 database safely while preserving grade FKs, normalizing labels, backfilling payment groups, and migrating shirt charts', async () => {
    const adminUrl = new URL(testUrl);
    adminUrl.pathname = '/postgres';
    const dbName = `ocec_mig026_${randomBytes(6).toString('hex')}`;
    const admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    const scratchUrl = new URL(testUrl);
    scratchUrl.pathname = `/${dbName}`;
    const pool = new pg.Pool({ connectionString: scratchUrl.toString(), max: 4 });
    try {
      await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
      const upTo025 = RELEASE_MIGRATIONS.filter((file) => file <= '025_catalog_revision.sql');
      for (const file of upTo025) {
        const sql = await readFile(join(migrationsDir, file), 'utf8');
        await pool.query(sql);
        await pool.query('INSERT INTO schema_migrations(version) VALUES($1)', [file]);
      }

      // Seed legacy pre-026 data: legacy grade labels, existing round/application/result, legacy payment account, legacy global shirt chart
      await pool.query(`INSERT INTO competitions(id,short_name,name,subject) VALUES
        ('bbb','BBB','Big Bay Bei','Mathematics'),
        ('hkico','HKICO','HKICO','Informatics'),
        ('hkiso','HKISO','HKISO','Science'),
        ('timo','TIMO','TIMO','Mathematics'),
        ('hkimo','HKIMO','HKIMO','Mathematics')
        ON CONFLICT (id) DO NOTHING`);
      await pool.query("INSERT INTO grade_catalog(id,label,sort_order,active) VALUES ('grade-p1','Primary 1',1,true), ('grade-p2-scratch','Primary 2 — Scratch',2,true) ON CONFLICT (id) DO NOTHING");
      await pool.query("INSERT INTO exam_centers(id,code,name,active) VALUES ('center-554','554','Test Center',true) ON CONFLICT (id) DO NOTHING");
      await pool.query(`INSERT INTO exam_rounds(id,competition_id,round_type,year,title,open_date,close_date,exam_date,is_open) VALUES
        ('r-heat-25','bbb','HEAT','2025','BBB Heat 2025','2025-01-01','2025-01-31','2025-02-15',true),
        ('r-final-25','bbb','FINAL','2025','BBB Final 2025','2025-03-01','2025-03-31','2025-04-15',true)`);
      const uId = (await pool.query("INSERT INTO users(google_sub,email,display_name,is_admin) VALUES ('mig-u','mig@ocec.test','Mig User',false) RETURNING id")).rows[0].id;
      const apId = (await pool.query("INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone) VALUES ('Old','Student','2015-01-01','Old School','mig@ocec.test','0811111111') RETURNING id")).rows[0].id;
      const appId = (await pool.query("INSERT INTO applications(applicant_id,owner_user_id,source,status,registration_total_satang) VALUES ($1,$2,'self','approved',75500) RETURNING id", [apId, uId])).rows[0].id;
      const itemId = (await pool.query("INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key) VALUES ($1,'r-heat-25','grade-p1','paper','center-554',75500,'{}'::jsonb,'legacy-dup-key') RETURNING id", [appId])).rows[0].id;
      await pool.query("INSERT INTO payment_accounts(id,bank_name,account_name,account_number,category,show_in_form,active) VALUES ('legacy-acc','KBank','OCEC','123-4-56789-0','president',true,true)");
      await pool.query("INSERT INTO final_shirt_images(kind,mime_type,content_bytes,updated_by) VALUES ('chart','image/png',$1,$2)", [pngBytes, uId]);

      // Apply migration 026 via migrate()
      await migrate({ pool, silent: true });

      // Verify grade IDs & FKs preserved with canonical labels!
      const g1After = (await pool.query("SELECT id, label FROM grade_catalog WHERE id='grade-p1'")).rows[0];
      const gScratchAfter = (await pool.query("SELECT id, label FROM grade_catalog WHERE id='grade-p2-scratch'")).rows[0];
      assert.equal(g1After.label, 'PRIMARY 1');
      assert.equal(gScratchAfter.label, 'PRIMARY 2 - Scratch');
      const itemAfter = (await pool.query('SELECT grade_id FROM application_items WHERE id=$1', [itemId])).rows[0];
      assert.equal(itemAfter.grade_id, 'grade-p1');

      // Verify competition_grade_sets populated for all 5 competitions
      const cgsCounts = (await pool.query('SELECT competition_id, count(*)::int AS c FROM competition_grade_sets GROUP BY competition_id ORDER BY competition_id')).rows;
      assert.deepEqual(cgsCounts, [
        { competition_id: 'bbb', c: 10 },
        { competition_id: 'hkico', c: 9 },
        { competition_id: 'hkimo', c: 10 },
        { competition_id: 'hkiso', c: 9 },
        { competition_id: 'timo', c: 10 },
      ]);

      // Verify payment account backfilled both Heat & Final flags
      const accAfter = (await pool.query("SELECT show_in_heat_form, show_in_final_form FROM payment_accounts WHERE id='legacy-acc'")).rows[0];
      assert.equal(accAfter.show_in_heat_form, true);
      assert.equal(accAfter.show_in_final_form, true);

      // Verify global final_shirt_images copied to existing Final round
      const roundShirt = (await pool.query("SELECT exam_round_id, kind FROM exam_round_shirt_images WHERE exam_round_id='r-final-25' AND kind='chart'")).rows[0];
      assert.ok(roundShirt, 'existing Final round should receive migrated shirt chart');
    } finally {
      await pool.end().catch(() => {});
      await admin.query(`DROP DATABASE "${dbName}" WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  });
}
