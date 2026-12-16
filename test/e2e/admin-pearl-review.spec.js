import { expect, test } from '@playwright/test';
import pg from 'pg';
import { approveApplicationFixture, closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

async function expectNoHorizontalOverflow(page) {
  const bounds = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(bounds.document).toBeLessThanOrEqual(bounds.viewport);
}

for (const { roundType, label, tableRound } of [
  { roundType: 'HEAT', label: 'BBB HEAT ROUND', tableRound: 'Heat' },
  { roundType: 'FINAL', label: 'BBB FINAL ROUND', tableRound: 'Final' },
  { roundType: 'FINAL_X', label: 'BBB FINAL X', tableRound: 'Final X' },
]) {
  test(`admin review drawer labels ${roundType} from the competition round type`, async ({ page }) => {
    const roundId = roundType === 'HEAT' ? 'bbb-heat-2569' : `bbb-review-${roundType.toLowerCase()}`;
    if (roundType !== 'HEAT') {
      const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      try {
        await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,active)
          VALUES($1,'bbb','BBB','2569',$2,true) ON CONFLICT (id) DO NOTHING`, [roundId, roundType]);
      } finally { await db.end(); }
    }
    const fixture = await createReviewFixture({ roundId });
    await page.goto(`/api/auth/google/start?returnTo=/portal-admin/review&testPersona=admin`);
    await page.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
    await page.getByLabel('รอบ', { exact: true }).selectOption(tableRound);
    const row = page.locator('.records tbody tr').filter({ hasText: fixture.name });
    await expect(row).toContainText(`BBB ${tableRound}`);
    await row.locator('button.who').click();
    await expect(page.locator('.review-exam-row').getByText(`${label} 2026`, { exact: true })).toBeVisible();
  });
}

test('admin review drawer shows profile fields cleanly across desktop and phone viewports', async ({ page }) => {
  const fixture = await createReviewFixture({ schoolName: 'InternationalSchoolWithOneLongUnbrokenName' });
  await page.goto(`/api/auth/google/start?returnTo=/portal-admin/applications/${fixture.id}&testPersona=admin`);
  const profile = page.locator('.review-detail dl[aria-label="ข้อมูลผู้สมัคร"]');
  await expect(profile).toContainText(fixture.email);
  await expect(profile).toContainText(fixture.schoolName);
  await expect(page.locator('.review-detail .person')).not.toContainText(fixture.schoolName);

  for (const width of [1280, 640, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(profile).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});

test('admin exam details show the round title and labeled fields without stray paper separators', async ({ page }) => {
  const fixture = await createReviewFixture();
  await page.route(`**/api/admin/applications/${fixture.id}`, async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    const { application } = payload;
    Object.assign(application.competitions[0], { short: 'HKIMO', name: 'Hong Kong International Mathematical Olympiad' });
    application.pastPapers = [
      { id: 'current', title: 'HKIMO Past Papers - 2026', detail: '—', name: 'HKIMO Past Papers - 2026 — —', fee: 300 },
      { id: 'legacy', name: 'HKIMO Past Papers 2025 —', fee: 250 },
      { id: 'bundle', title: 'HKIMO Workbook', detail: 'English + Thai', name: 'HKIMO Workbook — English + Thai', fee: 200 },
    ];
    await route.fulfill({ response, json: payload });
  });
  await page.goto(`/api/auth/google/start?returnTo=/portal-admin/applications/${fixture.id}&testPersona=admin`);
  const exam = page.locator('.review-exam-row');
  await expect(exam.getByText('HKIMO HEAT ROUND 2026', { exact: true })).toBeVisible();
  await expect(exam).not.toContainText('Hong Kong International Mathematical Olympiad');
  await expect(exam).toContainText('ระดับชั้น');
  await expect(exam).toContainText('PRIMARY 1');
  await expect(exam).toContainText('รูปแบบสอบ');
  await expect(exam).toContainText('Paper-Based');
  const papers = page.locator('.review-paper-item');
  await expect(papers.nth(0)).toHaveText('HKIMO Past Papers - 2026 · ฿300');
  await expect(papers.nth(1)).toHaveText('HKIMO Past Papers 2025 · ฿250');
  await expect(papers.nth(2)).toContainText('English + Thai');
  await expect(papers.nth(2)).not.toContainText('—');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(exam.getByText('HKIMO HEAT ROUND 2026', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('admin login and sidebar display OCEC logo and Pearl & Cobalt styling across collapsed, expanded, and mobile viewports', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/portal-admin');
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบผู้ดูแลระบบ' })).toBeVisible();
  const loginLogo = page.locator('.admin-login-brand img[src="/ocec-logo.png"]');
  await expect(loginLogo).toBeVisible();
  expect(await loginLogo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const loginButtonBg = await page.locator('.admin-login-button').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(loginButtonBg).toBe('rgb(29, 57, 168)');

  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await expect(page.locator('.admin-home-page')).toBeVisible();
  const sidebar = page.locator('.sidebar');
  const sidebarLogo = sidebar.locator('img.admin-brand-logo-img[src="/ocec-logo.png"]');
  await expect(sidebarLogo).toBeVisible();
  expect(await sidebarLogo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const collapse = page.locator('header').getByRole('button', { name: 'ย่อแถบเมนู' });
  if (await collapse.isVisible()) await collapse.click();
  const collapsedWrapBox = await sidebar.locator('.admin-brand-logo-wrap').boundingBox();
  expect(collapsedWrapBox).not.toBeNull();
  expect(collapsedWrapBox.width).toBeLessThanOrEqual(60);
  expect(collapsedWrapBox.x).toBeGreaterThanOrEqual(0);
  await expectNoHorizontalOverflow(page);

  const dashboardLink = sidebar.getByRole('link', { name: 'ภาพรวมผู้ดูแลระบบ', exact: true });
  await expect(dashboardLink).toHaveAttribute('aria-current', 'page');
  await expect(sidebar.getByRole('button', { name: /เมนูรายการสอบ/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'ขยายแถบเมนู' }).click();
  const expandedWrapBox = await sidebar.locator('.admin-brand-logo-wrap').boundingBox();
  expect(expandedWrapBox).not.toBeNull();
  expect(expandedWrapBox.width).toBeGreaterThanOrEqual(80);
  expect(expandedWrapBox.width).toBeLessThanOrEqual(120);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await expect(sidebarLogo).toBeVisible();
  const mobileWrapBox = await sidebar.locator('.admin-brand-logo-wrap').boundingBox();
  expect(mobileWrapBox).not.toBeNull();
  expect(mobileWrapBox.width).toBeGreaterThanOrEqual(80);
  await expectNoHorizontalOverflow(page);
});

test('applications list and review share the new table design, hand off pending filter between pages, and approve in the slide-over drawer on desktop and mobile', async ({ page }) => {
  const selfPending = await createReviewFixture({ source: 'self', roundId: 'bbb-heat-2569', schoolName: 'Alpha Self School' });
  const selfConfirmed = await createReviewFixture({ source: 'self', roundId: 'hkiso-heat-2569', schoolName: 'Beta Self School' });
  await approveApplicationFixture(selfConfirmed.id);
  const schoolPending = await createReviewFixture({ source: 'school', roundId: 'bbb-heat-2569', schoolName: 'Gamma School Batch' });
  const schoolConfirmed = await createReviewFixture({ source: 'school', roundId: 'hkiso-heat-2569', schoolName: 'Delta School Batch' });
  await approveApplicationFixture(schoolConfirmed.id);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/registrations&testPersona=admin');
  const sidebar = page.locator('.sidebar');
  const records = page.locator('.records');

  // New sidebar has clean flat navigation items (no legacy 3-level nested review tree)
  await expect(page.locator('.admin-review-root-toggle')).toHaveCount(0);
  await expect(page.locator('#admin-review-nav-items')).toHaveCount(0);
  await expect(page.locator('.portal-admin main h1')).toHaveText('รายการใบสมัคร');
  await expect(sidebar.getByRole('button', { name: 'รายการใบสมัคร', exact: true })).toHaveAttribute('aria-current', 'page');

  // Filter on รายการใบสมัคร -> selecting รอตรวจสลิป transitions to ตรวจใบสมัคร and preserves other filters
  await records.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
  const statusSelect = records.getByLabel('สถานะใบสมัคร', { exact: true });
  const sourceSelect = records.getByLabel('ประเภท', { exact: true });
  const examSelect = records.getByLabel('รายการสอบ', { exact: true });

  await sourceSelect.selectOption('รายบุคคล');
  await statusSelect.selectOption('pending');
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  await expect(sidebar.getByRole('link', { name: 'ตรวจใบสมัคร', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(records.locator('.chips')).toContainText('รอตรวจสลิป');
  await expect(records.locator('.chips')).toContainText('รายบุคคล');
  await expect(records).toContainText(selfPending.name);
  await expect(records).not.toContainText(selfConfirmed.name);
  await expect(records).not.toContainText(schoolPending.name);

  // Switching status away from pending transitions back to รายการใบสมัคร while preserving source filter
  await statusSelect.selectOption('confirmed');
  await expect(page).toHaveURL(/\/portal-admin\/registrations$/);
  await expect(page.locator('.portal-admin main h1')).toHaveText('รายการใบสมัคร');
  await expect(sidebar.getByRole('button', { name: 'รายการใบสมัคร', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(records).toContainText(selfConfirmed.name);
  await expect(records).not.toContainText(selfPending.name);
  await expect(records).not.toContainText(schoolConfirmed.name);

  // Clicking ตรวจใบสมัคร in sidebar resets to pending review view
  await sidebar.getByRole('link', { name: 'ตรวจใบสมัคร', exact: true }).click();
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  await expect(records).toContainText(selfPending.name);
  await expect(records).toContainText(schoolPending.name);
  await expect(records).not.toContainText(selfConfirmed.name);
  await expect(records).not.toContainText(schoolConfirmed.name);

  // Combine exam + source filters inside ตรวจใบสมัคร, open slide-over drawer, and approve
  await examSelect.selectOption('BBB');
  await sourceSelect.selectOption('รายบุคคล');
  await expect(records).toContainText(selfPending.name);
  await expect(records).not.toContainText(schoolPending.name);

  await records.locator('tbody tr').filter({ hasText: selfPending.name }).locator('button.who').click();
  await expect(page).toHaveURL(new RegExp(`/portal-admin/applications/${selfPending.id}$`));
  await expect(page.locator('.review-detail .person h3')).toHaveText(selfPending.name);
  await page.getByRole('button', { name: 'ยืนยันสลิป', exact: true }).click();
  const confirmDialog = page.getByRole('dialog', { name: 'ยืนยันการชำระเงิน' });
  await confirmDialog.getByRole('button', { name: 'ยืนยันการชำระเงิน', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('อนุมัติใบสมัครแล้ว');
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await expect(records).not.toContainText(selfPending.name);

  // Mobile verification (390x844): open menu, tap ตรวจใบสมัคร, filter by โรงเรียน, open drawer without overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await sidebar.getByRole('link', { name: 'ตรวจใบสมัคร', exact: true }).click();
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await sourceSelect.selectOption('โรงเรียน');
  await expect(records).toContainText(schoolPending.name);
  await expect(records).not.toContainText(schoolConfirmed.name);
  await expectNoHorizontalOverflow(page);

  await records.locator('tbody tr').filter({ hasText: schoolPending.name }).locator('button.who').click();
  await expect(page.locator('.review-detail .person h3')).toHaveText(schoolPending.name);
  await expectNoHorizontalOverflow(page);
});
