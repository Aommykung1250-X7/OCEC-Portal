import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { fillApplicationStudent, registrationFile, selectSchool, nextApplicationStep, selectApplicationSource, selectBirthDate } from './application-steps.js';
import { clearMockHeatRegistrationDrafts, closeFixtures, createSchoolFinalFixture } from './fixtures.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');


test.beforeEach(clearMockHeatRegistrationDrafts);
test.afterAll(closeFixtures);

test('authenticated applicant opens the Heat form with both applicant source choices', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await expect(page.getByRole('heading', { name: 'สมัครสอบ OCEC' })).toBeVisible();
  await expect(page.locator('input[type="radio"][name="source"]')).toHaveCount(2);
  await selectApplicationSource(page);
  await expect(page.getByLabel('English First Name')).toBeVisible();
  await page.getByLabel('English First Name').fill('Heat');
  const catalogRefresh = page.waitForResponse(response => new URL(response.url()).pathname === '/api/catalog');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await catalogRefresh;
  await expect(page.getByLabel('English First Name')).toHaveValue('Heat');
  await page.getByLabel('English Last Name').fill('Applicant');
  await page.getByLabel('ชื่อ (ภาษาไทย)').fill('ผู้สมัคร');
  await page.getByLabel('นามสกุล (ภาษาไทย)').fill('ทดสอบ');
  await page.locator('input[name="gender"][value="Female"]').check();
  await selectBirthDate(page, '2014-05-20');
  await selectSchool(page);
  await page.getByLabel('Email / อีเมล').fill('heat-applicant@example.test');
  await page.getByLabel('Phone Number / หมายเลขโทรศัพท์').fill('0812345678');
  await page.getByLabel('Address Line 1 / ที่อยู่').fill('123 Main Road');
  await page.getByLabel('District / City / เขตหรืออำเภอ').fill('Bangkok');
  await page.getByLabel('Province / จังหวัด').fill('Bangkok');
  await page.getByLabel('Postal Code / รหัสไปรษณีย์').fill('10110');
  await nextApplicationStep(page);
  await nextApplicationStep(page);
  await expect(page.getByRole('alert')).toContainText('กรุณาเลือกรายการสอบอย่างน้อย 1 รายการ');
});

test('ineligible, not-open-yet, and closed result cards hide apply button and show clear reasons', async ({ page }) => {
  const merit = await createSchoolFinalFixture({ award: 'MERIT AWARD', eligibleForFinal: false });
  const notOpen = await createSchoolFinalFixture({ finalOpenOffsetDays: 5, finalCloseOffsetDays: 12 });
  const closed = await createSchoolFinalFixture({ finalOpenOffsetDays: -10, finalCloseOffsetDays: -2 });

  await page.goto('/results');
  const input = page.getByLabel('เลขประจำตัวสอบ');
  await page.getByLabel('รายการสอบ', { exact: true }).selectOption('bbb-heat-2569');

  // Ineligible -> no apply button
  await input.fill(merit.examNumber);
  await input.press('Enter');
  await expect(page.locator('.pc-result-individual-card')).toContainText('MERIT AWARD');
  await expect(page.getByRole('button', { name: /สมัครสอบ Final/ })).toHaveCount(0);

  // Eligible but round not open yet -> status + reason, no apply button
  await input.fill(notOpen.examNumber);
  await input.press('Enter');
  await expect(page.locator('.pc-result-next-status.is-waiting')).toContainText('ยังไม่เปิดรับสมัคร');
  await expect(page.getByRole('button', { name: /สมัครสอบ Final/ })).toHaveCount(0);

  // Eligible but round closed -> status + reason, no apply button
  await input.fill(closed.examNumber);
  await input.press('Enter');
  await expect(page.locator('.pc-result-next-status.is-closed')).toContainText('ปิดรับสมัครรอบ Final แล้ว');
  await expect(page.getByRole('button', { name: /สมัครสอบ Final/ })).toHaveCount(0);
});

test('guest Final submission is unavailable', async ({ page }) => {
  await page.goto('/results');
  await expect(page.getByRole('button', { name: 'สมัครต่อโดยไม่เข้าสู่ระบบ' })).toHaveCount(0);
  await page.goto('/apply/final');
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบเพื่อเริ่มสมัคร' })).toBeVisible();
});

import { publishedFinal, lookup, confirmFinal } from './final-entry.js';
test('central entry checks the published number and clears it on back',async({page})=>{
  const f=await publishedFinal();
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await lookup(page,f,f.examNo,'Wrong Name');
  await expect(page.locator('.final-entry')).toContainText('ตรวจสอบเลข');
  await expect(page.locator('.final-entry')).not.toContainText(f.name);
  await lookup(page,f,f.examNumber);
  await expect(page.locator('.final-entry')).toContainText('ตรวจสอบเลข');
  await expect(page.locator('.final-entry')).not.toContainText(f.name);
  await lookup(page,f);
  await expect(page.locator('.final-entry')).toContainText(f.name);
  await page.getByRole('button',{name:'ย้อนกลับ',exact:true}).click();
  await expect(page.locator('.final-entry')).not.toContainText(f.name);
  await expect(page.getByLabel('เลขประจำตัวสอบ HEAT')).toHaveValue('');
  await expect(page.getByLabel('ชื่อและนามสกุลภาษาอังกฤษ')).toHaveValue('');
});

test('editable names only and individual draft isolated per child',async({page})=>{
  const a=await publishedFinal({middleName:'May Ann'});
  const b=await publishedFinal();
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  for(const f of [a,b]) {
    await confirmFinal(page,f);
    await expect(page.getByLabel('English First Name')).toHaveValue(f===a?a.firstName+' May Ann':b.firstName);
    await expect(page.getByLabel('English Last Name')).toHaveValue('Student');
    await expect(page.locator('input[name=source]')).toHaveCount(0);
    await expect(page.getByLabel('Email / อีเมล')).toHaveValue('');
    await expect(page.getByLabel('Phone Number / หมายเลขโทรศัพท์')).toHaveValue('');
    await page.getByLabel('English First Name').fill('Updated');
    await page.getByLabel('Phone Number / หมายเลขโทรศัพท์').fill('0811112222');
    await page.goto('/apply/final');
  }
});

test('email, OAuth cancellation, forwarded links and old query parameters never skip selection',async({page})=>{
  const f=await publishedFinal();
  await page.goto('/apply/final?next=private&target=hidden&item=secret&invite=old#test');
  await expect(page).toHaveURL(/\/apply\/final$/);
  expect((await page.request.get('/api/auth/google/callback?error=access_denied')).status()).toBe(400);
  await page.getByRole('button',{name:'เข้าสู่ระบบด้วย Google',exact:true}).last().click();
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await lookup(page,f);
  await expect(page.locator('.final-entry')).toContainText(f.name);
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=coordinator');
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await lookup(page,f);
  await expect(page.locator('.final-entry')).toContainText('ตรวจสอบเลข');
  await expect(page.locator('.final-entry')).not.toContainText(f.name);
});

test('concurrent requests require a verified version and commit one payment',async({page})=>{
  const f=await publishedFinal({finalGrades:['PRIMARY 2']});
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  await confirmFinal(page,f);
  await fillApplicationStudent(page,'Updated','Student');
  await nextApplicationStep(page);
  await expect(page.locator('.competition-grade select')).toHaveValue('');
  await page.locator('.competition-grade select').selectOption('PRIMARY 2');
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    const gradeId=(await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 2'")).rows[0].id;
    const data={
      source:'final',sourceResultRightId:f.right,sourceIdentity:{examNo:f.examNo,candidateName:f.name},sourceResultVersionId:f.version,
      applicant:{firstNameEn:'Updated',lastNameEn:'Student',dateOfBirth:'2017-01-01',schoolName:'Browser School',contactEmail:'student@example.test',contactPhone:'0812345678'},
      items:[{roundId:f.roundId,gradeId,format:'paper',packageCode:'onsite_ceremony',shirtSize:'M',guests:[]}],
    };
    const files=async()=>({
      slip:await registrationFile(page.request,'slip',png),
      certificatePhoto:await registrationFile(page.request,'photo',png),
    });
    const send=uploads=>page.request.post('/api/applications/submit',{
      data:{...data,...uploads},headers:{'Idempotency-Key':randomUUID()},
    });
    await db.query('UPDATE exam_rounds SET final_manually_closed=true WHERE id=$1',[f.roundId]);
    const closed=await send(await files());
    expect(closed.status()).toBe(400);
    expect(await closed.text()).toContain('Exam round is closed');
    await db.query('UPDATE exam_rounds SET final_manually_closed=false WHERE id=$1',[f.roundId]);
    const uploads=await Promise.all([files(),files()]);
    const results=await Promise.all(uploads.map(send));
    expect(results.map(r=>r.status()).sort()).toEqual([201,409]);
    expect((await db.query('SELECT 1 FROM payments p JOIN application_items i ON p.application_id=i.application_id WHERE i.source_result_right_id=$1',[f.right])).rowCount).toBe(1);
    expect((await db.query('SELECT name FROM result_entries WHERE version_id=$1',[f.version])).rows[0].name).toBe(f.name);
    expect((await db.query('SELECT grade_id FROM application_items WHERE id=$1',[f.heatApplicationItemId])).rows[0].grade_id).toBe(f.gradeId);
  } finally { await db.end(); }
});

test('admin confirms a published result before issuing a scoped late link',async({page,browser})=>{
  const f=await publishedFinal({finalManuallyClosed:true});
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/exams&testPersona=admin');
  await page.getByRole('button',{name:'BBB · 2026'}).click();
  await page.locator('#admin-exam-'+f.roundId).getByRole('button',{name:'สร้างลิงก์สมัครชั่วคราว'}).click();
  const dialog=page.getByRole('dialog',{name:'สร้างลิงก์สมัครชั่วคราว'});
  const create=dialog.getByRole('button',{name:'ยืนยันและสร้างลิงก์เฉพาะผู้สมัคร'});
  await expect(create).toBeDisabled();
  await dialog.getByLabel(/เลขประจำตัวสอบ HEAT/).fill(f.examNo);
  await dialog.getByRole('button',{name:'ตรวจสอบผลสอบ'}).click();
  for(const value of [f.name,f.award,'PRIMARY 1','BBB','HEAT','2026']) await expect(dialog).toContainText(value);
  await create.click();
  const url=await dialog.getByLabel('ลิงก์สมัครชั่วคราวที่สร้าง').inputValue();
  const parent=await browser.newPage({viewport:{width:375,height:820}});
  await parent.goto(url);
  await parent.getByRole('button',{name:'เข้าสู่ระบบด้วย Google',exact:true}).last().click();
  await expect(parent.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await expect(parent.locator('.final-entry option')).toHaveCount(2);
  await confirmFinal(parent,f);
  await expect(parent.getByLabel('English First Name')).toHaveValue(f.firstName);
  await parent.close();
});

test('mobile round switch ignores late responses and account switch clears verification',async({page})=>{
  await page.setViewportSize({width:320,height:800});
  const a=await publishedFinal(), b=await publishedFinal({special:true});
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  let release;
  const pause=new Promise(resolve=>{release=resolve;});
  await page.route('**/final-eligibility/lookup',async route=>{
    const response=await route.fetch();
    await pause;
    await route.fulfill({response});
  },{times:1});
  await lookup(page,a);
  await page.getByLabel('เลือกรายการสอบ',{exact:true}).selectOption(b.roundId);
  release();
  await expect(page.getByLabel('เลขประจำตัวสอบ FINAL')).toHaveValue('');
  await lookup(page,b);
  await expect(page.locator('.final-entry')).toContainText(b.name);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.request.get('/api/auth/google/start?returnTo=/&testPersona=coordinator');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await expect(page.locator('.final-entry')).not.toContainText(b.name);
});

test('no open final rounds leaves HEAT available and direct links show a closed state',async({page})=>{
  await page.route('**/api/catalog',async route=>{
    const response=await route.fetch();
    const data=await response.json();
    data.exams=data.exams.filter(item=>item.roundType==='HEAT');
    await route.fulfill({response,json:data});
  });
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  await expect(page.locator('.final-entry')).toContainText('ไม่มีรายการสอบ');
  await page.locator('.final-entry').getByRole('button',{name:'กลับหน้าแรก'}).click();
  await expect(page.getByRole('button',{name:'เข้าสู่การสมัครสอบรอบ FINAL',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'เข้าสู่การสมัครสอบรอบ HEAT',exact:true})).toBeEnabled();
});

test('Participation shows the verified result with only a back button for FINAL and FINAL X',async({page})=>{
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    for (const special of [false,true]) {
      const f=await publishedFinal({special,bound:false});
      await db.query("UPDATE result_entries SET award='PARTICIPATION',eligible_for_next=false WHERE version_id=$1",[f.version]);
      await page.setViewportSize({width:special?320:1280,height:850});
      await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
      await lookup(page,f);
      const card=page.locator('.final-entry');
      await expect(card.locator('.pc-result-award-value')).toHaveText('PARTICIPATION');
      await expect(card).toContainText(f.name);
      await expect(card).toContainText(f.examNo);
      await expect(card).not.toContainText('ไม่เข้าเกณฑ์');
      await expect(card.getByRole('button')).toHaveCount(1);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
      await card.getByRole('button',{name:'ย้อนกลับ'}).click();
      await expect(card).not.toContainText(f.name);
      await expect(card.getByLabel('ชื่อและนามสกุลภาษาอังกฤษ')).toHaveValue('');
    }
  } finally { await db.end(); }
});

test('FINAL award gradients match medal ranks and keep label and award legible', async ({page}) => {
  const f=await publishedFinal();
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  const gradients=new Set();
  for (const [rank,medal,tone] of [['1ST','GOLD','gold'],['2ND','SILVER','silver'],['3RD','BRONZE','bronze']]) {
    for (const name of [rank,medal]) {
      await page.setViewportSize({width:name===rank?320:1280,height:820});
      await page.route('**/final-eligibility/lookup',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,json:{...await response.json(),award:name+' AWARD'}});
      },{times:1});
      await lookup(page,f);
      const box=page.locator('.final-entry .pc-result-award-box.is-'+tone);
      await expect(box.locator('.pc-result-award-value')).toHaveText(name+' AWARD');
      const {gradient,contrast}=await box.evaluate(el=>{
        const gradient=getComputedStyle(el).backgroundImage;
        function luminance(rgb) {
          const [r,g,b]=rgb.match(/\d+/g).map(n=>n/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
          return 0.2126*r+0.7152*g+0.0722*b;
        }
        const stops=gradient.match(/rgb\([^)]+\)/g).map(luminance);
        const contrast=[...el.querySelectorAll('.pc-result-award-round,.pc-result-award-value')].flatMap(node=>{
          const fg=luminance(getComputedStyle(node).color);
          return stops.map(bg=>(Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05));
        });
        return {gradient,contrast:Math.min(...contrast)};
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
      if (name===rank) expect(gradients.has(gradient)).toBe(false);
      else expect(gradient).toBe([...gradients].at(-1));
      gradients.add(gradient);
      await page.locator('.final-entry').getByRole('button',{name:'ย้อนกลับ'}).click();
    }
  }
});
