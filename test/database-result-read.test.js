import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createIndividualDraft } from '../server/applications.js';
import { getPool } from '../server/db.js';
import { completeDraftUpload, createResultDraft, patchDraftDecisions, putDraftPart } from '../server/resultDrafts.js';
import { activeEntries } from '../server/resultReadModel.js';
import { publishVersion } from '../server/resultVersions.js';
import { importResultRows, listPublishedResultFilters, listPublishedResults, publishResultBatch } from '../server/results.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Result read model DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await getPool().end();
  });

  test('รอบเก่าและใหม่ปีเดียวกันต้องไม่เห็นผลซ้อน ข้อมูลร่าง หรือคนรอผล และแสดงสถานะ no_award/absent แยกจาก award', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const [adminId, ownerId] = (await db.query(
      `INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ($1,$2,'Admin RM',true),
        ($3,$4,'Owner RM',false)
       RETURNING id`,
      [`rm-adm-${run}`, `rm-adm-${run}@example.test`, `rm-own-${run}`, `rm-own-${run}@example.test`],
    )).rows.map((r) => r.id);

    const p4 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 4'")).rows[0].id;
    const centerId = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;
    const year = '2026';

    await db.query(
      `INSERT INTO public_visibility_settings(singleton, results_years, status_years)
       VALUES(true, ARRAY['2026'], ARRAY['2026'])
       ON CONFLICT(singleton) DO UPDATE SET results_years = ARRAY['2026']`,
    );

    const newRoundId = `hkiso-heat-rm-${run}`;
    const legacyRoundId = `hkico-heat-rm-${run}`;
    for (const [id, comp, title] of [
      [newRoundId, 'hkiso', 'HKISO Heat'],
      [legacyRoundId, 'hkico', 'HKICO Heat'],
    ]) {
      await db.query(
        `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
         VALUES($1,$2,$3,$4,'HEAT',current_date-5,current_date+5,true,true)`,
        [id, comp, title, year],
      );
      await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [id, p4]);
      await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2)', [id, centerId]);
    }

    // 1) Seed legacy published result on BOTH newRoundId (OLD001) and legacyRoundId (LEG001)
    const mkApp = async (rid, no, name) => {
      const a = await createIndividualDraft({
        applicant: {
          firstNameEn: name, middleNameEn: '', lastNameEn: 'Student',
          dateOfBirth: '2016-01-01', schoolName: 'Alpha',
          contactEmail: `${no.toLowerCase()}@example.test`, contactPhone: '0891112222',
        },
        items: [{ roundId: rid, gradeId: p4, format: 'paper', centerId }],
        pastPaperIds: [],
      }, ownerId);
      await db.query("UPDATE applications SET status='approved' WHERE id=$1", [a.id]);
      await db.query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [a.id, no]);
      return a.id;
    };
    await mkApp(newRoundId, 'OLD001', 'OldLegacy');
    await importResultRows(newRoundId, 'old.xlsx', [
      { candidateNo: 'OLD001', grade: 'PRIMARY 4', schoolName: 'Alpha', candidateName: 'OldLegacy Student', award: 'GOLD' },
    ], adminId);
    await publishResultBatch(newRoundId, adminId);

    await mkApp(legacyRoundId, 'LEG001', 'KeepLegacy');
    await importResultRows(legacyRoundId, 'leg.xlsx', [
      { candidateNo: 'LEG001', grade: 'PRIMARY 4', schoolName: 'Alpha', candidateName: 'KeepLegacy Student', award: 'SILVER' },
    ], adminId);
    await publishResultBatch(legacyRoundId, adminId);

    // activeEntries returns null when NO head exists
    assert.equal(await activeEntries(db, legacyRoundId), null);

    // 2) Publish new version on newRoundId with NEW001 (GOLD), NOAWARD001, ABSENT001, PENDING001 + create separate open draft DRAFT001
    const d1 = await createResultDraft({
      roundId: newRoundId,
      coverage: 'winners',
      files: { roster: { fileName: 'r.xlsx', rowCount: 4 }, awards: { fileName: 'a.xlsx', rowCount: 1 } },
    }, adminId);
    await putDraftPart({
      draftId: d1.id, side: 'roster', partIndex: 0,
      rows: [
        { line: 2, no: 'NEW001', name: 'New Winner', school: 'Alpha', grade: 'PRIMARY 4' },
        { line: 3, no: 'NOAWARD001', name: 'No Award Kid', school: 'Alpha', grade: 'PRIMARY 4' },
        { line: 4, no: 'ABSENT001', name: 'Absent Kid', school: 'Alpha', grade: 'PRIMARY 4' },
        { line: 5, no: 'PENDING001', name: 'Pending Kid', school: 'Alpha', grade: 'PRIMARY 4' },
      ],
    }, adminId);
    await putDraftPart({
      draftId: d1.id, side: 'awards', partIndex: 0,
      rows: [{ line: 2, no: 'NEW001', name: 'New Winner', school: 'Alpha', grade: 'PRIMARY 4', award: 'GOLD' }],
    }, adminId);
    const done1 = await completeDraftUpload(d1.id, adminId);
    const patched = await patchDraftDecisions({
      draftId: d1.id,
      revision: done1.draft.revision,
      actions: [
        { op: 'status', rosterId: 'roster:3', status: 'no_award' },
        { op: 'status', rosterId: 'roster:4', status: 'absent' },
        { op: 'status', rosterId: 'roster:5', status: 'pending' },
      ],
    }, adminId);
    const v1 = await publishVersion({ draftId: d1.id, revision: patched.draft.revision, actorId: adminId, confirm: true }, async () => {});

    // Create a second UNPUBLISHED draft containing DRAFT001 -> must NOT appear publicly!
    const d2 = await createResultDraft({
      roundId: newRoundId, coverage: 'all', baseVersionId: v1.id,
      files: { roster: { fileName: 'r2.xlsx', rowCount: 1 }, awards: { fileName: 'a2.xlsx', rowCount: 1 } },
    }, adminId);
    await putDraftPart({ draftId: d2.id, side: 'roster', partIndex: 0, rows: [{ line: 2, no: 'DRAFT001', name: 'Draft Kid', school: 'Alpha', grade: 'PRIMARY 4' }] }, adminId);
    await putDraftPart({ draftId: d2.id, side: 'awards', partIndex: 0, rows: [{ line: 2, no: 'DRAFT001', name: 'Draft Kid', school: 'Alpha', grade: 'PRIMARY 4', award: 'GOLD' }] }, adminId);
    await completeDraftUpload(d2.id, adminId);

    const rows = await listPublishedResults({ year });
    const serialized = JSON.stringify(rows);
    assert.equal(rows.filter((x) => x.candidateNo === 'NEW001').length, 1);
    assert.equal(rows.filter((x) => x.candidateNo === 'LEG001').length, 1);
    assert.doesNotMatch(serialized, /OLD001|0891112222|DRAFT001|PENDING001/);

    const noAwardRow = rows.find((x) => x.candidateNo === 'NOAWARD001');
    const absentRow = rows.find((x) => x.candidateNo === 'ABSENT001');
    assert.equal(noAwardRow.status, 'no_award');
    assert.equal(noAwardRow.award, '');
    assert.equal(absentRow.status, 'absent');
    assert.equal(absentRow.award, '');

    // Owner lookup for newRoundId MUST return empty until explicitly bound via result_owners!
    const ownerRows = await listPublishedResults({ ownerId, examRoundId: newRoundId });
    assert.deepEqual(ownerRows, []);

    const filters = await listPublishedResultFilters();
    assert.ok(filters.targets.some((t) => t.targetId === newRoundId));
    assert.ok(filters.targets.some((t) => t.targetId === legacyRoundId));
  });
}
