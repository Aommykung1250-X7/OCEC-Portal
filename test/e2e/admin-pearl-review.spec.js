import { expect, test } from '@playwright/test';
import pg from 'pg';
import { approveApplicationFixture, closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

for (const { roundType, label } of [
  { roundType: 'HEAT', label: 'BBB HEAT ROUND' },
  { roundType: 'FINAL', label: 'BBB FINAL ROUND' },
  { roundType: 'FINAL_X', label: 'BBB FINAL X' },
]) {
  test(`admin review queue labels ${roundType} from the competition round type`, async ({ page }) => {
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
    await page.goto(`/api/auth/google/start?returnTo=/portal-admin/applications/${fixture.id}&testPersona=admin`);
    const roundFilter = page.getByRole('combobox', { name: 'รายการสอบและรอบสอบ' });
    await roundFilter.selectOption({ label: `${label} 2026` });
    const row = page.locator('.review-list-item').filter({ hasText: fixture.name });
    await expect(row.getByText(`${label} · Paper-Based`, { exact: true })).toBeVisible();
    await expect(page.locator('.review-exam-row').getByText(`${label} 2026`, { exact: true })).toBeVisible();
  });
}

test('admin review gives email and school equal space and uses a smaller search placeholder', async ({ page }) => {
  const fixture = await createReviewFixture({ schoolName: 'InternationalSchoolWithOneLongUnbrokenName' });
  await page.goto(`/api/auth/google/start?returnTo=/portal-admin/applications/${fixture.id}&testPersona=admin`);
  const profile = page.getByRole('region', { name: 'ข้อมูลผู้สมัคร' });
  const email = profile.locator('.review-copy-field').filter({ hasText: fixture.email });
  const school = profile.locator('.review-copy-field').filter({ hasText: fixture.schoolName });
  const search = page.getByPlaceholder('ค้นหาชื่อ โรงเรียน หรือเลขประจำตัวสอบ');
  await expect(email).toBeVisible();
  await expect(school).toBeVisible();
  await expect(page.locator('.review-detail-head')).not.toContainText(fixture.schoolName);
  const fontSizes = await search.evaluate((input) => ({
    placeholder: parseFloat(getComputedStyle(input, '::placeholder').fontSize),
    typed: parseFloat(getComputedStyle(input).fontSize),
  }));
  expect(fontSizes.placeholder).toBeLessThan(fontSizes.typed);

  for (const width of [1280, 640, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const [emailBox, schoolBox] = await Promise.all([email.boundingBox(), school.boundingBox()]);
    expect(emailBox.y).toBeCloseTo(schoolBox.y, 0);
    expect(emailBox.width).toBeCloseTo(schoolBox.width, 0);
    expect(emailBox.x + emailBox.width).toBeLessThan(schoolBox.x);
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
  const names = page.locator('.review-papers-table tbody td:first-child');
  await expect(names.nth(0)).toHaveText('HKIMO Past Papers - 2026');
  await expect(names.nth(1)).toHaveText('HKIMO Past Papers 2025');
  await expect(names.nth(2)).toContainText('English + Thai');
  await expect(names.nth(2)).not.toContainText('—');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(exam.getByText('HKIMO HEAT ROUND 2026', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

async function expectNoHorizontalOverflow(page) {
  const bounds = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(bounds.document).toBeLessThanOrEqual(bounds.viewport);
}

test('admin login and sidebar display OCEC logo and Pearl & Cobalt styling across collapsed, expanded, and mobile viewports', async ({ page }) => {
  // 1) Admin login page (unauthenticated)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/portal-admin');
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบผู้ดูแลระบบ' })).toBeVisible();
  const loginLogo = page.locator('.admin-login-brand img[src="/ocec-logo.png"]');
  await expect(loginLogo).toBeVisible();
  expect(await loginLogo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const loginButtonBg = await page.locator('.admin-login-button').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(loginButtonBg).toBe('rgb(29, 57, 168)');

  // 2) Signed-in admin dashboard — collapsed desktop sidebar (82px)
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await expect(page.locator('.admin-home-page')).toBeVisible();
  const sidebar = page.locator('.sidebar');
  const sidebarLogo = sidebar.locator('img.admin-brand-logo-img[src="/ocec-logo.png"]');
  await expect(sidebarLogo).toBeVisible();
  expect(await sidebarLogo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const collapse = sidebar.getByRole('button', { name: 'ย่อแถบเมนู' });
  if (await collapse.isVisible()) await collapse.click();
  const collapsedWrapBox = await sidebar.locator('.admin-brand-logo-wrap').boundingBox();
  expect(collapsedWrapBox).not.toBeNull();
  expect(collapsedWrapBox.width).toBeLessThanOrEqual(60);
  expect(collapsedWrapBox.x).toBeGreaterThanOrEqual(0);
  await expectNoHorizontalOverflow(page);

  // Verify Pearl & Cobalt palette on dashboard (no legacy purple/pink primary)
  const navActiveBg = await page.locator('.admin-home-nav a.active').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(navActiveBg).toBe('rgb(29, 57, 168)');

  // 3) Expanded desktop sidebar (264px)
  await page.getByRole('button', { name: 'ขยายแถบเมนู' }).click();
  const expandedWrapBox = await sidebar.locator('.admin-brand-logo-wrap').boundingBox();
  expect(expandedWrapBox).not.toBeNull();
  expect(expandedWrapBox.width).toBeGreaterThanOrEqual(80);
  expect(expandedWrapBox.width).toBeLessThanOrEqual(120);
  await expectNoHorizontalOverflow(page);

  // 4) Mobile drawer (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await expect(sidebarLogo).toBeVisible();
  const mobileWrapBox = await sidebar.locator('.admin-brand-logo-wrap').boundingBox();
  expect(mobileWrapBox).not.toBeNull();
  expect(mobileWrapBox.width).toBeGreaterThanOrEqual(80);
  await expectNoHorizontalOverflow(page);
});

test('admin sidebar 3-level review menu starts collapsed, expands independently and simultaneously, filters all 6 leaf combinations, preserves filter on collapse/expand, and leaves only 2 filters in the queue on desktop and mobile', async ({ page }) => {
  const selfPending = await createReviewFixture({ source: 'self', roundId: 'bbb-heat-2569', schoolName: 'Alpha Self School' });
  const selfConfirmed = await createReviewFixture({ source: 'self', roundId: 'hkiso-heat-2569', schoolName: 'Beta Self School' });
  await approveApplicationFixture(selfConfirmed.id);
  const schoolPending = await createReviewFixture({ source: 'school', roundId: 'bbb-heat-2569', schoolName: 'Gamma School Batch' });
  const schoolConfirmed = await createReviewFixture({ source: 'school', roundId: 'hkiso-heat-2569', schoolName: 'Delta School Batch' });
  await approveApplicationFixture(schoolConfirmed.id);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/review&testPersona=admin');
  await expect(page.locator('.review-queue')).toBeVisible();

  // Verify ONLY 2 filters remain in review queue (search input + combined exam & round dropdown)
  const queue = page.locator('.review-queue');
  await expect(queue.locator('.admin-review-mode')).toHaveCount(0);
  await expect(queue.locator('.review-filter-row')).toHaveCount(0);
  await expect(queue.locator('.review-competition-filter')).toHaveCount(0);
  await expect(queue.locator('input')).toHaveCount(1);
  await expect(queue.locator('select')).toHaveCount(1);
  const searchInput = queue.getByPlaceholder('ค้นหาชื่อ โรงเรียน หรือเลขประจำตัวสอบ');
  const examRoundSelect = queue.getByLabel('รายการสอบและรอบสอบ');
  await expect(searchInput).toBeVisible();
  await expect(examRoundSelect).toBeVisible();
  await expect(examRoundSelect.locator('option')).toContainText(['ทั้งหมด']);
  await expect(examRoundSelect.locator('option').filter({ hasText: 'BBB HEAT ROUND 2026' })).toHaveCount(1);
  await expect(examRoundSelect.locator('option').filter({ hasText: 'HKISO HEAT ROUND 2026' })).toHaveCount(1);

  // The review tree starts collapsed, even when the desktop sidebar is open.
  const expandSidebar = page.getByRole('button', { name: 'ขยายแถบเมนู' });
  if (await expandSidebar.isVisible()) await expandSidebar.click();
  const reviewToggle = page.locator('.admin-review-root-toggle');
  await expect(reviewToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#admin-review-nav-items')).toBeHidden();

  // Expand "ตรวจใบสมัคร" -> both level-2 groups visible and start COLLAPSED
  await reviewToggle.click();
  await expect(reviewToggle).toHaveAttribute('aria-expanded', 'true');
  const selfGroupToggle = page.locator('#admin-review-nav-items').getByRole('button', { name: 'สมัครแบบบุคคล', exact: true });
  const schoolGroupToggle = page.locator('#admin-review-nav-items').getByRole('button', { name: 'สมัครแบบโรงเรียน', exact: true });
  await expect(selfGroupToggle).toBeVisible();
  await expect(schoolGroupToggle).toBeVisible();
  await expect(selfGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(schoolGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#admin-review-self-items')).toBeHidden();
  await expect(page.locator('#admin-review-school-items')).toBeHidden();

  // Expand "สมัครแบบบุคคล" independently -> "สมัครแบบโรงเรียน" stays collapsed
  await selfGroupToggle.click();
  await expect(selfGroupToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(schoolGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#admin-review-self-items')).toBeVisible();
  await expect(page.locator('#admin-review-school-items')).toBeHidden();

  // Expand "สมัครแบบโรงเรียน" while "สมัครแบบบุคคล" stays open -> BOTH expanded simultaneously
  await schoolGroupToggle.click();
  await expect(selfGroupToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(schoolGroupToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#admin-review-self-items')).toBeVisible();
  await expect(page.locator('#admin-review-school-items')).toBeVisible();

  const selfLeaf = (label) => page.locator('#admin-review-self-items').getByRole('button', { name: label, exact: true });
  const schoolLeaf = (label) => page.locator('#admin-review-school-items').getByRole('button', { name: label, exact: true });
  const reviewList = page.locator('.review-list');

  // Test all 6 leaf filters
  // 1) สมัครแบบบุคคล -> ทั้งหมด
  await selfLeaf('ทั้งหมด').click();
  await expect(selfLeaf('ทั้งหมด')).toHaveAttribute('aria-current', 'page');
  await expect(reviewList).toContainText(selfPending.name);
  await expect(reviewList).toContainText(selfConfirmed.name);
  await expect(reviewList).not.toContainText(schoolPending.name);
  await expect(reviewList).not.toContainText(schoolConfirmed.name);

  // 2) สมัครแบบบุคคล -> รอตรวจสอบ
  await selfLeaf('รอตรวจสอบ').click();
  await expect(selfLeaf('รอตรวจสอบ')).toHaveAttribute('aria-current', 'page');
  await expect(reviewList).toContainText(selfPending.name);
  await expect(reviewList).not.toContainText(selfConfirmed.name);
  await expect(reviewList).not.toContainText(schoolPending.name);

  // 3) สมัครแบบบุคคล -> ยืนยันแล้ว
  await selfLeaf('ยืนยันแล้ว').click();
  await expect(selfLeaf('ยืนยันแล้ว')).toHaveAttribute('aria-current', 'page');
  await expect(reviewList).toContainText(selfConfirmed.name);
  await expect(reviewList).not.toContainText(selfPending.name);
  await expect(reviewList).not.toContainText(schoolConfirmed.name);

  // 4) สมัครแบบโรงเรียน -> ทั้งหมด
  await schoolLeaf('ทั้งหมด').click();
  await expect(schoolLeaf('ทั้งหมด')).toHaveAttribute('aria-current', 'page');
  await expect(reviewList).toContainText(schoolPending.name);
  await expect(reviewList).toContainText(schoolConfirmed.name);
  await expect(reviewList).not.toContainText(selfPending.name);
  await expect(reviewList).not.toContainText(selfConfirmed.name);

  // 5) สมัครแบบโรงเรียน -> รอตรวจสอบ
  await schoolLeaf('รอตรวจสอบ').click();
  await expect(schoolLeaf('รอตรวจสอบ')).toHaveAttribute('aria-current', 'page');
  await expect(reviewList).toContainText(schoolPending.name);
  await expect(reviewList).not.toContainText(schoolConfirmed.name);
  await expect(reviewList).not.toContainText(selfPending.name);

  // 6) สมัครแบบโรงเรียน -> ยืนยันแล้ว
  await schoolLeaf('ยืนยันแล้ว').click();
  await expect(schoolLeaf('ยืนยันแล้ว')).toHaveAttribute('aria-current', 'page');
  await expect(reviewList).toContainText(schoolConfirmed.name);
  await expect(reviewList).not.toContainText(schoolPending.name);
  await expect(reviewList).not.toContainText(selfConfirmed.name);

  // Collapsing "สมัครแบบบุคคล" independently keeps "สมัครแบบโรงเรียน" open & preserves active filter
  await selfGroupToggle.click();
  await expect(selfGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(schoolGroupToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(reviewList).toContainText(schoolConfirmed.name);
  await expect(reviewList).not.toContainText(schoolPending.name);

  // Collapsing and re-expanding desktop sidebar starts "ตรวจใบสมัคร" collapsed again AND preserves active filter
  await page.getByRole('button', { name: 'ย่อแถบเมนู' }).click();
  await page.getByRole('button', { name: 'ขยายแถบเมนู' }).click();
  await expect(reviewToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#admin-review-nav-items')).toBeHidden();
  await expect(reviewList).toContainText(schoolConfirmed.name);
  await expect(reviewList).not.toContainText(schoolPending.name);

  // Combine sidebar filter (สมัครแบบบุคคล > ทั้งหมด) + dropdown (BBB HEAT ROUND 2026) + search input
  await reviewToggle.click();
  await selfGroupToggle.click();
  await selfLeaf('ทั้งหมด').click();
  await page.getByRole('button', { name: 'ย่อแถบเมนู' }).click();

  await examRoundSelect.selectOption({ label: 'BBB HEAT ROUND 2026' });
  await expect(reviewList).toContainText(selfPending.name);
  await expect(reviewList).not.toContainText(selfConfirmed.name);

  await examRoundSelect.selectOption({ label: 'HKISO HEAT ROUND 2026' });
  await expect(reviewList).toContainText(selfConfirmed.name);
  await expect(reviewList).not.toContainText(selfPending.name);

  await examRoundSelect.selectOption('all');
  await searchInput.fill(selfPending.firstName);
  await expect(reviewList).toContainText(selfPending.name);
  await expect(reviewList).not.toContainText(selfConfirmed.name);
  await searchInput.fill('');

  // Verify viewing the detail and approving still works on filtered item
  await reviewList.locator('.review-list-item').filter({ hasText: selfPending.name }).click();
  await expect(page.locator('.review-detail')).toContainText(selfPending.name);
  const approveButton = page.getByRole('button', { name: 'อนุมัติใบสมัคร', exact: true });
  await expect(approveButton).toBeEnabled();
  await approveButton.click();
  await expect(page.locator('.toast')).toContainText('อนุมัติใบสมัครแล้ว');

  // Mobile verification (390x844): drawer starts collapsed, expands independently/simultaneously, filters accurately
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await expect(reviewToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#admin-review-nav-items')).toBeHidden();

  await reviewToggle.click();
  await expect(selfGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(schoolGroupToggle).toHaveAttribute('aria-expanded', 'false');
  await selfGroupToggle.click();
  await schoolGroupToggle.click();
  await expect(selfGroupToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(schoolGroupToggle).toHaveAttribute('aria-expanded', 'true');

  await schoolLeaf('รอตรวจสอบ').click();
  await expect(reviewList).toContainText(schoolPending.name);
  await expect(reviewList).not.toContainText(schoolConfirmed.name);
  await expect(reviewList).not.toContainText(selfConfirmed.name);
  await expectNoHorizontalOverflow(page);
});
