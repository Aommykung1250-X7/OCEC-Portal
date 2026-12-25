import { nameFixture } from './nameFixture.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { seed } from '../server/seed.js';
import {
  createIndividualDraft,
  createSchoolDraft,
  listAllApplications,
  updateOwnedApplicationProfile,
} from '../server/applications.js';
import { formatCatalogEtag, loadCatalog } from '../server/catalog.js';
import { selectDeliveries } from '../server/deliverySheets.js';
import { app } from '../server/index.js';
import {
  buildPastPaperPurchaseRecords,
  filterPastPaperRecords,
  summarizePastPaperReport,
} from '../src/features/admin/pastPaperReport.js';

const testUrl = process.env.TEST_DATABASE_URL;

if (!testUrl) {
  test('past paper central catalog & sale settings DB tests require TEST_DATABASE_URL', { skip: 'Use npm run test:db' }, () => {});
} else {
  const parsed = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) || !parsed.pathname.toLowerCase().includes('test')) {
    throw new Error('TEST_DATABASE_URL must point to a local database with "test" in its name');
  }
  process.env.DATABASE_URL = testUrl;

  const runId = randomUUID().slice(0, 8);
  let ownerId;
  let adminId;
  let grade1Id;
  let grade2Id;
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
    grade1Id = (await getPool().query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1' LIMIT 1")).rows[0].id;
    grade2Id = (await getPool().query("SELECT id FROM grade_catalog WHERE label='PRIMARY 2' LIMIT 1")).rows[0].id;
  });

  test.after(async () => {
    await app.close();
    await getPool().end();
  });

  async function currentRev() {
    return (await loadCatalog()).revision;
  }

  test('Admin Past Paper CRUD enforces validation, duplicate check, stable ID on edit, archive/restore rules, and never auto-enables for sale', async () => {
    let rev = await currentRev();

    // 1. Rejects invalid fields (FINAL_X, bad year, negative price)
    const badRes = await app.inject({
      method: 'POST',
      url: '/api/admin/past-papers',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { competitionId: 'bbb', paperRoundType: 'FINAL_X', paperYear: 2026, title: 'Bad', price: 250 },
    });
    assert.equal(badRes.statusCode, 400);

    const badPriceRes = await app.inject({
      method: 'POST',
      url: '/api/admin/past-papers',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { competitionId: 'bbb', paperRoundType: 'HEAT', paperYear: 2026, title: 'Bad Price', price: -50 },
    });
    assert.equal(badPriceRes.statusCode, 400);

    // 2. Create valid paper with decimal price & whitespace trimming
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/past-papers',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {
        competitionId: 'timo',
        paperRoundType: 'HEAT',
        paperYear: '2026',
        title: `  TIMO CRUD Paper ${runId}  `,
        detail: '  English PDF  ',
        price: '275.50',
      },
    });
    assert.equal(createRes.statusCode, 201, createRes.body);
    const createdBody = createRes.json();
    const paperId = createdBody.paper.id;
    rev = createdBody.revision;
    assert.equal(createdBody.paper.title, `TIMO CRUD Paper ${runId}`);
    assert.equal(createdBody.paper.detail, 'English PDF');
    assert.equal(createdBody.paper.price, 275.5);
    assert.equal(createdBody.paper.priceSatang, 27550);
    assert.equal(createdBody.paper.paperRoundType, 'HEAT');
    assert.equal(createdBody.paper.paperYear, 2026);
    assert.equal(createdBody.paper.archived, false);

    // Must NOT be auto-enabled in 2026/HEAT sale settings
    const sellable2026 = await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2026&roundType=HEAT' });
    assert.equal(sellable2026.statusCode, 200);
    assert.ok(!sellable2026.json().papers.some((p) => p.id === paperId));

    // 3. Duplicate (competitionId, paperRoundType, paperYear, title) returns 409
    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/admin/past-papers',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {
        competitionId: 'timo',
        paperRoundType: 'HEAT',
        paperYear: 2026,
        title: `timo crud paper ${runId}`,
        price: 300,
      },
    });
    assert.equal(dupRes.statusCode, 409, dupRes.body);

    // 4. Edit keeps same stable ID
    const editRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/past-papers/${encodeURIComponent(paperId)}`,
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {
        competitionId: 'timo',
        paperRoundType: 'FINAL',
        paperYear: 2025,
        title: `TIMO CRUD Edited ${runId}`,
        price: 320,
      },
    });
    assert.equal(editRes.statusCode, 200, editRes.body);
    assert.equal(editRes.json().paper.id, paperId);
    assert.equal(editRes.json().paper.paperRoundType, 'FINAL');
    assert.equal(editRes.json().paper.paperYear, 2025);
    assert.equal(editRes.json().paper.price, 320);
    assert.equal(editRes.json().paper.detail, 'English PDF');
    rev = editRes.json().revision;
    for (const detail of ['เฉลยภาษาไทย', '']) {
      const result = await app.inject({
        method: 'PATCH', url: `/api/admin/past-papers/${paperId}`,
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload: { competitionId: 'timo', paperRoundType: 'FINAL', paperYear: 2025,
          title: editRes.json().paper.title, price: 320, detail },
      });
      assert.equal(result.statusCode, 200, result.body);
      assert.equal(result.json().paper.detail, detail);
      rev = result.json().revision;
    }

    // 5. Enable in 2029 HEAT, then archive -> automatically removed from active sale settings; restore -> NOT auto-enabled
    const enableRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { academicYear: '2029', registrationRoundType: 'HEAT', paperIds: [paperId] },
    });
    assert.equal(enableRes.statusCode, 200, enableRes.body);
    rev = enableRes.json().revision;

    const archiveRes = await app.inject({
      method: 'POST',
      url: `/api/admin/past-papers/${encodeURIComponent(paperId)}/archive`,
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {},
    });
    assert.equal(archiveRes.statusCode, 200, archiveRes.body);
    assert.equal(archiveRes.json().paper.archived, true);
    rev = archiveRes.json().revision;

    const afterArchiveSellable = await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2029&roundType=HEAT' });
    assert.deepEqual(afterArchiveSellable.json().papers, []);

    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/admin/past-papers/${encodeURIComponent(paperId)}/restore`,
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {},
    });
    assert.equal(restoreRes.statusCode, 200, restoreRes.body);
    assert.equal(restoreRes.json().paper.archived, false);
    // Restored paper must NOT be auto-enabled in 2029 HEAT
    const afterRestoreSellable = await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2029&roundType=HEAT' });
    assert.deepEqual(afterRestoreSellable.json().papers, []);
  });

  test('Section 24 Mandatory Acceptance Test: 2027 HEAT/FINAL fixture, A & B group submit, approval status separation, copy preview, closing paper, and immutable historical snapshots', async () => {
    let rev = await currentRev();

    // 1. Setup open 2027 HEAT rounds for BBB (500) and HKISO (500); keep HKICO & TIMO closed
    for (const compId of ['bbb', 'hkiso']) {
      const yrRes = await app.inject({
        method: 'POST',
        url: '/api/admin/exams/yearly',
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload: { competitionId: compId, year: '2027', expectedRevision: rev },
      });
      assert.equal(yrRes.statusCode, 201, yrRes.body);
      rev = yrRes.json().revision;

      const openRes = await app.inject({
        method: 'PATCH',
        url: `/api/admin/exams/${compId}-heat-2027`,
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload: {
          action: 'open_now',
          openDate: '2026-01-01',
          closeDate: '2027-12-31',
          editCloseDate: '2027-12-31',
          examDate: '2027-08-15',
          centerIds: ['center-554'],
          gradeOptions: compId === 'hkiso' ? ['PRIMARY 2', 'PRIMARY 3'] : ['PRIMARY 1', 'PRIMARY 2'],
          prices: { paperBased: 500, onlineExam: 500 },
        },
      });
      assert.equal(openRes.statusCode, 200, openRes.body);
      rev = openRes.json().revision;
    }

    // 2. Create 8 HEAT papers (250 baht each) + 4 FINAL papers (350 baht each)
    const heatDefs = [
      ['bbb', 2025, `BBB Heat 2025 ${runId}`],
      ['bbb', 2026, `BBB Heat 2026 ${runId}`],
      ['hkiso', 2025, `HKISO Heat 2025 ${runId}`],
      ['hkiso', 2026, `HKISO Heat 2026 ${runId}`],
      ['hkico', 2025, `HKICO Heat 2025 ${runId}`],
      ['hkico', 2026, `HKICO Heat 2026 ${runId}`],
      ['timo', 2025, `TIMO Heat 2025 ${runId}`],
      ['timo', 2026, `TIMO Heat 2026 ${runId}`],
    ];
    const finalDefs = [
      ['bbb', 2026, `BBB Final 2026 ${runId}`],
      ['hkiso', 2026, `HKISO Final 2026 ${runId}`],
      ['hkico', 2026, `HKICO Final 2026 ${runId}`],
      ['timo', 2026, `TIMO Final 2026 ${runId}`],
    ];

    const createdHeat = {};
    for (const [competitionId, paperYear, title] of heatDefs) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/past-papers',
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload: { competitionId, paperRoundType: 'HEAT', paperYear, title, price: 250 },
      });
      assert.equal(res.statusCode, 201, res.body);
      createdHeat[`${competitionId}-${paperYear}`] = res.json().paper;
      rev = res.json().revision;
    }
    const createdFinal = {};
    for (const [competitionId, paperYear, title] of finalDefs) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/past-papers',
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload: { competitionId, paperRoundType: 'FINAL', paperYear, title, price: 350 },
      });
      assert.equal(res.statusCode, 201, res.body);
      createdFinal[`${competitionId}-${paperYear}`] = res.json().paper;
      rev = res.json().revision;
    }

    const heatPaperIds = Object.values(createdHeat).map((p) => p.id);
    const finalPaperIds = Object.values(createdFinal).map((p) => p.id);

    // 3. Enable 8 HEAT papers for 2027/HEAT and 4 FINAL papers for 2027/FINAL
    const saveHeatSales = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { academicYear: '2027', registrationRoundType: 'HEAT', paperIds: heatPaperIds },
    });
    assert.equal(saveHeatSales.statusCode, 200, saveHeatSales.body);
    rev = saveHeatSales.json().revision;

    const saveFinalSales = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { academicYear: '2027', registrationRoundType: 'FINAL', paperIds: finalPaperIds },
    });
    assert.equal(saveFinalSales.statusCode, 200, saveFinalSales.body);
    rev = saveFinalSales.json().revision;

    // Verify public sellable endpoint returns exact sets and separates HEAT vs FINAL
    const pubHeat = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2027&roundType=HEAT' })).json();
    assert.equal(pubHeat.papers.length, 8);
    const pubFinal = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2027&roundType=FINAL' })).json();
    assert.equal(pubFinal.papers.length, 4);

    // 4. Submit Group with Applicant A (BBB+HKISO + BBB-2026 + HKISO-2025 = 1500) & Applicant B (BBB + BBB-2026 + HKICO-2025 = 1000) -> Group = 2500
    const bbb2026Id = createdHeat['bbb-2026'].id;
    const hkiso2025Id = createdHeat['hkiso-2025'].id;
    const hkico2025Id = createdHeat['hkico-2025'].id;

    // Mid-form price change check returns 409 PAST_PAPER_PRICE_CHANGED
    await assert.rejects(
      () => createIndividualDraft({
        applicant: {
          firstNameEn: nameFixture(`PriceCheck${runId}`), lastNameEn: 'Test', dateOfBirth: '2017-01-01',
          schoolName: 'School AA', contactEmail: `pc-${runId}@example.test`, contactPhone: '0812345670',
        },
        items: [{ roundId: 'bbb-heat-2027', gradeId: grade1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [bbb2026Id],
        expectedPastPaperPrices: { [bbb2026Id]: 999 },
      }, ownerId),
      (err) => err.statusCode === 409 && err.code === 'PAST_PAPER_PRICE_CHANGED',
    );

    // Duplicate pastPaperIds within one applicant rejected
    await assert.rejects(
      () => createIndividualDraft({
        applicant: {
          firstNameEn: nameFixture(`DupPP${runId}`), lastNameEn: 'Test', dateOfBirth: '2017-01-01',
          schoolName: 'School AA', contactEmail: `dup-${runId}@example.test`, contactPhone: '0812345670',
        },
        items: [{ roundId: 'bbb-heat-2027', gradeId: grade1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [bbb2026Id, bbb2026Id],
      }, ownerId),
      (err) => err.statusCode === 400,
    );

    const groupBatch = await createSchoolDraft({
      groupName: `Acceptance Group ${runId}`,
      schoolName: 'School AA',
      source: 'manual',
      applicants: [
        {
          applicant: {
            firstNameEn: nameFixture(`StudentA${runId}`), lastNameEn: 'Alpha', dateOfBirth: '2017-02-02',
            schoolName: 'School AA', contactEmail: `a-${runId}@example.test`, contactPhone: '0811111111',
          },
          items: [
            { roundId: 'bbb-heat-2027', gradeId: grade1Id, format: 'paper', centerId: 'center-554' },
            { roundId: 'hkiso-heat-2027', gradeId: grade2Id, format: 'paper', centerId: 'center-554' },
          ],
          pastPaperIds: [bbb2026Id, hkiso2025Id],
          expectedPastPaperPrices: { [bbb2026Id]: 250, [hkiso2025Id]: 250 },
        },
        {
          applicant: {
            firstNameEn: nameFixture(`StudentB${runId}`), lastNameEn: 'Beta', dateOfBirth: '2016-03-03',
            schoolName: 'School BB', contactEmail: `b-${runId}@example.test`, contactPhone: '0822222222',
          },
          items: [
            { roundId: 'bbb-heat-2027', gradeId: grade2Id, format: 'paper', centerId: 'center-554' },
          ],
          pastPaperIds: [bbb2026Id, hkico2025Id],
          expectedPastPaperPrices: { [bbb2026Id]: 250, [hkico2025Id]: 250 },
        },
      ],
    }, ownerId, `pp-user-${runId}@example.test`);

    assert.equal(groupBatch.applicationIds.length, 2);
    assert.equal(groupBatch.total, 2500);
    const [appAId, appBId] = groupBatch.applicationIds;
    const appTotalsRes = await getPool().query(
      'SELECT id, registration_total_satang, paper_total_satang, total_satang FROM applications WHERE id = ANY($1::uuid[])',
      [[appAId, appBId]],
    );
    const appA = appTotalsRes.rows.find((r) => r.id === appAId);
    const appB = appTotalsRes.rows.find((r) => r.id === appBId);
    assert.equal(Number(appA.registration_total_satang), 100000);
    assert.equal(Number(appA.paper_total_satang), 50000);
    assert.equal(Number(appA.total_satang), 150000);
    assert.equal(Number(appB.registration_total_satang), 50000);
    assert.equal(Number(appB.paper_total_satang), 50000);
    assert.equal(Number(appB.total_satang), 100000);

    // Move both to pending (submitted, before approval)
    await getPool().query(
      "UPDATE applications SET status='pending', submitted_at=now() WHERE id = ANY($1::uuid[])",
      [[appA.id, appB.id]],
    );

    // 5. Before approval: approved = 0 sets / 0 baht, pending = 4 sets / 1,000 baht
    const catalogNow = await loadCatalog();
    const allAppsPending = (await listAllApplications()).filter((a) => [appA.id, appB.id].includes(a.id));
    const recordsPending = filterPastPaperRecords(
      buildPastPaperPurchaseRecords(allAppsPending, catalogNow.competitions),
      { registrationYear: '2027', registrationRound: 'HEAT' },
    );
    const beforeApprovalSummary = summarizePastPaperReport(recordsPending, {
      statusFilter: 'approved',
      competitionCatalog: catalogNow.competitions,
    });
    assert.equal(beforeApprovalSummary.display.sets, 0);
    assert.equal(beforeApprovalSummary.display.revenue, 0);
    assert.equal(beforeApprovalSummary.approved.sets, 0);
    assert.equal(beforeApprovalSummary.pending.sets, 4);
    assert.equal(beforeApprovalSummary.pending.revenue, 1000);

    // 6. Approve A & B
    await getPool().query(
      "UPDATE applications SET status='approved', approved_at=now() WHERE id = ANY($1::uuid[])",
      [[appA.id, appB.id]],
    );
    const allAppsApproved = (await listAllApplications()).filter((a) => [appA.id, appB.id].includes(a.id));
    const recordsApproved = filterPastPaperRecords(
      buildPastPaperPurchaseRecords(allAppsApproved, catalogNow.competitions),
      { registrationYear: '2027', registrationRound: 'HEAT' },
    );
    const afterApprovalSummary = summarizePastPaperReport(recordsApproved, {
      statusFilter: 'approved',
      competitionCatalog: catalogNow.competitions,
    });
    assert.equal(afterApprovalSummary.display.buyers, 2);
    assert.equal(afterApprovalSummary.display.sets, 4);
    assert.equal(afterApprovalSummary.display.revenue, 1000);
    assert.equal(afterApprovalSummary.byPaper.find((r) => r.paperId === bbb2026Id)?.sets, 2);
    assert.equal(afterApprovalSummary.byPaper.find((r) => r.paperId === bbb2026Id)?.total, 500);
    assert.equal(afterApprovalSummary.byPaper.find((r) => r.paperId === hkiso2025Id)?.sets, 1);
    assert.equal(afterApprovalSummary.byPaper.find((r) => r.paperId === hkiso2025Id)?.total, 250);
    assert.equal(afterApprovalSummary.byPaper.find((r) => r.paperId === hkico2025Id)?.sets, 1);
    assert.equal(afterApprovalSummary.byPaper.find((r) => r.paperId === hkico2025Id)?.total, 250);

    // 7. Add 1 new paper to central catalog -> must NOT appear in 2027/HEAT sellable until added
    const newPaperRes = await app.inject({
      method: 'POST',
      url: '/api/admin/past-papers',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { competitionId: 'bbb', paperRoundType: 'HEAT', paperYear: 2024, title: `BBB New Unselected ${runId}`, price: 250 },
    });
    assert.equal(newPaperRes.statusCode, 201, newPaperRes.body);
    const newPaperId = newPaperRes.json().paper.id;
    rev = newPaperRes.json().revision;
    const sellableCheck = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2027&roundType=HEAT' })).json();
    assert.ok(!sellableCheck.papers.some((p) => p.id === newPaperId));

    // 8. Copy-from-previous-year preview (2027 -> 2028) skips archived papers & does NOT mutate 2027
    const copyPreviewRes = await app.inject({
      method: 'POST',
      url: '/api/admin/past-paper-sales/copy-preview',
      headers: { cookie: adminCookie },
      payload: { sourceAcademicYear: '2027', targetAcademicYear: '2028', registrationRoundType: 'HEAT' },
    });
    assert.equal(copyPreviewRes.statusCode, 200, copyPreviewRes.body);
    assert.equal(copyPreviewRes.json().copyablePaperIds.length, 8);
    assert.equal(copyPreviewRes.json().skippedArchivedPapers.length, 0);

    // 9. Remove BBB-2026 from 2027/HEAT sale settings
    const closeBbb2026Res = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {
        academicYear: '2027',
        registrationRoundType: 'HEAT',
        paperIds: heatPaperIds.filter((id) => id !== bbb2026Id),
      },
    });
    assert.equal(closeBbb2026Res.statusCode, 200, closeBbb2026Res.body);
    rev = closeBbb2026Res.json().revision;

    // New applicant trying to buy closed BBB-2026 is rejected with 400 PAST_PAPER_NOT_FOR_SALE
    await assert.rejects(
      () => createIndividualDraft({
        applicant: {
          firstNameEn: nameFixture(`LateBuyer${runId}`), lastNameEn: 'Denied', dateOfBirth: '2017-04-04',
          schoolName: 'School AA', contactEmail: `late-${runId}@example.test`, contactPhone: '0833333333',
        },
        items: [{ roundId: 'bbb-heat-2027', gradeId: grade1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [bbb2026Id],
      }, ownerId),
      (err) => err.statusCode === 400 && err.code === 'PAST_PAPER_NOT_FOR_SALE',
    );

    // 10. Edit BBB-2026 title & price in catalog + archive HKICO-2025 -> historical applications, totals, report & delivery sheet snapshots remain IMMUTABLE!
    const renameRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/past-papers/${encodeURIComponent(bbb2026Id)}`,
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { competitionId: 'bbb', paperRoundType: 'HEAT', paperYear: 2026, title: `BBB RENAMED ${runId}`, price: 999 },
    });
    assert.equal(renameRes.statusCode, 200, renameRes.body);
    rev = renameRes.json().revision;

    const archiveHkicoRes = await app.inject({
      method: 'POST',
      url: `/api/admin/past-papers/${encodeURIComponent(hkico2025Id)}/archive`,
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {},
    });
    assert.equal(archiveHkicoRes.statusCode, 200, archiveHkicoRes.body);
    rev = archiveHkicoRes.json().revision;

    // Editing applicant B's profile preserves purchased archived HKICO-2025 & renamed BBB-2026 snapshots
    await updateOwnedApplicationProfile(appB.id, {
      firstNameEn: nameFixture(`StudentB${runId}`),
      middleNameEn: '',
      lastNameEn: 'BetaUpdated',
      firstNameTh: '',
      lastNameTh: '',
      schoolName: 'School BB',
      contactEmail: `b-${runId}@example.test`,
      contactPhone: '0822222222',
      address: { address1: '123 Test Rd', city: 'Bangkok', province: 'Bangkok', postalCode: '10110' },
    }, ownerId);

    const catalogAfterMutation = await loadCatalog();
    const immutableApps = (await listAllApplications()).filter((a) => [appA.id, appB.id].includes(a.id));
    const immutableRecords = filterPastPaperRecords(
      buildPastPaperPurchaseRecords(immutableApps, catalogAfterMutation.competitions),
      { registrationYear: '2027', registrationRound: 'HEAT' },
    );
    const immutableSummary = summarizePastPaperReport(immutableRecords, {
      statusFilter: 'approved',
      competitionCatalog: catalogAfterMutation.competitions,
    });
    // Still 2 sets / 500 baht for BBB-2026 with ORIGINAL snapshot title (NOT "BBB RENAMED", NOT 999 baht!)
    const snapBbb = immutableSummary.byPaper.find((r) => r.paperId === bbb2026Id);
    assert.equal(snapBbb.sets, 2);
    assert.equal(snapBbb.total, 500);
    assert.equal(snapBbb.title, `BBB Heat 2026 ${runId}`);
    // Archived HKICO-2025 still counted in historical sales!
    const snapHkico = immutableSummary.byPaper.find((r) => r.paperId === hkico2025Id);
    assert.equal(snapHkico.sets, 1);
    assert.equal(snapHkico.total, 250);

    // Google Sheets delivery selector uses snapshot titles and supports cross-competition filter
    const deliveries = await selectDeliveries({
      kind: 'papers',
      year: '2027',
      round: 'HEAT',
      competition: 'HKICO',
      registeredCompetition: 'BBB',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      approvedOnly: true,
    });
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].paper, `HKICO Heat 2025 ${runId}`);
  });

  test('Migration 038 backfill is idempotent, infers unambiguous legacy metadata conservatively, and flags ambiguous legacy rows with needs_review=true', async () => {
    const legacyCleanId = `legacy-clean-${runId}`;
    const legacyAmbigId = `legacy-ambig-${runId}`;
    await getPool().query(
      `INSERT INTO past_papers(id, competition_id, group_name, title, detail, price_satang, active, archived, paper_round_type, paper_year, needs_review)
       VALUES
         ($1, NULL, 'TIMO Past Papers', 'TIMO Heat Round 2024', '', 25000, true, false, NULL, NULL, false),
         ($2, NULL, 'Special Pack', 'Mystery Practice Set', '', 20000, true, false, NULL, NULL, false)`,
      [legacyCleanId, legacyAmbigId],
    );

    const migrationSql = await readFile(new URL('../server/migrations/038_past_paper_catalog_and_sale_settings.sql', import.meta.url), 'utf8');
    // Run migration SQL twice to guarantee full idempotency
    await getPool().query(migrationSql);
    await getPool().query(migrationSql);

    const res = await getPool().query(
      'SELECT id, competition_id, paper_round_type, paper_year, needs_review FROM past_papers WHERE id = ANY($1::text[])',
      [[legacyCleanId, legacyAmbigId]],
    );
    const cleanRow = res.rows.find((r) => r.id === legacyCleanId);
    const ambigRow = res.rows.find((r) => r.id === legacyAmbigId);

    assert.equal(cleanRow.competition_id, 'timo');
    assert.equal(cleanRow.paper_round_type, 'HEAT');
    assert.equal(Number(cleanRow.paper_year), 2024);
    assert.equal(cleanRow.needs_review, false);

    // Ambiguous row must NOT guess blindly; must stay flagged needs_review=true
    assert.equal(ambigRow.competition_id, null);
    assert.equal(ambigRow.paper_round_type, null);
    assert.equal(ambigRow.paper_year, null);
    assert.equal(ambigRow.needs_review, true);
  });

  test('Issue 1 (P1): Migration 038 & Forward Migration 039 keep FINAL and FINAL_X strictly separate, honor empty FINAL_X, preserve fallback when FINAL_X unconfigured, protect admin-edited FINAL, and stay idempotent', async () => {
    const db = getPool();
    const m038Sql = await readFile(new URL('../server/migrations/038_past_paper_catalog_and_sale_settings.sql', import.meta.url), 'utf8');
    const m039Sql = await readFile(new URL('../server/migrations/039_past_paper_guardrails_and_reconciliation.sql', import.meta.url), 'utf8');

    const paperA = `fx-paper-a-${runId}`;
    const paperB = `fx-paper-b-${runId}`;
    await db.query(
      `INSERT INTO past_papers(id, competition_id, paper_round_type, paper_year, group_name, title, detail, price_satang, active, archived, needs_review)
       VALUES
         ($1, 'bbb', 'FINAL', 2026, 'Big Bay Bei Past Papers', $1, '', 35000, true, false, false),
         ($2, 'bbb', 'FINAL', 2026, 'Big Bay Bei Past Papers', $2, '', 35000, true, false, false)`,
      [paperA, paperB],
    );

    // Case 1 & 4: Year 2031 — FINAL configured with [paperA], FINAL_X configured with [paperB]
    await db.query(
      `INSERT INTO exam_rounds(id, competition_id, title, year, round_type, active, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids)
       VALUES
         ($1, 'bbb', 'BBB Final 2031', '2031', 'FINAL', true, true, jsonb_build_array($3::text), '[]'::jsonb),
         ($2, 'bbb', 'BBB Final X 2031', '2031', 'FINAL_X', true, true, jsonb_build_array($4::text), '[]'::jsonb)`,
      [`bbb-final-2031-${runId}`, `bbb-finalx-2031-${runId}`, paperA, paperB],
    );

    // Case 2: Year 2032 — FINAL configured with [paperA], FINAL_X explicitly configured EMPTY []
    await db.query(
      `INSERT INTO exam_rounds(id, competition_id, title, year, round_type, active, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids)
       VALUES
         ($1, 'bbb', 'BBB Final 2032', '2032', 'FINAL', true, true, jsonb_build_array($3::text), '[]'::jsonb),
         ($2, 'bbb', 'BBB Final X 2032', '2032', 'FINAL_X', true, true, '[]'::jsonb, jsonb_build_array($3::text))`,
      [`bbb-final-2032-${runId}`, `bbb-finalx-2032-${runId}`, paperA],
    );

    // Case 3: Year 2033 — FINAL configured with [paperA], FINAL_X NOT configured (must fall back to same-year FINAL)
    await db.query(
      `INSERT INTO exam_rounds(id, competition_id, title, year, round_type, active, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids)
       VALUES
         ($1, 'bbb', 'BBB Final 2033', '2033', 'FINAL', true, true, jsonb_build_array($3::text), '[]'::jsonb),
         ($2, 'bbb', 'BBB Final X 2033', '2033', 'FINAL_X', true, false, NULL, '[]'::jsonb)`,
      [`bbb-final-2033-${runId}`, `bbb-finalx-2033-${runId}`, paperA],
    );

    // Run 038 twice + 039 twice (idempotency check)
    await db.query(m038Sql);
    await db.query(m038Sql);
    await db.query(m039Sql);
    await db.query(m039Sql);

    const sellable = async (year, roundType) => {
      const res = await app.inject({ method: 'GET', url: `/api/past-papers/sellable?year=${year}&roundType=${roundType}` });
      assert.equal(res.statusCode, 200, res.body);
      return res.json().papers.map((p) => p.id);
    };

    // Case 1 & 4: 2031 FINAL has ONLY paperA; 2031 FINAL_X has ONLY paperB
    assert.deepEqual(await sellable('2031', 'FINAL'), [paperA]);
    assert.deepEqual(await sellable('2031', 'FINAL_X'), [paperB]);

    // Case 2: 2032 FINAL has paperA; 2032 FINAL_X explicitly empty -> MUST NOT sell paperA!
    assert.deepEqual(await sellable('2032', 'FINAL'), [paperA]);
    assert.deepEqual(await sellable('2032', 'FINAL_X'), []);

    // Case 3: 2033 FINAL has paperA; 2033 FINAL_X unconfigured -> falls back to same-year FINAL (paperA)
    assert.deepEqual(await sellable('2033', 'FINAL'), [paperA]);
    assert.deepEqual(await sellable('2033', 'FINAL_X'), [paperA]);

    // Case 5 (Post-old-038 forward reconciliation via 039):
    // Simulate a DB that ALREADY ran the buggy old 038 for year 2034 (unmodified by admin) and year 2035 (modified by admin):
    await db.query(
      `INSERT INTO exam_rounds(id, competition_id, title, year, round_type, active, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids)
       VALUES
         ($1, 'bbb', 'BBB Final 2034', '2034', 'FINAL', true, true, jsonb_build_array($5::text), '[]'::jsonb),
         ($2, 'bbb', 'BBB Final X 2034', '2034', 'FINAL_X', true, true, jsonb_build_array($6::text), '[]'::jsonb),
         ($3, 'bbb', 'BBB Final 2035', '2035', 'FINAL', true, true, jsonb_build_array($5::text), '[]'::jsonb),
         ($4, 'bbb', 'BBB Final X 2035', '2035', 'FINAL_X', true, true, jsonb_build_array($6::text), '[]'::jsonb)`,
      [`bbb-final-2034-${runId}`, `bbb-finalx-2034-${runId}`, `bbb-final-2035-${runId}`, `bbb-finalx-2035-${runId}`, paperA, paperB],
    );
    // Simulate buggy old-038 state: FINAL has both paperA & paperB, no FINAL_X row exists yet
    const s2034 = (await db.query("INSERT INTO past_paper_sale_settings(academic_year, registration_round_type, updated_by) VALUES('2034', 'FINAL', NULL) RETURNING id")).rows[0].id;
    await db.query('INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id) VALUES($1,$2),($1,$3)', [s2034, paperA, paperB]);
    const s2035 = (await db.query("INSERT INTO past_paper_sale_settings(academic_year, registration_round_type, updated_by) VALUES('2035', 'FINAL', $1) RETURNING id", [adminId])).rows[0].id;
    await db.query('INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id) VALUES($1,$2),($1,$3)', [s2035, paperA, paperB]);

    // Run 039 twice
    await db.query(m039Sql);
    await db.query(m039Sql);

    // 2034 (untouched by admin): 039 safely separated FINAL -> [paperA] and FINAL_X -> [paperB]
    assert.deepEqual(await sellable('2034', 'FINAL'), [paperA]);
    assert.deepEqual(await sellable('2034', 'FINAL_X'), [paperB]);

    // 2035 (edited by admin): 039 created FINAL_X -> [paperB], PRESERVED admin's FINAL -> [paperA, paperB], and logged review item!
    assert.deepEqual((await sellable('2035', 'FINAL')).sort(), [paperA, paperB].sort());
    assert.deepEqual(await sellable('2035', 'FINAL_X'), [paperB]);
    const review2035 = await db.query(
      "SELECT reason, action_taken FROM past_paper_migration_review_items WHERE academic_year='2035' AND registration_round_type='FINAL' AND past_paper_id=$1",
      [paperB],
    );
    assert.equal(review2035.rowCount, 1);
    assert.equal(review2035.rows[0].action_taken, 'flagged_for_manual_review');
  });

  test('Issue 2 (P1): Incomplete or needs_review past papers are never auto-enabled, blocked in Admin API, Public API, Submit validation, and cleaned by Migration 039; fixing metadata clears needs_review without auto-selling', async () => {
    const db = getPool();
    const m038Sql = await readFile(new URL('../server/migrations/038_past_paper_catalog_and_sale_settings.sql', import.meta.url), 'utf8');
    const m039Sql = await readFile(new URL('../server/migrations/039_past_paper_guardrails_and_reconciliation.sql', import.meta.url), 'utf8');

    // Create 4 incomplete / needs_review papers covering every case (1-4)
    const pNoComp = `nr-nocomp-${runId}`;
    const pNoYear = `nr-noyear-${runId}`;
    const pNoRound = `nr-noround-${runId}`;
    const pFlagged = `nr-flagged-${runId}`;
    await db.query(
      `INSERT INTO past_papers(id, competition_id, paper_round_type, paper_year, group_name, title, detail, price_satang, active, archived, needs_review)
       VALUES
         ($1, NULL, 'HEAT', 2026, 'Other', 'No Competition Pack', '', 25000, true, false, true),
         ($2, 'bbb', 'HEAT', NULL, 'BBB', 'No Year Pack', '', 25000, true, false, true),
         ($3, 'bbb', NULL, 2026, 'BBB', 'No Round Pack', '', 25000, true, false, true),
         ($4, 'bbb', 'HEAT', 2026, 'BBB', 'Explicitly Flagged Pack', '', 25000, true, false, true)`,
      [pNoComp, pNoYear, pNoRound, pFlagged],
    );

    // Create open 2036 HEAT round for BBB
    let rev = await currentRev();
    const yrRes = await app.inject({
      method: 'POST',
      url: '/api/admin/exams/yearly',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { competitionId: 'bbb', year: '2036', expectedRevision: rev },
    });
    assert.equal(yrRes.statusCode, 201, yrRes.body);
    rev = yrRes.json().revision;
    const openRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/exams/bbb-heat-2036',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {
        action: 'open_now',
        openDate: '2026-01-01',
        closeDate: '2036-12-31',
        examDate: '2036-09-01',
        centerIds: ['center-554'],
        gradeOptions: ['PRIMARY 1'],
        prices: { paperBased: 500, onlineExam: 500 },
      },
    });
    assert.equal(openRes.statusCode, 200, openRes.body);
    rev = openRes.json().revision;

    // Running 038 MUST NOT auto-add any incomplete/needs_review paper (especially pNoRound!) into 2036 HEAT
    await db.query(m038Sql);
    const sellableAfter038 = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2036&roundType=HEAT' })).json().papers.map((p) => p.id);
    for (const badId of [pNoComp, pNoYear, pNoRound, pFlagged]) {
      assert.ok(!sellableAfter038.includes(badId), `038 must not auto-enable ${badId}`);
    }

    // Admin Sale Settings API MUST reject attempting to enable any incomplete / needs_review paper
    for (const badId of [pNoComp, pNoYear, pNoRound, pFlagged]) {
      const saveBad = await app.inject({
        method: 'PUT',
        url: '/api/admin/past-paper-sales',
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload: { academicYear: '2036', registrationRoundType: 'HEAT', paperIds: [badId] },
      });
      assert.equal(saveBad.statusCode, 400, `Expected 400 for ${badId}, got ${saveBad.statusCode}: ${saveBad.body}`);
      assert.equal(saveBad.json().code, 'PAST_PAPER_NOT_FOR_SALE');
    }

    // Case 5: Force incomplete papers directly into past_paper_sale_items (simulating legacy/corrupted allowlist)
    const setting2036 = (await db.query(
      "INSERT INTO past_paper_sale_settings(academic_year, registration_round_type) VALUES('2036', 'HEAT') ON CONFLICT (academic_year, registration_round_type) DO UPDATE SET updated_at=now() RETURNING id",
    )).rows[0].id;
    for (const badId of [pNoComp, pNoYear, pNoRound, pFlagged]) {
      await db.query('INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [setting2036, badId]);
    }
    // Even before 039 cleans them, Public Sellable API and Backend Submit Validation MUST block all 4!
    const sellableWhileCorrupt = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2036&roundType=HEAT' })).json().papers.map((p) => p.id);
    for (const badId of [pNoComp, pNoYear, pNoRound, pFlagged]) {
      assert.ok(!sellableWhileCorrupt.includes(badId));
      await assert.rejects(
        () => createIndividualDraft({
          applicant: {
            firstNameEn: nameFixture(`Block${runId}`), lastNameEn: 'NeedsReview', dateOfBirth: '2017-01-01',
            schoolName: 'School AA', contactEmail: `nr-${runId}@example.test`, contactPhone: '0811112222',
          },
          items: [{ roundId: 'bbb-heat-2036', gradeId: grade1Id, format: 'paper', centerId: 'center-554' }],
          pastPaperIds: [badId],
        }, ownerId),
        (err) => err.statusCode === 400 && err.code === 'PAST_PAPER_NOT_FOR_SALE',
      );
    }

    // Running Forward Migration 039 removes incomplete papers from past_paper_sale_items & logs them
    await db.query(m039Sql);
    const remainingBad = await db.query(
      'SELECT past_paper_id FROM past_paper_sale_items WHERE sale_setting_id=$1 AND past_paper_id = ANY($2::text[])',
      [setting2036, [pNoComp, pNoYear, pNoRound]],
    );
    assert.equal(remainingBad.rowCount, 0);

    // Case 6: Admin edits pNoRound with complete valid 5 fields -> clears needs_review=false, STILL NOT auto-enabled for sale!
    rev = await currentRev();
    const fixRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/past-papers/${encodeURIComponent(pNoRound)}`,
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: {
        competitionId: 'bbb',
        paperRoundType: 'HEAT',
        paperYear: 2026,
        title: `Fixed Round Pack ${runId}`,
        price: 250,
      },
    });
    assert.equal(fixRes.statusCode, 200, fixRes.body);
    assert.equal(fixRes.json().paper.needsReview, false);
    rev = fixRes.json().revision;

    // Must STILL NOT be sellable or purchasable until admin explicitly enables it
    const sellableBeforeEnable = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2036&roundType=HEAT' })).json().papers.map((p) => p.id);
    assert.ok(!sellableBeforeEnable.includes(pNoRound));
    await assert.rejects(
      () => createIndividualDraft({
        applicant: {
          firstNameEn: nameFixture(`FixedNotEnabled${runId}`), lastNameEn: 'Test', dateOfBirth: '2017-01-01',
          schoolName: 'School AA', contactEmail: `fne-${runId}@example.test`, contactPhone: '0811112223',
        },
        items: [{ roundId: 'bbb-heat-2036', gradeId: grade1Id, format: 'paper', centerId: 'center-554' }],
        pastPaperIds: [pNoRound],
      }, ownerId),
      (err) => err.statusCode === 400 && err.code === 'PAST_PAPER_NOT_FOR_SALE',
    );

    // Case 7: Admin explicitly enables the fixed paper -> NOW sellable and purchasable!
    const enableFixedRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { academicYear: '2036', registrationRoundType: 'HEAT', paperIds: [pNoRound] },
    });
    assert.equal(enableFixedRes.statusCode, 200, enableFixedRes.body);
    const sellableAfterEnable = (await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2036&roundType=HEAT' })).json().papers.map((p) => p.id);
    assert.deepEqual(sellableAfterEnable, [pNoRound]);
    const okDraft = await createIndividualDraft({
      applicant: {
        firstNameEn: nameFixture(`FixedEnabled${runId}`), lastNameEn: 'Test', dateOfBirth: '2017-01-01',
        schoolName: 'School AA', contactEmail: `fe-${runId}@example.test`, contactPhone: '0811112224',
      },
      items: [{ roundId: 'bbb-heat-2036', gradeId: grade1Id, format: 'paper', centerId: 'center-554' }],
      pastPaperIds: [pNoRound],
    }, ownerId);
    assert.ok(okDraft.id);
  });

  test('Issue 4 (P2): Public /api/catalog strips full past-paper catalog and admin metadata, /api/past-papers/sellable scopes strictly by (year, round) including intentional cross-round sales, and /api/admin/catalog requires admin auth', async () => {
    let rev = await currentRev();
    // Create an unsellable paper + a HEAT-only paper + a FINAL-only paper
    const createPaper = async (payload) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/past-papers',
        headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
        payload,
      });
      assert.equal(res.statusCode, 201, res.body);
      rev = res.json().revision;
      return res.json().paper.id;
    };
    const unsellableId = await createPaper({ competitionId: 'timo', paperRoundType: 'HEAT', paperYear: 2025, title: `Unsellable Secret ${runId}`, price: 250 });
    const heatPaperId = await createPaper({ competitionId: 'bbb', paperRoundType: 'HEAT', paperYear: 2026, title: `Public Heat Only ${runId}`, price: 250 });
    const finalPaperId = await createPaper({ competitionId: 'bbb', paperRoundType: 'FINAL', paperYear: 2026, title: `Public Final Only ${runId}`, price: 350 });

    // Enable heatPaperId + intentional cross-round finalPaperId in 2037/HEAT, and ONLY finalPaperId in 2037/FINAL
    let saveRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { academicYear: '2037', registrationRoundType: 'HEAT', paperIds: [heatPaperId, finalPaperId] },
    });
    assert.equal(saveRes.statusCode, 200, saveRes.body);
    rev = saveRes.json().revision;
    saveRes = await app.inject({
      method: 'PUT',
      url: '/api/admin/past-paper-sales',
      headers: { cookie: adminCookie, 'if-match': formatCatalogEtag(rev) },
      payload: { academicYear: '2037', registrationRoundType: 'FINAL', paperIds: [finalPaperId] },
    });
    assert.equal(saveRes.statusCode, 200, saveRes.body);

    // 1 & 2: GET /api/catalog MUST NOT leak pastPapers, pastPaperSaleSettings, or updatedBy!
    const publicCatalogRes = await app.inject({ method: 'GET', url: '/api/catalog' });
    assert.equal(publicCatalogRes.statusCode, 200);
    const publicCatalog = publicCatalogRes.json();
    assert.equal(Object.hasOwn(publicCatalog, 'pastPapers'), false);
    assert.equal(Object.hasOwn(publicCatalog, 'pastPaperSaleSettings'), false);
    assert.ok(!publicCatalogRes.body.includes(unsellableId));
    assert.ok(!publicCatalogRes.body.includes('updatedBy'));
    assert.ok(!publicCatalogRes.body.includes('selectedPastPaperIds'));

    // 3, 4, 5, 6: GET /api/past-papers/sellable returns ONLY sellable DTOs per (year, round) & supports cross-round sales
    const heatSellableRes = await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2037&roundType=HEAT' });
    assert.equal(heatSellableRes.statusCode, 200);
    const heatSellable = heatSellableRes.json();
    assert.deepEqual(heatSellable.papers.map((p) => p.id).sort(), [heatPaperId, finalPaperId].sort());
    assert.ok(!heatSellable.papers.some((p) => p.id === unsellableId));
    // Clean DTO without internal admin fields
    assert.equal(Object.hasOwn(heatSellable.papers[0], 'needsReview'), false);
    assert.equal(Object.hasOwn(heatSellable.papers[0], 'archived'), false);
    assert.equal(Object.hasOwn(heatSellable.papers[0], 'updatedBy'), false);

    const finalSellableRes = await app.inject({ method: 'GET', url: '/api/past-papers/sellable?year=2037&roundType=FINAL' });
    assert.equal(finalSellableRes.statusCode, 200);
    assert.deepEqual(finalSellableRes.json().papers.map((p) => p.id), [finalPaperId]);
    assert.ok(!finalSellableRes.json().papers.some((p) => p.id === heatPaperId));

    // 7: Admin calling GET /api/admin/catalog sees full catalog including unsellableId & pastPaperSaleSettings
    const adminCatalogRes = await app.inject({ method: 'GET', url: '/api/admin/catalog', headers: { cookie: adminCookie } });
    assert.equal(adminCatalogRes.statusCode, 200);
    const adminCatalog = adminCatalogRes.json();
    assert.ok(adminCatalog.pastPapers.some((p) => p.id === unsellableId));
    assert.ok(Array.isArray(adminCatalog.pastPaperSaleSettings) && adminCatalog.pastPaperSaleSettings.length > 0);

    // 8: Anonymous (401) and non-admin user (403) cannot access GET /api/admin/catalog
    const anonAdminRes = await app.inject({ method: 'GET', url: '/api/admin/catalog' });
    assert.equal(anonAdminRes.statusCode, 401);

    const userToken = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const userDigest = createHash('sha256').update(userToken).digest('hex');
    await getPool().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [userDigest, ownerId]);
    const nonAdminRes = await app.inject({ method: 'GET', url: '/api/admin/catalog', headers: { cookie: `ocec_session=${userToken}` } });
    assert.equal(nonAdminRes.statusCode, 403);
  });
}
