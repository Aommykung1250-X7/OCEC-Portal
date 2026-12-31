import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { transaction } from '../server/db.js';
import { claimResultRight } from '../server/claimResultRight.js';
import { createIndividualDraft } from '../server/applications.js';
import { listAvailableResultRightChoicesForUser } from '../server/claimResultRight.js';
import { getPool } from '../server/db.js';
import { listFinalEligibilityForUser } from '../server/finalEligibility.js';
import { completeDraftUpload, createResultDraft, putDraftPart } from '../server/resultDrafts.js';
import { bindResultOwnerTransaction } from '../server/resultOwners.js';
import { syncRights } from '../server/resultRights.js';
import { publishVersion } from '../server/resultVersions.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Claim result right DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {

    await getPool().end();
  });

  async function buildAndPublish({ roundId, adminId, rows }) {
    const d = await createResultDraft({
      roundId,
      coverage: 'all',
      files: {
        roster: { fileName: 'r.xlsx', rowCount: rows.roster.length },
        awards: { fileName: 'a.xlsx', rowCount: rows.awards.length },
      },
    }, adminId);
    await putDraftPart({ draftId: d.id, side: 'roster', partIndex: 0, rows: rows.roster }, adminId);
    await putDraftPart({ draftId: d.id, side: 'awards', partIndex: 0, rows: rows.awards }, adminId);
    const done = await completeDraftUpload(d.id, adminId);
    return publishVersion(
      { draftId: d.id, revision: done.draft.revision, actorId: adminId, confirm: true },
      (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
    );
  }

  test('Walk-in และเด็กเปลี่ยนชั้น/รูปแบบวันสอบใช้สิทธิ์สมัคร FINAL ได้ครั้งเดียว, ใบสมัคร HEAT เดิมไม่ถูกแก้, และคนอื่นแอบอ้างไม่ได้', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const adminId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Admin Claim',true) RETURNING id",
      [`cr-adm-${run}`, `cr-adm-${run}@example.test`],
    )).rows[0].id;
    const owner1 = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Parent 1',false) RETURNING id, email",
      [`cr-u1-${run}`, `cr-u1-${run}@example.test`],
    )).rows[0];
    const ownerWalkIn = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'WalkIn User',false) RETURNING id, email",
      [`cr-u2-${run}`, `cr-u2-${run}@example.test`],
    )).rows[0];
    const stranger = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Stranger',false) RETURNING id, email",
      [`cr-str-${run}`, `cr-str-${run}@example.test`],
    )).rows[0];

    const year = `20${40 + (parseInt(run.slice(0, 2), 16) % 40)}`;
    const heatId = `hkimo-heat-cr-${run}`;
    const finalId = `hkimo-final-cr-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active,schedule_confirmed)
       VALUES
         ($1,'hkimo','HKIMO Heat CR',$3,'HEAT',current_date-20,current_date-10,false,true,true),
         ($2,'hkimo','HKIMO Final CR',$3,'FINAL',current_date-1,current_date+10,true,true,true)`,
      [heatId, finalId, year],
    );

    const gradeP4 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 4'")).rows[0].id;
    const gradeP5 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 5'")).rows[0].id;
    const gradeP6 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 6'")).rows[0].id;
    const center554 = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;
    const center500 = (await db.query("SELECT id FROM exam_centers WHERE code='500'")).rows[0].id;
    for (const g of [gradeP4, gradeP5, gradeP6]) {
      await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [finalId, g]);
    }
    await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2)', [finalId, center500]);

    // 1) Child #1 originally registered HEAT as PRIMARY 4 Paper-Based (center-554)
    const heatApplicantId = (await db.query(
      `INSERT INTO applicants(first_name_en,last_name_en,first_name_th,last_name_th,gender,date_of_birth,school_name,contact_email,contact_phone)
       VALUES('Nong','Changed','น้อง','เปลี่ยนชั้น','female','2014-05-10','Alpha School',$1,'0811112222') RETURNING id`,
      [owner1.email],
    )).rows[0].id;
    const appRes = await db.query(
      `INSERT INTO applications(owner_user_id,applicant_id,source,status,registration_total_satang)
       VALUES($1,$2,'self','approved',100000) RETURNING id`,
      [owner1.id, heatApplicantId],
    );
    const heatAppId = appRes.rows[0].id;
    const heatItemId = (await db.query(
      `INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
       VALUES($1,$2,$3,'paper',$4,100000,'{}'::jsonb,$5) RETURNING id`,
      [heatAppId, heatId, gradeP4, center554, `dup-cr-${run}`],
    )).rows[0].id;

    // 2) On exam day: Child #1 actually took PRIMARY 5 Online with new exam no 50099 + GOLD!
    //    Child #2 is a walk-in with NO prior application at all!
    const v1 = await buildAndPublish({
      roundId: heatId,
      adminId,
      rows: {
        roster: [
          { line: 2, no: '50099', name: 'Nong Changed', school: 'Alpha School', grade: 'PRIMARY 5', format: 'online' },
          { line: 3, no: '50100', name: 'Walkin Star', school: 'Beta School', grade: 'PRIMARY 6', format: 'online' },
        ],
        awards: [
          { line: 2, no: '50099', name: 'Nong Changed', school: 'Alpha School', grade: 'PRIMARY 5', format: 'online', award: 'GOLD' },
          { line: 3, no: '50100', name: 'Walkin Star', school: 'Beta School', grade: 'PRIMARY 6', format: 'online', award: 'SILVER' },
        ],
      },
    });
    const person1 = v1.entries.find((e) => e.no === '50099').personId;
    const personWalkIn = v1.entries.find((e) => e.no === '50100').personId;

    // Bind explicit owners
    await bindResultOwnerTransaction({
      examRoundId: heatId,
      personId: person1,
      userId: owner1.id,
      applicationItemId: heatItemId,
      actorId: adminId,
      reason: 'ยืนยันใบเปลี่ยนชั้นสอบหน้าห้องสอบ',
    });
    await bindResultOwnerTransaction({
      examRoundId: heatId,
      personId: personWalkIn,
      userId: ownerWalkIn.id,
      actorId: adminId,
      reason: 'ยืนยันผู้เข้าสอบ Walk-in ด้วยบัตรประชาชน',
    });

    // Verify choices for owner1 reflect exam-day PRIMARY 5 online & exam no 50099!
    const choices1 = await listAvailableResultRightChoicesForUser(db, owner1.id);
    assert.equal(choices1.length, 1);
    assert.equal(choices1[0].item.sourceGradeLabel, 'PRIMARY 5');
    assert.equal(choices1[0].item.sourceExamNumber, '50099');
    assert.equal(choices1[0].item.format, 'online');
    const right1Id = choices1[0].sourceResultRightId;

    // Verify walk-in user sees their FINAL choice via listFinalEligibilityForUser!
    const walkInChoices = await listFinalEligibilityForUser(ownerWalkIn.id);
    assert.equal(walkInChoices.length, 1);
    assert.equal(walkInChoices[0].sourceHeatApplicationId, null);
    assert.equal(walkInChoices[0].item.sourceExamNumber, '50100');
    const walkInRightId = walkInChoices[0].sourceResultRightId;

    const sourceResultVersionId=(await db.query('SELECT current_version_id FROM result_heads WHERE exam_round_id=$1',[heatId])).rows[0].current_version_id;
    const basePayload = (rightId, email, firstName, lastName, gradeId) => ({
      source: 'final',
      ...(rightId ? { sourceResultRightId: rightId, sourceResultVersionId,
        sourceIdentity:{examNo:rightId===right1Id?'50099':'50100',candidateName:firstName+' '+lastName} } : {}),
      applicant: {
        firstNameEn: firstName,
        lastNameEn: lastName,
        firstNameTh: 'ทดสอบ',
        lastNameTh: 'ระบบ',
        gender: 'female',
        dateOfBirth: '2014-05-10',
        schoolName: 'Alpha School',
        contactEmail: email,
        contactPhone: '0812345678',
        address: { line1: '123', subdistrict: 'A', district: 'B', province: 'Bangkok', postalCode: '10110' },
      },
      items: [{
        roundId: finalId,
        gradeId,
        format: 'online',
        centerId: center500,
        examEmail: email,
      }],
      pastPaperIds: [],
    });

    // Stranger CANNOT claim owner1's right!
    await assert.rejects(
      createIndividualDraft(basePayload(right1Id, stranger.email, 'Nong', 'Changed', gradeP5), stranger.id),
      { code: 'RESULT_OWNER_MISMATCH' },
    );

    // Owner1 CANNOT bypass versioned results via legacy sourceHeatApplicationId!
    await assert.rejects(
      createIndividualDraft({
        ...basePayload(undefined, owner1.email, 'Nong', 'Changed', gradeP5),
        sourceHeatApplicationId: heatAppId,
        sourceApplicationItemId: heatItemId,
        items: [{
          roundId: finalId,
          gradeId: gradeP5,
          format: 'online',
          centerId: center500,
          examEmail: owner1.email,
        }],
      }, owner1.id),
      (err) => err.statusCode === 403 || err.statusCode === 400,
    );

    // Owner1 submits FINAL using right1Id -> succeeds!
    const finalApp1 = await createIndividualDraft(basePayload(right1Id, owner1.email, 'Nong', 'Changed', gradeP5), owner1.id);
    assert.ok(finalApp1.id);

    // Original HEAT application MUST remain PRIMARY 4 / paper / center-554 untouched!
    const heatItemAfter = (await db.query(
      'SELECT grade_id, format, center_id FROM application_items WHERE id=$1',
      [heatItemId],
    )).rows[0];
    assert.equal(heatItemAfter.grade_id, gradeP4);
    assert.equal(heatItemAfter.format, 'paper');
    assert.equal(heatItemAfter.center_id, center554);

    // Walk-in submits FINAL concurrently twice -> strictly 1 succeeds, 1 rejected!
    const walkInPayload = basePayload(walkInRightId, ownerWalkIn.email, 'Walkin', 'Star', gradeP6);
    const draft = await createIndividualDraft(walkInPayload,ownerWalkIn.id);
    const {rows:[item]}=await db.query('SELECT id FROM application_items WHERE application_id=$1',[draft.id]);
    const claim=()=>transaction(client=>claimResultRight(client,{sourceResultRightId:walkInRightId,sourceResultVersionId,
      targetRoundId:finalId,userId:ownerWalkIn.id,applicationId:draft.id,itemId:item.id}));
    const results = await Promise.allSettled([
      claim(),
      claim(),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1);

    // Replay after claimed MUST fail!
    await assert.rejects(
      claim(),
      (err) => err.code === 'RIGHT_ALREADY_CLAIMED' || err.statusCode === 409,
    );
    await db.query('UPDATE applications SET deleted_at=now() WHERE id=$1',[heatAppId]);
    await db.query('DELETE FROM result_heads WHERE exam_round_id=$1',[heatId]);
    await db.query('UPDATE exam_rounds SET active=false WHERE id=ANY($1::text[])',[[heatId,finalId]]);
  });
}
