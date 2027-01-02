import readExcelFile from 'read-excel-file/node';
import { expect, test } from '@playwright/test';
import writeExcelFile from 'write-excel-file/node';
import { fillApplicationStudent, selectSchool, nextApplicationStep, selectApplicationSource, expectOversizedSlipError } from './application-steps.js';
import { clearMockHeatRegistrationDrafts, closeFixtures, completeMockSubmissionEmails } from './fixtures.js';

test.beforeEach(clearMockHeatRegistrationDrafts);
test.afterAll(closeFixtures);

const staged = process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true';

test('mobile Excel upload fits and school confirmation shows all recipients and one applicant at a time', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=coordinator');
  await page.getByPlaceholder('เช่น กลุ่มคณิตศาสตร์ ป. 4').fill('Weekend Club');
  const names = ['Arin', 'Bodin', 'Chana', 'Dara', 'Erin', 'Fah', 'Grace', 'Hana', 'Iris', 'Jin'];
  const emails = names.map((name) => `${name.toLowerCase()}@example.test`);
  const headers = [
    'ENGLISH FIRST NAME', 'ENGLISH LAST NAME', 'THAI FIRST NAME', 'THAI LAST NAME', 'GENDER',
    'DATE OF BIRTH (YYYY-MM-DD)', 'SCHOOL NAME', 'EMAIL', 'PHONE', 'ADDRESS LINE 1', 'DISTRICT / CITY',
    'PROVINCE', 'POSTAL CODE', 'สมัคร HKISO [hkiso]', 'ระดับชั้น HKISO [hkiso]',
    'รูปแบบสอบ HKISO [hkiso]', 'อีเมลเข้าสอบ HKISO [hkiso]',
  ];
  const rows = names.map((name, index) => [
    name, 'Example', 'ผู้สมัคร', 'ทดสอบ', 'Female', '2015-06-15', index === 1 ? 'Mixed Academy' : 'Bangkok Patana School', emails[index],
    '0812345678', '123 Main Road', 'Bangkok', 'Bangkok', '10110', 'สมัคร', 'PRIMARY 2', 'Online Exam', emails[index],
  ]);
  const workbook = await writeExcelFile([headers, ...rows].map((row) => row.map((value) => ({ value }))), { sheet: 'Registration' }).toBuffer();
  await page.locator('#school-batch-excel-upload').setInputFiles({
    name: 'school-applicants.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook,
  });
  const apply = page.getByRole('button', { name: 'ใช้ข้อมูลจาก Excel แทนรายชื่อในแบบฟอร์ม' });
  await expect(apply).toBeVisible();
  const preview = await page.locator('.school-excel-preview').boundingBox();
  const button = await apply.boundingBox();
  expect(button.x + button.width).toBeLessThan(preview.x + preview.width);
  await apply.click();
  await expect(page.locator('.school-applicant-tab')).toHaveCount(10);
  await page.locator('.school-applicant-tab').last().click();
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(page.locator('.member-summary[aria-expanded="false"]')).toHaveCount(10);
  await page.getByLabel('แนบหลักฐานการชำระเงินยอดรวมของชุดใบสมัคร').setInputFiles({
    name: 'school-slip.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await page.locator('.confirm-check input').first().check();
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === (staged ? '/api/school-batches/submit/queue' : '/api/school-batches/submit') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'ส่งใบสมัคร 10 คน', exact: true }).click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(staged ? 202 : 201);
  if (staged) await page.getByRole('button', { name: 'ดูรายละเอียดใบสมัคร', exact: true }).click();
  const recipients = page.locator('.timeline-contact');
  for (const email of emails) await expect(recipients).toContainText(email);
  await expect(recipients.getByText('รอส่ง', { exact: true })).toHaveCount(10);
  await expect(page.locator('.timeline-done').first().locator('small')).toHaveText(/\d{4}.*\d{2}:\d{2}/);
  await expect(page.locator('.timeline-done').first().locator('small')).not.toContainText(/T\d{2}:/);
  const emailList = recipients.getByRole('list', { name: 'รายชื่อผู้รับอีเมล' });
  expect(await emailList.evaluate((list) => list.scrollHeight > list.clientHeight)).toBe(true);
  const picker = page.getByRole('combobox', { name: 'เลือกผู้เข้าสอบ' });
  await expect(picker.locator('option')).toHaveCount(10);
  await picker.selectOption({ label: 'Bodin Example' });
  await expect(page.locator('.detail-summary h2')).toHaveText('Bodin Example');
  await expect(page.getByText('ชื่อกลุ่ม · Weekend Club')).toBeVisible();
  await expect(page.locator('.detail-info-grid')).toContainText('Mixed Academy');
  await expect(page.locator('.detail-info-grid')).toContainText('bodin@example.test');
  await expect(page.locator('.detail-info-grid')).not.toContainText('arin@example.test');
  const notice = await page.getByText('สถานะ: บันทึกใบสมัคร', { exact: true }).boundingBox();
  expect(notice.y).toBeLessThan((await picker.boundingBox()).y);
  const submission = await response.json();
  const batch = staged
    ? (await (await page.request.get(`/api/registration-queue/${submission.receipt.id}`)).json()).receipt.result.batch
    : submission.batch;
  expect(await completeMockSubmissionEmails(batch.applicationIds)).toBe(10);
  await expect(recipients.getByText('ส่งแล้ว', { exact: true })).toHaveCount(10, { timeout: 10000 });
  await expect(page.locator('.detail-summary h2')).toHaveText('Bodin Example');
  await page.goto('/applications');
  const card = page.locator('.school-application-card').filter({ hasText: 'Weekend Club' });
  await expect(card).toContainText('2 โรงเรียน');
  await expect(card).toContainText('ยอดทั้งกลุ่ม');
  await card.click();
  await expect(page.locator('.school-application-table tr').filter({ hasText: 'Bodin Example' })).toContainText('Mixed Academy');
});

test('copy previous school handles listed and custom names without linking students', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=candidate');
  const copy = page.getByRole('button', { name: 'ใช้โรงเรียนเดียวกับคนก่อนหน้า' });
  const add = page.getByRole('button', { name: 'เพิ่มสมาชิก' }).first();
  const school = page.getByRole('combobox', { name: /^School Name \/ โรงเรียน/ });
  const custom = page.getByPlaceholder('พิมพ์ชื่อโรงเรียนที่นี่');
  await expect(school).toBeVisible();
  await expect(copy).toHaveCount(0);
  await selectSchool(page);
  await add.click();
  await copy.click();
  await expect(school).toHaveValue('Bangkok Patana School');
  await school.fill('unknown-school-qa');
  await page.getByRole('option', { name: /^Other \// }).click();
  await custom.fill('Custom Academy');
  await add.click();
  await copy.click();
  await expect(custom).toHaveValue('Custom Academy');
  await custom.fill('Third School');
  await page.locator('.school-applicant-tab').nth(1).click();
  await expect(custom).toHaveValue('Custom Academy');
  await page.locator('.school-applicant-tab').first().click();
  await expect(school).toHaveValue('Bangkok Patana School');
});

test('group address copies only the preceding complete address and remains editable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=candidate');
  const add = page.getByRole('button', { name: 'เพิ่มสมาชิก' }).first();
  const copy = page.getByRole('button', { name: 'ใช้ที่อยู่เดียวกับคนก่อนหน้า' });
  const tabs = page.locator('.school-applicant-tab');
  const fields = page.locator('.address-subzone input');
  const address = ['12 Main Road', 'Building A', 'Silom', 'Bang Rak', 'Bangkok', '10500'];
  await expect(fields).toHaveCount(6);
  await expect(copy).toHaveCount(0);
  await add.click();
  await expect(copy).toBeDisabled();
  await tabs.first().click();
  for (const [i, value] of address.entries()) await fields.nth(i).fill(value);
  await tabs.nth(1).click();
  const email = page.getByPlaceholder('student@example.com');
  await email.fill('second@example.com');
  await copy.click();
  for (const [i, value] of address.entries()) await expect(fields.nth(i)).toHaveValue(value);
  await expect(email).toHaveValue('second@example.com');
  await fields.first().fill('34 Main Road');
  await fields.nth(1).clear();
  await add.click();
  await fields.nth(1).fill('Old value');
  await copy.click();
  await expect(fields.first()).toHaveValue('34 Main Road');
  await expect(fields.nth(1)).toHaveValue('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await tabs.first().click();
  await expect(fields.first()).toHaveValue(address[0]);
  await expect(fields.nth(1)).toHaveValue(address[1]);
});

test('adding a school applicant keeps the scroll position and deletion confirms only for filled entries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await selectApplicationSource(page, 'school');
  const addApplicant = page.getByRole('button', { name: 'เพิ่มสมาชิก' }).first();
  const tabs = page.locator('.school-applicant-tab');
  await addApplicant.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  const scrollTo = await page.evaluateHandle(() => {
    const calls = [];
    const original = window.scrollTo.bind(window);
    window.scrollTo = (...args) => { calls.push(args); original(...args); };
    return calls;
  });
  await addApplicant.click();
  await expect(tabs).toHaveCount(2);
  expect(await scrollTo.jsonValue()).toEqual([]);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(before - 1);

  const remove = page.getByRole('button', { name: 'ลบใบสมัครของผู้เข้าสอบคนที่ 2' });
  const confirm = page.getByRole('dialog', { name: 'ลบผู้เข้าสอบคนนี้?' });
  await remove.click();
  await expect(tabs).toHaveCount(1);
  await expect(confirm).toHaveCount(0);

  await addApplicant.click();
  await page.getByLabel('English First Name').fill('Mali');
  await remove.click();
  await expect(confirm).toContainText('Mali');
  await confirm.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(tabs).toHaveCount(2);
  await expect(page.getByLabel('English First Name')).toHaveValue('Mali');

  await remove.click();
  await confirm.getByRole('button', { name: 'ลบผู้เข้าสอบ' }).click();
  await expect(tabs).toHaveCount(1);
});

test('school application remains usable with long Thai validation text at mobile and desktop widths', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await selectApplicationSource(page, 'school');
  await expect(page.getByRole('heading', { name: 'สมัครสอบแบบกลุ่ม' })).toBeVisible();
  await page.getByLabel('English First Name').fill('ก'.repeat(120));
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(page.getByText('กรุณากรอกนามสกุลภาษาอังกฤษ')).toBeVisible();

  for (const [width, headingSize] of [[320, '18px'], [390, '20px'], [1280, '25px']]) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      inputFontSize: getComputedStyle(document.querySelector('.school-batch-form input[type="email"]')).fontSize,
      headingFontSize: getComputedStyle(document.querySelector('#school-zone-student')).fontSize,
      labelFontSize: getComputedStyle(document.querySelector('.student-information .application-field > label')).fontSize,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width);
    expect(metrics.inputFontSize).toBe('16px');
    expect(metrics.headingFontSize).toBe(headingSize);
    expect(metrics.labelFontSize).toBe('15px');
    await expect(page.getByText('กรุณากรอกนามสกุลภาษาอังกฤษ')).toBeVisible();
  }
});

test('school application keeps applicant changes across steps and submits the remaining applicant', async ({ page }) => {
  test.slow(); // Multiple applicant edits, removals and submission in one browser session.
  await page.route('**/api/past-papers/sellable*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      json: {
        academicYear: '2026',
        registrationRoundType: 'HEAT',
        configured: true,
        revision: 1,
        papers: [{
          id: 'school-test-paper',
          competitionId: 'bbb',
          paperRoundType: 'HEAT',
          paperYear: 2026,
          group: 'Test Papers',
          title: 'Test Past Paper',
          detail: 'Browser fixture',
          name: 'Test Past Paper — Browser fixture',
          price: 250,
          priceSatang: 25000,
        }],
      },
    });
  });
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=candidate');
  await expect(page.getByRole('heading', { name: 'สมัครสอบแบบกลุ่ม' })).toBeVisible();

  const applicantTabs = page.locator('.school-applicant-tab');
  await expect(applicantTabs).toHaveCount(1);
  await expect(page.getByRole('heading', { name: /Student Photo/ })).toBeVisible();
  const zones = page.locator('.school-batch-form > .form-zone');
  await expect(zones).toHaveCount(4);
  for (const zone of (await zones.all()).slice(1)) {
    expect(await zone.evaluate(el => parseFloat(getComputedStyle(el).marginTop))).toBeGreaterThanOrEqual(28);
  }
  await fillApplicationStudent(page, 'Ada');
  const optOut = page.getByRole('checkbox', { name: /ไม่ประสงค์ให้เผยแพร่เทมเพลต/ });
  await optOut.check();
  await page.getByRole('button', { name: 'เพิ่มสมาชิก' }).first().click();
  await expect(applicantTabs).toHaveCount(2);
  await expect(optOut).not.toBeChecked();
  await fillApplicationStudent(page, 'Grace');
  await page.getByLabel('Email / อีเมล').fill('grace@example.test');
  const phone = page.getByLabel('Phone Number / หมายเลขโทรศัพท์');
  await phone.fill('08123456789');
  await expect(phone).toHaveValue('0812345678');
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('กรุณาเลือกรายการสอบ');
  await applicantTabs.first().click();
  for (const index of [0, 1]) {
    await applicantTabs.nth(index).click();
    await page.locator('.competition-select input').first().check();
    if (index === 0) {
      await page.locator('.competition-grade select').selectOption({ index: 1 });
      await page.locator('.competition-center-field select').selectOption({ index: 1 });
    } else {
      await page.locator('.competition-card input[type=radio]').last().check();
      await page.getByText('ใช้ข้อมูลเดียวกับคนก่อนหน้า').click();
      await expect(page.locator('.competition-center-field select')).not.toHaveValue('');
      await expect(page.locator('.competition-grade select')).not.toHaveValue('');
    }
    if (index === 0) await nextApplicationStep(page);
  }
  await expect(page.locator('.past-paper-group legend')).toHaveText('BBB');
  await expect(page.locator('.past-paper-copy small')).toHaveText(['Browser fixture']);
  await page.locator('.past-paper-option input').check();
  await page.getByLabel('ไม่สนใจซื้อข้อสอบเก่า').check();
  await expect(page.locator('.past-paper-option input')).not.toBeChecked();
  await page.locator('.past-paper-option input').check();
  await expect(page.getByLabel('ไม่สนใจซื้อข้อสอบเก่า')).not.toBeChecked();
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  const rows = page.locator('[data-group-totals-summary] > div:not(.payment-total-grand)');
  await expect(rows).toHaveCount(5);
  for (const row of await rows.all()) await expect(row).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const summaries = page.locator('.school-breakdown-row .member-summary');
  await expect(page.locator('.member-summary[aria-expanded="false"]')).toHaveCount(2);
  await expect(summaries.first()).toContainText('Ada Applicant');
  await expect(summaries.last()).toContainText('฿');
  await expect(page.locator('.applicant-review-details')).toHaveCount(0);
  await summaries.last().click();
  await expect(summaries.first()).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.applicant-review-details')).toContainText('Grace Applicant');
  await summaries.last().click();
  await expect(page.locator('.member-summary[aria-expanded="false"]')).toHaveCount(2);
  await summaries.first().click();
  await summaries.last().click();
  await expect(page.locator('.school-breakdown-row details[open] > summary').first()).toHaveCSS('margin-bottom', '14px');
  await expect(page.locator('.school-breakdown-row')).toHaveCount(2);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (process.env.GROUP_SCREENSHOTS) {
      await page.locator('[data-group-totals-summary]').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.screenshot({ path: 'outputs/group-registration/summary-' + width + '.png', animations: 'disabled' });
    }
  }
  await expect(page.locator('.school-breakdown-row').first()).toContainText(/HEAT 2026 · PRIMARY/);

  for (const details of await page.locator('.school-breakdown-row details > summary').all()) await details.click();
  const profiles = page.locator('.applicant-review-details');
  await expect(profiles).toHaveCount(2);
  await expect(profiles.nth(0)).toContainText('Ada Applicant');
  await expect(profiles.nth(0)).toContainText('15/06/2015');
  await expect(profiles.nth(1)).toContainText('Grace Applicant');
  await expect(profiles.nth(1)).toContainText('grace@example.test');

  await page.getByRole('button', { name: 'แก้ไขข้อสอบเก่า', exact: true }).nth(1).click();
  await expect(applicantTabs.nth(1)).toBeVisible();
  await expect(page.locator('.past-paper-option input')).toBeChecked();
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(page.locator('[data-group-totals-summary]')).toContainText('฿250');

  await page.getByRole('button', { name: 'แก้ไขข้อมูลผู้สมัคร', exact: true }).last().click();
  await page.getByRole('button', { name: 'เพิ่มสมาชิก' }).first().click();
  await fillApplicationStudent(page, 'New');
  await page.getByRole('button', { name: 'ย้อนกลับ', exact: true }).click();
  await expect(page.getByLabel('English First Name')).toHaveValue('Grace');
  await nextApplicationStep(page);
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(applicantTabs.nth(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('alert')).toContainText('กรุณาเลือกรายการสอบ');
  await page.getByRole('button', { name: 'ลบใบสมัครของผู้เข้าสอบคนที่ 3' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ลบผู้เข้าสอบ' }).click();
  await expect(page.getByLabel('English First Name')).toHaveValue('Grace');
  await page.getByRole('button', { name: 'ลบใบสมัครของผู้เข้าสอบคนที่ 2' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ลบผู้เข้าสอบ' }).click();
  await expect(applicantTabs).toHaveCount(1);
  const receipt = {
    name: 'school-receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  };
  await expect(page.getByText(/หากไม่ได้อัปโหลดรูป ระบบจะเว้นพื้นที่รูปภาพในเทมเพลตไว้/)).toBeVisible();
  await expect(optOut).toBeChecked();
  await page.getByLabel('รูปนักเรียน', { exact: true }).setInputFiles({ ...receipt, name: 'school-portrait.png' });
  await expect(page.getByText('school-portrait.png')).toBeVisible();
  await expect.poll(async () => {
    const { draft } = await (await page.request.get('/api/registration-drafts/heat%3A2026')).json();
    return draft?.snapshot?.schoolBatch?.applicants?.[0]?.certificatePhoto?.fileName;
  }).toBe('school-portrait.png');
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  const slip = page.getByLabel('แนบหลักฐานการชำระเงินยอดรวมของชุดใบสมัคร');
  await expect(page.locator('.student-photo-form')).toHaveCount(0);
  await slip.setInputFiles(receipt);
  await expect.poll(async () => (await (await page.request.get('/api/registration-drafts/heat%3A2026')).json()).draft?.snapshot?.step).toBe(4);
  await page.reload();
  await expect(summaries).toHaveAttribute('aria-expanded', 'false');
  await summaries.click();
  await expect(page.locator('.applicant-review-details')).toContainText('Ada Applicant');
  await expect(page.getByText('school-portrait.png')).toBeVisible();
  await expect(slip).toHaveValue('');
  const granted = staged && page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/uploads/staged'
    && response.request().postDataJSON()?.fileName === receipt.name);
  if (staged) await page.route('**/api/uploads/staged/mock/**', route => route.fulfill({ status: 503 }), { times: 1 });
  await slip.setInputFiles(receipt);
  if (staged) await expect(page.getByRole('progressbar', { name: 'หลักฐานการชำระเงิน' })).toBeVisible();
  await expect(page.getByText('แนบหลักฐานการชำระเงินแล้ว', { exact: true })).toBeVisible();
  const slipGrant = granted && await (await granted).json();
  await page.locator('.confirm-check input').first().check();
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === (staged ? '/api/school-batches/submit/queue' : '/api/school-batches/submit') && response.request().method() === 'POST');
  const started = Date.now();
  await page.getByRole('button', { name: 'ส่งใบสมัคร 1 คน', exact: true }).click();
  const response = await submitted;
  expect(response.request().postDataJSON().applicants[0].templatePublicationOptOut).toBe(true);
  expect(response.status(), await response.text()).toBe(staged ? 202 : 201);
  if (staged) {
    const body = response.request().postDataJSON();
    expect(body.slip).toEqual({ uploadId: slipGrant.id });
    expect(body.applicants[0].certificatePhoto).toEqual({ uploadId: expect.any(String) });
    const { receipt } = await response.json();
    console.log('School receipt ms', Date.now() - started);
    expect(Date.now() - started).toBeLessThan(5000);
    await expect(page.getByText(receipt.id, { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'ดูรายละเอียดใบสมัคร', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'Ada Applicant' })).toBeVisible();
});

test('mobile individual school search keeps Other first and only accepts selected schools', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await selectApplicationSource(page);
  const input = page.getByRole('combobox', { name: /^School Name \/ โรงเรียน/ });
  const list = page.getByRole('listbox', { name: 'รายชื่อโรงเรียน' });
  const options = list.getByRole('option');
  const arrow = page.locator('.school-picker > svg');
  await expect(arrow).toBeVisible();
  await expect(input).toHaveCSS('background-image', 'none');
  const boxInput = await input.boundingBox();
  await input.click({ position: { x: boxInput.width - 22, y: boxInput.height / 2 } });
  await expect(options).toHaveCount(334);
  await expect(options.first()).toHaveText(/^Other/);
  await input.fill('NaNtAyA');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveText(/^Other/);
  await expect(options.last()).toHaveText('Anantaya Primary School');
  const box = await list.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue('Anantaya Primary School');
  await input.fill('nonexistent-qa-school');
  await expect(options).toHaveCount(1);
  await expect(list).toContainText('Other');
  await input.press('Escape');
  await expect(list).toBeHidden();
  await expect(input).toHaveValue('');
  await input.click();
  await options.first().click();
  await expect(page.getByPlaceholder('ระบุชื่อโรงเรียนเป็นภาษาอังกฤษ')).toBeEnabled();
});

let supportsPersistentNativeSelectPopup;

async function checkPersistentNativeSelectSupport(browser, baseURL) {
  if (supportsPersistentNativeSelectPopup !== undefined) return supportsPersistentNativeSelectPopup;
  const probeContext = await browser.newContext({ baseURL });
  try {
    const probePage = await probeContext.newPage();
    await probePage.setContent('<!doctype html><select id="probe"><option value="">A</option><option value="1">B</option></select>');
    const select = probePage.locator('#probe');
    await select.click();
    const opened = await select.evaluate((el) => el.matches(':open'));
    await probePage.waitForTimeout(80);
    const stayedOpen = await select.evaluate((el) => el.matches(':open'));
    await select.evaluate((el) => el.blur());
    await probePage.keyboard.press('Escape');
    supportsPersistentNativeSelectPopup = Boolean(opened && stayedOpen);
    return supportsPersistentNativeSelectPopup;
  } finally {
    await probeContext.close();
  }
}

for (const width of [320, 390, 1280]) {
  test(`group center picker stays in place when the first poster loads at ${width}px`, async ({ page, browser, browserName, baseURL }) => {
    const persistentPopupSupported = browserName === 'chromium'
      ? await checkPersistentNativeSelectSupport(browser, baseURL)
      : false;
    await page.setViewportSize({ width, height: 900 });
    let releasePoster;
    const posterReady = new Promise(resolve => { releasePoster = resolve; });
    await page.route(/\/(api\/center-poster|paper-based-centers-poster\.png)/, async route => {
      await posterReady;
      await route.continue();
    });
    await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=candidate');
    await fillApplicationStudent(page, 'Ada');
    await page.getByRole('button', { name: 'เพิ่มสมาชิก' }).first().click();
    await fillApplicationStudent(page, 'Grace');
    await page.locator('.competition-select input').first().check();
    const center = page.locator('.competition-center-field select').first();
    const image = page.locator('.center-poster-preview > div > img');
    await page.evaluate(() => document.fonts.ready);

    // Reserve thumbnail box before the delayed poster arrives and track DOM/focus/CLS stability.
    const initialPoster = await image.evaluate((img) => {
      const rect = img.getBoundingClientRect();
      return { complete: img.complete, naturalWidth: img.naturalWidth, width: rect.width, height: rect.height };
    });
    expect(initialPoster.complete).toBe(false);
    expect(initialPoster.naturalWidth).toBe(0);
    expect(initialPoster.width).toBeGreaterThan(0);
    expect(initialPoster.height).toBeGreaterThan(0);

    await center.evaluate((el) => {
      window.__centerSelectNode = el;
      window.__centerBlurCount = 0;
      window.__centerOpenedOnClick = false;
      window.__posterCls = 0;
      el.addEventListener('click', () => {
        if (el.matches(':open')) window.__centerOpenedOnClick = true;
      });
      el.addEventListener('blur', () => { window.__centerBlurCount += 1; });
      if (typeof PerformanceObserver !== 'undefined') {
        try {
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              if (!entry.hadRecentInput) window.__posterCls += entry.value;
            }
          });
          observer.observe({ type: 'layout-shift', buffered: false });
          window.__posterClsObserver = observer;
        } catch {
          // Ignore browsers without layout-shift observer support.
        }
      }
    });

    await center.click();
    await expect(center).toBeFocused();
    if (browserName === 'chromium') {
      expect(await page.evaluate(() => window.__centerOpenedOnClick)).toBe(true);
    }

    const measure = () => page.evaluate(() => {
      const sel = document.querySelector('.competition-center-field select');
      const img = document.querySelector('.center-poster-preview > div > img');
      const selRect = sel.getBoundingClientRect();
      const imgRect = img.getBoundingClientRect();
      return {
        docTop: selRect.top + window.scrollY,
        viewportTop: selRect.top,
        scrollY: window.scrollY,
        imgWidth: imgRect.width,
        imgHeight: imgRect.height,
        imgComplete: img.complete,
        imgNaturalWidth: img.naturalWidth,
        sameNode: sel === window.__centerSelectNode,
        blurCount: window.__centerBlurCount,
        cls: window.__posterCls,
      };
    });

    const before = await measure();
    releasePoster();
    await image.evaluate(img => img.decode());
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const after = await measure();

    expect(after.imgComplete).toBe(true);
    expect(after.imgNaturalWidth).toBeGreaterThan(0);
    expect(Math.abs(after.imgWidth - before.imgWidth)).toBeLessThan(1);
    expect(Math.abs(after.imgHeight - before.imgHeight)).toBeLessThan(1);
    expect(Math.abs(after.docTop - before.docTop)).toBeLessThan(1);
    expect(Math.abs(after.viewportTop - before.viewportTop)).toBeLessThan(1);
    expect(Math.abs(after.scrollY - before.scrollY)).toBeLessThan(1);
    expect(after.cls).toBeLessThan(0.001);
    expect(after.sameNode).toBe(true);
    expect(after.blurCount).toBe(0);
    await expect(center).toBeFocused();
    if (persistentPopupSupported) {
      expect(await center.evaluate((el) => el.matches(':open'))).toBe(true);
    }

    // Dismiss popup cleanly across both headless and headed macOS Chrome.
    await center.evaluate((el) => {
      window.__posterClsObserver?.disconnect();
      el.blur();
    });
    await page.keyboard.press('Escape');

    // Select explicitly because native typeahead differs by browser and OS.
    await center.focus();
    await expect(center).toBeFocused();
    await center.selectOption('Onsite : Bangkok');
    await expect(center).toHaveValue('Onsite : Bangkok');

    // Direct / mouse selection changes to another center and persists after re-render.
    const [value] = await center.selectOption({ index: 1 });
    expect(value).toBeTruthy();
    expect(value).not.toBe('Onsite : Bangkok');
    await expect(center).toHaveValue(value);

    // Trigger React re-render on the form and confirm selected center remains intact.
    const groupName = page.getByPlaceholder('เช่น กลุ่มคณิตศาสตร์ ป. 4');
    await groupName.fill(`Poster Stability ${width}`);
    await expect(center).toHaveValue(value);
  });
}

test('downloaded group template imports without address or center and keeps leading zero', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=coordinator');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ดาวน์โหลด Template Excel' }).click();
  const download = await downloading;
  if (process.env.GROUP_SCREENSHOTS) await download.saveAs('outputs/group-registration/template.xlsx');
  const [{ data }] = await readExcelFile(await download.path());
  const headers = data[2];
  expect(headers[9]).toBe('PHONE *');
  expect(headers.join(' ')).not.toMatch(/\[[^\]]+\]/);
  expect(headers.join(' ')).not.toMatch(/ADDRESS|EXAM EMAIL|รูปแบบสอบ|ศูนย์สอบ/);
  const row = ['Ada', 'Walker', 'เอดา', 'วอล์กเกอร์', 'Female', '2015-06-15', 'Other', 'Example School', 'ada@example.test', '0812345678'];
  const index = headers.findIndex(header => header?.startsWith('สมัคร HKISO'));
  expect(index).toBeGreaterThan(9);
  row[index] = 'สมัคร';
  row[index+1] = 'PRIMARY 2';
  const paper = headers.findIndex(header => header?.endsWith(' บาท)'));
  if (paper >= 0) row[paper] = 'ซื้อ';
  const online = headers.findIndex(header => header?.startsWith('สมัคร BBB'));
  expect(online).toBeGreaterThan(9);
  row[online] = 'สมัคร';
  row[online+1] = 'PRIMARY 2';
  for (const [i, name] of ['Ada', 'Anne-Marie', 'Mary Jane'].entries()) {
    row[0] = name;
    row[7] = 'Example School ' + i;
    row[8] = 'contact' + i + '@example.test';
    row[online+2] = 'exam' + i + '@example.test';
    if (paper >= 0) row[paper] = i === 0 ? 'ซื้อ' : 'ไม่ซื้อ';
    data[7+i] = Array.from(row, value => value || null);
  }
  const buffer = await writeExcelFile(data.map(cells => cells.map(value => value == null ? null : { value })), { sheet: 'Registration' }).toBuffer();
  await page.locator('#school-batch-excel-upload').setInputFiles({ name: 'example.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await expect(page.locator('.school-excel-preview')).toContainText('Paper-Based');
  await page.getByRole('button', { name: 'ใช้ข้อมูลจาก Excel แทนรายชื่อในแบบฟอร์ม' }).click();
  await expect(page.getByLabel('Phone Number / หมายเลขโทรศัพท์')).toHaveValue('0812345678');
  await nextApplicationStep(page);
  await expect(page.getByLabel('Address Line 1 / ที่อยู่')).toBeFocused();
  for (const [index, value] of ['12 Example', '', 'Subdistrict', 'City', 'Bangkok', '10110'].entries()) {
    await page.locator('.address-subzone input').nth(index).fill(value);
  }
  await nextApplicationStep(page);
  await expect(page.locator('.competition-center-field select')).toBeFocused();
  await expect(page.locator('.competition-center-field select')).toHaveValue('');
  const tabs = page.locator('.school-applicant-tab');
  for (let i = 0; i < 3; i++) {
    if (i) {
      await expect(tabs.nth(i)).toHaveAttribute('aria-pressed', 'true');
      await page.getByText('ใช้ที่อยู่เดียวกับคนก่อนหน้า').click();
      for (const button of await page.getByText('ใช้ข้อมูลเดียวกับคนก่อนหน้า').all()) await button.click();
    } else {
      await page.locator('.competition-center-field select').selectOption({ index: 1 });
    }
    await expect(page.locator('.competition-exam-email input')).toHaveValue('exam' + i + '@example.test');
    if (i === 1) await page.getByLabel('ไม่สนใจซื้อข้อสอบเก่า').check();
    if (i < 2) await nextApplicationStep(page);
  }
  // Autosave can persist the second member before the final member's changes.
  const center = await page.locator('.competition-center-field select').inputValue();
  expect(center).not.toBe('');
  await expect.poll(async () => {
    const { draft } = await (await page.request.get('/api/registration-drafts/heat%3A2026')).json();
    const members = draft?.snapshot?.schoolBatch?.applicants;
    return [members?.[1]?.declinedPapers, members?.[2]?.address1, members?.[2]?.centersByCompetition?.hkiso];
  }).toEqual([true, '12 Example', center]);
  await page.reload();
  await tabs.nth(1).click();
  await expect(page.getByLabel('ไม่สนใจซื้อข้อสอบเก่า')).toBeChecked();
  await tabs.first().click();
  if (paper >= 0) await expect(page.locator('.past-paper-option input:checked')).toHaveCount(1);
  await tabs.last().click();
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(page.locator('.school-breakdown-row')).toHaveCount(3);
  const total = await page.locator('.payment-total-grand strong').innerText();
  await expectOversizedSlipError(page);
  const submit = page.getByRole('button', { name: 'ส่งใบสมัคร 3 คน', exact: true });
  await submit.click();
  await expect(page.locator('.registration-slip input')).toBeFocused();
  await expect(page.locator('#error-confirm')).toBeVisible();
  await page.locator('.registration-slip input').setInputFiles({
    name: 'combined.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  });
  await page.locator('.confirm-check input').first().check();
  const submitted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/school-batches/submit' + (staged ? '/queue' : ''));
  await submit.click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(staged ? 202 : 201);
  const body = await response.json();
  if (staged) await expect(page.getByRole('heading', { name: 'ส่งใบสมัครสำเร็จ', exact: true })).toBeVisible();
  const result = staged ? (await (await page.request.get('/api/registration-queue/' + body.receipt.id)).json()).receipt.result : body;
  expect(new Set(result.batch.applicationIds).size).toBe(3);
  expect(Number(result.batch.total)).toBe(Number(total.replace(/[฿,]/g, '')));
});

for (const source of ['self', 'school']) {
  test(source + ' validates all empty fields, focuses the first and clears only corrected errors', async ({ page }) => {
    await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
    await selectApplicationSource(page, source);
    const first = page.getByLabel('English First Name');
    await expect(first).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel(/English Middle Name/)).toHaveCount(0);
    if (source === 'school') await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
    else await nextApplicationStep(page);
    const gender = page.locator('.gender-fieldset');
    await expect(gender.locator('#error-gender')).toHaveText('กรุณาเลือกเพศ');
    await expect(gender.locator('label')).toHaveCount(3);
    for (const label of await gender.locator('label').all()) await expect(label).toHaveCSS('border-top-color', 'rgb(220, 38, 38)');
    await expect(first).toBeFocused();
    if (source === 'school') {
      const cards = page.locator('.competition-card');
      await expect(cards.first()).toBeVisible();
      for (const card of await cards.all()) {
        await expect(card).toHaveCSS('border-top-color', 'rgb(220, 38, 38)');
        await expect(card.locator('.competition-select')).toHaveCSS('border-top-width', '0px');
      }
      await cards.first().locator('.competition-select input').check();
      for (const card of await cards.all()) await expect(card).not.toHaveCSS('border-top-color', 'rgb(220, 38, 38)');
    }
    const email = page.getByLabel('Email / อีเมล');
    await email.fill('aomm@gnail.fsd');
    await expect(email).toHaveAttribute('aria-invalid', 'true');
    await email.fill('aomm@gmail.com');
    await expect(email).not.toHaveAttribute('aria-invalid', 'true');
    await first.fill('John123');
    await expect(first).toHaveAccessibleDescription('กรุณากรอกชื่อเป็นภาษาอังกฤษเท่านั้น');
    await first.fill('Anne-Marie');
    await expect(first).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('English Last Name')).toHaveAccessibleDescription('กรุณากรอกนามสกุลภาษาอังกฤษ');
  });
}

test('summary resumes after reload, flags changed prices and adds an independent applicant', async ({ page }) => {
  let price = 250;
  await page.route('**/api/past-papers/sellable*', route => route.fulfill({ json: {
    academicYear: '2026', registrationRoundType: 'HEAT', configured: true, revision: price,
    papers: [{ id: 'school-test-paper', competitionId: 'bbb', title: 'Example', group: 'BBB', paperYear: 2026, paperRoundType: 'HEAT', price, priceSatang: price * 100 }],
  } }));
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=candidate');
  await fillApplicationStudent(page, 'Anne-Marie');
  await page.locator('.competition-select input').first().check();
  await page.locator('.competition-grade select').selectOption({ index: 1 });
  await page.locator('.competition-center-field select').selectOption({ index: 1 });
  await page.locator('.past-paper-option input').check();
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect.poll(async () => {
    const { draft } = await (await page.request.get('/api/registration-drafts/heat%3A2026')).json();
    return draft?.snapshot.step === 4 && draft.snapshot.paperPrices?.['school-test-paper'];
  }).toBe('250');
  price = 300;
  await page.reload();
  await expect(page.getByText(/ราคาเปลี่ยนหรือมีข้อสอบเก่าปิดขาย/)).toBeVisible();
  await expect(page.locator('[data-group-totals-summary]')).toContainText('฿300');
  await page.getByRole('button', { name: 'ย้อนกลับ', exact: true }).click();
  await page.getByRole('button', { name: 'เพิ่มสมาชิก' }).last().click();
  await expect(page.getByLabel('English First Name')).toHaveValue('');
  await page.locator('.school-applicant-tab').first().click();
  await expect(page.locator('.past-paper-option input')).toBeChecked();
  await nextApplicationStep(page);
  await expect(page.getByLabel('English First Name')).toHaveValue('');
  await page.getByRole('button', { name: 'ชำระเงินรวม', exact: true }).click();
  await expect(page.getByLabel('English First Name')).toBeFocused();
  await expect(page.locator('.school-applicant-tab').nth(1)).toHaveAttribute('aria-pressed', 'true');
});
