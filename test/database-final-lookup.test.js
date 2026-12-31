import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { claimResultRight } from '../server/claimResultRight.js';
import { app } from '../server/index.js';
import { getPool } from '../server/db.js';
import { bindResultOwnerTransaction } from '../server/resultOwners.js';
import { seed } from '../server/seed.js';
import { buildAndPublish } from './publishFixture.js';

test('only the current result number verifies a bound user across rounds', {skip:!process.env.TEST_DATABASE_URL}, async t => {
  const db=getPool();
  t.after(async()=>{ await app.close(); await db.end(); });
  await seed();
  const url='/api/applications/final-eligibility/lookup';
  const guest=await app.inject({method:'POST',url,payload:{targetRoundId:'x',examNo:'000222',candidateName:'Guest Name'}});
  assert.equal(guest.statusCode,401);
  const {lookupFinalRegistration}=await import('../server/finalRegistrationLookup.js');
  const userId=(await db.query("INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Lookup',true) RETURNING id",[randomUUID(),randomUUID()+'@example.test'])).rows[0].id;
  for (const [competition,source,target,year] of [['hkimo','HEAT','FINAL','2111'],['bbb','FINAL','FINAL_X','2111'],['hkimo','HEAT','FINAL','2112']]) {
    const roundId=randomUUID(), targetRoundId=randomUUID();
    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,active,schedule_confirmed)
      VALUES ($1,$2,'Source',$3,$4,current_date-20,current_date-10,true,true),
      ($5,$2,'Target',$6,$7,current_date-1,current_date+10,true,true)`,[roundId,competition,year,source,targetRoundId,String(Number(year)+543),target]);
    const row={line:2,no:'000222',name:'Alice May Ann Gold',school:'Alpha',grade:'PRIMARY 4'};
    await buildAndPublish({roundId,adminId:userId,rows:{roster:[row],awards:[{...row,award:'GOLD'}]}});
    const lookup=(examNo,account=userId,candidateName=row.name)=>lookupFinalRegistration(db,{targetRoundId,examNo,userId:account,candidateName});
    const right=(await db.query("UPDATE result_rights SET exam_no='000111' WHERE target_round_id=$1 RETURNING *",[targetRoundId])).rows[0];
    assert.deepEqual(await lookup('000222',userId,''),{status:'contact_admin'});
    assert.deepEqual(await lookup('000222',userId,'Alice Gold'),{status:'contact_admin'});
    assert.equal((await lookup('000222',userId,' alice  MAY Ann Gold ')).status,'verified');
    await bindResultOwnerTransaction({examRoundId:roundId,personId:right.person_id,userId,actorId:userId,reason:'Verified test identity'});
    assert.equal((await db.query("SELECT 1 FROM integration_jobs WHERE payload->>'resultRightId'=$1",[right.id])).rowCount,0);
    for(const no of ['222','000111','000333']) assert.deepEqual(await lookup(no),{status:'contact_admin'});
    assert.deepEqual(await lookup('000222',randomUUID()),{status:'contact_admin'});
    assert.deepEqual(await lookup(' 000222 '),{status:'verified',targetRoundId,sourceResultRightId:right.id,sourceResultVersionId:right.source_version_id,sourceExamNumber:'000222',firstNameEn:'Alice',middleNameEn:'May Ann',lastNameEn:'Gold',award:'GOLD'});
    assert.equal((await db.query('SELECT state FROM result_rights WHERE id=$1',[right.id])).rows[0].state,'available');
    const version=randomUUID();
    await db.query('INSERT INTO result_versions(id,exam_round_id,version_number) VALUES($1,$2,2)',[version,roundId]);
    await db.query(`INSERT INTO result_entries(version_id,exam_round_id,person_id,exam_no,name,school,grade,award,status,eligible_for_next)
      VALUES($1,$2,$3,'000333','Alice','Alpha','PRIMARY 4','GOLD','awarded',true)`,[version,roundId,right.person_id]);
    assert.deepEqual(await lookup('000333'),{status:'contact_admin'});
    assert.equal((await lookup('000222')).status,'verified');
    await db.query('UPDATE result_heads SET current_version_id=$1 WHERE exam_round_id=$2',[version,roundId]);
    await db.query('UPDATE result_rights SET source_version_id=$1 WHERE id=$2',[version,right.id]);
    await db.query(`INSERT INTO result_entries(version_id,exam_round_id,person_id,exam_no,name,school,grade,award,status,eligible_for_next)
      VALUES($1,$2,gen_random_uuid(),'000444','Ploy Demo','Alpha','PRIMARY 4','PARTICIPATION','awarded',false)`,[version,roundId]);
    assert.deepEqual(await lookup('000444',userId,'Wrong Name'),{status:'contact_admin'});
    assert.deepEqual(await lookup('000444',userId,'Ploy Demo'),{
      status:'ineligible',targetRoundId,sourceExamNumber:'000444',firstNameEn:'Ploy',
      middleNameEn:'',lastNameEn:'Demo',award:'PARTICIPATION',
    });
    await assert.rejects(claimResultRight(db,{sourceResultRightId:right.id,sourceResultVersionId:right.source_version_id,
      targetRoundId,userId}),{code:'STALE_RESULT_RIGHT'});
    assert.deepEqual(await lookup('000222'),{status:'contact_admin'});
    const updated=await lookup('000333',userId,'Alice');
    assert.equal(updated.sourceResultVersionId,version);
    assert.equal(updated.firstNameEn,'Alice');
    assert.equal(updated.lastNameEn,'');
    await db.query("UPDATE result_rights SET state='revoked' WHERE id=$1",[right.id]);
    assert.deepEqual(await lookup('000333',userId,'Alice'),{status:'ineligible'});
    await db.query('DELETE FROM result_heads WHERE exam_round_id=$1',[roundId]);
    assert.deepEqual(await lookup('000333'),{status:'contact_admin'});
    await db.query('UPDATE exam_rounds SET active=false WHERE id=ANY($1::text[])',[[roundId,targetRoundId]]);
  }

  const source=randomUUID(), targetRoundId=randomUUID();
  await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date)
    VALUES ($1,'bbb','BBB','2113','HEAT',current_date-20,current_date-10),
           ($2,'bbb','BBB','2113','FINAL',current_date-1,current_date+10)`,[source,targetRoundId]);
  const awards=['1st Prize Award','2nd Prize Award','3rd Prize Award'].map((award,i)=>({
    line:i+2,no:'000'+(i+1),name:['Ann Test','Ben Test','Cam Test'][i],grade:'PRIMARY 1',school:'Demo',award,
  }));
  await buildAndPublish({roundId:source,adminId:userId,rows:{roster:awards.map(({award,...row})=>row),awards}});
  const published=await db.query('SELECT eligible_for_next FROM result_entries WHERE exam_round_id=$1',[source]);
  assert.deepEqual(published.rows.map(r=>r.eligible_for_next),[true,true,true]);
  // Simulate a version published before Prize Award was recognized.
  await db.query('DELETE FROM result_rights WHERE source_round_id=$1',[source]);
  await db.query('UPDATE result_entries SET eligible_for_next=false WHERE exam_round_id=$1',[source]);
  for (const {no:examNo,name:candidateName} of awards) {
    const sourceIdentity={examNo,candidateName};
    const result=await lookupFinalRegistration(db,{targetRoundId,userId,...sourceIdentity});
    assert.equal(result.status,'verified');
    const right=await claimResultRight(db,{...result,userId,sourceIdentity});
    assert.equal(right.state,'available');
  }
  await db.query('DELETE FROM result_heads WHERE exam_round_id=$1',[source]);
  await db.query('UPDATE exam_rounds SET active=false WHERE id=ANY($1::text[])',[[source,targetRoundId]]);
});
