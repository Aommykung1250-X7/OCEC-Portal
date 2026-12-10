import { expect, test } from '@playwright/test';
import { fillApplicationStudent, nextApplicationStep, selectApplicationSource } from './application-steps.js';
import { clearMockHeatRegistrationDrafts, closeFixtures } from './fixtures.js';

test.beforeEach(clearMockHeatRegistrationDrafts);
test.afterAll(closeFixtures);

test('adding a school applicant keeps the scroll position and deletion confirms only for filled entries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await selectApplicationSource(page, 'school');
  const addApplicant = page.getByRole('button', { name: 'เพิ่มผู้เข้าสอบ' });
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
  await expect(page.getByRole('heading', { name: 'สมัครสอบแบบโรงเรียน' })).toBeVisible();
  await page.getByLabel('English First Name').fill('ก'.repeat(120));
  await nextApplicationStep(page);
  await expect(page.getByRole('alert')).toContainText('กรุณากรอกนามสกุลภาษาอังกฤษ');

  for (const width of [320, 390, 1280]) {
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
    expect(metrics.headingFontSize).toBe(width >= 640 ? '28px' : '24px');
    expect(metrics.labelFontSize).toBe('14px');
    await expect(page.getByRole('alert')).toContainText('กรุณากรอกนามสกุลภาษาอังกฤษ');
  }
});

test('school application keeps applicant changes across steps and submits the remaining applicant', async ({ page }) => {
  await page.route('**/api/catalog', async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    await route.fulfill({ response, json: { ...catalog, pastPapers: [{ id: 'school-test-paper', group: 'Test Papers', title: 'Test Past Paper', detail: 'Browser fixture', price: 250, active: true }] } });
  });
  await page.goto('/api/auth/google/start?returnTo=%2Fapply%3Fregistration%3Dschool&testPersona=candidate');
  await expect(page.getByRole('heading', { name: 'สมัครสอบแบบโรงเรียน' })).toBeVisible();

  const applicantTabs = page.locator('.school-applicant-tab');
  await expect(applicantTabs).toHaveCount(1);
  await fillApplicationStudent(page, 'Ada');
  await page.getByRole('button', { name: 'เพิ่มผู้เข้าสอบ' }).click();
  await expect(applicantTabs).toHaveCount(2);
  await fillApplicationStudent(page, 'Grace');
  await page.getByLabel('Email / อีเมล').fill('grace@example.test');
  const phone = page.getByLabel('Phone Number / หมายเลขโทรศัพท์');
  await phone.fill('08123456789');
  await expect(phone).toHaveValue('0812345678');
  await nextApplicationStep(page);
  await nextApplicationStep(page);
  await expect(page.getByRole('alert')).toContainText('Ada Applicant: กรุณาเลือกรายการสอบ');
  const applicantPicker = page.getByLabel('เลือกผู้เข้าสอบ');
  await expect(applicantPicker.locator('option:checked')).toHaveText('1. Ada Applicant');
  await expect(page.locator('.competition-card-title > strong').filter({ hasText: 'HKISO' })).toHaveText('HKISO HEAT ROUND 2026');
  for (const index of [0, 1]) {
    await applicantPicker.selectOption({ index });
    await page.locator('.competition-select input').first().check();
    await page.locator('.competition-grade select').selectOption({ index: 1 });
    await page.locator('.competition-center-field select').selectOption({ index: 1 });
  }
  await nextApplicationStep(page);
  await applicantPicker.selectOption({ index: 1 });
  await page.locator('.past-paper-option input').check();
  await nextApplicationStep(page);
  await expect(page.locator('.school-breakdown-row')).toHaveCount(2);
  await expect(page.locator('.school-breakdown-row').first()).toContainText(/HEAT ROUND 2026 · PRIMARY/);
  await expect(page.getByRole('button', { name: 'คัดลอกเลขบัญชี' }).first()).toBeVisible();
  const profiles = page.locator('.applicant-review-details');
  await expect(profiles).toHaveCount(2);
  await expect(profiles.nth(0)).toContainText('Ada Applicant');
  await expect(profiles.nth(0)).toContainText('15/06/2015');
  await expect(profiles.nth(1)).toContainText('Grace Applicant');
  await expect(profiles.nth(1)).toContainText('grace@example.test');

  await page.getByRole('button', { name: 'แก้ไขข้อสอบเก่า', exact: true }).click();
  await expect(page.getByText('ผู้เข้าสอบ 2 จาก 2 คน')).toBeVisible();
  await expect(page.locator('.past-paper-option input')).toBeChecked();
  await page.getByRole('button', { name: 'กลับไปตรวจสอบ', exact: true }).click();
  await expect(page.locator('.payment-total-grid > div:nth-child(1) strong')).toHaveText('฿250');

  const returnToReview = page.getByRole('button', { name: 'กลับไปตรวจสอบ', exact: true });
  await page.getByRole('button', { name: 'แก้ไขข้อมูลผู้สมัคร', exact: true }).click();
  await page.getByRole('button', { name: 'เพิ่มผู้เข้าสอบ' }).click();
  await fillApplicationStudent(page, 'New');
  await returnToReview.click();
  await expect(page.getByRole('alert')).toContainText('New Applicant: กรุณาเลือกรายการสอบ');
  await page.getByRole('button', { name: 'ย้อนกลับ', exact: true }).click();
  await page.getByRole('button', { name: 'ลบใบสมัครของผู้เข้าสอบคนที่ 3' }).click();
  await page.getByRole('dialog', { name: 'ลบผู้เข้าสอบคนนี้?' }).getByRole('button', { name: 'ลบผู้เข้าสอบ' }).click();
  await returnToReview.click();
  await expect(page.locator('.school-breakdown-row')).toHaveCount(2);

  await page.getByRole('button', { name: 'ย้อนกลับ' }).click();
  await page.getByRole('button', { name: 'ย้อนกลับ' }).click();
  await page.getByRole('button', { name: 'ย้อนกลับ' }).click();
  await applicantTabs.nth(0).click();
  await expect(page.getByLabel('English First Name')).toHaveValue('Ada');
  await applicantTabs.nth(1).click();
  await expect(page.getByLabel('English First Name')).toHaveValue('Grace');
  await page.getByRole('button', { name: 'ลบใบสมัครของผู้เข้าสอบคนที่ 2' }).click();
  await page.getByRole('dialog', { name: 'ลบผู้เข้าสอบคนนี้?' }).getByRole('button', { name: 'ลบผู้เข้าสอบ' }).click();

  await expect(applicantTabs).toHaveCount(1);
  await expect(page.getByLabel('English First Name')).toHaveValue('Ada');
  await expect(page.getByRole('status', { name: 'ยอดในขั้นตอนนี้' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /ลบใบสมัครของผู้เข้าสอบ/ })).toHaveCount(0);

  await nextApplicationStep(page);
  await nextApplicationStep(page);
  await nextApplicationStep(page);
  const slip = page.getByLabel('แนบหลักฐานการชำระเงินยอดรวมของชุดใบสมัคร');
  const receipt = {
    name: 'school-receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  };
  await slip.setInputFiles(receipt);
  await page.getByLabel('รูปสำหรับเกียรติบัตร').setInputFiles({ ...receipt, name: 'school-portrait.png' });
  await expect(page.getByText('school-portrait.png')).toBeVisible();
  await expect.poll(async () => {
    const { draft } = await (await page.request.get('/api/registration-drafts/heat%3A2569')).json();
    return draft?.snapshot?.schoolBatch?.applicants?.[0]?.certificatePhoto?.fileName;
  }).toBe('school-portrait.png');
  await page.reload();
  await expect(page.locator('.applicant-review-details')).toContainText('Ada Applicant');
  await expect(page.getByText('school-portrait.png')).toBeVisible();
  await expect(slip).toHaveValue('');
  await slip.setInputFiles(receipt);
  await page.locator('.confirm-check input').first().check();
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/school-batches/submit' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'ส่งใบสมัคร 1 คน', exact: true }).click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Ada Applicant' })).toBeVisible();
});
