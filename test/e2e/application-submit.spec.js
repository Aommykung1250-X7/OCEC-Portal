import { expect, test } from '@playwright/test';
import { fillApplicationStudent, selectSchool, nextApplicationStep, selectApplicationSource, selectBirthDate } from './application-steps.js';
import { clearMockHeatRegistrationDrafts, closeFixtures, withHeatYear } from './fixtures.js';

test.beforeEach(clearMockHeatRegistrationDrafts);
test.afterAll(closeFixtures);

test('Heat form heading and selection cards display the stored Buddhist year in Gregorian format', async ({ page }) => {
  await withHeatYear('2571', async () => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
    await selectApplicationSource(page);
    await fillApplicationStudent(page, 'Year', 'Applicant');
    await nextApplicationStep(page);
    await expect(page.getByText('เปิดรับสมัคร · ปีการศึกษา 2028', { exact: true })).toBeVisible();
    await expect(page.locator('.competition-card-title > strong').filter({ hasText: 'HKISO' })).toHaveText('HKISO HEAT 2028');
    await expect(page.locator('.schedule-note')).toHaveCount(0);
    const cards = page.locator('.competition-card-title');
    expect(await cards.count()).toBeGreaterThan(0);
    for (const card of await cards.all()) {
      await expect(card).toContainText('ปิดรับสมัคร');
      await expect(card).toContainText('วันสอบ');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const schedule = cards.first().locator('.competition-schedule');
    await expect(schedule).toHaveCSS('flex-direction', 'column');
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(schedule).toHaveCSS('flex-direction', 'row');
    const rows = await schedule.locator('small').evaluateAll(items => items.map(item => item.offsetTop));
    expect(rows[0]).toBe(rows[1]);
  });
});

test('applicant can complete and submit a Heat application from the migrated form', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await expect(page.getByRole('button', { name: 'ถัดไป', exact: true })).toBeDisabled();
  await expect(page.getByLabel('English First Name')).toHaveCount(0);
  await selectApplicationSource(page);
  await page.getByLabel('English First Name').fill('Tailwind');
  await page.getByLabel('English Last Name').fill('Applicant');
  await page.getByLabel('ชื่อ (ภาษาไทย)').fill('ผู้สมัคร');
  await page.getByLabel('นามสกุล (ภาษาไทย)').fill('ทดสอบ');
  await page.getByRole('radio', { name: 'ชาย' }).check();
  const birthDate = page.getByRole('button', { name: /Date of Birth \/ วันเกิด/ });
  await expect(birthDate).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const birthdayBounds = await birthDate.boundingBox();
    expect(birthdayBounds.x + birthdayBounds.width).toBeLessThan(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await expect(birthDate).toHaveText('DD/MM/YYYY');
  await expect(page.getByRole('textbox', { name: /Date of Birth \/ วันเกิด/ })).toHaveCount(0);
  await selectSchool(page);
  await page.getByLabel('Email / อีเมล').fill('tailwind-applicant@example.test');
  const phone = page.getByLabel('Phone Number / หมายเลขโทรศัพท์');
  await phone.fill('08123456789');
  await expect(phone).toHaveValue('0812345678');
  await page.getByLabel('Address Line 1 / ที่อยู่').fill('99 ถนนสุขุมวิท');
  await page.getByLabel('Address Line 2 / ที่อยู่เพิ่มเติม').fill('อาคารทดสอบ');
  await page.getByLabel('Subdistrict / ตำบลหรือแขวง').fill('คลองเตยเหนือ');
  await page.getByLabel('District / City / เขตหรืออำเภอ').fill('วัฒนา');
  await page.getByLabel('Province / จังหวัด').fill('กรุงเทพมหานคร');
  await page.getByLabel('Postal Code / รหัสไปรษณีย์').fill('10110');

  await nextApplicationStep(page);
  await expect(page.getByRole('alert')).toContainText('กรุณาเลือกวันเกิดจากปฏิทิน');
  await expect(birthDate).toBeFocused();
  await selectBirthDate(page, '2012-01-15');
  await expect(birthDate).toHaveText('15/01/2012');

  await nextApplicationStep(page);
  await page.getByRole('button', { name: 'ย้อนกลับ', exact: true }).click();
  await expect(page.getByLabel('English First Name')).toHaveValue('Tailwind');
  await nextApplicationStep(page);
  const competition = page.getByRole('article').filter({ hasText: 'HKISO HEAT 2026' });
  await competition.getByRole('checkbox').check();
  await competition.getByLabel('ระดับชั้น HKISO').selectOption({ index: 1 });
  await competition.getByLabel('ศูนย์สอบ HKISO').selectOption({ index: 1 });
  await expect(page.locator('.form-side-note')).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'ยอดในขั้นตอนนี้' })).toContainText('เลือก 1 รายการ');
  const next = page.getByRole('button', { name: 'ถัดไป', exact: true });
  const back = page.getByRole('button', { name: 'ย้อนกลับ', exact: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const nextBounds = await next.boundingBox();
    const backBounds = await back.boundingBox();
    expect(nextBounds.y).toBeCloseTo(backBounds.y, 0);
    expect(nextBounds.x).toBeGreaterThanOrEqual(backBounds.x + backBounds.width);
    expect(nextBounds.height).toBeGreaterThanOrEqual(44);
  }
  await nextApplicationStep(page);
  await expect(page.getByRole('status', { name: 'ยอดในขั้นตอนนี้' })).toContainText('ยอดรวม');
  await nextApplicationStep(page);
  await expect(page.getByRole('heading', { name: 'สรุปใบสมัคร', exact: true })).toBeVisible();
  await expect(page.getByText(/^[A-Z]+ HEAT 2026 · PRIMARY/)).toBeVisible();
  const fees = page.locator('.payment-total-grid > div:not(.payment-total-grand)');
  await expect(fees).toHaveCount(2);
  for (const fee of await fees.all()) await expect(fee).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.payment-total-grand')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const bank = page.locator('.bank-payment-card').first();
  const catalog = await (await page.request.get('/api/catalog')).json();
  const paymentAccount = catalog.paymentAccounts.find((item) => item.active && item.showInHeatForm);
  expect(paymentAccount).toBeDefined();
  await expect(bank.locator('.bank-payment-heading strong')).toHaveText(paymentAccount.bankName);
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  } else {
    // WebKit does not expose clipboard-write through Playwright permissions.
    await page.evaluate(() => {
      let copiedText = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async (text) => { copiedText = text; },
        readText: async () => copiedText,
      } });
    });
  }
  await bank.getByRole('button', { name: 'คัดลอกเลขบัญชี' }).click();
  await expect(page.locator('.toast')).toHaveText('คัดลอกเลขบัญชีแล้ว');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(paymentAccount.accountNumber.replace(/\D/g, ''));
  const review = page.locator('.applicant-review-details');
  await expect(review.locator('dd')).toHaveText([
    'Tailwind Applicant', 'ผู้สมัคร ทดสอบ', 'ชาย', '15/01/2012', 'Bangkok Patana School',
    'tailwind-applicant@example.test', '0812345678', '99 ถนนสุขุมวิท', 'อาคารทดสอบ',
    'คลองเตยเหนือ', 'วัฒนา', 'กรุงเทพมหานคร', '10110',
  ]);

  await page.locator('input[type="file"][aria-label="แนบหลักฐานการชำระเงิน"]').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
  const photo = page.getByLabel('รูปนักเรียน', { exact: true });
  await expect(photo).not.toHaveAttribute('required');
  const optOut = page.getByRole('checkbox', { name: /ไม่ประสงค์ให้เผยแพร่เทมเพลต/ });
  await expect(optOut).not.toBeChecked();
  await optOut.check();
  await expect(page.getByText('เลือกรูปนักเรียน', { exact: true })).toBeVisible();
  const photoBuffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await photo.setInputFiles({ name: 'portrait.png', mimeType: 'image/png', buffer: photoBuffer });
  await expect(page.getByRole('img', { name: 'รูปนักเรียนที่เลือก' })).toBeVisible();
  await expect(page.getByText('เปลี่ยนรูป', { exact: true })).toBeVisible();
  await photo.setInputFiles({ name: 'portrait-new.png', mimeType: 'image/png', buffer: photoBuffer });
  await expect(page.getByText('portrait-new.png', { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const { draft } = await (await page.request.get('/api/registration-drafts/heat%3A2026')).json();
    return draft?.snapshot?.certificatePhoto?.fileName;
  }).toBe('portrait-new.png');
  await page.reload();
  await expect(review).toContainText('Tailwind Applicant');
  await expect(optOut).toBeChecked();
  await expect(page.getByText('portrait-new.png', { exact: true })).toBeVisible();
  await expect(page.getByText('แนบหลักฐานการชำระเงินแล้ว')).toHaveCount(0);
  await page.getByLabel('แนบหลักฐานการชำระเงิน', { exact: true }).setInputFiles({
    name: 'receipt.png', mimeType: 'image/png', buffer: photoBuffer,
  });
  await page.getByRole('button', { name: 'ลบรูป', exact: true }).click();
  await expect(page.getByRole('img', { name: 'รูปนักเรียนที่เลือก' })).toHaveCount(0);
  const confirmation = page.locator('.confirm-check input[type="checkbox"]').first();
  await confirmation.check();
  await page.getByRole('button', { name: 'แก้ไขข้อมูลผู้สมัคร', exact: true }).click();
  await expect(page.getByLabel('English First Name')).toHaveValue('Tailwind');
  await page.getByLabel('Phone Number / หมายเลขโทรศัพท์').fill('0891234567');
  await page.getByRole('button', { name: 'กลับไปตรวจสอบ', exact: true }).click();
  await expect(review).toContainText('0891234567');
  await expect(page.getByText('แนบหลักฐานการชำระเงินแล้ว')).toBeVisible();
  await expect(confirmation).not.toBeChecked();
  await confirmation.check();

  const staged = process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true';
  let photoGrant;
  if (staged) {
    const granted = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/uploads/staged'
      && response.request().postDataJSON()?.fileName === 'staged-portrait.png');
    await page.route('**/api/uploads/staged/mock/**', route => route.fulfill({ status: 503 }), { times: 1 });
    await photo.setInputFiles({ name: 'staged-portrait.png', mimeType: 'image/png', buffer: photoBuffer });
    await expect(page.getByRole('progressbar', { name: 'รูปนักเรียน' })).toBeVisible();
    await expect(page.getByText('staged-portrait.png', { exact: true })).toBeVisible();
    photoGrant = await (await granted).json();
    await confirmation.check();
  }
  // A round closes while this tab is open. Registration must not be queued or lose the draft.
  let sentDuringClosure = false;
  const watch = request => { if (request.url().includes('/api/applications/submit')) sentDuringClosure = true; };
  page.on('request', watch);
  await page.route('**/api/catalog', async route => {
    const response = await route.fetch();
    const current = await response.json();
    for (const exam of current.exams) exam.lifecycle = { ...exam.lifecycle, isOpen: false };
    await route.fulfill({ response, json: current });
  }, { times: 1 });
  await page.getByRole('button', { name: 'ส่งใบสมัคร' }).click();
  await expect(page.locator('.selection-error').filter({ hasText: 'ปิดรับสมัครแล้ว' })).toBeVisible();
  expect(sentDuringClosure).toBe(false);
  page.off('request', watch);
  await expect(review).toContainText('Tailwind Applicant');
  const refreshed = page.waitForResponse('**/api/catalog');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await refreshed;
  await expect(page.getByText('แนบหลักฐานการชำระเงินแล้ว')).toBeVisible();
  await confirmation.check();
  const lateUploads = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/uploads/staged') lateUploads.push(request);
  });
  const submission = page.waitForRequest((request) => new URL(request.url()).pathname === (staged ? '/api/applications/submit/queue' : '/api/applications/submit'));
  const started = Date.now();
  await page.getByRole('button', { name: 'ส่งใบสมัคร' }).click();
  const sent = await submission;
  expect(sent.postDataJSON().templatePublicationOptOut).toBe(true);
  expect(sent.postDataJSON().marketingConsent).toBe(false);
  if (staged) {
    expect(sent.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.postDataJSON().slip).toEqual({ uploadId: expect.any(String) });
    expect(sent.postDataJSON().certificatePhoto).toEqual({ uploadId: photoGrant.id });
    expect(lateUploads).toHaveLength(0);
    const reply = await sent.response();
    expect(reply.status()).toBe(202);
    const { receipt } = await reply.json();
    expect(receipt.id).toMatch(/^[0-9a-f-]{36}$/);
    console.log('Individual receipt ms', Date.now() - started);
    expect(Date.now() - started).toBeLessThan(5000);
    await expect(page.getByText(receipt.id, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'ดูรายละเอียดใบสมัคร', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'รายละเอียดใบสมัคร' })).toBeVisible();
  await expect(page.getByText('ส่งใบสมัครแล้ว')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tailwind Applicant' })).toBeVisible();
  await expect(page.getByText('คลองเตยเหนือ, วัฒนา')).toBeVisible();
  const draft = await page.request.get('/api/registration-drafts/heat%3A2026');
  expect(await draft.json()).toEqual({ draft: null });
});

test('Heat resumes the chosen school form after Google sign-in', async ({ page }) => {
  await page.goto('/apply');
  await selectApplicationSource(page, 'school');

  const login = page.getByRole('button', { name: 'เข้าสู่ระบบด้วย Google', exact: true });
  await expect(login).toBeVisible();
  const signInRequest = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/auth/google/start');
  await login.click();
  expect(new URL((await signInRequest).url()).searchParams.get('returnTo')).toBe('/apply?registration=school');

  await expect(page.getByRole('heading', { name: 'สมัครสอบแบบกลุ่ม', exact: true })).toBeVisible();
  await expect(page.getByText('นำเข้ารายชื่อจาก Excel')).toBeVisible();
  await expect(page.getByRole('radio', { name: /สมัครแบบบุคคล/ })).toHaveCount(0);
});

test('completed registration receipt uses the blue public theme at mobile width', async ({ page }) => {
  const id = '980f7863-23bd-4c53-ab61-3023f108f36e';
  await page.setViewportSize({width: 320,height:720});
  await page.route('**/api/registration-queue/' + id, route => route.fulfill({
    json: {receipt:{id,status:'completed',result:{application:{id}}}},
  }));
  await page.goto('/api/auth/google/start?testPersona=candidate&returnTo=' + encodeURIComponent('/applications/submission/' + id));
  await expect(page.locator('.pc-pearl-page .registration-receipt h1')).toHaveText('ส่งใบสมัครสำเร็จ');
  await expect(page.getByText('กรุณาตรวจสอบอีเมลยืนยันในกล่องจดหมายเข้า')).toBeVisible();
  await expect(page.getByText('หากไม่พบ โปรดตรวจสอบโฟลเดอร์จดหมายขยะ (Spam หรือ Junk Mail)')).toBeVisible();
  await expect(page.getByRole('button', {name:'ดูรายละเอียดใบสมัคร'})).toHaveCSS('background-color','rgb(21, 82, 237)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
