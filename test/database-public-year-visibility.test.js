import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { app } from '../server/index.js';
import { createIndividualDraft, listPublicEditRounds, searchPublicApplicationStatuses, searchPublicEditApplications, verifyPublicEditAccess } from '../server/applications.js';
import { formatCatalogEtag } from '../server/catalog.js';
import { getPool } from '../server/db.js';
import { importResultRows, listPublishedResultFilters, listPublishedResults, publishResultBatch } from '../server/results.js';
import { seed } from '../server/seed.js';
import { nameFixture } from './nameFixture.js';

const testUrl = process.env.TEST_DATABASE_URL;

if (!testUrl) {
  test('Public academic year visibility requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  const target = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(target.hostname) || !target.pathname.includes('test') || process.env.DATABASE_URL !== testUrl) {
    throw new Error('Use a disposable local test database');
  }
  app.log.level = 'silent';

  async function sessionFor(userId) {
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    await getPool().query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [createHash('sha256').update(token).digest('hex'), userId],
    );
    return `ocec_session=${token}`;
  }

  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await app.close();
    await getPool().end();
  });

  test('admin-controlled public visible years filter /results, /status, and /edit independently while preserving owner & admin history', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const priorVisibility = (await db.query('SELECT results_years, status_years, final_years FROM public_visibility_settings WHERE singleton=true')).rows[0] || null;
    const priorAdminEmails = process.env.ADMIN_EMAILS;

    const usersRes = await db.query(
      `INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ($1,$2,'Visibility Owner',false),
        ($3,$4,'Visibility Admin',true)
       RETURNING id,email`,
      [`vis-own-${run}`, `vis-own-${run}@example.test`, `vis-adm-${run}`, `vis-adm-${run}@example.test`],
    );
    const [owner, admin] = usersRes.rows;
    const [ownerCookie, adminCookie] = await Promise.all([sessionFor(owner.id), sessionFor(admin.id)]);
    process.env.ADMIN_EMAILS = admin.email;

    const p1 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
    const centerId = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;

    // Choose olderYear (2025 / legacy BE '2568') and latestYear (>= 2026 and >= any existing test data in shared DB)
    const maxDataRes = await db.query(
      `SELECT MAX(y) AS max_year FROM (
         SELECT CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END AS y
         FROM applications a JOIN application_items ai ON ai.application_id=a.id JOIN exam_rounds r ON r.id=ai.exam_round_id
         WHERE a.status <> 'draft' AND a.deleted_at IS NULL AND r.year ~ '^[0-9]{4}$'
         UNION ALL
         SELECT CASE WHEN coalesce(res.snapshot_year, r.year) ~ '^[0-9]{4}$' AND coalesce(res.snapshot_year, r.year)::integer >= 2400
           THEN (coalesce(res.snapshot_year, r.year)::integer - 543)::text ELSE coalesce(res.snapshot_year, r.year) END AS y
         FROM results res JOIN application_items ai ON ai.id=res.application_item_id JOIN exam_rounds r ON r.id=ai.exam_round_id
         WHERE res.published_at IS NOT NULL AND coalesce(res.snapshot_year, r.year) ~ '^[0-9]{4}$'
       ) t`,
    );
    const olderYear = '2025';
    const olderYearBe = '2568';
    const latestYear = String(Math.max(2026, Number(maxDataRes.rows[0]?.max_year || 2026)));
    const latestYearBe = String(Number(latestYear) + 543);

    const roundOld = `vis-bbb-${olderYear}-${run}`;
    const roundLatest = `vis-bbb-${latestYear}-${run}`;
    const firstName = nameFixture(`VisCheck${run}`);
    const fullName = `${firstName} Student`;
    const examNoOld = `55425${run.slice(0, 3)}`;
    const examNoLatest = `55426${run.slice(0, 3)}`;

    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,exam_date,schedule_confirmed,is_open,active,final_manually_closed) VALUES
        ($1,'bbb','Big Bay Bei Old',$3,'HEAT',current_date-1,current_date+1,current_date+5,current_date+10,true,true,true,false),
        ($2,'bbb','Big Bay Bei Latest',$4,'HEAT',current_date-1,current_date+1,current_date+5,current_date+10,true,true,true,false)`,
      [roundOld, roundLatest, olderYearBe, latestYear],
    );
    for (const rid of [roundOld, roundLatest]) {
      await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [rid, p1]);
      await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2)', [rid, centerId]);
    }

    const baseApplicant = {
      firstNameEn: firstName,
      middleNameEn: '',
      lastNameEn: 'Student',
      dateOfBirth: '2016-05-05',
      schoolName: 'Visibility School',
      contactEmail: `vis-student-${run}@example.test`,
      contactPhone: '0819994321',
    };

    const appOld = await createIndividualDraft({
      applicant: baseApplicant,
      items: [{ roundId: roundOld, gradeId: p1, format: 'paper', centerId }],
      pastPaperIds: [],
    }, owner.id);
    await db.query("UPDATE applications SET status='approved',submitted_at=now()-interval '300 days' WHERE id=$1", [appOld.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appOld.id, examNoOld]);

    const appLatest = await createIndividualDraft({
      applicant: baseApplicant,
      items: [{ roundId: roundLatest, gradeId: p1, format: 'paper', centerId }],
      pastPaperIds: [],
    }, owner.id);
    await db.query("UPDATE applications SET status='approved',submitted_at=now() WHERE id=$1", [appLatest.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appLatest.id, examNoLatest]);

    await importResultRows(roundOld, 'res-old.xlsx', [{
      candidateNo: examNoOld, grade: 'PRIMARY 1', schoolName: 'Visibility School', candidateName: fullName, award: '1ST AWARD',
    }], admin.id);
    await publishResultBatch(roundOld, admin.id);

    await importResultRows(roundLatest, 'res-latest.xlsx', [{
      candidateNo: examNoLatest, grade: 'PRIMARY 1', schoolName: 'Visibility School', candidateName: fullName, award: '2ND AWARD',
    }], admin.id);
    await publishResultBatch(roundLatest, admin.id);

    async function saveVisibility(publicVisibility, { cookie = adminCookie, includeRevision = true } = {}) {
      const adminCatRes = await app.inject({ method: 'GET', url: '/api/admin/catalog', headers: { cookie: adminCookie } });
      assert.equal(adminCatRes.statusCode, 200);
      const adminCat = adminCatRes.json();
      const headers = { cookie };
      if (includeRevision) headers['if-match'] = formatCatalogEtag(adminCat.revision);
      return app.inject({
        method: 'PUT',
        url: '/api/admin/catalog/options',
        headers,
        payload: {
          competitions: adminCat.competitions,
          centers: adminCat.centers,
          ...(includeRevision ? { expectedRevision: adminCat.revision } : {}),
          ...(publicVisibility !== undefined ? { publicVisibility } : {}),
        },
      });
    }

    try {
      // 1) Safe default when unconfigured (NULL): latest academic year with data is visible, older year is hidden
      await db.query('UPDATE public_visibility_settings SET results_years=NULL, status_years=NULL, final_years=NULL WHERE singleton=true');

      const defaultAdminCat = (await app.inject({ method: 'GET', url: '/api/admin/catalog', headers: { cookie: adminCookie } })).json();
      assert.equal(defaultAdminCat.publicVisibility.resultsConfigured, false);
      assert.equal(defaultAdminCat.publicVisibility.statusConfigured, false);
      assert.deepEqual(defaultAdminCat.publicVisibility.resultsYears, [latestYear]);
      assert.deepEqual(defaultAdminCat.publicVisibility.statusYears, [latestYear]);
      assert.ok(defaultAdminCat.publicVisibility.availableYears.includes(latestYear));
      assert.ok(defaultAdminCat.publicVisibility.availableYears.includes(olderYear));

      const defaultPublicCatRes = await app.inject({ method: 'GET', url: '/api/catalog' });
      assert.equal(defaultPublicCatRes.statusCode, 200);
      assert.deepEqual(defaultPublicCatRes.json().publicStatusYears, [latestYear]);
      assert.equal(Object.hasOwn(defaultPublicCatRes.json(), 'publicVisibility'), false);

      assert.equal(defaultPublicCatRes.json().publicFinalYears, null);
      const finalOnly = await saveVisibility({finalYears:[olderYearBe]});
      assert.equal(finalOnly.statusCode,200,finalOnly.body);
      assert.deepEqual(finalOnly.json().catalog.publicVisibility.finalYears,[olderYear]);
      const publicYears = async () => (await app.inject({method:'GET',url:'/api/catalog'})).json().publicFinalYears;
      assert.deepEqual(await publicYears(),[olderYear]);
      const defaultFilters = await listPublishedResultFilters();
      assert.ok(defaultFilters.targets.some((t) => t.targetId === roundLatest));
      assert.ok(!defaultFilters.targets.some((t) => t.targetId === roundOld));

      const directOldDefault = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${examNoOld}&examRoundId=${roundOld}` });
      assert.equal(directOldDefault.statusCode, 200);
      assert.equal(directOldDefault.json().results.length, 0);
      const directLatestDefault = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${examNoLatest}&examRoundId=${roundLatest}` });
      assert.equal(directLatestDefault.json().results.length, 1);

      const defaultStatus = await searchPublicApplicationStatuses(firstName);
      assert.equal(defaultStatus.length, 1);
      assert.ok(defaultStatus[0].exam.includes(latestYear));

      const defaultEditAll = await searchPublicEditApplications(fullName, '');
      assert.deepEqual(defaultEditAll.map((row) => row.id), [appLatest.id]);
      const defaultEditRounds = await listPublicEditRounds();
      assert.ok(defaultEditRounds.some((r) => r.id === roundLatest));
      assert.ok(!defaultEditRounds.some((r) => r.id === roundOld));
      await assert.rejects(
        verifyPublicEditAccess({ applicationId: appOld.id, candidateName: fullName, phoneLast4: '4321' }),
        (err) => err.statusCode === 403,
      );

      // 2) Transition-period split: Results shows ONLY olderYear, Status/Edit shows ONLY latestYear
      const splitRes = await saveVisibility({ resultsYears: [olderYear], statusYears: [latestYear] });
      assert.equal(splitRes.statusCode, 200, splitRes.body);
      assert.deepEqual(splitRes.json().catalog.publicVisibility.resultsYears, [olderYear]);
      assert.deepEqual(splitRes.json().catalog.publicVisibility.statusYears, [latestYear]);
      assert.equal(splitRes.json().catalog.publicVisibility.resultsConfigured, true);
      assert.equal(splitRes.json().catalog.publicVisibility.statusConfigured, true);

      const splitFilters = await listPublishedResultFilters();
      assert.ok(splitFilters.targets.some((t) => t.targetId === roundOld));
      assert.ok(!splitFilters.targets.some((t) => t.targetId === roundLatest));
      assert.equal((await listPublishedResults({ candidateNo: examNoOld, examRoundId: roundOld })).length, 1);
      assert.equal((await listPublishedResults({ candidateNo: examNoLatest, examRoundId: roundLatest })).length, 0);

      const splitStatus = await searchPublicApplicationStatuses(firstName);
      assert.equal(splitStatus.length, 1);
      assert.ok(splitStatus[0].exam.includes(latestYear));
      const splitEditAll = await searchPublicEditApplications(fullName, '');
      assert.deepEqual(splitEditAll.map((row) => row.id), [appLatest.id]);

      // 3) Audit log recorded before/after publicVisibility
      const auditRes = await db.query(
        "SELECT before_data->'publicVisibility' AS before_vis, after_data->'publicVisibility' AS after_vis FROM audit_logs WHERE entity_type='catalog' AND entity_id='options' ORDER BY created_at DESC LIMIT 1",
      );
      assert.deepEqual(auditRes.rows[0].after_vis, { resultsYears: [olderYear], statusYears: [latestYear], finalYears:[olderYear] });

      // 4) Omitting publicVisibility on a normal options save preserves existing visibility settings
      const preserveRes = await saveVisibility(undefined);
      assert.equal(preserveRes.statusCode, 200, preserveRes.body);
      assert.deepEqual(preserveRes.json().catalog.publicVisibility.resultsYears, [olderYear]);
      assert.deepEqual(preserveRes.json().catalog.publicVisibility.statusYears, [latestYear]);

      assert.deepEqual(await publicYears(),[olderYear]);
      assert.equal((await saveVisibility({finalYears:[]})).statusCode,200);
      assert.deepEqual(await publicYears(),[]);
      assert.equal((await saveVisibility({finalYears:['invalid']})).statusCode,400);
      assert.equal((await saveVisibility({finalYears:null})).statusCode,200);
      assert.equal(await publicYears(),null);

      // 5) Enable both years (accepting both BE and CE inputs) -> both appear across results, status, and edit
      const bothRes = await saveVisibility({ resultsYears: [olderYearBe, latestYear], statusYears: [olderYear, latestYearBe] });
      assert.equal(bothRes.statusCode, 200, bothRes.body);
      assert.deepEqual(bothRes.json().catalog.publicVisibility.resultsYears, [latestYear, olderYear]);
      assert.deepEqual(bothRes.json().catalog.publicVisibility.statusYears, [latestYear, olderYear]);

      const bothFilters = await listPublishedResultFilters();
      assert.ok(bothFilters.targets.some((t) => t.targetId === roundOld));
      assert.ok(bothFilters.targets.some((t) => t.targetId === roundLatest));
      assert.equal((await searchPublicApplicationStatuses(firstName)).length, 2);
      assert.deepEqual((await searchPublicEditApplications(fullName, '')).map((row) => row.id).sort(), [appOld.id, appLatest.id].sort());

      // 6) Explicit empty selection ([]) hides all years publicly WITHOUT affecting logged-in owner or admin views
      const emptyRes = await saveVisibility({ resultsYears: [], statusYears: [] });
      assert.equal(emptyRes.statusCode, 200, emptyRes.body);
      assert.deepEqual(emptyRes.json().catalog.publicVisibility.resultsYears, []);
      assert.deepEqual(emptyRes.json().catalog.publicVisibility.statusYears, []);

      assert.deepEqual((await listPublishedResultFilters()).targets, []);
      assert.deepEqual(await listPublishedResults({ candidateNo: examNoLatest, examRoundId: roundLatest }), []);
      assert.deepEqual(await searchPublicApplicationStatuses(firstName), []);
      assert.deepEqual(await searchPublicEditApplications(fullName, ''), []);
      assert.deepEqual(await listPublicEditRounds(), []);

      // Logged-in owner still sees ALL years of their own results and applications
      const mineResultsRes = await app.inject({ method: 'GET', url: '/api/applications/mine/results', headers: { cookie: ownerCookie } });
      assert.equal(mineResultsRes.statusCode, 200, mineResultsRes.body);
      const mineTargets = mineResultsRes.json().results.map((row) => row.targetId).sort();
      assert.deepEqual(mineTargets, [roundOld, roundLatest].sort());

      const oneResultRes = await app.inject({ method: 'GET', url: `/api/applications/${appOld.id}/results`, headers: { cookie: ownerCookie } });
      assert.equal(oneResultRes.statusCode, 200, oneResultRes.body);
      assert.equal(oneResultRes.json().results.length, 1);
      assert.equal(oneResultRes.json().results[0].targetId, roundOld);

      const mineAppsRes = await app.inject({ method: 'GET', url: '/api/applications/mine', headers: { cookie: ownerCookie } });
      assert.equal(mineAppsRes.statusCode, 200);
      const mineAppIds = mineAppsRes.json().applications.map((item) => item.id);
      assert.ok(mineAppIds.includes(appOld.id));
      assert.ok(mineAppIds.includes(appLatest.id));

      // Admin still sees ALL years in /api/admin/results
      const adminResultsRes = await app.inject({ method: 'GET', url: '/api/admin/results', headers: { cookie: adminCookie } });
      assert.equal(adminResultsRes.statusCode, 200);
      assert.ok(adminResultsRes.json().workflows[roundOld]);
      assert.ok(adminResultsRes.json().workflows[roundLatest]);

      // 7) Authorization, revision concurrency, and validation checks
      const nonAdminRes = await saveVisibility({ resultsYears: [latestYear] }, { cookie: ownerCookie });
      assert.equal(nonAdminRes.statusCode, 403);

      const missingRevRes = await saveVisibility({ resultsYears: [latestYear] }, { includeRevision: false });
      assert.equal(missingRevRes.statusCode, 428);

      const invalidYearRes = await saveVisibility({ resultsYears: ['not-a-year'] });
      assert.equal(invalidYearRes.statusCode, 400);
    } finally {
      process.env.ADMIN_EMAILS = priorAdminEmails;
      await db.query(
        'UPDATE public_visibility_settings SET results_years=$1, status_years=$2, final_years=$3 WHERE singleton=true',
        [priorVisibility?.results_years ?? null, priorVisibility?.status_years ?? null, priorVisibility?.final_years ?? null],
      );
      await db.query('DELETE FROM results WHERE application_item_id IN (SELECT id FROM application_items WHERE application_id=ANY($1::uuid[]))', [[appOld.id, appLatest.id]]);
      await db.query('DELETE FROM result_import_batches WHERE exam_round_id=ANY($1::text[])', [[roundOld, roundLatest]]);
      await db.query('DELETE FROM final_invitations WHERE heat_application_item_id IN (SELECT id FROM application_items WHERE application_id=ANY($1::uuid[]))', [[appOld.id, appLatest.id]]);
      await db.query('DELETE FROM application_items WHERE application_id=ANY($1::uuid[])', [[appOld.id, appLatest.id]]);
      await db.query('DELETE FROM applications WHERE id=ANY($1::uuid[])', [[appOld.id, appLatest.id]]);
      await db.query('DELETE FROM exam_rounds WHERE id=ANY($1::text[])', [[roundOld, roundLatest]]);
    }
  });
}
