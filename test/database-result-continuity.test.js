import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { resolveContinuity } from '../server/resultContinuity.js';
import { completeDraftUpload, createResultDraft, patchDraftDecisions, putDraftPart } from '../server/resultDrafts.js';
import { publishVersion } from '../server/resultVersions.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

test('คนใหม่ใช้เลขคนเก่าต้องไม่รับประวัติหรือสิทธิ์เดิม (REUSED_NUMBER)', () => {
  const oldId = randomUUID();
  const newId = randomUUID();
  const old = { personId: oldId, no: '500001', name: 'Original Child', school: 'Alpha', grade: 'PRIMARY 4', award: 'GOLD', status: 'awarded' };
  const previous = { id: randomUUID(), entries: [old] };

  const r = resolveContinuity(previous, [{ ...old, personId: newId, name: 'Other Child' }], []);
  assert.ok(r.issues.some((i) => i.code === 'REUSED_NUMBER'));

  // Explicit admin confirmation: new_person -> MUST keep distinct personId (NOT oldId)!
  const resolvedNew = resolveContinuity(
    previous,
    [{ ...old, personId: newId, name: 'Other Child' }],
    [{ newPersonId: newId, oldPersonId: oldId, decision: 'new_person', reason: 'คนละคนใช้เลขเดิม' }],
  );
  assert.deepEqual(resolvedNew.issues, []);
  assert.notEqual(resolvedNew.entries[0].personId, oldId);

  // Explicit admin confirmation: same_person -> carries oldId!
  const resolvedSame = resolveContinuity(
    previous,
    [{ ...old, personId: newId, name: 'Original Child Corrected' }],
    [{ newPersonId: newId, oldPersonId: oldId, decision: 'same_person', reason: 'สะกดชื่อใหม่' }],
  );
  assert.deepEqual(resolvedSame.issues, []);
  assert.equal(resolvedSame.entries[0].personId, oldId);
});

if (!databaseUrl) {
  test('Result continuity DB publish guard requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await getPool().end();
  });

  test('publishVersion ปฏิเสธการประกาศเมื่อเลขสอบเดิมถูกใช้กับคนใหม่จนกว่าแอดมินจะยืนยันผ่าน PATCH ร่าง', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const adminId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Admin C',true) RETURNING id",
      [`rc-adm-${run}`, `rc-adm-${run}@example.test`],
    )).rows[0].id;
    const roundId = `bbb-heat-rc-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
       VALUES($1,'bbb','BBB Heat','2026','HEAT',current_date-20,current_date-10,false,true)`,
      [roundId],
    );

    const d1 = await createResultDraft({ roundId, coverage: 'all', files: { roster: { rowCount: 1 }, awards: { rowCount: 1 } } }, adminId);
    await putDraftPart({ draftId: d1.id, side: 'roster', partIndex: 0, rows: [{ line: 2, no: '001', name: 'Child One', school: 'S1', grade: 'PRIMARY 4' }] }, adminId);
    await putDraftPart({ draftId: d1.id, side: 'awards', partIndex: 0, rows: [{ line: 2, no: '001', name: 'Child One', school: 'S1', grade: 'PRIMARY 4', award: '1ST' }] }, adminId);
    const done1 = await completeDraftUpload(d1.id, adminId);
    const v1 = await publishVersion({ draftId: d1.id, revision: done1.draft.revision, actorId: adminId, confirm: true }, async () => {});

    // Import v2 where number '001' belongs to a DIFFERENT child ('Child Two')
    const d2 = await createResultDraft({ roundId, coverage: 'all', baseVersionId: v1.id, files: { roster: { rowCount: 1 }, awards: { rowCount: 1 } } }, adminId);
    await putDraftPart({ draftId: d2.id, side: 'roster', partIndex: 0, rows: [{ line: 2, no: '001', name: 'Child Two', school: 'S1', grade: 'PRIMARY 4' }] }, adminId);
    await putDraftPart({ draftId: d2.id, side: 'awards', partIndex: 0, rows: [{ line: 2, no: '001', name: 'Child Two', school: 'S1', grade: 'PRIMARY 4', award: '2ND' }] }, adminId);
    const done2 = await completeDraftUpload(d2.id, adminId);

    // Publish without continuity decision MUST fail with UNRESOLVED_CONTINUITY
    await assert.rejects(
      publishVersion({ draftId: d2.id, revision: done2.draft.revision, actorId: adminId, confirm: true, reason: 'อัปเดตไฟล์ใหม่' }, async () => {}),
      { code: 'UNRESOLVED_CONTINUITY' },
    );

    // Confirm as new_person via PATCH draft -> publishes v2 with DIFFERENT personId!
    const newPersonId = done2.review.entries[0].personId;
    const patched = await patchDraftDecisions({
      draftId: d2.id,
      revision: done2.draft.revision,
      continuityLinks: [{ newPersonId, oldPersonId: v1.entries[0].personId, decision: 'new_person', reason: 'ยืนยันว่าเป็นคนละคน' }],
    }, adminId);
    const v2 = await publishVersion({ draftId: d2.id, revision: patched.draft.revision, actorId: adminId, confirm: true, reason: 'ยืนยันคนใหม่เลข 001' }, async () => {});
    assert.notEqual(v2.entries[0].personId, v1.entries[0].personId);
  });
}

test('clone needs confirmation for identity changes, not format or grade edits', () => {
  const old = {personId:randomUUID(),no:'001',name:'First Child',school:'ABC',grade:'P4'};
  const prev = {entries:[old]};
  const changed = {...old,name:'Second Child'};
  assert.equal(resolveContinuity(prev,[changed]).issues.length,1);
  assert.equal(resolveContinuity(prev,[{...old,grade:'P5',format:'online'}]).issues.length,0);
  const next = resolveContinuity(prev,[changed],[{newPersonId:old.personId,oldPersonId:old.personId,decision:'new_person'}]);
  assert.notEqual(next.entries[0].personId,old.personId);
});
