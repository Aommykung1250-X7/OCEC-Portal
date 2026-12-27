import { expect, test } from '@playwright/test';
import pg from 'pg';
import { fillApplicationContactDetails, selectSchool, nextApplicationStep, selectApplicationSource, selectBirthDate } from './application-steps.js';
import { clearMockHeatRegistrationDrafts, closeFixtures, createSchoolFinalFixture, finalClaimState, makeHeatSelfOwned } from './fixtures.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const uploadedImage = { fileName: 'certificate.png', mimeType: 'image/png', dataBase64: png.toString('base64') };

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

test('school applicant chooses an exam verifies phone then logs in with chosen Google account', async ({ page }) => {
  const fixture = await createSchoolFinalFixture({ includeDecoyFinalRound: true, finalGrades: ['PRIMARY 1', 'PRIMARY 2'] });

  // Legacy /final/confirm URL routes seamlessly into unified /results
  await page.goto('/final/confirm');
  await expect(page).toHaveURL(/\/results$/);

  await page.getByLabel('รายการสอบ', { exact: true }).selectOption('bbb-heat-2569');
  await page.getByLabel('เลขประจำตัวสอบ').fill(fixture.examNumber);
  await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();
  const card = page.locator('.pc-result-individual-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(fixture.examNumber);
  await expect(card).toContainText(fixture.name);

  await card.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  const panel = card.locator('.pc-card-verify-panel');
  await expect(panel).toBeVisible();
  await panel.getByRole('tab', { name: 'สมัครแบบกลุ่ม' }).click();
  await panel.getByLabel('เลข 4 ตัวท้ายของหมายเลขโทรศัพท์').fill('5678');
  await panel.getByRole('button', { name: 'ยืนยันตัวตน' }).click();
  await expect(panel.getByText('ยืนยันหมายเลขโทรศัพท์แล้ว')).toBeVisible();

  // Google Login returns to /results and automatically opens the prefilled Final form for that exact card
  await panel.getByRole('button', { name: 'เข้าสู่ระบบ Google แล้วสมัคร' }).click();
  await expect(page).toHaveURL(/\/apply\/final/);
  await expect(page.getByRole('heading', { name: 'สมัครสอบ Final' })).toBeVisible();
  await expect(page.locator('.final-source-banner')).toContainText('เลขประจำตัวสอบรอบ Heat');
  await expect(page.locator('.final-source-banner')).toContainText(fixture.examNumber);
  await expect(page.locator('.center-poster-preview')).toHaveCount(0);
  await expect(page.locator('.competition-center-field')).toHaveCount(0);
  await expect(page.locator(`input[value="${fixture.firstName}"]`)).toHaveCount(1);
  await expect(page.locator('input[value="Browser School"]')).toHaveCount(1);

  await fillApplicationContactDetails(page);
  await nextApplicationStep(page);
  const selectedFinal = page.locator('.competition-card-selected');
  await expect(selectedFinal).toHaveCount(1);
  await expect(selectedFinal.locator('.final-original-grade-box')).toContainText('ระดับชั้นเดิม');
  await expect(selectedFinal.locator('.final-original-grade-box')).toContainText('PRIMARY 1');
  await expect(selectedFinal.getByLabel('ระดับชั้นที่ใช้สมัครรอบนี้')).toHaveValue('PRIMARY 1');

  await selectedFinal.getByRole('radio', { name: /Full Student/ }).check();
  const examFee = (await selectedFinal.locator('.competition-fee').innerText()).match(/฿[\d,]+/)?.[0];
  expect(examFee).toBe('฿7,900');
  await nextApplicationStep(page);
  await expect(page.locator('.payment-total-grid > div:nth-child(2) strong')).toHaveText(examFee);

  const submission = {
    source: 'final', sourceHeatApplicationId: fixture.heatApplicationId, sourceApplicationItemId: fixture.heatApplicationItemId,
    applicant: { firstNameEn: fixture.firstName, lastNameEn: fixture.lastName, dateOfBirth: '2017-01-01', schoolName: 'Browser School', contactEmail: fixture.contactEmail, contactPhone: '0812345678' },
    items: [{ roundId: fixture.roundId, gradeId: fixture.gradeId, format: 'paper', centerId: fixture.centerId, packageCode: 'onsite_ceremony', shirtSize: 'M', guests: [] }],
    slip: { fileName: 'payment.png', mimeType: 'image/png', dataBase64: png.toString('base64') },
    certificatePhoto: uploadedImage,
  };
  const submitted = await page.request.post('/api/applications/submit', { data: submission });
  expect(submitted.status(), await submitted.text()).toBe(201);

  const claim = await finalClaimState(fixture.heatApplicationId);
  expect(claim).toHaveLength(1);
  expect(claim[0].claimed_at).not.toBeNull();
  expect(claim[0].owner_user_id).not.toBe(fixture.coordinatorId);

  const replay = await page.request.post('/api/applications/submit', { data: submission });
  expect([403, 409]).toContain(replay.status());

  // Searching the same exam number again now shows claimed status with NO apply button
  await page.goto(`/results?candidateNo=${fixture.examNumber}&examRoundId=bbb-heat-2569`);
  const claimedCard = page.locator('.pc-result-individual-card');
  await expect(claimedCard).toContainText('ใช้สิทธิ์สมัครรอบ Final แล้ว');
  await expect(claimedCard.getByRole('button', { name: 'สมัครสอบ Final' })).toHaveCount(0);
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
  await expect(page.getByRole('heading', { name: 'ยืนยันสิทธิ์สมัครรอบ Final' })).toBeVisible();
});

test('self applicant continues only with the Heat owner Google account and unauthorized account cannot open prefilled data', async ({ page }) => {
  const fixture = await createSchoolFinalFixture();
  await page.goto('/api/auth/google/start?returnTo=/results&testPersona=candidate');
  await makeHeatSelfOwned(fixture.heatApplicationId);

  // Owner logs in and searches on /results -> clicking "สมัครสอบ Final" opens prefilled form directly
  await page.goto(`/results?candidateNo=${fixture.examNumber}&examRoundId=bbb-heat-2569`);
  const ownerCard = page.locator('.pc-result-individual-card');
  const reloaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/catalog');
  await ownerCard.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  await reloaded;
  await expect(page).toHaveURL(/\/apply\/final/);
  await expect(page.getByLabel('English First Name')).toHaveValue(fixture.firstName);
  await expect(page.locator('.final-source-banner')).toContainText(fixture.examNumber);

  // Log out and sign in as a different user (coordinator) -> CANNOT open prefilled form or submit
  await page.request.post('/api/auth/logout');
  await page.goto('/api/auth/google/start?returnTo=/results&testPersona=coordinator');
  await page.goto(`/results?candidateNo=${fixture.examNumber}&examRoundId=bbb-heat-2569`);
  const strangerCard = page.locator('.pc-result-individual-card');
  await strangerCard.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  await expect(page).toHaveURL(/\/results/);
  await expect(strangerCard.locator('.pc-card-verify-panel')).toBeVisible();
  await expect(strangerCard.locator('.pc-card-verify-notice')).toContainText('ยังไม่พบสิทธิ์');
  const otherChoices = await page.request.get('/api/applications/final-eligibility');
  expect(JSON.stringify(await otherChoices.json())).not.toContain(fixture.heatApplicationId);

  // Direct API submit from unauthorized account fails with 403
  const forgedSubmit = await page.request.post('/api/applications/submit', {
    data: {
      source: 'final', sourceHeatApplicationId: fixture.heatApplicationId, sourceApplicationItemId: fixture.heatApplicationItemId,
      applicant: { firstNameEn: fixture.firstName, lastNameEn: fixture.lastName, dateOfBirth: '2017-01-01', schoolName: 'Browser School', contactEmail: fixture.contactEmail, contactPhone: '0812345678' },
      items: [{ roundId: fixture.roundId, gradeId: fixture.gradeId, format: 'paper', centerId: fixture.centerId, packageCode: 'onsite_ceremony', shirtSize: 'M', guests: [] }],
      slip: { fileName: 'payment.png', mimeType: 'image/png', dataBase64: png.toString('base64') },
      certificatePhoto: uploadedImage,
    },
  });
  expect(forgedSubmit.status()).toBe(403);
});

test('Final form allows choosing a new destination grade when original grade is unsupported and keeps Heat grade unchanged', async ({ page }) => {
  // Original Heat grade is PRIMARY 1, while destination Final round ONLY supports PRIMARY 2 & PRIMARY 3
  const fixture = await createSchoolFinalFixture({ finalGrades: ['PRIMARY 2', 'PRIMARY 3'] });
  await page.goto('/api/auth/google/start?returnTo=/results&testPersona=candidate');
  await makeHeatSelfOwned(fixture.heatApplicationId);

  await page.goto(`/results?candidateNo=${fixture.examNumber}&examRoundId=bbb-heat-2569`);
  await page.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  await expect(page).toHaveURL(/\/apply\/final/);

  await fillApplicationContactDetails(page);
  await nextApplicationStep(page);
  const selectedFinal = page.locator('.competition-card-selected');
  await expect(selectedFinal.locator('.final-original-grade-box')).toContainText('PRIMARY 1');
  await expect(selectedFinal.locator('.final-original-grade-box')).toContainText('ไม่อยู่ในตัวเลือก');

  const gradeSelect = selectedFinal.getByLabel('ระดับชั้นที่ใช้สมัครรอบนี้');
  // Because PRIMARY 1 is not supported by destination round, default must be empty so applicant chooses explicitly
  await expect(gradeSelect).toHaveValue('');
  await expect(gradeSelect).not.toContainText('PRIMARY 1');
  await expect(gradeSelect).toContainText('PRIMARY 2');
  await expect(gradeSelect).toContainText('PRIMARY 3');
  await gradeSelect.selectOption('PRIMARY 2');

  await selectedFinal.getByRole('radio', { name: /Full Student/ }).check();
  await nextApplicationStep(page);
  await page.getByLabel('ไซซ์เสื้อผู้สมัคร BBB', { exact: true }).selectOption('M');
  await page.getByLabel('รูปสำหรับเกียรติบัตร', { exact: true }).setInputFiles({ name: 'certificate.png', mimeType: 'image/png', buffer: png });
  await page.getByLabel('แนบหลักฐานการชำระเงิน', { exact: true }).setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: png });
  await page.locator('.confirm-check input').first().check();
  await page.getByRole('button', { name: 'ส่งใบสมัคร', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'รายละเอียดใบสมัคร', exact: true })).toBeVisible();
  await expect(page.locator('.detail-competition-list')).toContainText('PRIMARY 2');

  // Verify in PostgreSQL: new Final item has PRIMARY 2, while original Heat item remains PRIMARY 1
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const newAppId = new URL(page.url()).pathname.split('/').at(-1);
    const finalRow = (await db.query('SELECT g.label FROM application_items ai JOIN grade_catalog g ON g.id=ai.grade_id WHERE ai.application_id=$1', [newAppId])).rows[0];
    const heatRow = (await db.query('SELECT g.label FROM application_items ai JOIN grade_catalog g ON g.id=ai.grade_id WHERE ai.application_id=$1', [fixture.heatApplicationId])).rows[0];
    expect(finalRow.label).toBe('PRIMARY 2');
    expect(heatRow.label).toBe('PRIMARY 1');
  } finally {
    await db.end();
  }
});

test('concurrent school claims create one Final application', async ({ page }) => {
  const fixture = await createSchoolFinalFixture();
  const verified = await page.request.post('/api/public/final-eligibility/verify', { data: { candidateName: fixture.name, finalRoundId: fixture.roundId, phoneLast4: '5678', sourceApplicationItemId: fixture.heatApplicationItemId } });
  expect(verified.status(), await verified.text()).toBe(200);
  await page.goto('/api/auth/google/start?flow=final&returnTo=/final/confirm&testPersona=candidate');
  await expect(page).toHaveURL(/\/results$/);
  await expect(page.locator('.pc-results-verified-banner')).toContainText(fixture.name);
  const submission = {
    source: 'final', sourceHeatApplicationId: fixture.heatApplicationId, sourceApplicationItemId: fixture.heatApplicationItemId,
    applicant: { firstNameEn: fixture.firstName, lastNameEn: fixture.lastName, dateOfBirth: '2017-01-01', schoolName: 'Browser School', contactEmail: fixture.contactEmail, contactPhone: '0812345678' },
    items: [{ roundId: fixture.roundId, gradeId: fixture.gradeId, format: 'paper', centerId: fixture.centerId, packageCode: 'onsite_ceremony', shirtSize: 'M', guests: [] }],
    slip: { fileName: 'payment.png', mimeType: 'image/png', dataBase64: png.toString('base64') },
    certificatePhoto: uploadedImage,
  };
  const responses = await Promise.all([page.request.post('/api/applications/submit', { data: submission }), page.request.post('/api/applications/submit', { data: submission })]);
  const statuses = responses.map((response) => response.status()).sort();
  expect(statuses[0]).toBe(201);
  expect([403, 409]).toContain(statuses[1]);
  expect(await finalClaimState(fixture.heatApplicationId)).toHaveLength(1);
});

test('OAuth cancellation allows verification retry', async ({ page }) => {
  const fixture = await createSchoolFinalFixture();
  await page.goto(`/results?candidateNo=${fixture.examNumber}&examRoundId=bbb-heat-2569`);
  const card = page.locator('.pc-result-individual-card');
  await card.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  const panel = card.locator('.pc-card-verify-panel');
  await panel.getByRole('tab', { name: 'สมัครแบบกลุ่ม' }).click();
  await panel.getByLabel('เลข 4 ตัวท้ายของหมายเลขโทรศัพท์').fill('5678');
  await panel.getByRole('button', { name: 'ยืนยันตัวตน' }).click();
  await expect(panel.getByText('ยืนยันหมายเลขโทรศัพท์แล้ว')).toBeVisible();

  const cancelled = await page.request.get('/api/auth/google/callback?error=access_denied');
  expect(cancelled.status()).toBe(400);

  await page.reload();
  const retryCard = page.locator('.pc-result-individual-card');
  await retryCard.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  const retryPanel = retryCard.locator('.pc-card-verify-panel');
  await retryPanel.getByRole('tab', { name: 'สมัครแบบกลุ่ม' }).click();
  await retryPanel.getByLabel('เลข 4 ตัวท้ายของหมายเลขโทรศัพท์').fill('5678');
  await retryPanel.getByRole('button', { name: 'ยืนยันตัวตน' }).click();
  await retryPanel.getByRole('button', { name: 'เข้าสู่ระบบ Google แล้วสมัคร' }).click();
  await expect(page).toHaveURL(/\/apply\/final/);
  await expect(page.getByLabel('English First Name')).toHaveValue(fixture.firstName);
});

test('email invitation preserves its item after Google login and verifies the selected school member', async ({ page }) => {
  const fixture = await createSchoolFinalFixture();
  const path = '/apply/final?' + new URLSearchParams({ next: fixture.heatApplicationItemId, target: fixture.roundId });
  await page.goto(path);
  const login = page.getByRole('button', {name:'เข้าสู่ระบบด้วย Google'}).last();
  await expect(login).toBeVisible();
  await page.route('**/api/auth/google/start?*', async route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('returnTo')).toBe(path);
    url.searchParams.set('testPersona', 'candidate');
    await route.continue({url:url.href});
  });
  await login.click();
  await page.getByLabel('ชื่อ-นามสกุลภาษาอังกฤษ').fill(fixture.name);
  await page.getByLabel('หมายเลขโทรศัพท์ 4 หลักท้าย').fill('5678');
  await page.getByRole('button',{name:'ยืนยันและเปิดใบสมัคร'}).click();
  await expect(page.getByLabel('English First Name')).toHaveValue(fixture.firstName);
  await expect(page.locator('.final-source-banner')).toContainText(fixture.examNumber);
});

test('individual invitation requires its owner, including after a forwarded link', async ({page}) => {
  const fixture = await createSchoolFinalFixture();
  await page.goto('/api/auth/google/start?returnTo=/results&testPersona=candidate');
  await makeHeatSelfOwned(fixture.heatApplicationId);
  const path = '/apply/final?' + new URLSearchParams({ next:fixture.heatApplicationItemId, target:fixture.roundId });
  await page.goto(path);
  await expect(page.getByLabel('English First Name')).toHaveValue(fixture.firstName);
  await page.request.post('/api/auth/logout');
  await page.goto('/api/auth/google/start?returnTo=' + encodeURIComponent(path) + '&testPersona=coordinator');
  await expect(page.getByRole('status').filter({hasText:'ยังไม่สามารถสมัคร'})).toBeVisible();
  await expect(page.getByLabel('English First Name')).toHaveCount(0);
});
