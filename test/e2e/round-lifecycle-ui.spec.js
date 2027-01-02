import pg from 'pg';
import { expect, test } from '@playwright/test';
import { selectSchool, nextApplicationStep, selectBirthDate, selectCalendarDate } from './application-steps.js';
import { createReviewFixture, clearMockHeatRegistrationDrafts, closeFixtures, restoreCatalogState, snapshotCatalogState } from './fixtures.js';

let catalogSnapshot;

test.beforeEach(async () => {
  await clearMockHeatRegistrationDrafts();
  catalogSnapshot = await snapshotCatalogState();
});

test.afterEach(async () => {
  await restoreCatalogState(catalogSnapshot);
  catalogSnapshot = null;
  await clearMockHeatRegistrationDrafts();
});

test.afterAll(closeFixtures);

const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54,
  0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00,
  0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function bangkokOffsetDate(days) {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

test('yearly creation, focused Heat/Final editors, post-close temp link + Heat photo submission, and manual Heat exam numbering work end-to-end on desktop and mobile', async ({ page }) => {
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/exams')}&testPersona=admin`);
  await expect(page).toHaveURL(/\/portal-admin\/exams/);

  // 1. Single-step yearly creation for BBB 2027 -> creates Heat, Final, Final X as Drafts
  await page.getByRole('button', { name: 'สร้างรายการสอบประจำปี' }).click();
  const yearlyDialog = page.getByRole('dialog', { name: 'สร้างรายการสอบประจำปี' });
  await yearlyDialog.getByLabel('รายการสอบ').selectOption('bbb');
  const yearInput = yearlyDialog.getByLabel('ปีการศึกษา');
  const createYearly = yearlyDialog.getByRole('button', { name: 'สร้างและไปหน้าจัดการรอบ' });
  for (const invalidYear of ['', '202', '20270', '20a27', '0000']) {
    await yearInput.fill(invalidYear);
    await createYearly.click();
    await expect(yearInput).toHaveValue(invalidYear);
    await expect(yearInput).toHaveAttribute('aria-invalid', 'true');
    await expect(yearlyDialog.getByRole('alert')).toContainText('4 หลัก');
  }
  await yearInput.fill('2027');
  await expect(yearInput).not.toHaveAttribute('aria-invalid', 'true');
  const yearlyCreated = page.waitForResponse((res) => res.url().endsWith('/api/admin/exams/yearly') && res.request().method() === 'POST' && res.ok());
  await createYearly.click();
  await yearlyCreated;

  const cards = page.locator('[data-round-card]');
  await expect(cards).toHaveCount(3);
  const heatCard = page.locator('[data-round-type="HEAT"]');
  const finalCard = page.locator('[data-round-type="FINAL"]');
  const finalXCard = page.locator('[data-round-type="FINAL_X"]');
  await expect(heatCard).toContainText('ร่าง');
  await expect(finalCard).toContainText('ร่าง');
  await expect(finalXCard).toContainText('ร่าง');

  // 2. Open ONLY Heat editor -> test inline validation, save draft, then confirm schedule
  await heatCard.getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const editor = page.locator('.admin-single-round-editor');
  await expect(editor).toBeVisible();
  await expect(editor).not.toContainText('ระดับชั้นที่เปิดรับ');
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await expect(editor.getByRole('alert').first()).toBeVisible();

  await selectCalendarDate(editor, /^วันเปิดรับสมัคร/, bangkokOffsetDate(-1));
  await selectCalendarDate(editor, /^วันปิดรับสมัคร/, bangkokOffsetDate(10));
  await selectCalendarDate(editor, /^วันปิดแก้ไขข้อมูลใบสมัคร/, bangkokOffsetDate(12));
  await editor.getByRole('button', { name: /^วันปิดแก้ไขข้อมูลใบสมัคร/ }).click();
  await editor.getByRole('button', { name: 'ล้างวันที่' }).click();
  await expect(editor.getByRole('button', { name: /^วันปิดแก้ไขข้อมูลใบสมัคร/ })).toContainText('DD/MM/YYYY');
  await selectCalendarDate(editor, /^วันสอบ/, bangkokOffsetDate(20));
  await editor.getByLabel('ราคา Paper-Based (บาท)').fill('755');
  await editor.getByLabel('ราคา Online Exam (บาท)').fill('655');

  const draftSaved = page.waitForResponse((res) => res.url().includes('/api/admin/exams/') && res.request().method() === 'PATCH' && res.ok());
  await editor.getByRole('button', { name: 'บันทึกร่าง', exact: true }).click();
  await draftSaved;
  await expect(heatCard).toContainText('ร่าง');

  // Confirm schedule -> Heat becomes open
  await heatCard.getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const confirmed = page.waitForResponse((res) => res.url().includes('/api/admin/exams/') && res.request().method() === 'PATCH' && res.ok());
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await confirmed;
  await expect(heatCard).toContainText('กำลังเปิดรับ');

  // 3. Open ONLY Final editor -> verify venueName (NO center picker) & per-round shirt chart uploader
  await finalCard.getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  await expect(editor.getByLabel('ชื่อสถานที่จัดสอบ')).toBeVisible();
  await expect(editor.locator('[aria-label="รูปตารางไซซ์เสื้อประจำรอบสอบ"]')).toBeVisible();
  await editor.getByLabel('ชื่อสถานที่จัดสอบ').fill('Centara Grand Bangkok');
  await editor.getByLabel('ราคาแพ็กเกจ Competition Only (เฉพาะสอบ)', { exact: true }).fill('4500');
  await editor.locator('[aria-label="รูปตารางไซซ์เสื้อประจำรอบสอบ"]').getByLabel('อัปโหลดตารางไซซ์เสื้อ', { exact: true }).setInputFiles({ name: 'chart.png', mimeType: 'image/png', buffer: png });
  await expect(editor.locator('[aria-label="รูปตารางไซซ์เสื้อประจำรอบสอบ"]').getByRole('img', { name: 'ตารางไซซ์เสื้อ', exact: true })).toBeVisible();
  const finalDraftSaved = page.waitForResponse((res) => res.url().includes('/api/admin/exams/') && res.request().method() === 'PATCH' && res.ok());
  await editor.getByRole('button', { name: 'บันทึกร่าง', exact: true }).click();
  await finalDraftSaved;
  await expect(finalCard).toContainText('Centara Grand Bangkok');

  // Mobile 390px layout check on /portal-admin/exams
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
  expect(mobileOverflow).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });

  // 4. Close Heat manually -> post-close shows เปิดรับสมัครต่อ, สร้างลิงก์สมัครชั่วคราว, ตรวจสอบข้อมูล
  const closedHeat = page.waitForResponse((res) => res.url().includes('/api/admin/exams/') && res.request().method() === 'PATCH' && res.ok());
  await heatCard.getByRole('button', { name: 'ปิดรับตอนนี้', exact: true }).click();
  const roundId = (await (await closedHeat).json()).exam.id;
  await expect(heatCard).toContainText('ปิดรับแล้ว');
  await expect(heatCard.getByRole('button', { name: 'เปิดรับสมัครต่อ', exact: true })).toBeVisible();
  await expect(heatCard.getByRole('button', { name: 'สร้างลิงก์สมัครชั่วคราว', exact: true })).toBeVisible();
  await expect(heatCard.getByRole('button', { name: 'ตรวจสอบข้อมูล', exact: true })).toBeVisible();

  // Issue a single-use invitation without preselecting a Google account.
  await heatCard.getByRole('button', { name: 'สร้างลิงก์สมัครชั่วคราว', exact: true }).click();
  const tempDialog = page.getByRole('dialog', { name: 'สร้างลิงก์สมัครชั่วคราว' });
  await expect(tempDialog).toContainText('ลิงก์ไม่ผูกกับอีเมล');
  await expect(tempDialog.getByLabel('ชื่อผู้สมัคร')).toHaveCount(0);
  await expect(tempDialog.locator('input[type=email]')).toHaveCount(0);
  await tempDialog.getByRole('button', { name: 'สร้างลิงก์สมัครชั่วคราว' }).click();
  const inviteInput = tempDialog.getByLabel('ลิงก์สมัครชั่วคราวที่สร้าง');
  await expect(inviteInput).toBeVisible();
  const inviteUrl = await inviteInput.inputValue();
  expect(inviteUrl).toContain('?invite=');
  await tempDialog.getByRole('button', { name: 'ปิดหน้าต่าง' }).click();

  // 5. Open temp link as candidate -> NO "กรณีพิเศษ" badge -> submit Heat WITH optional photo before Submit!
  const invitePath = new URL(inviteUrl).pathname + new URL(inviteUrl).search;
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(invitePath)}&testPersona=candidate`);
  await expect(page.getByRole('heading', { name: 'สมัครสอบ OCEC' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('กรณีพิเศษ');

  await page.getByRole('link', { name: 'OCEC Portal หน้าแรก' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/apply\?invite=/);
  await expect(page.getByRole('heading', { name: 'สมัครสอบ OCEC' })).toBeVisible();
  await expect(page.getByRole('radio', { name: /สมัครแบบบุคคล/ })).toHaveCount(0);

  await page.getByLabel('English First Name').fill('Late');
  await page.getByLabel('English Last Name').fill('Candidate');
  await page.getByLabel('ชื่อ (ภาษาไทย)').fill('ผู้สมัคร');
  await page.getByLabel('นามสกุล (ภาษาไทย)').fill('ชั่วคราว');
  await page.getByRole('radio', { name: 'หญิง' }).check();
  await selectBirthDate(page, '2015-06-15');
  await selectSchool(page);
  await page.getByLabel('Email / อีเมล').fill('candidate@ocec.test');
  await page.getByLabel('Phone Number / หมายเลขโทรศัพท์').fill('0812345678');
  await page.getByLabel('Address Line 1 / ที่อยู่').fill('123 ถนนสุขุมวิท');
  await page.getByLabel('District / City / เขตหรืออำเภอ').fill('วัฒนา');
  await page.getByLabel('Province / จังหวัด').fill('กรุงเทพมหานคร');
  await page.getByLabel('Postal Code / รหัสไปรษณีย์').fill('10110');
  await nextApplicationStep(page);
  await page.locator('.competition-grade select').selectOption({ index: 1 });
  await page.locator('.competition-center-field select').selectOption({ index: 1 });
  await nextApplicationStep(page);
  const slip = page.locator('input[type="file"][aria-label="แนบหลักฐานการชำระเงิน"]');
  const skipPapers = page.getByRole('checkbox', { name: 'ไม่สนใจซื้อข้อสอบเก่า' });
  await slip.or(skipPapers).first().waitFor({ state: 'attached' });
  if (await skipPapers.isVisible()) await nextApplicationStep(page);
  await slip.setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: png });
  await page.getByLabel('รูปนักเรียน', { exact: true }).setInputFiles({ name: 'student-photo.png', mimeType: 'image/png', buffer: png });
  await page.locator('.confirm-check input[type="checkbox"]').first().check();
  await page.getByRole('button', { name: 'ส่งใบสมัคร' }).click();
  if (process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true') {
    await page.getByRole('button', { name: 'ดูรายละเอียดใบสมัคร', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'รายละเอียดใบสมัคร' })).toBeVisible();

  const duplicate = await createReviewFixture({ roundId, source: 'school' });
  const db = new pg.Client({connectionString: process.env.DATABASE_URL});
  await db.connect();
  try {
    await db.query(`UPDATE applicants SET first_name_en='LATE',last_name_en='Candidate '
      WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)`, [duplicate.id]);
  } finally {
    await db.end();
  }

  // 6. Admin opens manual Heat exam number generation dialog -> sees live per-center preview -> generates number
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/exams')}&testPersona=admin`);
  await page.getByRole('button', { name: 'BBB · 2027' }).click();
  await page.locator('[data-round-type="HEAT"]').getByRole('button', { name: 'ตรวจสอบข้อมูล', exact: true }).click();
  const numDialog = page.getByRole('dialog', { name: 'ตรวจสอบข้อมูลก่อนออกเลขประจำตัวสอบ' });
  await expect(numDialog).toContainText('จะออกเลขเพิ่ม');
  await expect(numDialog).toContainText('พบชื่อซ้ำ 2 ใบสมัคร');
  const generate = numDialog.getByRole('button', {name:'ออกเลขประจำตัวสอบ'});
  await expect(generate).toBeDisabled();
  await page.setViewportSize({width: 360, height: 740});
  expect(await numDialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const remove = numDialog.getByRole('row').filter({hasText:'Review School'}).getByRole('button');
  await remove.click();
  await numDialog.getByRole('button', {name:'ยกเลิก'}).click();
  await expect(generate).toBeDisabled();
  await remove.click();
  await expect(numDialog.getByRole('alertdialog')).toContainText('หลังออกเลขประจำตัวสอบ');
  await numDialog.getByRole('button', {name:'ยืนยันลบถาวร'}).click();
  await expect(numDialog).toContainText('ไม่พบชื่อซ้ำ');
  await expect(numDialog.locator('tbody tr')).toHaveCount(1);
  await expect(generate).toBeEnabled();
  expect((await page.request.get('/api/admin/applications/' + duplicate.id)).status()).toBe(404);
  await numDialog.getByRole('button', { name: 'ออกเลขประจำตัวสอบ' }).click();
  await expect(numDialog).toContainText('ออกเลขประจำตัวสอบสำเร็จ 1 รายการ');
});
