import { publishedRight } from './publishFixture.js';
import { nameFixture } from './nameFixture.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { app } from '../server/index.js';
import { createIndividualDraft, createSchoolDraft, submitIndividualApplication } from '../server/applications.js';
import { getPool } from '../server/db.js';
import { applyFinalIds, importFinalIds, importResultRows, publishResultBatch } from '../server/results.js';
import { seed } from '../server/seed.js';
import { installMockGoogleWorkspace } from './e2e/google-workspace-mock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Unified results & Final grade database workflow requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  app.log.level = 'silent';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const slip = { fileName: 'slip.png', mimeType: 'image/png', dataBase64: png.toString('base64') };
  const photo = { fileName: 'photo.png', mimeType: 'image/png', dataBase64: png.toString('base64') };

  async function sessionCookieFor(userId) {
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

  test('exact exam-number lookup preserves leading zeros, hides unpublished results, separates duplicate exam numbers across rounds, and computes nextRound states', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const examNo = `00123${run.slice(0, 3)}`;
    const unpublishedNo = `00999${run.slice(0, 3)}`;
    const ineligibleNo = `00888${run.slice(0, 3)}`;

    const users = await db.query(
      `INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ($1,$2,'Owner A',false),
        ($3,$4,'Admin U',true)
       RETURNING id`,
      [`u-own-${run}`, `u-own-${run}@example.test`, `u-adm-${run}`, `u-adm-${run}@example.test`],
    );
    const [ownerId, adminId] = users.rows.map((r) => r.id);
    const p1 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
    const p2 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 2'")).rows[0].id;
    const centerId = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;

    // Keep this catalog separate from other suites when they share a test database.
    const fixtureYear = '2567';
    const priorVisibility = (await db.query('SELECT results_years, status_years FROM public_visibility_settings WHERE singleton=true')).rows[0] || null;
    await db.query(
      `INSERT INTO public_visibility_settings(singleton, results_years, status_years)
       VALUES(true, ARRAY['2026', '2024'], $1)
       ON CONFLICT(singleton) DO UPDATE SET results_years=EXCLUDED.results_years`,
      [priorVisibility?.status_years ?? null],
    );
    try {
    const bbbHeatId = `bbb-heat-u-${run}`;
    const bbbFinalId = `bbb-final-u-${run}`;
    const bbbFinalXId = `bbb-finalx-u-${run}`;
    const timoHeatId = `timo-heat-u-${run}`;
    const timoFinalNotOpenId = `timo-final-notopen-${run}`;
    const hkisoHeatId = `hkiso-heat-u-${run}`;
    const hkisoFinalClosedId = `hkiso-final-closed-${run}`;
    const draftHeatId = `hkico-heat-draft-${run}`;

    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active,final_manually_closed) VALUES
      ($1,'bbb','Big Bay Bei (BBB)',$9,'HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true,false),
      ($2,'bbb','Big Bay Bei (BBB) Final',$9,'FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true,false),
      ($3,'bbb','Big Bay Bei (BBB) Final X',$9,'FINAL_X',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true,false),
      ($4,'timo','TIMO',$9,'HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true,false),
      ($5,'timo','TIMO Final',$9,'FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date+5,(now() AT TIME ZONE 'Asia/Bangkok')::date+15,false,true,false),
      ($6,'hkiso','HKISO',$9,'HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true,false),
      ($7,'hkiso','HKISO Final',$9,'FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date-10,(now() AT TIME ZONE 'Asia/Bangkok')::date-2,false,true,false),
      ($8,'hkico','HKICO',$9,'HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true,false)`,
    [bbbHeatId, bbbFinalId, bbbFinalXId, timoHeatId, timoFinalNotOpenId, hkisoHeatId, hkisoFinalClosedId, draftHeatId, fixtureYear]);

    for (const rid of [bbbHeatId, bbbFinalId, bbbFinalXId, timoHeatId, timoFinalNotOpenId, hkisoHeatId, hkisoFinalClosedId, draftHeatId]) {
      await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2),($1,$3)', [rid, p1, p2]);
      await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2)', [rid, centerId]);
    }

    const baseApplicant = {
      firstNameEn: nameFixture(`LeadZero${run}`),
      middleNameEn: '',
      lastNameEn: 'Candidate',
      dateOfBirth: '2017-01-01',
      schoolName: 'Zero School',
      contactEmail: `leadzero-${run}@example.test`,
      contactPhone: '0812345678',
    };

    // 1) BBB Heat with leading-zero examNo -> eligible for open BBB Final
    const appBbbHeat = await createIndividualDraft({ applicant: baseApplicant, items: [{ roundId: bbbHeatId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }, ownerId);
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [appBbbHeat.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appBbbHeat.id, examNo]);

    // 2) Same examNo in TIMO Heat -> eligible for TIMO Final which is NOT OPEN YET
    const appTimoHeat = await createIndividualDraft({ applicant: baseApplicant, items: [{ roundId: timoHeatId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }, ownerId);
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [appTimoHeat.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appTimoHeat.id, examNo]);

    // 3) Same examNo in HKISO Heat -> eligible for HKISO Final which is CLOSED
    const appHkisoHeat = await createIndividualDraft({ applicant: baseApplicant, items: [{ roundId: hkisoHeatId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }, ownerId);
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [appHkisoHeat.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appHkisoHeat.id, examNo]);

    // 4) Ineligible award (MERIT AWARD) in BBB Heat
    const ineligibleApplicant = { ...baseApplicant, firstNameEn: nameFixture(`Merit${run}`) };
    const appMerit = await createIndividualDraft({ applicant: ineligibleApplicant, items: [{ roundId: bbbHeatId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }, ownerId);
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [appMerit.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appMerit.id, ineligibleNo]);

    // 5) Unpublished draft result in HKICO Heat
    const appDraft = await createIndividualDraft({ applicant: baseApplicant, items: [{ roundId: draftHeatId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }, ownerId);
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [appDraft.id]);
    await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [appDraft.id, unpublishedNo]);

    // Publish BBB Heat, TIMO Heat, HKISO Heat; leave HKICO Heat as draft only
    await importResultRows(bbbHeatId, 'bbb.xlsx', [
      { candidateNo: examNo, grade: 'PRIMARY 1', schoolName: 'Zero School', candidateName: `${baseApplicant.firstNameEn} Candidate`, award: '1ST AWARD' },
      { candidateNo: ineligibleNo, grade: 'PRIMARY 1', schoolName: 'Zero School', candidateName: `${ineligibleApplicant.firstNameEn} Candidate`, award: 'MERIT AWARD' },
    ], adminId);
    await publishResultBatch(bbbHeatId, adminId);

    const timoDraft = await importResultRows(timoHeatId, 'timo.xlsx', [
      { candidateNo: examNo, grade: 'PRIMARY 1', schoolName: 'Zero School', candidateName: `${baseApplicant.firstNameEn} Candidate`, award: '  gold award  ' },
    ], adminId);
    assert.equal(timoDraft.rows[0].award, 'GOLD AWARD');
    await publishResultBatch(timoHeatId, adminId);

    await importResultRows(hkisoHeatId, 'hkiso.xlsx', [
      { candidateNo: examNo, grade: 'PRIMARY 1', schoolName: 'Zero School', candidateName: `${baseApplicant.firstNameEn} Candidate`, award: 'SILVER AWARD' },
    ], adminId);
    await publishResultBatch(hkisoHeatId, adminId);

    await importResultRows(draftHeatId, 'hkico-draft.xlsx', [
      { candidateNo: unpublishedNo, grade: 'PRIMARY 1', schoolName: 'Zero School', candidateName: `${baseApplicant.firstNameEn} Candidate`, award: 'GOLD AWARD' },
    ], adminId);

    const noRound = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${encodeURIComponent(examNo)}` });
    assert.equal(noRound.statusCode, 400);

    // Each search must return only the published result for the selected round.
    const cards = [];
    for (const examRoundId of [bbbHeatId, timoHeatId, hkisoHeatId]) {
      const params = new URLSearchParams({ candidateNo: examNo, examRoundId });
      const response = await app.inject({ method: 'GET', url: `/api/results?${params}` });
      assert.equal(response.statusCode, 200, response.body);
      const results = response.json().results;
      assert.equal(results.length, 1);
      assert.equal(results[0].targetId, examRoundId);
      assert.equal(results[0].candidateNo, examNo);
      cards.push(results[0]);
    }

    const [bbbCard, timoCard, hkisoCard] = cards;

    assert.equal(bbbCard.nextRound.status, 'open');
    assert.equal(bbbCard.nextRound.canApply, true);
    assert.equal(bbbCard.nextRound.targetRoundId, bbbFinalId);
    assert.equal(bbbCard.nextRound.actionLabel, 'สมัครสอบ Final');

    assert.equal(timoCard.award, 'GOLD AWARD');
    assert.equal(timoCard.nextRound.status, 'not_open_yet');
    assert.equal(timoCard.nextRound.canApply, false);
    assert.match(timoCard.nextRound.reason, /ยังไม่เปิดรับสมัคร/);

    assert.equal(hkisoCard.nextRound.status, 'closed');
    assert.equal(hkisoCard.nextRound.canApply, false);
    assert.match(hkisoCard.nextRound.reason, /ปิดรับสมัคร/);

    // Stripped leading zeros MUST NOT match!
    const strippedNo = examNo.replace(/^0+/, '');
    const strippedRes = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${encodeURIComponent(strippedNo)}&examRoundId=${bbbHeatId}` });
    assert.equal(strippedRes.statusCode, 200);
    assert.equal(strippedRes.json().results.length, 0);

    // Unpublished draft result MUST NOT be returned!
    const draftRes = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${encodeURIComponent(unpublishedNo)}&examRoundId=${draftHeatId}` });
    assert.equal(draftRes.statusCode, 200);
    assert.equal(draftRes.json().results.length, 0);

    // Ineligible result returns card with NO apply permission
    const meritRes = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${encodeURIComponent(ineligibleNo)}&examRoundId=${bbbHeatId}` });
    assert.equal(meritRes.statusCode, 200);
    assert.equal(meritRes.json().results.length, 1);
    assert.equal(meritRes.json().results[0].nextRound.eligible, false);
    assert.equal(meritRes.json().results[0].nextRound.canApply, false);
    assert.equal(meritRes.json().results[0].nextRound.actionLabel, '');
    } finally {
      await db.query(
        'UPDATE public_visibility_settings SET results_years=$1, status_years=$2 WHERE singleton=true',
        [priorVisibility?.results_years ?? null, priorVisibility?.status_years ?? null],
      );
    }
  });

  test('Final & Final X allow selecting a new destination-round grade while preserving source grade/results, reject unsupported grades & unauthorized accounts, and support card-bound school verification + bind-grant', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const selfExamNo = `0071${run.slice(0, 4)}`;
    const schoolExamNo = `0072${run.slice(0, 4)}`;
    const finalExamNo = `0091${run.slice(0, 4)}`;

    const users = await db.query(
      `INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ($1,$2,'Self Owner',false),
        ($3,$4,'School Coord',false),
        ($5,$6,'School Student',false),
        ($7,$8,'Unauthorized Stranger',false),
        ($9,$10,'Admin G',true)
       RETURNING id,email`,
      [
        `g-self-${run}`, `g-self-${run}@example.test`,
        `g-coord-${run}`, `g-coord-${run}@example.test`,
        `g-stu-${run}`, `g-stu-${run}@example.test`,
        `g-stranger-${run}`, `g-stranger-${run}@example.test`,
        `g-admin-${run}`, `g-admin-${run}@example.test`,
      ],
    );
    const [selfOwnerId, coordId, schoolStudentId, strangerId, adminId] = users.rows.map((r) => r.id);
    const [selfCookie, schoolStudentCookie, strangerCookie] = await Promise.all([
      sessionCookieFor(selfOwnerId),
      sessionCookieFor(schoolStudentId),
      sessionCookieFor(strangerId),
    ]);

    const p1 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
    const p2 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 2'")).rows[0].id;
    const s1 = (await db.query("SELECT id FROM grade_catalog WHERE label='SECONDARY 1'")).rows[0].id;
    const centerId = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;

    const heatRoundId = `bbb-heat-g-${run}`;
    const finalRoundId = `bbb-final-g-${run}`;
    const finalXRoundId = `bbb-finalx-g-${run}`;

    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active) VALUES
      ($1,'bbb','BBB Heat Grade','2569','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true),
      ($2,'bbb','BBB Final Grade','2569','FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true),
      ($3,'bbb','BBB Final X Grade','2569','FINAL_X',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,true)`,
    [heatRoundId, finalRoundId, finalXRoundId]);

    // Heat supports PRIMARY 1; Final supports PRIMARY 1 + PRIMARY 2 (NOT SECONDARY 1); Final X supports ONLY PRIMARY 2 (NOT PRIMARY 1!)
    await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$4),($2,$4),($2,$5),($3,$5)', [heatRoundId, finalRoundId, finalXRoundId, p1, p2]);
    await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$4),($2,$4),($3,$4)', [heatRoundId, finalRoundId, finalXRoundId, centerId]);

    const selfApplicant = {
      firstNameEn: nameFixture(`SelfGrade${run}`), middleNameEn: '', lastNameEn: 'Student',
      dateOfBirth: '2017-01-01', schoolName: 'Self Grade School',
      contactEmail: `sg-${run}@example.test`, contactPhone: '0811114321',
    };
    const schoolApplicant = {
      firstNameEn: nameFixture(`SchoolGrade${run}`), middleNameEn: '', lastNameEn: 'Student',
      dateOfBirth: '2017-02-02', schoolName: 'School Grade Academy',
      contactEmail: `schg-${run}@example.test`, contactPhone: '0822228765',
    };

    const selfHeat = await createIndividualDraft({ applicant: selfApplicant, items: [{ roundId: heatRoundId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }, selfOwnerId);
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [selfHeat.id]);
    const selfHeatItemId = (await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1 RETURNING id', [selfHeat.id, selfExamNo])).rows[0].id;

    const schoolDraft = await createSchoolDraft({
      schoolName: 'School Grade Academy', source: 'manual',
      applicants: [{ applicant: schoolApplicant, items: [{ roundId: heatRoundId, gradeId: p1, format: 'paper', centerId }], pastPaperIds: [] }],
    }, coordId, `g-coord-${run}@example.test`);
    const schoolHeatId = schoolDraft.applicationIds[0];
    await db.query("UPDATE applications SET status='approved' WHERE id=$1", [schoolHeatId]);
    const schoolHeatItemId = (await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1 RETURNING id', [schoolHeatId, schoolExamNo])).rows[0].id;

    await importResultRows(heatRoundId, 'heat-g.xlsx', [
      { candidateNo: selfExamNo, grade: 'PRIMARY 1', schoolName: 'Self Grade School', candidateName: `${selfApplicant.firstNameEn} Student`, award: '1ST AWARD' },
      { candidateNo: schoolExamNo, grade: 'PRIMARY 1', schoolName: 'School Grade Academy', candidateName: `${schoolApplicant.firstNameEn} Student`, award: '2ND AWARD' },
    ], adminId);
    await publishResultBatch(heatRoundId, adminId);

    const ownedResults = await app.inject({ method: 'GET', url: '/api/applications/mine/results', headers: { cookie: selfCookie } });
    assert.equal(ownedResults.statusCode, 200, ownedResults.body);
    assert.deepEqual(ownedResults.json().results.map(({ applicationId }) => applicationId), [selfHeat.id]);
    const ownedResult = await app.inject({ method: 'GET', url: `/api/applications/${selfHeat.id}/results`, headers: { cookie: selfCookie } });
    assert.equal(ownedResult.statusCode, 200, ownedResult.body);
    assert.equal(ownedResult.json().results[0].candidateNo, selfExamNo);
    const otherResult = await app.inject({ method: 'GET', url: `/api/applications/${selfHeat.id}/results`, headers: { cookie: strangerCookie } });
    assert.deepEqual(otherResult.json().results, []);
    const otherResults = await app.inject({ method: 'GET', url: '/api/applications/mine/results', headers: { cookie: strangerCookie } });
    assert.deepEqual(otherResults.json().results, []);

    const originalFetch = globalThis.fetch;
    try {
      await installMockGoogleWorkspace();

      // Unauthorized stranger sees NO choices and cannot submit on selfOwner's behalf
      const strangerElig = await app.inject({ method: 'GET', url: '/api/applications/final-eligibility', headers: { cookie: strangerCookie } });
      assert.deepEqual(strangerElig.json().choices, []);
      const selfRight=await publishedRight(db,finalRoundId,selfOwnerId);
      const strangerSubmit = await app.inject({
        method: 'POST', url: '/api/applications/submit', headers: { cookie: strangerCookie },
        payload: {
          applicant: selfApplicant,
          items: [{ roundId: finalRoundId, gradeId: p2, format: 'paper', centerId, packageCode: 'onsite', shirtSize: 'M', guests: [] }],
          pastPaperIds: [], ...selfRight,
          source: 'final', slip, certificatePhoto: photo,
        },
      });
      assert.equal(strangerSubmit.statusCode, 403);

      // Unsupported destination grade (SECONDARY 1 is not in finalRoundId) MUST be rejected with 400!
      const badGradeSubmit = await app.inject({
        method: 'POST', url: '/api/applications/submit', headers: { cookie: selfCookie },
        payload: {
          applicant: selfApplicant,
          items: [{ roundId: finalRoundId, gradeId: s1, format: 'paper', centerId, packageCode: 'onsite', shirtSize: 'M', guests: [] }],
          pastPaperIds: [], ...selfRight,
          source: 'final', slip, certificatePhoto: photo,
        },
      });
      assert.equal(badGradeSubmit.statusCode, 400);

      // Self owner submits Final with NEW supported grade PRIMARY 2 (source Heat was PRIMARY 1)!
      const selfFinalRes = await app.inject({
        method: 'POST', url: '/api/applications/submit', headers: { cookie: selfCookie },
        payload: {
          applicant: selfApplicant,
          items: [{ roundId: finalRoundId, gradeId: p2, format: 'paper', centerId, packageCode: 'onsite_ceremony', shirtSize: 'M', guests: [] }],
          pastPaperIds: [], ...selfRight,
          source: 'final', slip, certificatePhoto: photo,
        },
      });
      assert.equal(selfFinalRes.statusCode, 201, selfFinalRes.body);
      const selfFinalId = selfFinalRes.json().application.id;

      // Verify NEW Final application saved PRIMARY 2, while source Heat application & published result stayed PRIMARY 1!
      const newFinalItem = (await db.query('SELECT grade_id FROM application_items WHERE application_id=$1', [selfFinalId])).rows[0];
      const sourceHeatItem = (await db.query('SELECT grade_id FROM application_items WHERE id=$1', [selfHeatItemId])).rows[0];
      const sourceResult = (await db.query('SELECT snapshot_grade FROM results WHERE application_item_id=$1', [selfHeatItemId])).rows[0];
      assert.equal(newFinalItem.grade_id, p2);
      assert.equal(sourceHeatItem.grade_id, p1);
      assert.equal(sourceResult.snapshot_grade, 'PRIMARY 1');

      const claimedRight=(await db.query('SELECT state,claimed_application_id FROM result_rights WHERE id=$1',[selfRight.sourceResultRightId])).rows[0];
      assert.deepEqual(claimedRight,{state:'claimed',claimed_application_id:selfFinalId});
      // An independent historical invitation remains readable by the legacy results API.
      await db.query('UPDATE final_invitations SET claimed_application_id=$1 WHERE heat_application_item_id=$2 AND final_exam_round_id=$3',[selfFinalId,selfHeatItemId,finalRoundId]);
      // Verify /api/results now reports nextRound.status === 'claimed' and duplicate submit is rejected!
      const claimedLookup = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${encodeURIComponent(selfExamNo)}&examRoundId=${heatRoundId}` });
      assert.equal(claimedLookup.json().results[0].nextRound.status, 'claimed');
      assert.equal(claimedLookup.json().results[0].nextRound.canApply, false);

      const dupSubmit = await app.inject({
        method: 'POST', url: '/api/applications/submit', headers: { cookie: selfCookie },
        payload: {
          applicant: selfApplicant,
          items: [{ roundId: finalRoundId, gradeId: p1, format: 'paper', centerId, packageCode: 'onsite', shirtSize: 'M', guests: [] }],
          pastPaperIds: [], ...selfRight,
          source: 'final', slip, certificatePhoto: photo,
        },
      });
      assert.ok([403, 409].includes(dupSubmit.statusCode));

      // Admin Final ID import & apply still works for the Final application that changed grade to PRIMARY 2!
      await db.query("UPDATE applications SET status='approved' WHERE id=$1", [selfFinalId]);
      const idBatch = await importFinalIds(finalRoundId, 'final-ids.xlsx', [
        { candidateNo: finalExamNo, grade: 'PRIMARY 2', schoolName: 'Self Grade School', candidateName: `${selfApplicant.firstNameEn} Student` },
      ], adminId);
      assert.equal(idBatch.rows[0].matchStatus, 'matched');
      await applyFinalIds(finalRoundId, adminId);

      // Publish BBB Final medal result -> check Final X card & submit Final X!
      await importResultRows(finalRoundId, 'bbb-final-g.xlsx', [
        { candidateNo: finalExamNo, grade: 'PRIMARY 2', schoolName: 'Self Grade School', candidateName: `${selfApplicant.firstNameEn} Student`, award: 'GOLD AWARD' },
      ], adminId);
      await publishResultBatch(finalRoundId, adminId);

      const finalXLookup = await app.inject({ method: 'GET', url: `/api/results?candidateNo=${encodeURIComponent(finalExamNo)}&examRoundId=${finalRoundId}` });
      assert.equal(finalXLookup.statusCode, 200);
      assert.equal(finalXLookup.json().results[0].nextRound.status, 'open');
      assert.equal(finalXLookup.json().results[0].nextRound.actionLabel, 'สมัครสอบ Final X');

      // Card-bound school verification + bind-grant for an already-logged-in school student!
      // Wrong phone -> 403
      const badSchoolVerify = await app.inject({
        method: 'POST', url: '/api/public/final-eligibility/verify',
        payload: { candidateName: `${schoolApplicant.firstNameEn} Student`, finalRoundId, phoneLast4: '0000', sourceApplicationItemId: schoolHeatItemId },
      });
      assert.equal(badSchoolVerify.statusCode, 403);

      // Correct phone bound to schoolHeatItemId -> 200 + HttpOnly grant cookie
      const goodSchoolVerify = await app.inject({
        method: 'POST', url: '/api/public/final-eligibility/verify',
        payload: { candidateName: `${schoolApplicant.firstNameEn} Student`, finalRoundId, phoneLast4: '8765', sourceApplicationItemId: schoolHeatItemId },
      });
      assert.equal(goodSchoolVerify.statusCode, 200, goodSchoolVerify.body);
      const grantCookie = goodSchoolVerify.headers['set-cookie'].split(';')[0];

      // Bind grant to currently signed-in school student
      const bindRes = await app.inject({
        method: 'POST', url: '/api/applications/final-eligibility/bind-grant',
        headers: { cookie: `${schoolStudentCookie}; ${grantCookie}` },
      });
      assert.equal(bindRes.statusCode, 200, bindRes.body);
      assert.equal(bindRes.json().choices.length, 1);
      assert.equal(bindRes.json().choices[0].sourceApplicationItemId, schoolHeatItemId);
      assert.equal(bindRes.json().choices[0].item.sourceExamNumber, schoolExamNo);
      assert.equal(bindRes.json().choices[0].item.sourceGradeLabel, 'PRIMARY 1');

      // Stranger CANNOT bind or hijack an already-bound grant cookie!
      const hijackBind = await app.inject({
        method: 'POST', url: '/api/applications/final-eligibility/bind-grant',
        headers: { cookie: `${strangerCookie}; ${grantCookie}` },
      });
      assert.equal(hijackBind.statusCode, 403);

      // School student submits Final with new grade PRIMARY 2 using bound grant
      const schoolFinalRes = await app.inject({
        method: 'POST', url: '/api/applications/submit',
        headers: { cookie: `${schoolStudentCookie}; ${grantCookie}` },
        payload: {
          applicant: schoolApplicant,
          items: [{ roundId: finalRoundId, gradeId: p2, format: 'paper', centerId, packageCode: 'onsite_ceremony', shirtSize: 'S', guests: [] }],
          pastPaperIds: [], ...await publishedRight(db,finalRoundId,schoolStudentId),
          source: 'final', slip, certificatePhoto: photo,
        },
      });
      assert.equal(schoolFinalRes.statusCode, 201, schoolFinalRes.body);
      assert.equal((await db.query('SELECT grade_id FROM application_items WHERE application_id=$1', [schoolFinalRes.json().application.id])).rows[0].grade_id, p2);
      assert.equal((await db.query('SELECT grade_id FROM application_items WHERE id=$1', [schoolHeatItemId])).rows[0].grade_id, p1);
    } finally {
      globalThis.fetch = originalFetch;
      await db.query("DELETE FROM google_workspace_connection WHERE account_email='workspace@ocec.test'");
    }
  });
}
