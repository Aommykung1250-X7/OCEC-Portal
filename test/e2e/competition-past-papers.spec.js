import { expect, test } from '@playwright/test';
import { getBangkokTodayISO } from '../../shared/roundLifecycle.js';
import { clearMockHeatRegistrationDrafts, closeFixtures } from './fixtures.js';
import { fillApplicationStudent, nextApplicationStep, selectApplicationSource, selectCalendarDate } from './application-steps.js';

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

async function addCatalogPaper(page, { competitionId, round = 'HEAT', year, title, detail = '', price }) {
  await page.getByRole('button', { name: 'เพิ่มข้อสอบเก่า' }).click();
  const dialog = page.getByRole('dialog', { name: 'เพิ่มข้อสอบเก่า' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('select').nth(1).locator('option')).toHaveText(['HEAT', 'FINAL']);
  await dialog.getByLabel(/รายการสอบ/).selectOption(competitionId);
  await dialog.getByLabel(/รอบสอบ/).selectOption(round);
  await dialog.getByLabel(/ปีการศึกษา/).fill(String(year));
  await dialog.getByLabel(/ชื่อข้อสอบ/).fill(title);
  await expect(dialog.getByLabel(/Subtitle/)).toHaveValue('');
  await dialog.getByLabel(/Subtitle/).fill(detail);
  await dialog.getByLabel(/ราคา/).fill(String(price));
  const created = page.waitForResponse((res) => res.url().endsWith('/api/admin/past-papers') && res.request().method() === 'POST' && res.ok());
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await created;
  await expect(dialog).not.toBeVisible();
}

test('central past-paper catalog, central sale settings (explicit allowlist), decoupled round modal, skip-step when 0 sellable, and cross-competition applicant view', async ({ page }) => {
  // 1. Add TIMO & HKICO papers in /portal-admin/form-options via the catalog modal
  await adminSignIn(page, '/portal-admin/form-options');
  const papersAccordion = page.locator('.admin-form-option-accordion').filter({ has: page.locator('summary', { hasText: 'ข้อสอบเก่าและราคา' }) });
  await papersAccordion.locator('summary').click();

  await addCatalogPaper(page, { competitionId: 'timo', round: 'HEAT', year: 2026, title: 'TIMO Past Papers - 2026', detail: 'PDF พร้อมเฉลย', price: 320 });
  await addCatalogPaper(page, { competitionId: 'timo', round: 'HEAT', year: 2025, title: 'TIMO Past Papers - 2025', price: 280 });
  await addCatalogPaper(page, { competitionId: 'hkico', round: 'HEAT', year: 2025, title: 'HKICO Cross Paper - 2025', price: 250 });

  const row = papersAccordion.locator('[data-paper-row]').filter({ hasText: 'TIMO Past Papers - 2026' });
  await expect(row).toContainText('PDF พร้อมเฉลย');
  await row.getByRole('button', { name: 'แก้ไข', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'แก้ไขข้อสอบเก่า' });
  await expect(editor.getByLabel(/Subtitle/)).toHaveValue('PDF พร้อมเฉลย');
  await editor.getByLabel(/Subtitle/).fill('PDF พร้อมเฉลยภาษาไทย');
  await editor.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(row).toContainText('PDF พร้อมเฉลยภาษาไทย');

  // 2. Open /portal-admin/exams, create TIMO · 2027, verify per-round modal NO LONGER has past-paper section, then open TIMO 2027 Heat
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
  const roundEditor = page.locator('.admin-single-round-editor');
  await expect(roundEditor).toBeVisible();
  await expect(roundEditor.locator('[data-past-papers-section]')).toHaveCount(0);

  const today = new Date();
  await selectCalendarDate(roundEditor, /^วันเปิดรับสมัคร/, getBangkokTodayISO(today));
  await selectCalendarDate(roundEditor, /^วันปิดรับสมัคร/, getBangkokTodayISO(new Date(today.getTime() + 7 * 86400000)));
  await selectCalendarDate(roundEditor, /^วันสอบ/, getBangkokTodayISO(new Date(today.getTime() + 14 * 86400000)));
  const confirmation = page.waitForResponse((res) => res.url().endsWith('/api/admin/exams/timo-heat-2027') && res.request().method() === 'PATCH');
  await roundEditor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  expect((await confirmation).ok()).toBeTruthy();
  await expect(page.locator('#admin-exam-timo-heat-2027')).toHaveAttribute('data-round-status', 'open');

  // 3. Before enabling any past paper for 2027/HEAT, applicant form SKIPS the past-paper step cleanly (explicit allowlist = 0)
  await clearMockHeatRegistrationDrafts();
  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await expect(page).toHaveURL(/\/apply/);
  await selectApplicationSource(page);
  await fillApplicationStudent(page);
  await nextApplicationStep(page);
  const compBeforeSales = page.locator('.competition-card').filter({ hasText: /TIMO(?:-QA)? HEAT 2027/ });
  await expect(compBeforeSales).toBeVisible();
  await compBeforeSales.getByRole('checkbox').check();
  await compBeforeSales.locator('.competition-grade select').selectOption({ index: 1 });
  await compBeforeSales.locator('.competition-center-field select').selectOption({ index: 1 });
  await nextApplicationStep(page);
  // Goes straight to payment/review step without showing .past-paper-grid
  await expect(page.locator('.past-paper-grid')).toHaveCount(0);
  await expect(page.getByText('ตรวจสอบและชำระเงิน', { exact: true })).toBeVisible();

  await expect(page.locator('#zone-photo')).toContainText('Student Photo / รูปนักเรียน (ไม่บังคับ)');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    const photo = await page.locator('section[aria-labelledby="zone-photo"]').boundingBox();
    const totals = await page.locator('.payment-total-grid').boundingBox();
    const slip = await page.locator('.registration-slip').boundingBox();
    const consent = await page.locator('.confirm-check').first().boundingBox();
    expect(totals.y - (photo.y + photo.height)).toBeGreaterThanOrEqual(20);
    expect(consent.y).toBeGreaterThanOrEqual(slip.y + slip.height);
  }

  // 4. Open /portal-admin/past-paper-sales ("ตั้งค่าการขายข้อสอบเก่า") -> select 2027 / HEAT -> enable TIMO 2026 + HKICO Cross 2025 (leave TIMO 2025 unchecked)
  await adminSignIn(page, '/portal-admin/past-paper-sales');
  const salesPage = page.locator('[data-past-paper-sales-page]');
  await expect(salesPage).toBeVisible();
  await salesPage.getByLabel('ปีการศึกษาที่เปิดรับสมัคร').selectOption('2027');
  await expect(salesPage.locator('[data-selected-total-badge]')).toContainText('เลือกแล้ว 0 ชุด');

  const timo2026Row = salesPage.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]');
  const timo2025Row = salesPage.locator('label').filter({ hasText: 'TIMO Past Papers - 2025' }).locator('input[type="checkbox"]');
  const hkico2025Row = salesPage.locator('label').filter({ hasText: 'HKICO Cross Paper - 2025' }).locator('input[type="checkbox"]');
  await expect(timo2026Row).not.toBeChecked();
  await expect(timo2025Row).not.toBeChecked();
  await expect(hkico2025Row).not.toBeChecked();

  await timo2026Row.check();
  await hkico2025Row.check();
  await expect(salesPage.locator('[data-selected-total-badge]')).toContainText('เลือกแล้ว 2 ชุด');
  const savedSales = page.waitForResponse((res) => res.url().endsWith('/api/admin/past-paper-sales') && res.request().method() === 'PUT' && res.ok());
  await salesPage.getByRole('button', { name: 'บันทึกการตั้งค่า' }).click();
  await savedSales;

  // 5. Switch to FINAL tab -> verify 2027/FINAL stays independent (0 selected), then reload & verify 2027/HEAT persists
  await salesPage.getByRole('tab', { name: 'FINAL', exact: true }).click();
  await expect(salesPage.locator('[data-selected-total-badge]')).toContainText('เลือกแล้ว 0 ชุด');

  await page.reload();
  await salesPage.getByLabel('ปีการศึกษาที่เปิดรับสมัคร').selectOption('2027');
  await expect(salesPage.locator('[data-selected-total-badge]')).toContainText('เลือกแล้ว 2 ชุด');
  await expect(salesPage.locator('label').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('input[type="checkbox"]')).toBeChecked();
  await expect(salesPage.locator('label').filter({ hasText: 'HKICO Cross Paper - 2025' }).locator('input[type="checkbox"]')).toBeChecked();
  await expect(salesPage.locator('label').filter({ hasText: 'TIMO Past Papers - 2025' }).locator('input[type="checkbox"]')).not.toBeChecked();

  // 6. Add TIMO Past Papers - 2027 to central catalog -> must NOT be auto-enabled for 2027/HEAT
  await adminSignIn(page, '/portal-admin/form-options');
  const papersAccordion2 = page.locator('.admin-form-option-accordion').filter({ has: page.locator('summary', { hasText: 'ข้อสอบเก่าและราคา' }) });
  await papersAccordion2.locator('summary').click();
  await addCatalogPaper(page, { competitionId: 'timo', round: 'HEAT', year: 2027, title: 'TIMO Past Papers - 2027', price: 350 });

  // 7. Applicant form for 2027/HEAT offers ONLY TIMO 2026 + cross-competition HKICO Cross Paper 2025 (even though HKICO exam is closed!)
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
  await expect(pastPaperZone).toBeVisible();
  await expect(page.locator('.paper-total-chip')).toHaveCount(0);
  await expect(pastPaperZone).toContainText('TIMO Past Papers - 2026');
  await expect(pastPaperZone.locator('.past-paper-copy').filter({ hasText: 'TIMO Past Papers - 2026' }).locator('small')).toHaveText(['PDF พร้อมเฉลยภาษาไทย']);
  await expect(pastPaperZone).toContainText('HKICO Cross Paper - 2025');
  await expect(pastPaperZone).not.toContainText('TIMO Past Papers - 2025');
  await expect(pastPaperZone).not.toContainText('TIMO Past Papers - 2027');
});

test('Issue 4 E2E: sellable past-papers API failure does not silently skip the step and Retry recovers without losing form inputs', async ({ page }) => {
  await clearMockHeatRegistrationDrafts();
  let failSellable = true;
  await page.route('**/api/past-papers/sellable*', async (route) => {
    if (failSellable) {
      await route.fulfill({ status: 503, contentType: 'application/json', json: { error: 'บริการชั่วคราวไม่พร้อมใช้งาน' } });
      return;
    }
    await route.continue();
  });

  await page.goto('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  await expect(page).toHaveURL(/\/apply/);
  await selectApplicationSource(page);
  await fillApplicationStudent(page, 'RetryUser');
  await nextApplicationStep(page);

  const firstComp = page.locator('.competition-card').first();
  await expect(firstComp).toBeVisible();
  await firstComp.getByRole('checkbox').check();
  await firstComp.locator('.competition-grade select').selectOption({ index: 1 });
  await firstComp.locator('.competition-center-field select').selectOption({ index: 1 });
  await nextApplicationStep(page);

  // MUST NOT skip past-papers step when API failed; must display alert + Retry button and block advancing
  const errorBox = page.locator('[data-past-papers-error]');
  await expect(errorBox).toBeVisible();
  await expect(errorBox).toContainText('ไม่สามารถโหลดรายการข้อสอบเก่าได้');
  await expect(page.getByRole('button', { name: 'ถัดไป' })).toBeDisabled();

  // Re-enable API and click Retry
  failSellable = false;
  const recovered = page.waitForResponse((res) => res.url().includes('/api/past-papers/sellable') && res.ok());
  await errorBox.getByRole('button', { name: 'ลองโหลดข้อสอบเก่าอีกครั้ง' }).click();
  await recovered;

  // Past-paper grid loads cleanly, and returning to review shows preserved applicant input "RetryUser"
  await expect(page.locator('.past-paper-grid')).toBeVisible();
  await nextApplicationStep(page);
  await expect(page.locator('.applicant-review-details')).toContainText('RetryUser');
});
