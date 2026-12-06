import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { seed } from '../server/seed.js';
import { createIndividualDraft } from '../server/applications.js';
import { formatCatalogEtag, loadCatalog, saveGeneralCatalogOptions } from '../server/catalog.js';
import { app } from '../server/index.js';

const testUrl = process.env.TEST_DATABASE_URL;

if (!testUrl) {
  test('competition past paper DB tests require TEST_DATABASE_URL', { skip: 'Use npm run test:db' }, () => {});
} else {
  const parsed = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) || !parsed.pathname.toLowerCase().includes('test')) {
    throw new Error('TEST_DATABASE_URL must point to a local database with "test" in its name');
  }
  process.env.DATABASE_URL = testUrl;

  const runId = randomUUID().slice(0, 8);
  let ownerId;
  let adminId;
  let gradeId;
  let adminCookie;

  app.log.level = 'silent';

  test.before(async () => {
    await seed();
    const owner = await getPool().query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Test Candidate',false) RETURNING id",
      [`pp-user-${runId}`, `pp-user-${runId}@example.test`],
    );
    ownerId = owner.rows[0].id;
    const adminEmail = `pp-admin-${runId}@example.test`;
    const admin = await getPool().query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Test Admin',true) RETURNING id",
      [`pp-admin-${runId}`, adminEmail],
    );
    adminId = admin.rows[0].id;
    process.env.ADMIN_EMAILS = adminEmail;
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const digest = createHash('sha256').update(token).digest('hex');
    await getPool().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [digest, adminId]);
    adminCookie = `ocec_session=${token}`;
    gradeId = (await getPool().query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1' LIMIT 1")).rows[0].id;
  });

  test.after(async () => {
    await app.close();
    await getPool().end();
  });

  test('competition past paper settings persist selections, reject unchecked or unreviewed papers on new drafts, and preserve prior orders', async () => {
    // 1. Insert TIMO past papers into DB (one with competition_id=null to test whole-word fallback matching)
    await getPool().query(
      `INSERT INTO past_papers(id, competition_id, group_name, title, detail, price_satang, active, archived)
       VALUES
         ('timo-pp-2025', NULL, 'Past Papers', 'TIMO Past Papers - 2025', 'PDF + VDO', 25000, true, false),
         ('timo-pp-2026', 'timo', 'TIMO Past Papers', 'TIMO Past Papers - 2026', 'PDF + VDO', 30000, true, false)
       ON CONFLICT (id) DO NOTHING`,
    );

    // 2. Create TIMO 2026 rounds and open Heat round
    const initialCatalog = await loadCatalog();
    assert.equal(initialCatalog.pastPapers.find((p) => p.id === 'timo-pp-2025')?.competitionId, 'timo');
    assert.equal(initialCatalog.pastPapers.find((p) => p.id === 'timo-pp-2026')?.competitionId, 'timo');

    const createYearlyRes = await app.inject({
      method: 'POST',
      url: '/api/admin/exams/yearly',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(initialCatalog.revision) },
      payload: { competitionId: 'timo', year: '2026', expectedRevision: initialCatalog.revision },
    });
    assert.equal(createYearlyRes.statusCode, 201, createYearlyRes.body);
    const createdBody = createYearlyRes.json();
    const openRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/exams/timo-heat-2026',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(createdBody.revision) },
      payload: {
        action: 'open_now',
        openDate: '2026-01-01',
        closeDate: '2026-12-31',
        examDate: '2027-01-15',
        centerIds: ['center-554'],
        prices: { paperBased: 755, onlineExam: 655 },
      },
    });
    assert.equal(openRes.statusCode, 200, openRes.body);
    let currentRevision = openRes.json().revision;

    // 3. Before any explicit past-paper exclusion, ordering timo-pp-2025 succeeds and records the historical order
    const priorDraft = await createIndividualDraft({
      applicant: {
        firstNameEn: `Prior${runId}`, lastNameEn: 'Student', dateOfBirth: '2016-05-05',
        schoolName: 'Test School', contactEmail: `prior-${runId}@example.test`, contactPhone: '0811111111',
      },
      items: [{ roundId: 'timo-heat-2026', gradeId, format: 'paper', centerId: 'center-554' }],
      pastPaperIds: ['timo-pp-2025', 'timo-pp-2026'],
    }, ownerId);
    assert.ok(priorDraft.id);

    // 4. Admin unchecks timo-pp-2025 on timo-heat-2026 only, keeping timo-pp-2026 selected
    const saveRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/exams/timo-heat-2026',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(currentRevision) },
      payload: {
        action: 'save_past_papers',
        selectedPastPaperIds: ['timo-pp-2026'],
        excludedPastPaperIds: ['timo-pp-2025'],
      },
    });
    assert.equal(saveRes.statusCode, 200, saveRes.body);
    const savedBody = saveRes.json();
    currentRevision = savedBody.revision;
    const timoHeat = savedBody.exams.find((e) => e.id === 'timo-heat-2026');
    const timoFinal = savedBody.exams.find((e) => e.id === 'timo-final-2026');
    assert.equal(timoHeat.pastPapersConfigured, true);
    assert.deepEqual(timoHeat.selectedPastPaperIds, ['timo-pp-2026']);
    assert.deepEqual(timoHeat.excludedPastPaperIds, ['timo-pp-2025']);
    // Final round must stay unconfigured / independent from Heat round
    assert.equal(timoFinal.pastPapersConfigured, false);
    assert.equal(timoFinal.selectedPastPaperIds, null);
    assert.deepEqual(timoFinal.excludedPastPaperIds, []);

    // Configure timo-final-2026 independently with timo-pp-2025 only
    const saveFinalRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/exams/timo-final-2026',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(currentRevision) },
      payload: {
        action: 'save_past_papers',
        selectedPastPaperIds: ['timo-pp-2025'],
        excludedPastPaperIds: ['timo-pp-2026'],
      },
    });
    assert.equal(saveFinalRes.statusCode, 200, saveFinalRes.body);
    const afterFinalBody = saveFinalRes.json();
    currentRevision = afterFinalBody.revision;
    assert.deepEqual(afterFinalBody.exams.find((e) => e.id === 'timo-heat-2026').selectedPastPaperIds, ['timo-pp-2026']);
    assert.deepEqual(afterFinalBody.exams.find((e) => e.id === 'timo-final-2026').selectedPastPaperIds, ['timo-pp-2025']);
    const savedCatalog = await loadCatalog();
    currentRevision = savedCatalog.revision;

    // 5. Historical application total and past paper rows remain untouched!
    const priorRows = await getPool().query('SELECT past_paper_id FROM application_past_papers WHERE application_id=$1 ORDER BY past_paper_id', [priorDraft.id]);
    assert.deepEqual(priorRows.rows.map((r) => r.past_paper_id), ['timo-pp-2025', 'timo-pp-2026']);
    const priorTotals = await getPool().query('SELECT paper_total_satang FROM applications WHERE id=$1', [priorDraft.id]);
    assert.equal(Number(priorTotals.rows[0].paper_total_satang), 55000);

    // 6. New application attempting to buy unchecked timo-pp-2025 is rejected with HTTP 400
    await assert.rejects(
      () => createIndividualDraft({
        applicant: {
          firstNameEn: `Rejected${runId}`, lastNameEn: 'Student', dateOfBirth: '2016-05-06',
          schoolName: 'Test School', contactEmail: `rej-${runId}@example.test`, contactPhone: '0811111112',
        },
        items: [{ roundId: 'timo-heat-2026', gradeId, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: ['timo-pp-2025'],
      }, ownerId),
      (err) => err.statusCode === 400 && /Past paper is not enabled for this competition/.test(err.message),
    );

    // 7. New paper added to Form Options catalog does NOT bypass selection until admin reviews & saves it
    const withNewPaper = await saveGeneralCatalogOptions({
      competitions: savedCatalog.competitions,
      centers: savedCatalog.centers,
      pastPapers: [
        ...savedCatalog.pastPapers,
        { id: 'timo-pp-2027', competitionId: 'timo', group: 'TIMO Past Papers', title: 'TIMO Past Papers - 2027', detail: 'New', price: 350, active: true },
      ],
    }, adminId, { expectedRevision: currentRevision, expectedRevisionSource: 'body' });

    const reloadedTimoHeat = withNewPaper.exams.find((e) => e.id === 'timo-heat-2026');
    const reloadedTimoFinal = withNewPaper.exams.find((e) => e.id === 'timo-final-2026');
    assert.deepEqual(reloadedTimoHeat.selectedPastPaperIds, ['timo-pp-2026']);
    assert.deepEqual(reloadedTimoHeat.excludedPastPaperIds, ['timo-pp-2025']);
    assert.deepEqual(reloadedTimoFinal.selectedPastPaperIds, ['timo-pp-2025']);
    assert.deepEqual(reloadedTimoFinal.excludedPastPaperIds, ['timo-pp-2026']);

    await assert.rejects(
      () => createIndividualDraft({
        applicant: {
          firstNameEn: `Unreviewed${runId}`, lastNameEn: 'Student', dateOfBirth: '2016-05-07',
          schoolName: 'Test School', contactEmail: `unrev-${runId}@example.test`, contactPhone: '0811111113',
        },
        items: [{ roundId: 'timo-heat-2026', gradeId, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: ['timo-pp-2027'],
      }, ownerId),
      (err) => err.statusCode === 400 && /Past paper is not enabled for this competition/.test(err.message),
    );

    // Ordering timo-pp-2026 succeeds
    const validNewDraft = await createIndividualDraft({
      applicant: {
        firstNameEn: `Allowed${runId}`, lastNameEn: 'Student', dateOfBirth: '2016-05-08',
        schoolName: 'Test School', contactEmail: `ok-${runId}@example.test`, contactPhone: '0811111114',
      },
      items: [{ roundId: 'timo-heat-2026', gradeId, format: 'paper', centerId: 'center-554' }],
      pastPaperIds: ['timo-pp-2026'],
    }, ownerId);
    assert.ok(validNewDraft.id);
  });
}
