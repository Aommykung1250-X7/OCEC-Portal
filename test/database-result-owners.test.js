import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { purgeDuplicateApplication } from '../server/purgeDuplicateApplication.js';
import { completeDraftUpload, createResultDraft, putDraftPart } from '../server/resultDrafts.js';
import { bindResultOwnerTransaction, listRoundOwnerBindings, ownedEntries } from '../server/resultOwners.js';
import { syncRights } from '../server/resultRights.js';
import { publishVersion } from '../server/resultVersions.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Result owners DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await getPool().end();
  });

  test('result_owners: ไม่ผูกจากชื่อซ้ำ, แอดมินผูกบัญชีพร้อมเหตุผล -> แจ้งอีเมลเฉพาะเจ้าของที่ผูก และกัน purge ใบสมัครที่ผูกแล้ว', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const adminId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Admin Owner',true) RETURNING id",
      [`ro-adm-${run}`, `ro-adm-${run}@example.test`],
    )).rows[0].id;
    const ownerUser = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Somchai Jaidee',false) RETURNING id, email",
      [`ro-own-${run}`, `ro-own-${run}@example.test`],
    )).rows[0];
    const strangerSameName = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Somchai Jaidee',false) RETURNING id, email",
      [`ro-str-${run}`, `ro-str-${run}@example.test`],
    )).rows[0];

    const year = `20${35 + (parseInt(run.slice(0, 2), 16) % 45)}`;
    const heatId = `timo-heat-ro-${run}`;
    const finalId = `timo-final-ro-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active,schedule_confirmed)
       VALUES
         ($1,'timo','TIMO Heat RO',$3,'HEAT',current_date-20,current_date-10,false,true,true),
         ($2,'timo','TIMO Final RO',$3,'FINAL',current_date-1,current_date+10,true,true,true)`,
      [heatId, finalId, year],
    );

    // Create a HEAT application owned by ownerUser to test applicationItemId binding & purge guard
    const gradeP4 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 4'")).rows[0].id;
    const center554 = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;
    const applicantId = (await db.query(
      `INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
       VALUES('Somchai','Jaidee','2015-01-01','Alpha School',$1,'0811112222') RETURNING id`,
      [ownerUser.email],
    )).rows[0].id;
    const appId = (await db.query(
      `INSERT INTO applications(owner_user_id,applicant_id,source,status,registration_total_satang)
       VALUES($1,$2,'self','pending',100000) RETURNING id`,
      [ownerUser.id, applicantId],
    )).rows[0].id;
    const itemId = (await db.query(
      `INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
       VALUES($1,$2,$3,'paper',$4,100000,'{}'::jsonb,$5) RETURNING id`,
      [appId, heatId, gradeP4, center554, `dup-ro-${run}`],
    )).rows[0].id;

    // Publish versioned results containing two students named "Somchai Jaidee"
    const schoolApp=(await db.query(`INSERT INTO applications(owner_user_id,applicant_id,source,status,registration_total_satang)
      VALUES($1,$2,'school','approved',100000) RETURNING id`,[ownerUser.id,applicantId])).rows[0].id;
    const schoolItem=(await db.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
      VALUES($1,$2,$3,'paper',$4,100000,'{}'::jsonb,$5) RETURNING id`,[schoolApp,heatId,gradeP4,center554,'sch-'+run])).rows[0].id;
    const draft = await createResultDraft({
      roundId: heatId,
      coverage: 'all',
      files: {
        roster: { fileName: 'r.xlsx', rowCount: 2 },
        awards: { fileName: 'a.xlsx', rowCount: 2 },
      },
    }, adminId);
    await putDraftPart({
      draftId: draft.id,
      side: 'roster',
      partIndex: 0,
      rows: [
        { line: 2, no: '001', name: 'Somchai Jaidee', school: 'Alpha School', grade: 'PRIMARY 4' },
        { line: 3, no: '002', name: 'Somchai Jaidee', school: 'Beta School', grade: 'PRIMARY 4' },
      ],
    }, adminId);
    await putDraftPart({
      draftId: draft.id,
      side: 'awards',
      partIndex: 0,
      rows: [
        { line: 2, no: '001', name: 'Somchai Jaidee', school: 'Alpha School', grade: 'PRIMARY 4', award: 'GOLD' },
        { line: 3, no: '002', name: 'Somchai Jaidee', school: 'Beta School', grade: 'PRIMARY 4', award: 'SILVER' },
      ],
    }, adminId);
    const completed = await completeDraftUpload(draft.id, adminId);
    const v1 = await publishVersion(
      { draftId: draft.id, revision: completed.draft.revision, actorId: adminId, confirm: true },
      (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
    );
    const person1 = v1.entries.find((e) => e.no === '001').personId;

    const {rosterLinks,saveRosterLinks}=await import('../server/resultRosterLinks.js');
    const {createFinalVerificationGrant,bindFinalGrantTokenToUser,listFinalEligibilityForUser,finalGrantHash}=await import('../server/finalEligibility.js');
    const {claimResultRight}=await import('../server/claimResultRight.js');
    const source={...completed.draft.rows.find(r=>r.id==='roster:2'),itemId:schoolItem};
    const entry=v1.entries.find(e=>e.personId===person1);
    const resolve=rows=>rosterLinks(db,{roundId:heatId,rows},[entry],null);
    assert.deepEqual(await resolve([{...source,name:'Wrong Name'}]),[]);
    assert.deepEqual(await resolve([source,{...source,id:'roster:9'}]),[]);
    const links=await resolve([source]);
    assert.equal(links[0].school,true);
    await saveRosterLinks(db,heatId,links,adminId);
    const verify={candidateName:entry.name,resultPersonId:person1,finalRoundId:finalId,phoneLast4:'2222'};
    await assert.rejects(createFinalVerificationGrant({...verify,phoneLast4:'1111'}));
    const token=await createFinalVerificationGrant(verify);
    await bindFinalGrantTokenToUser(token,strangerSameName.id);
    const [choice]=await listFinalEligibilityForUser(strangerSameName.id,token);
    assert.equal(choice.personId,person1);
    assert.equal(choice.schoolGrant,true);
    const params={sourceResultRightId:choice.sourceResultRightId,targetRoundId:finalId,grantHash:finalGrantHash(token)};
    await assert.rejects(claimResultRight(db,{...params,userId:ownerUser.id}));
    assert.ok((await claimResultRight(db,{...params,userId:strangerSameName.id})).grantId);
    // Before admin binding: NEITHER user sees any ownedEntries, and ZERO progression mails queued!
    assert.equal((await ownedEntries(db, ownerUser.id)).length, 0);
    assert.equal((await ownedEntries(db, strangerSameName.id)).length, 0);
    const mailBefore = await db.query(
      "SELECT count(*)::int AS n FROM integration_jobs WHERE kind='gmail.send' AND payload->>'resultVersionId' = $1",
      [v1.id],
    );
    assert.equal(mailBefore.rows[0].n, 0);

    // Binding without reason MUST fail!
    await assert.rejects(
      bindResultOwnerTransaction({ examRoundId: heatId, personId: person1, userId: ownerUser.id, actorId: adminId, reason: '   ' }),
      (err) => err.statusCode === 400,
    );

    // Admin binds person1 -> ownerUser with explicit reason & applicationItemId
    const bound = await bindResultOwnerTransaction({
      examRoundId: heatId,
      personId: person1,
      userId: ownerUser.id,
      applicationItemId: itemId,
      actorId: adminId,
      reason: 'ตรวจบัตรนักเรียนและเลขสอบ 001 ตรงกัน',
    });
    assert.equal(bound.userId, ownerUser.id);
    assert.equal(bound.applicationItemId, itemId);

    // Now ownerUser sees ONLY person1; strangerSameName STILL sees 0!
    const ownedByOwner = await ownedEntries(db, ownerUser.id);
    assert.equal(ownedByOwner.length, 1);
    assert.equal(ownedByOwner[0].candidateNo, '001');
    assert.equal(ownedByOwner[0].schoolName, 'Alpha School');
    assert.equal((await ownedEntries(db, strangerSameName.id)).length, 0);

    // Progression email job queued ONLY for ownerUser!
    const mailAfter = await db.query(
      "SELECT payload FROM integration_jobs WHERE kind='gmail.send' AND payload->>'resultVersionId' = $1",
      [v1.id],
    );
    assert.equal(mailAfter.rowCount, 1);
    assert.equal(mailAfter.rows[0].payload.ownerUserId, ownerUser.id);

    // Purge guard MUST block purging the bound application!
    await assert.rejects(
      purgeDuplicateApplication(db, appId),
      (err) => err.statusCode === 409 && /result_owners|สิทธิ์|ผลสอบ/i.test(err.message),
    );

    // Rebinding person1 to strangerSameName deactivates old binding and records result_owner_audit!
    await bindResultOwnerTransaction({
      examRoundId: heatId,
      personId: person1,
      userId: strangerSameName.id,
      actorId: adminId,
      reason: 'แก้ไขบัญชีผู้ปกครองตามคำร้อง',
    });
    const bindings = await listRoundOwnerBindings(heatId);
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0].userId, strangerSameName.id);

    const auditRows = (await db.query(
      'SELECT previous_user_id, new_user_id, reason FROM result_owner_audit WHERE exam_round_id=$1 AND person_id=$2 ORDER BY created_at ASC',
      [heatId, person1],
    )).rows;
    assert.equal(auditRows.length, 2);
    assert.equal(auditRows[0].previous_user_id, null);
    assert.equal(auditRows[0].new_user_id, ownerUser.id);
    assert.equal(auditRows[1].previous_user_id, ownerUser.id);
    assert.equal(auditRows[1].new_user_id, strangerSameName.id);
  });
}
