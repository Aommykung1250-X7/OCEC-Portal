import { expect, test } from '@playwright/test';
import { getBangkokTodayISO } from '../../shared/roundLifecycle.js';
import { clearMockHeatRegistrationDrafts, closeFixtures } from './fixtures.js';
import { fillApplicationStudent, nextApplicationStep, selectApplicationSource } from './application-steps.js';

test.afterAll(closeFixtures);

test.afterEach(async ({ request }) => {
  await request.get('/api/auth/google/start?returnTo=/&testPersona=admin');
  const response = await request.get('/api/catalog');
  const catalog = await response.json();
  const heat = catalog.exams.find((exam) => exam.id === 'timo-heat-2027');
  if (!heat?.isOpen) return;
  const closed = await request.patch(`/api/admin/exams/${heat.id}`, {
    data: { action: 'close_now', expectedRevision: catalog.revision },
  });
  await expect(closed).toBeOK();
});

async function adminSignIn(page, path) {
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(path)}&testPersona=admin`);
  await expect(page).toHaveURL(new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}

test('TIMO exam settings show only TIMO past papers, select all initially, persist unchecked items across reload, and filter application form', async ({ page }) => {
  // 1. Add TIMO past papers in /portal-admin/form-options
  await adminSignIn(page, '/portal-admin/form-options');
  const papersAccordion = page.locator('.admin-form-option-accordion').filter({ has: page.locator('summary', { hasText: 'ข้อสอบเก่าและราคา' }) });
  await papersAccordion.locator('summary').click();

  // Leave default dropdown when typing TIMO Past Papers - 2026 to verify whole-word matching fallback
  await papersAccordion.getByRole('textbox', { name: 'ชื่อรายการข้อสอบเก่าใหม่' }).fill('TIMO Past Papers - 2026');
  await papersAccordion.locator('.admin-add-paper input[type="number"]').fill('320');
  let savedCatalog = page.waitForResponse((res) => res.url().endsWith('/api/admin/catalog/options') && res.request().method() === 'PUT' && res.ok());
  await papersAccordion.getByRole('button', { name: 'เพิ่มข้อสอบเก่า' }).click();
  await savedCatalog;

  await papersAccordion.getByLabel('กลุ่มข้อสอบเก่า').selectOption('TIMO Past Papers');
  await papersAccordion.getByRole('textbox', { name: 'ชื่อรายการข้อสอบเก่าใหม่' }).fill('TIMO Past Papers - 2025');
  await papersAccordion.locator('.admin-add-paper input[type="number"]').fill('280');
  savedCatalog = page.waitForResponse((res) => res.url().endsWith('/api/admin/catalog/options') && res.request().method() === 'PUT' && res.ok());
  await papersAccordion.getByRole('button', { name: 'เพิ่มข้อสอบเก่า' }).click();
  await savedCatalog;

  // 2. Open /portal-admin/exams, create TIMO · 2027, open Heat Round settings, and verify only TIMO past papers show with both checked initially
  await adminSignIn(page, '/portal-admin/exams');
  await page.getByRole('button', { name: 'สร้างรายการสอบประจำปี' }).click();
  const yearlyDialog = page.getByRole('dialog', { name: 'สร้างรายการสอบประจำปี' });
  await yearlyDialog.getByLabel('รายการสอบ').selectOption('timo');
  await yearlyDialog.getByLabel('ปีการศึกษา').fill('2027');
  const createdYearly = page.waitForResponse((res) => res.url().endsWith('/api/admin/exams/yearly') && res.request().method() === 'POST' && res.ok());
  await yearlyDialog.getByRole('button', { name: 'สร้างและไปหน้าจัดการรอบ' }).click();
  await createdYearly;

  await expect(page.getByRole('button', { name: /^TIMO(?:-QA)? · 2027$/ })).toBeVisible();
  await page.locator('[id="admin-exam-timo-heat-2027"]').getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const editor = page.locator('.admin-single-round-editor');
  await expect(editor).toBeVisible();
  const pastPaperSection = editor.locator('[data-past-papers-section="timo"]');
  await expect(pastPaperSection).toBeVisible();
  await expect(pastPaperSection).toContainText('TIMO Past Papers - 2025');
  await expect(pastPaperSection).toContainText('฿280');
  await expect(pastPaperSection).toContainText('TIMO Past Papers - 2026');
  await expect(pastPaperSection).toContainText('฿320');
  await expect(pastPaperSection).not.toContainText('Qualifier Round');
  await expect(pastPaperSection).not.toContainText('HKISO');
  await expect(pastPaperSection).not.toContainText('HKICO');
  await expect(pastPaperSection).toContainText('เลือกแล้ว 2 จาก 2 รายการ');

  const box2025 = pastPaperSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2025' }).locator('input[type="checkbox"]');
  const box2026 = pastPaperSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]');
  await expect(box2025).toBeChecked();
  await expect(box2026).toBeChecked();

  // 3. Uncheck 2025 in Heat Round, test เลือกทั้งหมด button, then uncheck 2025 again and save per-round
  await box2025.uncheck();
  await expect(pastPaperSection).toContainText('เลือกแล้ว 1 จาก 2 รายการ');
  await pastPaperSection.getByRole('button', { name: 'เลือกทั้งหมด' }).click();
  await expect(pastPaperSection).toContainText('เลือกแล้ว 2 จาก 2 รายการ');
  await expect(box2025).toBeChecked();

  await box2025.uncheck();
  await expect(pastPaperSection).toContainText('เลือกแล้ว 1 จาก 2 รายการ');
  const savedHeatPapers = page.waitForResponse((res) => res.url().endsWith('/api/admin/exams/timo-heat-2027') && res.request().method() === 'PATCH' && res.ok());
  await pastPaperSection.getByRole('button', { name: 'บันทึกข้อสอบเก่า' }).click();
  await savedHeatPapers;

  // 3b. Switch to Final Round settings -> verify it stays independent (all checked), uncheck 2026, and save
  await editor.getByRole('button', { name: 'ปิดหน้าต่าง' }).click();
  await page.locator('[id="admin-exam-timo-final-2027"]').getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const finalPastPaperSection = page.locator('.admin-single-round-editor [data-past-papers-section="timo"]');
  await expect(finalPastPaperSection).toContainText('Final Round');
  await expect(finalPastPaperSection).toContainText('เลือกแล้ว 2 จาก 2 รายการ');
  const finalBox2026 = finalPastPaperSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]');
  await finalBox2026.uncheck();
  await expect(finalPastPaperSection).toContainText('เลือกแล้ว 1 จาก 2 รายการ');
  const savedFinalPapers = page.waitForResponse((res) => res.url().endsWith('/api/admin/exams/timo-final-2027') && res.request().method() === 'PATCH' && res.ok());
  await finalPastPaperSection.getByRole('button', { name: 'บันทึกข้อสอบเก่า' }).click();
  await savedFinalPapers;

  // 4. Reload /portal-admin/exams -> select TIMO · 2027 -> Heat & Final keep their separate selections
  await page.reload();
  await page.getByRole('button', { name: /^TIMO(?:-QA)? · 2027$/ }).click();
  await page.locator('[id="admin-exam-timo-heat-2027"]').getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const reloadedHeatSection = page.locator('.admin-single-round-editor [data-past-papers-section="timo"]');
  await expect(reloadedHeatSection).toContainText('เลือกแล้ว 1 จาก 2 รายการ');
  await expect(reloadedHeatSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2025' }).locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(reloadedHeatSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]')).toBeChecked();

  await page.locator('.admin-single-round-editor').getByRole('button', { name: 'ปิดหน้าต่าง' }).click();
  await page.locator('[id="admin-exam-timo-final-2027"]').getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const reloadedFinalSection = page.locator('.admin-single-round-editor [data-past-papers-section="timo"]');
  await expect(reloadedFinalSection).toContainText('เลือกแล้ว 1 จาก 2 รายการ');
  await expect(reloadedFinalSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2025' }).locator('input[type="checkbox"]')).toBeChecked();
  await expect(reloadedFinalSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]')).not.toBeChecked();

  // 5. Add a newly created TIMO Past Papers - 2027 in Form Options -> shows up unchecked in Heat Round settings for review
  await adminSignIn(page, '/portal-admin/form-options');
  const papersAccordion2 = page.locator('.admin-form-option-accordion').filter({ has: page.locator('summary', { hasText: 'ข้อสอบเก่าและราคา' }) });
  await papersAccordion2.locator('summary').click();
  await papersAccordion2.getByLabel('กลุ่มข้อสอบเก่า').selectOption('TIMO Past Papers');
  await papersAccordion2.getByRole('textbox', { name: 'ชื่อรายการข้อสอบเก่าใหม่' }).fill('TIMO Past Papers - 2027');
  savedCatalog = page.waitForResponse((res) => res.url().endsWith('/api/admin/catalog/options') && res.request().method() === 'PUT' && res.ok());
  await papersAccordion2.getByRole('button', { name: 'เพิ่มข้อสอบเก่า' }).click();
  await savedCatalog;

  await adminSignIn(page, '/portal-admin/exams');
  await page.getByRole('button', { name: /^TIMO(?:-QA)? · 2027$/ }).click();
  await page.locator('[id="admin-exam-timo-heat-2027"]').getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const reviewedSection = page.locator('.admin-single-round-editor [data-past-papers-section="timo"]');
  await expect(reviewedSection).toContainText('TIMO Past Papers - 2027');
  await expect(reviewedSection).toContainText('รายการใหม่');
  await expect(reviewedSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2025' }).locator('input[type="checkbox"]')).not.toBeChecked();
  await expect(reviewedSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]')).toBeChecked();
  await expect(reviewedSection.locator('label').filter({ hasText: 'TIMO Past Papers - 2027' }).locator('input[type="checkbox"]')).not.toBeChecked();

  // 6. Open TIMO Heat. Its Gregorian year is newer than the seeded Buddhist-year Heat rounds.
  const roundEditor = page.locator('.admin-single-round-editor');
  const today = new Date();
  await roundEditor.getByLabel('วันเปิดรับสมัคร').fill(getBangkokTodayISO(today));
  await roundEditor.getByLabel('วันปิดรับสมัคร').fill(getBangkokTodayISO(new Date(today.getTime() + 7 * 86400000)));
  await roundEditor.getByLabel('วันสอบ').fill(getBangkokTodayISO(new Date(today.getTime() + 14 * 86400000)));
  const confirmation = page.waitForResponse((res) => res.url().endsWith('/api/admin/exams/timo-heat-2027') && res.request().method() === 'PATCH');
  await roundEditor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  expect((await confirmation).ok()).toBeTruthy();
  await expect(page.locator('#admin-exam-timo-heat-2027')).toHaveAttribute('data-round-status', 'open');

  // 7. The live Heat form offers only the approved paper selections from the newest open year.
  await clearMockHeatRegistrationDrafts();
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await expect(page).toHaveURL(/\/apply/);
  await selectApplicationSource(page);
  await fillApplicationStudent(page);
  await nextApplicationStep(page);
  const competition = page.locator('.competition-card').filter({ hasText: /TIMO(?:-QA)? HEAT 2027/ });
  await expect(competition).toBeVisible();
  await competition.getByRole('checkbox').check();
  await competition.locator('.competition-grade select').selectOption({ index: 1 });
  await competition.locator('.competition-center-field select').selectOption({ index: 1 });
  await nextApplicationStep(page);
  const pastPaperZone = page.locator('.past-paper-grid');
  await expect(pastPaperZone).toContainText('TIMO Past Papers - 2026');
  await expect(pastPaperZone).not.toContainText('TIMO Past Papers - 2025');
  await expect(pastPaperZone).not.toContainText('TIMO Past Papers - 2027');
});
