import {publishedRight} from './publishFixture.js';
import {enqueueRegistration} from '../server/registrationQueue.js';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import test from 'node:test';
import { app } from '../server/index.js';
import { getPool, transaction } from '../server/db.js';
import { seed } from '../server/seed.js';
import { createIndividualDraft, createSchoolDraft, listMyApplications, submitIndividualApplication,
  uploadCertificatePhoto, removeCertificatePhoto, updateAdminApplication, validateRegistrationQueueEntry } from '../server/applications.js';
import { loadCatalog,updateExamRound } from '../server/catalog.js';
import { installMockGoogleWorkspace } from './e2e/google-workspace-mock.js';

const url=process.env.TEST_DATABASE_URL;
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const photo={fileName:'ignored.png',mimeType:'image/png',dataBase64:png.toString('base64')};
const guest={firstNameEn:'Parent',lastNameEn:'Smith',shirtSize:'XL'};
if(!url) test('Final package database tests require a disposable database',{skip:true},()=>{});
else {
  const target=new URL(url);
  if(!['localhost','127.0.0.1','::1'].includes(target.hostname)||!target.pathname.includes('test')||process.env.DATABASE_URL!==url)throw new Error('Use disposable local test database');
  app.log.level='silent';
  let owner,admin,ownerCookie,adminCookie;
  test.before(async()=>{
    await seed();
    const users=await getPool().query(`INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Package Owner',false),($3,$4,'Package Admin',true) RETURNING id,email`,[randomUUID(),`${randomUUID()}@example.test`,randomUUID(),`${randomUUID()}@example.test`]);
    [owner,admin]=users.rows.map(row=>row.id);
    const token=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
    await getPool().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(token).digest('hex'),owner]);
    ownerCookie=`ocec_session=${token}`;
    process.env.ADMIN_EMAILS=users.rows[1].email;
    const adminToken=randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','');
    await getPool().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[createHash('sha256').update(adminToken).digest('hex'),admin]);
    adminCookie=`ocec_session=${adminToken}`;
    await installMockGoogleWorkspace();
  });
  test.after(async()=>{await getPool().query("DELETE FROM google_workspace_connection WHERE account_email='workspace@ocec.test'");await getPool().query("UPDATE exam_rounds SET active=false,final_manually_closed=true WHERE id LIKE 'pkg-%'");await app.close();await getPool().end();});
  async function fixture(competition='timo',type='FINAL',lastName='Smith'){
    const suffix=randomUUID();
    const targetId=`pkg-target-${suffix}`,sourceRound=`pkg-source-${suffix}`;
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date) VALUES($1,$2,$2,'2569',$3,current_date-10,current_date-5),($4,$2,$2,'2569',$5,current_date-1,current_date+1)`,[sourceRound,competition,type==='FINAL_X'?'FINAL':'HEAT',targetId,type]);
    await getPool().query("INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,'grade-1')",[targetId]);
    await getPool().query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')",[targetId]);
    const applicant={firstNameEn:'Anna',lastNameEn:lastName,dateOfBirth:'2017-01-01',schoolName:'Package School',contactEmail:`${suffix}@example.test`,contactPhone:'0812345678'};
    const person=(await getPool().query("INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",Object.values(applicant))).rows[0].id;
    const source=(await getPool().query("INSERT INTO applications(applicant_id,owner_user_id,source,status,registration_total_satang) VALUES($1,$2,'self','approved',75500) RETURNING id",[person,owner])).rows[0].id;
    const sourceItem=(await getPool().query("INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key,exam_number) VALUES($1,$2,'grade-1','paper','center-554',75500,'{}',$3,'SOURCE123') RETURNING id",[source,sourceRound,suffix])).rows[0].id;
    const sourceAward=competition==='bbb'&&type==='FINAL'?'1ST AWARD':'GOLD AWARD';
    await getPool().query("INSERT INTO results(application_item_id,award,eligible_for_final,published_at) VALUES($1,$2,true,now())",[sourceItem,sourceAward]);
    await getPool().query('INSERT INTO final_invitations(heat_application_item_id,final_exam_round_id) VALUES($1,$2)',[sourceItem,targetId]);
    return {targetId,sourceRound,source,sourceItem,candidate:{applicant,items:[{roundId:targetId,gradeId:'grade-1',format:'paper',centerId:'center-554',packageCode:'onsite_ceremony',shirtSize:'SS',guests:[guest,guest]}],pastPaperIds:[],...await publishedRight(getPool(),targetId,owner),source:'final',slip:photo,certificatePhoto:photo}};
  }
  test('Final package totals, Guest roster and required photo are persisted before success',async()=>{
    const f=await fixture();
    await assert.rejects(submitIndividualApplication({...f.candidate,certificatePhoto:undefined},owner),{statusCode:400});
    const created=await submitIndividualApplication(f.candidate,owner);
    assert.equal(created.total,16900);
    const saved=(await listMyApplications(owner)).find(row=>row.id===created.id);
    assert.equal(saved.competitions[0].packageCode,'onsite_ceremony');
    assert.equal(saved.competitions[0].packageFee,7900);
    assert.equal(saved.competitions[0].guestsTotal,9000);
    assert.equal(saved.competitions[0].guests.length,2);
    assert.equal(saved.competitions[0].shirtSize,'SS');
    assert.match(saved.certificatePhoto.name, /^APP-[A-F0-9]{8}_Anna_Smith\.png$/);
    assert.equal((await getPool().query('SELECT expected_satang FROM payments WHERE application_id=$1',[created.id])).rows[0].expected_satang,1690000);
    const replace = () => uploadCertificatePhoto(created.id,photo,owner,f.candidate.applicant.contactEmail);
    await assert.rejects(replace, {statusCode:409});
    await getPool().query("UPDATE applications SET status='approved', approved_at=now() WHERE id=$1",[created.id]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=NULL WHERE id=$1",[f.targetId]);
    await assert.rejects(replace, {statusCode:409});
    await getPool().query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date WHERE id=$1",[f.targetId]);
    await assert.rejects(removeCertificatePhoto(created.id,owner,f.candidate.applicant.contactEmail),{statusCode:409});
    await getPool().query("UPDATE application_items SET exam_number='FINAL999' WHERE application_id=$1",[created.id]);
    const replacement=await uploadCertificatePhoto(created.id,photo,owner,f.candidate.applicant.contactEmail);
    assert.equal(replacement.photo.name,'FINAL999_Anna_Smith.png');
  });
  test('Final and Final X onsite submissions and admin edits need no selected center',async()=>{
    for (const roundType of ['FINAL','FINAL_X']) {
      const f=await fixture('bbb',roundType);
      await getPool().query('DELETE FROM exam_round_centers WHERE exam_round_id=$1',[f.targetId]);
      const {centerId,...item}=f.candidate.items[0];
      const response=await app.inject({method:'POST',url:'/api/applications/submit',headers:{cookie:ownerCookie},payload:{...f.candidate,items:[item]}});
      assert.equal(response.statusCode,201,response.body);
      const created=response.json().application;
      const saved=(await listMyApplications(owner)).find(row=>row.id===created.id);
      assert.equal(saved.competitions[0].center,'Onsite');
      assert.equal(saved.competitions[0].centerId,'center-final-overseas');
      const updated=await app.inject({method:'PATCH',url:'/api/admin/applications/'+created.id,headers:{cookie:adminCookie},payload:{profile:{...f.candidate.applicant,contactPhone:'0899999999',address:{}},items:[{...item,applicationItemId:saved.competitions[0].applicationItemId}]}});
      assert.equal(updated.statusCode,200,updated.body);
    }
  });
  test('HEAT still requires an available domestic center',async()=>{
    const f=await fixture();
    const item={roundId:'bbb-heat-2569',gradeId:'grade-1',format:'paper'};
    for (const center of [undefined,'center-final-overseas']) {
      const response=await app.inject({method:'POST',url:'/api/applications/submit',headers:{cookie:ownerCookie},payload:{applicant:f.candidate.applicant,source:'self',slip:photo,items:[{...item,...(center?{centerId:center}:{})}]}});
      assert.equal(response.statusCode,400,response.body);
    }
  });
  test('package settings save by round and never reprice submitted snapshots or use format prices',async()=>{
    const f=await fixture();
    const initialCatalog=await app.inject({method:'GET',url:'/api/catalog'});
    const patched=await app.inject({method:'PATCH',url:`/api/admin/exams/${f.targetId}`,headers:{cookie:adminCookie,'if-match':initialCatalog.headers.etag},payload:{packagePrices:{onsite:4800,onsite_ceremony:8300},guestPrice:4700,prices:{paperBased:1,onlineExam:2}}});
    assert.equal(patched.statusCode,200,patched.body);
    const catalog=await loadCatalog();
    assert.deepEqual(catalog.exams.find(r=>r.id===f.targetId).packagePrices,{onsite:4800,onsite_ceremony:8300});
    const created=await submitIndividualApplication(f.candidate,owner);
    assert.equal(created.total,17700);
    await updateExamRound(f.targetId,{packagePrices:{onsite:5000,onsite_ceremony:9000},guestPrice:5000},admin);
    assert.equal((await listMyApplications(owner)).find(row=>row.id===created.id).totalPayment,17700);
  });
  test('forbidden packages, missing sizes and invalid Guests do not consume eligibility',async()=>{
    const f=await fixture('bbb','FINAL_X');
    for(const change of [{shirtSize:''},{packageCode:'onsite'},{guests:Array(5).fill(guest)},{guests:[{...guest,lastNameEn:''}]},{packageCode:'online',format:'online',centerId:'center-500',examEmail:'anna@example.test',guests:[guest]}]){
      const candidate={...f.candidate,items:[{...f.candidate.items[0],...change}]};
      await assert.rejects(submitIndividualApplication(candidate,owner));
      assert.equal((await getPool().query('SELECT claimed_application_id FROM final_invitations WHERE final_exam_round_id=$1',[f.targetId])).rows[0].claimed_application_id,null);
    }
    const created=await submitIndividualApplication({...f.candidate,items:[{...f.candidate.items[0],guests:[]}]},owner);
    assert.equal(created.total,7900);
    assert.match((await listMyApplications(owner)).find(row=>row.id===created.id).certificatePhoto.name, /^APP-[A-F0-9]{8}_Anna_Smith\.png$/);
  });
  test('admin package edits preserve booked unit prices and existing non-refundable payment behavior',async()=>{
    const f=await fixture();
    const created=await submitIndividualApplication(f.candidate,owner);
    await updateExamRound(f.targetId,{packagePrices:{onsite:5000,onsite_ceremony:9000},guestPrice:5000},admin);
    const item=(await getPool().query('SELECT id FROM application_items WHERE application_id=$1',[created.id])).rows[0];
    const input={profile:{...f.candidate.applicant,address:{}},items:[{...f.candidate.items[0],applicationItemId:item.id}]};
    await updateAdminApplication(created.id,input,admin);
    let saved=(await listMyApplications(owner)).find(row=>row.id===created.id);
    assert.equal(saved.competitions[0].packageFee,7900);
    assert.equal(saved.totalPayment,16900);
    const changeSize = () => updateAdminApplication(created.id,{...input,items:[{...input.items[0],guests:[],shirtSize:'L'}]},admin);
    await assert.rejects(changeSize,{statusCode:409});
    await getPool().query("UPDATE applications SET status='approved', approved_at=now() WHERE id=$1",[created.id]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=current_date+1 WHERE id=$1",[f.targetId]);
    await changeSize();
    saved=(await listMyApplications(owner)).find(row=>row.id===created.id);
    assert.equal(saved.competitions[0].guests.length,0);
    assert.equal(saved.competitions[0].fee,7900);
    assert.equal(saved.competitions[0].shirtSize,'L');
    assert.equal(saved.totalPayment,16900);
    assert.equal(saved.nonRefundableAdjustment,9000);
  });
  test('profile-only admin edit keeps a saved Guest roster after results are published',async()=>{
    const f=await fixture();
    const created=await submitIndividualApplication(f.candidate,owner);
    const item=(await getPool().query('SELECT id FROM application_items WHERE application_id=$1',[created.id])).rows[0];
    await getPool().query("INSERT INTO results(application_item_id,award,eligible_for_final,published_at) VALUES($1,'SILVER AWARD',false,now())",[item.id]);
    await updateAdminApplication(created.id,{profile:{...f.candidate.applicant,contactPhone:'0899999999',address:{}},items:[{...f.candidate.items[0],applicationItemId:item.id}]},admin);
    const saved=(await listMyApplications(owner)).find(row=>row.id===created.id);
    assert.equal(saved.studentInformation.phone,'0899999999');
    assert.equal(saved.competitions[0].guests.length,2);
  });
  test('failed initial photo upload rolls back application and invitations, then retry succeeds',async()=>{
    const f=await fixture();
    const originalFetch=globalThis.fetch;
    const removed=[];
    globalThis.fetch=async(url,options={})=>{
      if(String(url).includes('/upload/drive/v3/files')&&options.body?.includes(Buffer.from('Anna_Smith.png')))return new Response(JSON.stringify({error:{message:'Photo upload failed'}}),{status:503});
      if(options.method==='DELETE')removed.push(String(url));
      return originalFetch(url,options);
    };
    try{await assert.rejects(submitIndividualApplication(f.candidate,owner));}finally{globalThis.fetch=originalFetch;}
    assert.ok(removed.length>0,'payment slip uploaded before the failed photo is removed from Drive');
    assert.equal((await getPool().query('SELECT claimed_application_id FROM final_invitations WHERE final_exam_round_id=$1',[f.targetId])).rows[0].claimed_application_id,null);
    assert.equal((await getPool().query('SELECT id FROM applications WHERE source_heat_application_id=$1',[f.source])).rowCount,0);
    assert.ok((await submitIndividualApplication(f.candidate,owner)).id);
  });
  test('submission request can carry a near-limit photo and slip together',async()=>{
    const f=await fixture();
    const bytes=Buffer.alloc(10*1024*1024);png.copy(bytes);
    const large={...photo,dataBase64:bytes.toString('base64')};
    const response=await app.inject({method:'POST',url:'/api/applications/submit',headers:{cookie:ownerCookie},payload:{...f.candidate,slip:large,certificatePhoto:large}});
    assert.equal(response.statusCode,201,response.body);
  });
  test('Online Final has its package price, no Guests, and an isolated name-only photo',async()=>{
    const f=await fixture('hkiso');
    const created=await submitIndividualApplication({...f.candidate,items:[{...f.candidate.items[0],packageCode:'online',format:'online',centerId:'center-500',examEmail:'anna@example.test',guests:[]}]},owner);
    assert.equal(created.total,4500);
    const another=await fixture('hkiso');
    const next=await submitIndividualApplication({...another.candidate,items:[{...another.candidate.items[0],guests:[]}]},owner);
    const files=await getPool().query('SELECT cp.drive_file_id,cp.file_name FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id WHERE ai.application_id=ANY($1::uuid[])',[[created.id,next.id]]);
    assert.equal(new Set(files.rows.map(row=>row.drive_file_id)).size,2);
    assert.equal(new Set(files.rows.map(row=>row.file_name)).size,2);
    for (const row of files.rows) assert.match(row.file_name, /^APP-[A-F0-9]{8}_Anna_Smith\.png$/);
  });
  test('FINAL processes a request accepted before manual closure and rejects new queue entries', async () => {
    const { candidate, targetId } = await fixture('timo');
    const validate = () => transaction(client => validateRegistrationQueueEntry(client, 'individual', { id: owner }, candidate));
    await validate();
    const acceptedAt = (await getPool().query('SELECT now() AS accepted')).rows[0].accepted;
    await getPool().query('UPDATE exam_rounds SET final_manually_closed=true WHERE id=$1', [targetId]);
    await assert.rejects(validate, /Exam round is closed/);
    await assert.rejects(submitIndividualApplication(candidate, owner), /Exam round is closed/);
    const options = { acceptedAt, requestId: randomUUID() };
    const processAccepted = () => submitIndividualApplication(candidate, owner, null, options);
    const application = await processAccepted();
    assert.equal((await processAccepted()).id, application.id);
    assert.equal((await getPool().query('SELECT 1 FROM payments WHERE application_id=$1', [application.id])).rowCount, 1);
  });

  test('FINAL refuses batches, mixed items, stale confirmations and duplicate claims',async()=>{
    const first=await fixture('timo'),second=await fixture('hkiso');
    const a=first.candidate,b=second.candidate;
    const batch={source:'manual',schoolName:'School',applicants:[a]};
    await assert.rejects(createSchoolDraft(batch,owner,'test@example.test'),{statusCode:403});
    await assert.rejects(enqueueRegistration('school',{id:owner},randomUUID(),batch),{statusCode:403});
    for(const extra of [b.items[0],{...b.items[0],roundId:'bbb-heat-2569'}]){
      await assert.rejects(submitIndividualApplication({...a,items:[...a.items,extra]},owner),{statusCode:403});
    }
    await assert.rejects(createIndividualDraft({...a,sourceIdentity:undefined},owner),{statusCode:403});
    await assert.rejects(createIndividualDraft({...a,sourceIdentity:{...a.sourceIdentity,candidateName:'Wrong Student'}},owner),{statusCode:403});
    await assert.rejects(createIndividualDraft({...a,sourceResultVersionId:randomUUID()},owner),{statusCode:409});
    await assert.rejects(createIndividualDraft({...a,sourceResultVersionId:undefined},owner),{statusCode:403});
    await assert.rejects(createIndividualDraft({...a,items:b.items},owner),{statusCode:403});
    const input={...a,items:[{...a.items[0],packageCode:'onsite',guests:[]}]};
    await createIndividualDraft(input,owner);
    const ids=[randomUUID(),randomUUID()];
    const send=requestId=>submitIndividualApplication(input,owner,null,{requestId});
    const results=await Promise.allSettled(ids.map(send));
    const winner=results.findIndex(r=>r.status==='fulfilled');
    assert.notEqual(winner,-1);
    assert.equal(results[1-winner].reason.statusCode,409);
    const created=results[winner].value;
    assert.equal((await send(ids[winner])).id,created.id);
    assert.equal((await getPool().query('SELECT 1 FROM payments WHERE application_id=$1',[created.id])).rowCount,1);
    const other=await submitIndividualApplication({...b,items:[{...b.items[0],shirtSize:'5XL',guests:Array(4).fill(guest)}]},owner);
    assert.equal(created.total+other.total,30400);
    const saved=await listMyApplications(owner);
    assert.equal(saved.find(row=>row.id===created.id).competitions[0].guests.length,0);
    const booking=saved.find(row=>row.id===other.id).competitions[0];
    assert.equal(booking.guests.length,4);
    assert.equal(booking.shirtSize,'5XL');
    assert.equal((await getPool().query('SELECT 1 FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id WHERE ai.application_id=ANY($1::uuid[])',[[created.id,other.id]])).rowCount,2);
  });

  test('unified Final pricing enforces at-least-1 on save, blocks opening Guest-only, supports 0=free, and rejects unconfigured packages/Guests', async () => {
    const f = await fixture('bbb', 'FINAL');
    const getEtag = async () => (await app.inject({ method: 'GET', url: '/api/catalog' })).headers.etag;

    // 1. All 4 blank -> 400 rejected even on save_draft
    const allBlank = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${f.targetId}`,
      headers: { cookie: adminCookie, 'if-match': await getEtag() },
      payload: { action: 'save_draft', packagePrices: {}, guestPrice: null },
    });
    assert.equal(allBlank.statusCode, 400);

    // 2. More than 2 decimal places -> 400 rejected
    const badDecimal = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${f.targetId}`,
      headers: { cookie: adminCookie, 'if-match': await getEtag() },
      payload: { action: 'save_draft', packagePrices: { onsite: 100.123 }, guestPrice: null },
    });
    assert.equal(badDecimal.statusCode, 400);

    // 3. Guest-only draft -> 200 saved, but confirm_schedule & open_now rejected (400)!
    const guestDraft = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${f.targetId}`,
      headers: { cookie: adminCookie, 'if-match': await getEtag() },
      payload: { action: 'save_draft', venueName: 'Bangkok Hall', examDate: '2027-01-15', packagePrices: {}, guestPrice: 4500 },
    });
    assert.equal(guestDraft.statusCode, 200, guestDraft.body);
    assert.deepEqual(guestDraft.json().exam.packagePrices, {});
    assert.equal(guestDraft.json().exam.guestPrice, 4500);
    assert.equal(guestDraft.json().exam.lifecycle.isOpen, false);

    const openGuestOnly = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${f.targetId}`,
      headers: { cookie: adminCookie, 'if-match': await getEtag() },
      payload: { action: 'confirm_schedule', venueName: 'Bangkok Hall', examDate: '2027-01-15', packagePrices: {}, guestPrice: 4500 },
    });
    assert.equal(openGuestOnly.statusCode, 400);

    // 4. Configure ONLY Competition Only = 0 (free), blank Full Student/Online/Guest -> opens cleanly!
    const onlyCompFree = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${f.targetId}`,
      headers: { cookie: adminCookie, 'if-match': await getEtag() },
      payload: { action: 'confirm_schedule', venueName: 'Bangkok Hall', examDate: '2027-01-15', packagePrices: { onsite: 0 }, guestPrice: null },
    });
    assert.equal(onlyCompFree.statusCode, 200, onlyCompFree.body);
    assert.deepEqual(onlyCompFree.json().exam.packagePrices, { onsite: 0 });
    assert.equal(onlyCompFree.json().exam.guestPrice, null);
    assert.equal(onlyCompFree.json().exam.lifecycle.isOpen, true);

    // Submitting unconfigured online or onsite_ceremony -> 400 rejected!
    for (const unconfigured of [
      { packageCode: 'online', format: 'online', centerId: 'center-500', examEmail: 'free@example.test', guests: [] },
      { packageCode: 'onsite_ceremony', format: 'paper', guests: [] },
    ]) {
      const badRes = await app.inject({
        method: 'POST',
        url: '/api/applications/submit',
        headers: { cookie: ownerCookie },
        payload: { ...f.candidate, items: [{ ...f.candidate.items[0], ...unconfigured }] },
      });
      assert.equal(badRes.statusCode, 400, badRes.body);
    }

    // Submitting configured Competition Only (price 0) -> 201 with total 0!
    const freeSubmit = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: ownerCookie },
      payload: { ...f.candidate, items: [{ ...f.candidate.items[0], packageCode: 'onsite', format: 'paper', guests: [] }] },
    });
    assert.equal(freeSubmit.statusCode, 201, freeSubmit.body);
    assert.equal(freeSubmit.json().application.total, 0);

    // 5. Full Student WITHOUT Guest price -> rejects Guests, accepts 0 Guests; later repricing keeps existing application total intact!
    const f2 = await fixture('hkimo', 'FINAL', 'GuestRule');
    const fullNoGuest = await app.inject({
      method: 'PATCH',
      url: `/api/admin/exams/${f2.targetId}`,
      headers: { cookie: adminCookie, 'if-match': await getEtag() },
      payload: { action: 'confirm_schedule', venueName: 'Bangkok Hall', examDate: '2027-01-15', packagePrices: { onsite_ceremony: 6500 }, guestPrice: null },
    });
    assert.equal(fullNoGuest.statusCode, 200, fullNoGuest.body);
    const guestRejected = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: ownerCookie },
      payload: { ...f2.candidate, items: [{ ...f2.candidate.items[0], packageCode: 'onsite_ceremony', guests: [guest] }] },
    });
    assert.equal(guestRejected.statusCode, 400);

    const noGuestOk = await app.inject({
      method: 'POST',
      url: '/api/applications/submit',
      headers: { cookie: ownerCookie },
      payload: { ...f2.candidate, items: [{ ...f2.candidate.items[0], packageCode: 'onsite_ceremony', guests: [] }] },
    });
    assert.equal(noGuestOk.statusCode, 201, noGuestOk.body);
    assert.equal(noGuestOk.json().application.total, 6500);
  });
}
