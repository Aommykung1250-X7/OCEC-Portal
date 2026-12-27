import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { completeDraftUpload, createResultDraft, patchDraftDecisions, putDraftPart } from '../server/resultDrafts.js';
import { ensureResultRightsForOpenTargets, previewRights, syncRights } from '../server/resultRights.js';
import { cloneVersionToDraft, publishVersion } from '../server/resultVersions.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Result rights DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await getPool().end();
  });

  async function buildOpenDraft({ roundId, adminId, baseVersionId = null, rows }) {
    const d = await createResultDraft({
      roundId,
      coverage: 'all',
      baseVersionId,
      files: {
        roster: { fileName: 'r.xlsx', rowCount: rows.roster.length },
        awards: { fileName: 'a.xlsx', rowCount: rows.awards.length },
      },
    }, adminId);
    await putDraftPart({ draftId: d.id, side: 'roster', partIndex: 0, rows: rows.roster }, adminId);
    await putDraftPart({ draftId: d.id, side: 'awards', partIndex: 0, rows: rows.awards }, adminId);
    const done = await completeDraftUpload(d.id, adminId);
    return done.draft;
  }

  test('syncRights สร้างสิทธิ์, เพิกถอนสิทธิ์ที่ยังไม่ใช้, กันการกระทบสิทธิ์ที่ใช้แล้วจนกว่าจะยืนยัน และรองรับ BBB FINAL -> FINAL_X', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const adminId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Admin Rights',true) RETURNING id",
      [`rr-adm-${run}`, `rr-adm-${run}@example.test`],
    )).rows[0].id;
    const userId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'User Rights',false) RETURNING id",
      [`rr-usr-${run}`, `rr-usr-${run}@example.test`],
    )).rows[0].id;

    // Combined DB suites share a catalog. Reserve a year with no other destination rounds.
    async function unusedYear(competition) {
      const {rows} = await db.query(`SELECT y::text AS year FROM generate_series(2030,2099) y
        WHERE NOT EXISTS (SELECT 1 FROM exam_rounds WHERE competition_id=$1
          AND year IN (y::text,(y+543)::text))
        ORDER BY y LIMIT 1`,[competition]);
      return rows[0].year;
    }
    const year = await unusedYear('hkimo');
    const heatRoundId = `hkimo-heat-rr-${run}`;
    const finalRoundId = `hkimo-final-rr-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active,schedule_confirmed)
       VALUES
         ($1,'hkimo','HKIMO Heat RR',$3,'HEAT',current_date-20,current_date-10,false,true,true),
         ($2,'hkimo','HKIMO Final RR',$3,'FINAL',current_date-1,current_date+10,false,true,true)`,
      [heatRoundId, finalRoundId, year],
    );

    const draft1 = await buildOpenDraft({
      roundId: heatRoundId,
      adminId,
      rows: {
        roster: [
          { line: 2, no: '001', name: 'Alice Gold', school: 'Alpha', grade: 'PRIMARY 4' },
          { line: 3, no: '002', name: 'Bob Bronze', school: 'Alpha', grade: 'PRIMARY 4' },
          { line: 4, no: '003', name: 'Carol Merit', school: 'Alpha', grade: 'PRIMARY 4' },
        ],
        awards: [
          { line: 2, no: '001', name: 'Alice Gold', school: 'Alpha', grade: 'PRIMARY 4', award: 'GOLD' },
          { line: 3, no: '002', name: 'Bob Bronze', school: 'Alpha', grade: 'PRIMARY 4', award: 'BRONZE' },
          { line: 4, no: '003', name: 'Carol Merit', school: 'Alpha', grade: 'PRIMARY 4', award: 'MERIT' },
        ],
      },
    });

    const v1 = await publishVersion(
      { draftId: draft1.id, revision: draft1.revision, actorId: adminId, confirm: true },
      (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
    );

    // 1) Eligible entries (GOLD + BRONZE) receive 'available' rights; MERIT does NOT!
    const rightsV1 = (await db.query(
      'SELECT * FROM result_rights WHERE source_round_id = $1 ORDER BY exam_no',
      [heatRoundId],
    )).rows;
    assert.equal(rightsV1.length, 2);
    assert.deepEqual(rightsV1.map((r) => [r.exam_no, r.state, r.target_round_id]), [
      ['001', 'available', finalRoundId],
      ['002', 'available', finalRoundId],
    ]);

    // 2) Target FINAL round should be auto-opened because schedule_confirmed + within dates!
    const finalRoundAfter = (await db.query('SELECT is_open FROM exam_rounds WHERE id=$1', [finalRoundId])).rows[0];
    assert.equal(finalRoundAfter.is_open, true);

    // 3) Mark Alice's right as claimed with a real application row to test claimed-right protection
    const gradeP4 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 4'")).rows[0].id;
    const center500 = (await db.query("SELECT id FROM exam_centers WHERE code='500'")).rows[0].id;
    const applicantId = (await db.query(
      `INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
       VALUES('Alice','Gold','2015-01-01','Alpha','alice@example.test','0811112222') RETURNING id`,
    )).rows[0].id;
    const appId = (await db.query(
      `INSERT INTO applications(owner_user_id,applicant_id,source,status,registration_total_satang)
       VALUES($1,$2,'final','pending',100000) RETURNING id`,
      [userId, applicantId],
    )).rows[0].id;
    const itemId = (await db.query(
      `INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,online_exam_email,fee_satang,snapshot,duplicate_key,source_result_right_id)
       VALUES($1,$2,$3,'online',$4,'alice@example.test',100000,'{}'::jsonb,$5,$6) RETURNING id`,
      [appId, finalRoundId, gradeP4, center500, `dup-rr-${run}`, rightsV1[0].id],
    )).rows[0].id;
    await db.query(
      `UPDATE result_rights SET state='claimed', claimed_application_id=$2, claimed_item_id=$3, claimed_by_user_id=$4, claimed_at=now()
       WHERE id=$1`,
      [rightsV1[0].id, appId, itemId, userId],
    );

    // 4) Clone v1 and downgrade BOTH Alice (claimed) and Bob (unclaimed) to MERIT
    const cloned = await cloneVersionToDraft(v1.id, adminId);
    const aliceEntry = cloned.review.entries.find((e) => e.no === '001');
    const bobEntry = cloned.review.entries.find((e) => e.no === '002');
    const patched = await patchDraftDecisions({
      draftId: cloned.draft.id,
      revision: cloned.draft.revision,
      actions: [
        ...cloned.draft.decisions,
        { op: 'edit', personId: aliceEntry.personId, values: { award: 'MERIT' }, reason: 'ตรวจคะแนนใหม่' },
        { op: 'edit', personId: bobEntry.personId, values: { award: 'MERIT' }, reason: 'ตรวจคะแนนใหม่' },
      ],
    }, adminId);

    // Preview rights should flag Alice's right as requiresAck = true, Bob's as requiresAck = false!
    const impacts = await previewRights(db, v1, {
      roundId: heatRoundId,
      competitionId: 'hkimo',
      roundType: 'HEAT',
      year,
      entries: patched.review.entries.map((e) => ({
        ...e,
        personId: v1.entries.find((p) => p.no === e.no).personId,
      })),
    });
    const aliceImpact = impacts.find((i) => i.rightId === rightsV1[0].id);
    const bobImpact = impacts.find((i) => i.rightId === rightsV1[1].id);
    assert.equal(aliceImpact.kind, 'revoked');
    assert.equal(aliceImpact.requiresAck, true);
    assert.equal(bobImpact.kind, 'revoked');
    assert.equal(bobImpact.requiresAck, false);

    // Publish WITHOUT ack MUST fail with 409 CLAIMED_RIGHT_CHANGED!
    await assert.rejects(
      publishVersion(
        { draftId: cloned.draft.id, revision: patched.draft.revision, actorId: adminId, confirm: true, reason: 'ตรวจคะแนนใหม่' },
        (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
      ),
      { code: 'CLAIMED_RIGHT_CHANGED' },
    );

    // Publish WITH ack succeeds, revokes Bob's unused right, keeps Alice's claimed application untouched!
    const v2 = await publishVersion(
      {
        draftId: cloned.draft.id,
        revision: patched.draft.revision,
        actorId: adminId,
        confirm: true,
        reason: 'ตรวจคะแนนใหม่',
        ack: [{ rightId: rightsV1[0].id, reason: 'คงสิทธิ์ใบสมัครเดิมตามมติคณะกรรมการ' }],
      },
      (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
    );
    assert.equal(v2.number, 2);

    const rightsV2 = (await db.query(
      'SELECT * FROM result_rights WHERE source_round_id = $1 ORDER BY exam_no',
      [heatRoundId],
    )).rows;
    assert.equal(rightsV2[0].state, 'claimed');
    assert.equal(rightsV2[0].ack_reason, 'คงสิทธิ์ใบสมัครเดิมตามมติคณะกรรมการ');
    assert.equal(rightsV2[1].state, 'revoked');

    // Re-publishing an unrelated correction must not ask for the same waiver twice.
    assert.equal((await previewRights(db,v2,v2)).some(i=>i.requiresAck),false);
    const appStillExists = (await db.query('SELECT status, deleted_at FROM applications WHERE id=$1', [appId])).rows[0];
    assert.equal(appStillExists.status, 'pending');
    assert.equal(appStillExists.deleted_at, null);

    // 5) Test BBB FINAL -> BBB FINAL_X progression AND BBB FINAL_X terminal (0 rights)
    const bbbYear = await unusedYear('bbb');
    const bbbFinalId = `bbb-final-rr-${run}`;
    const bbbFinalXId = `bbb-finalx-rr-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active,schedule_confirmed)
       VALUES ($1,'bbb','BBB Final RR',$2,'FINAL',current_date-20,current_date-10,false,true,true)`,
      [bbbFinalId, bbbYear],
    );
    const bbbDraft = await buildOpenDraft({
      roundId: bbbFinalId,
      adminId,
      rows: {
        roster: [{ line: 2, no: 'F01', name: 'Nong Bbb', school: 'Beta', grade: 'PRIMARY 5' }],
        awards: [{ line: 2, no: 'F01', name: 'Nong Bbb', school: 'Beta', grade: 'PRIMARY 5', award: 'SILVER' }],
      },
    });
    await publishVersion(
      { draftId: bbbDraft.id, revision: bbbDraft.revision, actorId: adminId, confirm: true },
      (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
    );
    // Now create BBB FINAL_X round AFTER publish -> ensureResultRightsForOpenTargets must materialize its right!
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active,schedule_confirmed)
       VALUES ($1,'bbb','BBB Final X RR',$2,'FINAL_X',current_date-1,current_date+10,true,true,true)`,
      [bbbFinalXId, bbbYear],
    );
    await ensureResultRightsForOpenTargets(db);
    const bbbRights = (await db.query('SELECT * FROM result_rights WHERE source_round_id=$1', [bbbFinalId])).rows;
    assert.equal(bbbRights.length, 1);
    assert.equal(bbbRights[0].target_round_id, bbbFinalXId);
    assert.equal(bbbRights[0].target_round_type, 'FINAL_X');

    // Publish BBB FINAL_X -> terminal round must create ZERO progression rights!
    const fxDraft = await buildOpenDraft({
      roundId: bbbFinalXId,
      adminId,
      rows: {
        roster: [{ line: 2, no: 'FX01', name: 'Nong Bbb', school: 'Beta', grade: 'PRIMARY 5' }],
        awards: [{ line: 2, no: 'FX01', name: 'Nong Bbb', school: 'Beta', grade: 'PRIMARY 5', award: 'GOLD' }],
      },
    });
    await publishVersion(
      { draftId: fxDraft.id, revision: fxDraft.revision, actorId: adminId, confirm: true },
      (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
    );
    const fxRights = (await db.query('SELECT * FROM result_rights WHERE source_round_id=$1', [bbbFinalXId])).rows;
    assert.equal(fxRights.length, 0);
  });
}
