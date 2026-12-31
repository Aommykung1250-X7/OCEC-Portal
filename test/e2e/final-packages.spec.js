import { expect,test } from '@playwright/test';
import pg from 'pg';
import { fillApplicationStudent, nextApplicationStep, expectOversizedSlipError } from './application-steps.js';
import { closeFixtures,createSchoolFinalFixture } from './fixtures.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
test.afterAll(closeFixtures);
import { publishedFinal,confirmFinal } from './final-entry.js';
async function openForm(page,competition='bbb'){
  const fixture=await publishedFinal({competition});
  await page.goto('/');
  await page.getByRole('button',{name:'เข้าสู่การสมัครสอบรอบ FINAL',exact:true}).click();
  await page.getByRole('button',{name:'เข้าสู่ระบบด้วย Google',exact:true}).last().click();
  await expect(page).toHaveURL(/\/apply\/final$/);
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveCSS('padding-left','15px');
  await confirmFinal(page,fixture);
  return fixture;
}
test('Final packages calculate Guests, require photo/size, and submit a complete pending registration',async({page})=>{
  const fixture=await openForm(page);
  await fillApplicationStudent(page,fixture.firstName,fixture.lastName);
  await nextApplicationStep(page);
  await page.locator(".competition-grade select").selectOption("PRIMARY 1");
  const fields=page.locator('.final-package-fields');
  await expect(fields).toBeVisible();
  await expect(page.locator('.competition-format-picker')).toHaveCount(0);
  await fields.getByRole('radio',{name:/Full Student/}).check();
  for(let i=1;i<=4;i++)await fields.getByRole('button',{name:'เพิ่ม Guest',exact:true}).click();
  await expect(fields.getByRole('button',{name:'เพิ่ม Guest',exact:true})).toBeDisabled();
  await fields.getByRole('radio',{name:/Online/}).check();
  await expect(fields.locator('.final-guest-row')).toHaveCount(0);
  await expect(page.locator('.application-step-total strong')).toHaveText('฿4,500');
  await fields.getByRole('radio',{name:/Full Student/}).check();
  for(let i=1;i<=2;i++){
    await fields.getByRole('button',{name:'เพิ่ม Guest',exact:true}).click();
    await fields.getByLabel(`ชื่อภาษาอังกฤษ Guest ${i}`,{exact:true}).fill(i === 1 ? 'ParentA' : 'ParentB');
    await fields.getByLabel(`นามสกุลภาษาอังกฤษ Guest ${i}`,{exact:true}).fill('Smith');
    await fields.getByLabel(`ไซซ์เสื้อ Guest ${i}`,{exact:true}).selectOption('XL');
  }
  await expect(page.locator('.application-step-total strong')).toHaveText('฿16,900');
  await expect(page.locator('.competition-center-field')).toHaveCount(0);
  await expect(page.locator('.center-poster-preview')).toHaveCount(0);
  await nextApplicationStep(page);
  await page.getByLabel('ไซซ์เสื้อผู้สมัคร BBB',{exact:true}).selectOption('M');
  const lines=page.locator('.payment-total-grid > div:not(.payment-total-grand)');
  await expect(lines).toHaveCount(3);
  for (const line of await lines.all()) await expect(line).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(page.locator('.payment-total-grand')).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expectOversizedSlipError(page);
  await page.getByLabel('แนบหลักฐานการชำระเงิน',{exact:true}).setInputFiles({name:'slip.png',mimeType:'image/png',buffer:png});
  await page.locator('.confirm-check input').first().check();
  await page.getByRole('button',{name:'ส่งใบสมัคร',exact:true}).click();
  const photo=page.getByLabel('รูปสำหรับเกียรติบัตร',{exact:true});
  await expect(photo).toBeVisible();
  expect(await photo.evaluate(input=>input.validity.valueMissing)).toBe(true);
  await photo.setInputFiles({name:'certificate.png',mimeType:'image/png',buffer:png});
  await page.getByRole('button',{name:'ส่งใบสมัคร',exact:true}).click();
  if (process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true') {
    await expect(page.locator('p').filter({ hasText: 'เลขอ้างอิงคำขอ' }).locator('strong')).toHaveText(/^[a-f0-9-]{36}$/);
    await page.getByRole('button', { name: 'ดูรายละเอียดใบสมัคร', exact: true }).click();
  }
  await expect(page.getByRole('heading',{name:'รายละเอียดใบสมัคร',exact:true})).toBeVisible();
  await expect(page.locator('.final-booking-summary')).toContainText('ParentA Smith');
  await expect(page.locator('.final-booking-summary')).toContainText('ParentB Smith');
  await expect(page.locator('.certificate-photo-preview')).toContainText(`${fixture.firstName}_Student.png`);
  await expect(page.locator('.certificate-photo-remove')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.final-booking-summary')).toContainText('16,900');
  const applicationId=new URL(page.url()).pathname.split('/').at(-1);
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});await db.connect();
  try{await db.query('UPDATE exam_rounds SET active=false WHERE id=$1',[fixture.roundId]);}finally{await db.end();}
  await page.goto(`/api/auth/google/start?returnTo=/portal-admin/applications/${applicationId}/edit&testPersona=admin`);
  const editor=page.locator('.admin-edit-competition-options .final-package-fields');
  await expect(editor.getByLabel('ไซซ์เสื้อผู้สมัคร BBB',{exact:true})).toHaveValue('M');
  await page.getByLabel('หมายเลขโทรศัพท์').fill('0899999999');
  await page.getByRole('button',{name:'บันทึกการแก้ไข',exact:true}).click();
  const exam = page.locator('.review-exam-row');
  const guestCount = exam.locator('dt').filter({ hasText: /^ผู้ติดตาม$/ }).locator('+ dd');
  await expect(guestCount).toHaveText('2 คน');
  await expect(exam).toContainText('ParentA Smith');
  await expect(exam).toContainText('ParentB Smith');
  await expect(exam).toContainText('฿16,900');
  await page.goto(`/portal-admin/applications/${applicationId}/edit`);
  await editor.getByRole('button',{name:'ลบ Guest 1',exact:true}).click();
  await editor.getByRole('button',{name:'ลบ Guest 1',exact:true}).click();
  await page.getByRole('button',{name:'บันทึกการแก้ไข',exact:true}).click();
  await expect(guestCount).toHaveText('0 คน');
  await expect(exam.locator('dt').filter({ hasText: /^Guest / })).toHaveCount(0);
  await expect(exam).toContainText('฿7,900');
});
test('TIMO offers only its two onsite packages and the new form stays within mobile bounds',async({page},testInfo)=>{
  const fixture=await openForm(page,'timo');
  await fillApplicationStudent(page,fixture.firstName,fixture.lastName);
  await nextApplicationStep(page);
  const fields=page.locator('.final-package-fields');
  await expect(fields.getByRole('radio')).toHaveCount(2);
  await expect(fields.getByRole('radio',{name:/Online/})).toHaveCount(0);
  await fields.getByRole('radio',{name:/Competition Only.*฿4,500/}).check();
  await expect(fields.getByRole('button',{name:'เพิ่ม Guest',exact:true})).toHaveCount(0);
  await expect(page.locator('.application-step-total strong')).toHaveText('฿4,500');
  for(const width of [320,768,1024,1440]){
    await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);
    const bounds=await fields.evaluate(element=>({right:element.getBoundingClientRect().right,scroll:element.scrollWidth,client:element.clientWidth}));
    expect(bounds.right).toBeLessThanOrEqual(width);expect(bounds.scroll).toBeLessThanOrEqual(bounds.client);
    if(width===320||width===1440)await fields.screenshot({path:testInfo.outputPath(`form-${width}.png`)});
  }
});
test('admin edits round-specific package and Guest prices instead of format prices',async({page})=>{
  const fixture=await createSchoolFinalFixture();
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/exams&testPersona=admin');
  await page.getByRole('button',{name:'BBB · 2026'}).click();
  const card=page.locator(`[id="admin-exam-${fixture.roundId}"]`);
  await expect(card).toBeVisible();
  await card.getByRole('button',{name:'ตั้งค่ารอบ',exact:true}).click();
  const editor=page.locator('.admin-single-round-editor');
  const fields=editor.locator('.final-package-price-fields');
  await expect(fields).toBeVisible();
  await expect(fields.getByRole('spinbutton')).toHaveCount(4);
  await expect(editor.locator('.admin-round-price-edit')).toHaveCount(0);
  await fields.getByLabel('ราคาแพ็กเกจ Full Student (สอบและเข้าร่วมรับรางวัล)',{exact:true}).fill('8900');
  await fields.getByLabel('ราคา Guest ต่อผู้ติดตาม 1 คน',{exact:true}).fill('4700');
  const saved=page.waitForResponse(response=>response.url().endsWith(`/api/admin/exams/${fixture.roundId}`)&&response.request().method()==='PATCH'&&response.ok());
  await editor.getByRole('button',{name:'ยืนยันกำหนดการ',exact:true}).click();await saved;
  await page.reload();
  await page.getByRole('button',{name:'BBB · 2026'}).click();
  await page.locator(`[id="admin-exam-${fixture.roundId}"]`).getByRole('button',{name:'ตั้งค่ารอบ',exact:true}).click();
  await expect(page.locator('.final-package-price-fields').getByLabel('ราคาแพ็กเกจ Full Student (สอบและเข้าร่วมรับรางวัล)',{exact:true})).toHaveValue('8900');
  await expect(page.locator('.final-package-price-fields').getByLabel('ราคา Guest ต่อผู้ติดตาม 1 คน',{exact:true})).toHaveValue('4700');
});

test('unified Final 4-field pricing: validates blank/Guest-only, shows only configured packages (0=ฟรี), hides blank/Guest, and blocks unconfigured API submits', async ({ page }) => {
  const fixture = await publishedFinal();
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/exams&testPersona=admin');
  await page.getByRole('button', { name: 'BBB · 2026' }).click();
  const card = page.locator(`[id="admin-exam-${fixture.roundId}"]`);
  await card.getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const editor = page.locator('.admin-single-round-editor');
  const fields = editor.locator('.final-package-price-fields');

  const compInput = fields.getByLabel('ราคาแพ็กเกจ Competition Only (เฉพาะสอบ)', { exact: true });
  const fullInput = fields.getByLabel('ราคาแพ็กเกจ Full Student (สอบและเข้าร่วมรับรางวัล)', { exact: true });
  const onlineInput = fields.getByLabel('ราคาแพ็กเกจ Online', { exact: true });
  const guestInput = fields.getByLabel('ราคา Guest ต่อผู้ติดตาม 1 คน', { exact: true });

  // 1. All 4 blank -> blocked by inline validation
  await compInput.fill('');
  await fullInput.fill('');
  await onlineInput.fill('');
  await guestInput.fill('');
  await editor.getByRole('button', { name: 'บันทึกร่าง', exact: true }).click();
  await expect(editor.getByRole('alert').first()).toContainText('อย่างน้อย 1 ช่อง');

  // 2. Guest-only -> draft saves, card shows blocker, confirm_schedule blocked
  await guestInput.fill('4500');
  const draftSaved = page.waitForResponse((res) => res.url().endsWith(`/api/admin/exams/${fixture.roundId}`) && res.request().method() === 'PATCH' && res.ok());
  await editor.getByRole('button', { name: 'บันทึกร่าง', exact: true }).click();
  await draftSaved;
  await expect(card).toContainText('มีเฉพาะราคา Guest');

  await card.getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await expect(editor.getByRole('alert').first()).toContainText('มีเฉพาะราคา Guest');

  // 3. Configure ONLY Competition Only = 0 (free) and blank Guest -> confirm schedule opens!
  await compInput.fill('0');
  await fullInput.fill('');
  await onlineInput.fill('');
  await guestInput.fill('');
  const freeSaved = page.waitForResponse((res) => res.url().endsWith(`/api/admin/exams/${fixture.roundId}`) && res.request().method() === 'PATCH' && res.ok());
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await freeSaved;
  await expect(card).toContainText('Competition Only ฟรี');

  // Candidate opens Final form -> sees ONLY Competition Only showing "ฟรี", NO Full Student, NO Online, NO Guest
  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  await confirmFinal(page,fixture);
  await fillApplicationStudent(page,fixture.firstName,fixture.lastName);
  await nextApplicationStep(page);
  const appFields = page.locator('.final-package-fields');
  await expect(appFields.getByRole('radio')).toHaveCount(1);
  await expect(appFields.getByRole('radio', { name: /Competition Only.*ฟรี/ })).toBeVisible();
  await expect(appFields.getByRole('radio', { name: /Full Student/ })).toHaveCount(0);
  await expect(appFields.getByRole('radio', { name: /Online/ })).toHaveCount(0);
  await appFields.getByRole('radio', { name: /Competition Only/ }).check();
  await expect(appFields.locator('.final-guest-section')).toHaveCount(0);
  await expect(page.locator('.competition-fee strong')).toHaveText('ฟรี');
  const draftKey = encodeURIComponent(`final:${fixture.roundId}:right:${fixture.right}`);
  await expect.poll(async () => {
    const { draft } = await (await page.request.get(`/api/registration-drafts/${draftKey}`)).json();
    return draft?.snapshot?.finalSelections?.bbb?.packageCode;
  }).toBe('onsite');

  // Direct API submission with unconfigured online package -> 400 rejected!
  const rejectedOnline = await page.request.post('/api/applications/submit', {
    data: {
      source: 'final',
      sourceResultRightId: fixture.right,
      sourceIdentity:{examNo:fixture.examNo,candidateName:fixture.name},sourceResultVersionId: fixture.version,
      applicant: { firstNameEn: fixture.firstName, lastNameEn: fixture.lastName, dateOfBirth: '2017-01-01', schoolName: 'Browser School', contactEmail: fixture.contactEmail, contactPhone: '0812345678' },
      items: [{ roundId: fixture.roundId, gradeId: fixture.gradeId, format: 'online', centerId: 'center-500', examEmail: 'student@example.test', packageCode: 'online', shirtSize: 'M', guests: [] }],
      slip: { fileName: 'slip.png', mimeType: 'image/png', dataBase64: png.toString('base64') },
      certificatePhoto: { fileName: 'photo.png', mimeType: 'image/png', dataBase64: png.toString('base64') },
    },
  });
  expect(rejectedOnline.status()).toBe(400);

  // 4. Switch round to Full Student = 7900 + Guest = 4500 only -> candidate sees ONLY Full Student + Guest add-on
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/exams&testPersona=admin');
  await page.getByRole('button', { name: 'BBB · 2026' }).click();
  await page.locator(`[id="admin-exam-${fixture.roundId}"]`).getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  await compInput.fill('');
  await fullInput.fill('7900');
  await onlineInput.fill('');
  await guestInput.fill('4500');
  const fullSaved = page.waitForResponse((res) => res.url().endsWith(`/api/admin/exams/${fixture.roundId}`) && res.request().method() === 'PATCH' && res.ok());
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await fullSaved;

  await page.goto('/api/auth/google/start?returnTo=/apply/final&testPersona=candidate');
  await confirmFinal(page,fixture);
  await expect(appFields).toBeVisible();
  await expect(appFields.getByRole('radio')).toHaveCount(1);
  await expect(appFields.getByRole('radio', { name: /Full Student.*฿7,900/ })).toBeVisible();
  await appFields.getByRole('radio', { name: /Full Student/ }).check();
  await expect(appFields.locator('.final-guest-section')).toBeVisible();
  await appFields.getByRole('button', { name: 'เพิ่ม Guest', exact: true }).click();
  await expect(page.locator('.application-step-total strong')).toHaveText('฿12,400');
});

test('manual email URL reaches a single paid submission for a different parent',async({page})=>{
  const f=await publishedFinal({person:'coordinator',bound:false});
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=coordinator');
  await page.goto('/apply/final');
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  await confirmFinal(page,f);
  await fillApplicationStudent(page,f.firstName,f.lastName);
  await nextApplicationStep(page);
  await page.locator('.competition-grade select').selectOption('PRIMARY 1');
  await page.getByRole('radio',{name:/Full Student/}).check();
  await nextApplicationStep(page);
  await page.getByLabel('ไซซ์เสื้อผู้สมัคร BBB',{exact:true}).selectOption('M');
  for (const [label,name] of [['รูปสำหรับเกียรติบัตร','certificate.png'],['แนบหลักฐานการชำระเงิน','slip.png']]) {
    await page.getByLabel(label,{exact:true}).setInputFiles({name,mimeType:'image/png',buffer:png});
  }
  await page.locator('.confirm-check input').first().check();
  const queued=process.env.PORTAL_STAGED_UPLOADS_ENABLED==='true';
  const pending=queued && page.waitForResponse(r=>r.url().endsWith('/submit/queue'));
  await page.getByRole('button',{name:'ส่งใบสมัคร',exact:true}).click();
  if (queued) {
    const response=await pending;
    const {receipt}=await response.json();
    await expect(page.locator('p').filter({hasText:'เลขอ้างอิงคำขอ'}).locator('strong')).toHaveText(receipt.id);
    const request=response.request();
    const replay=await page.request.post(response.url(),{data:request.postDataJSON(),headers:{'idempotency-key':request.headers()['idempotency-key']}});
    expect((await replay.json()).receipt.id).toBe(receipt.id);
    await page.getByRole('button',{name:'ดูรายละเอียดใบสมัคร',exact:true}).click();
  }
  await expect(page.getByRole('heading',{name:'รายละเอียดใบสมัคร',exact:true})).toBeVisible();
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    expect((await db.query('SELECT 1 FROM payments p JOIN application_items i ON p.application_id=i.application_id WHERE i.source_result_right_id=$1',[f.right])).rowCount).toBe(1);
  } finally { await db.end(); }
});
