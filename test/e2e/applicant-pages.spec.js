import { expect, test } from '@playwright/test';
import {
  approveApplicationFixture,
  closeFixtures,
  createReviewFixture,
  createSchoolFinalFixture,
  makeHeatSelfOwned,
  rejectApplicationFixture,
  withRoundEditWindow,
} from './fixtures.js';

test.afterAll(closeFixtures);

const EXPECTED_NAV_LABELS = ['หน้าแรก', 'ผลสอบ', 'ตรวจสอบสถานะ', 'แก้ไขใบสมัคร'];

async function expectNoHorizontalOverflow(page) {
  const bounds = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(bounds.document).toBeLessThanOrEqual(bounds.viewport);
}

test('navbar exposes split status/edit menus on desktop, tablet, and mobile and removes /lookup from main flow', async ({ page }) => {
  // Desktop (1280x900)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const desktopNav = page.getByRole('navigation', { name: 'เมนูหน้าเว็บ' });
  await expect(desktopNav.getByRole('button')).toHaveText([...EXPECTED_NAV_LABELS, 'เอกสาร']);
  await expect(desktopNav.getByRole('button', { name: 'ใบสมัคร', exact: true })).toHaveCount(0);
  await expect(desktopNav.getByRole('button', { name: 'ตรวจสอบ/แก้ไข' })).toHaveCount(0);
  await expect(desktopNav.getByRole('button', { name: 'หน้าแรก' })).toHaveAttribute('aria-current', 'page');

  await desktopNav.getByRole('button', { name: 'ตรวจสอบสถานะ' }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.locator('.pc-pearl-page')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
  await expect(desktopNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');
  await expect(desktopNav.getByRole('button', { name: 'แก้ไขใบสมัคร' })).not.toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);

  await desktopNav.getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
  await expect(page).toHaveURL('/edit');
  await expect(page.locator('.pc-pearl-page')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'เลือกวิธีเข้าถึงใบสมัคร' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'เข้าผ่านบัญชี Google', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ค้นหาด้วยชื่อผู้สมัคร', exact: true })).toBeVisible();
  await expect(desktopNav.getByRole('button', { name: 'แก้ไขใบสมัคร' })).toHaveAttribute('aria-current', 'page');
  await expect(desktopNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).not.toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);

  // Legacy /lookup redirects to /status
  await page.goto('/lookup');
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
  await expect(desktopNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');

  // Tablet (900x900)
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  const tabletNav = page.getByRole('navigation', { name: 'เมนูแท็บเล็ต' });
  await expect(tabletNav.getByRole('button')).toHaveText([...EXPECTED_NAV_LABELS, 'ดาวน์โหลดเกียรติบัตร']);
  await tabletNav.getByRole('button', { name: 'ตรวจสอบสถานะ' }).click();
  await expect(page).toHaveURL(/\/status$/);
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await expect(tabletNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');
  await tabletNav.getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
  await expect(page).toHaveURL('/edit');
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await expect(tabletNav.getByRole('button', { name: 'แก้ไขใบสมัคร' })).toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);

  // Mobile (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const mobileNav = page.getByRole('navigation', { name: 'เมนูหลักมือถือ' });
  await expect(mobileNav.locator('.pc-mobile-nav-label')).toHaveText(EXPECTED_NAV_LABELS);
  await expect(mobileNav.getByRole('button', { name: 'ใบสมัคร', exact: true })).toHaveCount(0);

  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 375, 430, 700, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const tabs = await mobileNav.locator('.pc-mobile-nav-tab').evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect();
      const label = node.querySelector('.pc-mobile-nav-label');
      return { center: rect.x + rect.width / 2, width: rect.width, text: label?.getBoundingClientRect().width || 0 };
    }));
    expect(tabs).toHaveLength(5);
    for (const [index, tab] of tabs.entries()) {
      expect(Math.abs(tab.center - tabs[0].center - index * tabs[0].width)).toBeLessThan(1);
      expect(tab.text).toBeLessThanOrEqual(tab.width);
    }
  }

  await mobileNav.getByRole('button', { name: 'ตรวจสอบสถานะ' }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
  await expect(mobileNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);

  await mobileNav.getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
  await expect(page).toHaveURL('/edit');
  await expect(page.getByRole('heading', { name: 'เลือกวิธีเข้าถึงใบสมัคร' })).toBeVisible();
  await expect(mobileNav.getByRole('button', { name: 'แก้ไขใบสมัคร' })).toHaveAttribute('aria-current', 'page');
  await expectNoHorizontalOverflow(page);
});

test('My Applications shows individual and group records after starting HEAT without a reload', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
  const individual = await createReviewFixture();
  const ownerId = await makeHeatSelfOwned(individual.id);
  const group = await createReviewFixture({ ownerId, source: 'school', schoolName: 'Mixed Account School' });
  await createReviewFixture({ source: 'school', schoolName: 'Unrelated Account School' });
  const loaded = page.waitForResponse('**/api/applications/mine');
  await page.goto('/');
  const initialList = await (await loaded).json();
  expect(initialList.applications.map(row => row.id)).toContain(group.id);
  await page.getByRole('button', { name: 'เข้าสู่การสมัครสอบรอบ HEAT', exact: true }).click();
  await expect(page).toHaveURL(/\/apply$/);
  await page.locator('.pc-account-trigger').click();
  await page.locator('#account-menu-panel').getByRole('button', { name: 'ใบสมัครของฉัน' }).click();
  await expect(page.locator('.application-card').filter({ hasText: individual.name })).toBeVisible();
  const card = page.locator('.school-application-card').filter({ hasText: group.schoolName });
  await expect(card).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Unrelated Account School');
  await card.click();
  await expect(page.locator('.school-application-table')).toContainText(group.name);
  const added = await createReviewFixture({ ownerId, source: 'school', schoolName: 'Group Added During Review' });
  await page.goBack();
  await expect(page.locator('.school-application-card').filter({ hasText: added.schoolName })).toBeVisible();
  await expect(card).toBeVisible();
});

test('My Applications refreshes groups saved after the current page loaded', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
  const individual = await createReviewFixture();
  const ownerId = await makeHeatSelfOwned(individual.id);
  const loaded = page.waitForResponse('**/api/applications/mine');
  await page.goto('/');
  await loaded;
  const group = await createReviewFixture({ ownerId, source: 'school', schoolName: 'Newly Saved Group' });
  await page.locator('.pc-account-trigger').click();
  await page.locator('#account-menu-panel').getByRole('button', { name: 'ใบสมัครของฉัน' }).click();
  await expect(page.locator('.school-application-card').filter({ hasText: group.schoolName })).toBeVisible();
});

test('signed-in user opens My Applications from account menu on desktop and mobile and direct links still work', async ({ page }) => {
  const fixture = await createReviewFixture();
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
  await makeHeatSelfOwned(fixture.id);

  // Desktop account menu -> /applications
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.locator('.pc-account-trigger').click();
  await expect(page.locator('main')).not.toContainText('ใบสมัครของฉันล่าสุด');
  const accountMenu = page.locator('#account-menu-panel');
  await expect(accountMenu).toBeVisible();
  await accountMenu.getByRole('button', { name: 'ใบสมัครของฉัน' }).click();
  await expect(page).toHaveURL(/\/applications$/);
  await expect(page.locator('.pc-pearl-page')).toBeVisible();
  const applicationCard = page.locator('.application-card').filter({ hasText: fixture.name });
  await expect(applicationCard).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'เมนูหน้าเว็บ' }).locator('[aria-current="page"]')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  // Open detail and return
  await page.getByRole('navigation', { name: 'เมนูหน้าเว็บ' }).getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
  await page.getByRole('button', { name: 'เข้าผ่านบัญชี Google', exact: true }).click();
  await expect(page).toHaveURL('/applications');
  await applicationCard.getByRole('button', { name: 'ดูรายละเอียด' }).click();
  await expect(page).toHaveURL(`/applications/${fixture.id}`);
  await expect(page.locator('.pc-pearl-page')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'รายละเอียดใบสมัคร' })).toBeVisible();
  await expect(page.locator('.detail-summary')).toContainText(fixture.name);
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'กลับไปยังใบสมัครของฉัน' }).click();
  await expect(page).toHaveURL('/applications');

  // Direct link to application detail works after reload
  await page.goto(`/applications/${fixture.id}`);
  await expect(page.locator('.detail-summary')).toContainText(fixture.name);

  // Mobile account menu -> /applications
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('.pc-account-trigger').click();
  await expect(page.locator('#account-menu-panel')).toBeVisible();
  await page.locator('#account-menu-panel').getByRole('button', { name: 'ใบสมัครของฉัน' }).click();
  await expect(page).toHaveURL(/\/applications$/);
  await expect(page.locator('.application-card').filter({ hasText: fixture.name })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'เมนูหลักมือถือ' }).locator('[aria-current="page"]')).toHaveCount(0);

  // Signing in from the self-application edit path returns to the application list.
  await page.context().clearCookies();
  await page.goto('/edit');
  await page.getByRole('button', { name: 'เข้าผ่านบัญชี Google', exact: true }).click();
  await expect(page).toHaveURL('/applications');
  await expect(applicationCard).toHaveCount(0);
  await page.getByRole('button', { name: 'เข้าสู่ระบบด้วย Google', exact: true }).click();
  await expect(page).toHaveURL('/applications');
  await expect(applicationCard).toBeVisible();
});

test('status cards, keyboard search, identity verification, grouped edit form, and save flow work in Pearl & Cobalt theme', async ({ page }) => {
  const pendingFixture = await createReviewFixture();
  const rejectedFixture = await createReviewFixture();
  const approvedFixture = await createSchoolFinalFixture({ published: false, eligibleForFinal: false, middleName: 'Legacy', templatePublicationOptOut: true });
  await rejectApplicationFixture(rejectedFixture.id, 'หลักฐานการชำระเงินไม่ตรงกับยอดที่กำหนด');

  // Direct unauthenticated edit route requires verification in Pearl & Cobalt shell
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/applications/${approvedFixture.heatApplicationId}/edit`);
  await expect(page.locator('.pc-pearl-page')).toBeVisible();
  await expect(page.getByText('กรุณาเลือกวิธีเข้าถึงใบสมัคร')).toBeVisible();
  await expect(page.locator('.user-edit-application-page')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'เมนูหน้าเว็บ' }).getByRole('button', { name: 'แก้ไขใบสมัคร' })).toHaveAttribute('aria-current', 'page');

  // Status search via keyboard Enter + rejected card with clear status text and reason
  await page.goto('/status');
  const statusInput = page.locator('.lookup-card').getByRole('textbox', { name: /ชื่อภาษาอังกฤษของผู้เข้าสอบ/ });
  await statusInput.focus();
  await statusInput.fill(rejectedFixture.name);
  await statusInput.press('Enter');
  const rejectedCard = page.locator('.pc-status-card.status-result').first();
  await expect(rejectedCard).toBeVisible();
  await expect(rejectedCard).toContainText(rejectedFixture.name);
  await expect(rejectedCard).toContainText('ไม่อนุมัติ');
  await expect(rejectedCard.locator('.pc-status-reason-box')).toContainText('เหตุผล: หลักฐานการชำระเงินไม่ตรงกับยอดที่กำหนด');

  // Keyboard focus visibility check on search input and submit button
  await statusInput.focus();
  expect(await statusInput.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
  const statusSubmit = page.locator('.lookup-card').getByRole('button', { name: 'ตรวจสอบสถานะ' });
  await statusSubmit.focus();
  await expect(statusSubmit).toBeFocused();

  // Verify page starts with disabled submit button until fields are valid
  await page.getByRole('navigation', { name: 'เมนูหน้าเว็บ' }).getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
  await expect(page).toHaveURL('/edit');
  await page.getByRole('button', { name: 'ค้นหาด้วยชื่อผู้สมัคร', exact: true }).click();
  await expect(page).toHaveURL(/\/edit\/verify$/);
  const search = page.getByRole('button', { name: 'ค้นหาใบสมัคร' });
  const multiExamHint = page.getByText('กรณีสมัครสอบมากกว่า 1 รายการ สามารถเลือกรายการใดรายการหนึ่ง หรือเลือก “ทุกรายการสอบ” เพื่อค้นหาใบสมัครได้', { exact: true });
  await expect(multiExamHint).toBeVisible();
  await expect(search).toBeDisabled();
  await page.getByLabel('ชื่อ-นามสกุลภาษาอังกฤษ').fill(pendingFixture.name);
  await search.click();
  await expect(page.locator('.edit-match')).toContainText('รออนุมัติ');
  await expect(page.getByRole('button', { name: 'แก้ไขข้อมูล' })).toHaveCount(0);
  await expect(page.getByLabel('หมายเลขโทรศัพท์ 4 หลักท้าย')).not.toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Approved application within edit window can be edited and saved on mobile, keeping edit menu active
  await withRoundEditWindow('bbb-heat-2569', 7, async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('navigation', { name: 'เมนูหลักมือถือ' }).getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
    await page.getByRole('button', { name: 'ค้นหาด้วยชื่อผู้สมัคร', exact: true }).click();
    await expect(page).toHaveURL(/\/edit\/verify$/);
    await expect(multiExamHint).toBeVisible();
    await page.getByLabel('ชื่อ-นามสกุลภาษาอังกฤษ').fill(approvedFixture.name);
    await expect(page.locator('.edit-rounds option[value="bbb-heat-2569"]')).toHaveText('BBB HEAT 2026');
    await page.getByRole('combobox', { name: 'รายการสอบ' }).selectOption({ label: 'BBB HEAT 2026' });
    await search.click();
    await expect(page.locator('.edit-match')).toContainText('BBB HEAT 2026');
    await page.getByRole('button', { name: 'แก้ไขข้อมูล' }).click();
    await page.getByLabel('หมายเลขโทรศัพท์ 4 หลักท้าย').fill('0000');
    await page.getByRole('button', { name: 'ยืนยันตัวตน' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL('/edit/verify');
    await page.getByLabel('หมายเลขโทรศัพท์ 4 หลักท้าย').fill('5678');
    await page.getByRole('button', { name: 'ยืนยันตัวตน' }).click();
    await expect(page).toHaveURL(`/applications/${approvedFixture.heatApplicationId}/edit`);
    await expect(page.locator('.user-edit-application-page')).toContainText(approvedFixture.name);
    await expect(page.locator('.user-edit-form input[autocomplete="additional-name"]')).toHaveCount(0);
    await expect(page.locator('.user-edit-form input[autocomplete="given-name"]')).toHaveValue(approvedFixture.firstName);
    await expect(page.locator('.user-edit-form input[autocomplete="family-name"]')).toHaveValue(approvedFixture.lastName);
    await expect(page.getByRole('navigation', { name: 'เมนูหลักมือถือ' }).getByRole('button', { name: 'แก้ไขใบสมัคร' })).toHaveAttribute('aria-current', 'page');
    await expectNoHorizontalOverflow(page);

    const optOut = page.getByRole('checkbox', { name: /ไม่ประสงค์ให้เผยแพร่/ });
    await expect(optOut).toBeChecked();
    await expect(page.locator('.certificate-photo-upload')).toBeVisible();
    await expect(page.locator('.certificate-photo-section + .pc-edit-locked-card')).toBeVisible();
    const photoEndpoint = '/api/public/applications/' + approvedFixture.heatApplicationId + '/certificate-photo';
    const upload = page.waitForResponse(r => r.url().endsWith(photoEndpoint));
    await page.locator('.certificate-photo-upload input').setInputFiles({
      name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid'),
    });
    expect((await upload).status()).toBe(400);
    await expect(page.locator('.certificate-photo-error')).toBeVisible();
    const portrait = { name: 'student.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };
    const photoSaved = page.waitForResponse(r => r.url().endsWith(photoEndpoint));
    await page.locator('.certificate-photo-upload input').setInputFiles(portrait);
    expect((await photoSaved).status()).toBe(200);
    await expect(page.locator('.certificate-photo-change')).toBeVisible();
    await expect(page.locator('.certificate-photo-preview img')).toHaveCount(0);
    await optOut.uncheck();
    const updatedSchool = 'Pearl Cobalt Academy';
    const school = page.getByRole('combobox', { name: /School Name/ });
    await expect(page.locator('.school-picker > svg')).toBeVisible();
    await expect(school).toHaveCSS('padding-right', '44px');
    await expect(school).toHaveValue('Other');
    const custom = page.getByPlaceholder('ระบุชื่อโรงเรียนเป็นภาษาอังกฤษ');
    await expect(custom).toHaveValue('Browser School');
    await custom.fill(updatedSchool);
    await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    await expect(page).toHaveURL(`/applications/${approvedFixture.heatApplicationId}/edit`);
    await expect(page.locator('.pc-edit-saved-notice')).toContainText('บันทึกการแก้ไขข้อมูลเรียบร้อยแล้ว');
    await expect(page.locator('.toast')).toContainText('บันทึกการแก้ไขแล้ว');

    // Re-verify to prove the saved change persisted in PostgreSQL
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.getByRole('navigation', { name: 'เมนูหลักมือถือ' }).getByRole('button', { name: 'แก้ไขใบสมัคร' }).click();
    await page.getByRole('button', { name: 'ค้นหาด้วยชื่อผู้สมัคร', exact: true }).click();
    await page.getByLabel('ชื่อ-นามสกุลภาษาอังกฤษ').fill(approvedFixture.name);
    await expect(page.locator('.edit-rounds option[value="bbb-heat-2569"]')).toHaveText('BBB HEAT 2026');
    await page.getByRole('combobox', { name: 'รายการสอบ' }).selectOption({ label: 'BBB HEAT 2026' });
    await search.click();
    await expect(page.locator('.edit-match')).toContainText('BBB HEAT 2026');
    await page.getByRole('button', { name: 'แก้ไขข้อมูล' }).click();
    await page.getByLabel('หมายเลขโทรศัพท์ 4 หลักท้าย').fill('5678');
    await page.getByRole('button', { name: 'ยืนยันตัวตน' }).click();
    await expect(page).toHaveURL(`/applications/${approvedFixture.heatApplicationId}/edit`);
    await expect(school).toHaveValue('Other');
    await expect(custom).toHaveValue(updatedSchool);
    await expect(page.locator('.certificate-photo-change')).toBeVisible();
    await page.locator('.certificate-photo-remove').click();
    await expect(page.locator('.certificate-photo-upload')).toBeVisible();
    await expect(optOut).not.toBeChecked();
    await optOut.check();
    await school.fill('AIT International');
    await page.getByRole('option', { name: 'AIT International School', exact: true }).click();
    await expect(custom).toHaveCount(0);
    const save = page.waitForResponse(r => r.url().endsWith('/profile') && r.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    const saved = (await (await save).json()).application;
    expect(saved.school).toBe('AIT International School');
    expect(saved.templatePublicationOptOut).toBe(true);
    expect(saved.studentInformation.certificateSchoolName).toBe('');
    await expectNoHorizontalOverflow(page);
  });
});

test('account edit can opt out and retains Other even when the entered school matches the list', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
  const fixture = await createSchoolFinalFixture({ published: false, eligibleForFinal: false });
  await makeHeatSelfOwned(fixture.heatApplicationId);
  await withRoundEditWindow('bbb-heat-2569', 7, async () => {
    await page.goto('/applications/' + fixture.heatApplicationId);
    await page.getByRole('button', { name: 'แก้ไขข้อมูล', exact: true }).click();
    const optOut = page.getByRole('checkbox', { name: /ไม่ประสงค์ให้เผยแพร่/ });
    await expect(optOut).not.toBeChecked();
    await optOut.check();
    const custom = page.getByPlaceholder('ระบุชื่อโรงเรียนเป็นภาษาอังกฤษ');
    await custom.fill('AIT International School');
    await page.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    await expect(page.locator('.pc-edit-saved-notice')).toBeVisible();
    await page.reload();
    await expect(optOut).toBeChecked();
    await expect(page.getByRole('combobox', { name: /School Name/ })).toHaveValue('Other');
    await expect(custom).toHaveValue('AIT International School');
    await expect(page.locator('.certificate-photo-upload')).toBeVisible();
  });
});

test('admin profile hides the middle name and keeps both English name fields', async ({ page }) => {
  const fixture = await createReviewFixture();
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await page.goto(`/portal-admin/applications/${fixture.id}/edit`);
  const profile = page.locator('.admin-edit-person-grid');
  await expect(profile.locator('input[autocomplete="given-name"]')).toBeVisible();
  await expect(profile.locator('input[autocomplete="family-name"]')).toBeVisible();
  await expect(profile.locator('input[autocomplete="additional-name"]')).toHaveCount(0);
});

test('status lookup exposes loading, empty, and backend error states cleanly on 320px mobile', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/status');
  await expect(page.locator('.pc-pearl-page')).toBeVisible();
  let continueRequest;
  const requestGate = new Promise((resolve) => { continueRequest = resolve; });
  await page.route('**/api/public/applications/status', async (route) => {
    await requestGate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ applications: [] }) });
  });
  await page.locator('.lookup-card').getByRole('textbox', { name: /ชื่อภาษาอังกฤษของผู้เข้าสอบ/ }).fill('No Matching Applicant');
  const searchButton = page.locator('.lookup-card form button');
  await searchButton.click();
  await expect(searchButton).toBeDisabled();
  await expect(page.getByRole('button', { name: 'กำลังตรวจสอบ…' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'กำลังตรวจสอบสถานะใบสมัคร…' })).toBeVisible();
  continueRequest();
  await expect(page.locator('.lookup-results .empty-inline')).toContainText('ไม่พบใบสมัครที่ตรงกับชื่อ');
  await expectNoHorizontalOverflow(page);

  await page.unroute('**/api/public/applications/status');
  await page.route('**/api/public/applications/status', (route) => route.fulfill({
    status: 503,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'ระบบค้นหาขัดข้องชั่วคราว' }),
  }));
  await page.locator('.lookup-card').getByRole('textbox', { name: /ชื่อภาษาอังกฤษของผู้เข้าสอบ/ }).fill('No Matching Applicant');
  await searchButton.click();
  await expect(page.locator('.lookup-results .empty-inline')).toContainText('ระบบค้นหาขัดข้องชั่วคราว');
  await expectNoHorizontalOverflow(page);
});

test('tapping mobile bottom nav from Home to all 3 destinations and Results to Edit keeps the exact same DOM node visible and clickable on frame 1', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  try {
    await page.goto('/');
    const mobileNav = page.getByRole('navigation', { name: 'เมนูหลักมือถือ' });
    await expect(mobileNav).toBeVisible();

    // Capture the original DOM node references before any navigation
    await page.evaluate(() => {
      window.__initialMobileNav = document.querySelector('.pc-mobile-bottom-nav');
      window.__initialHeader = document.querySelector('.pc-header');
    });

    const expectPersistentFrameOneNav = async (activeLabel) => {
      const check = await page.evaluate(() => new Promise((resolve) => {
        requestAnimationFrame(() => {
          const nav = document.querySelector('.pc-mobile-bottom-nav');
          const header = document.querySelector('.pc-header');
          const track = nav?.querySelector('.pc-mobile-nav-track');
          const firstTab = nav?.querySelector('.pc-mobile-nav-tab');
          const navRect = nav?.getBoundingClientRect();
          const tabRect = firstTab?.getBoundingClientRect();
          const hitEl = tabRect
            ? document.elementFromPoint(tabRect.left + tabRect.width / 2, tabRect.top + tabRect.height / 2)
            : null;
          const style = nav ? getComputedStyle(nav) : null;
          resolve({
            sameNavNode: nav === window.__initialMobileNav,
            sameHeaderNode: header === window.__initialHeader,
            hiddenAttr: nav?.getAttribute('data-nav-hidden'),
            opacity: style ? Number.parseFloat(style.opacity) : 0,
            top: navRect?.top ?? -1,
            bottom: navRect?.bottom ?? 9999,
            viewportHeight: window.innerHeight,
            trackPointerEvents: track ? getComputedStyle(track).pointerEvents : 'none',
            clickable: Boolean(hitEl && nav?.contains(hitEl)),
            scrollY: window.scrollY,
          });
        });
      }));
      expect(check.sameNavNode).toBe(true);
      expect(check.sameHeaderNode).toBe(true);
      expect(check.hiddenAttr).toBe('false');
      expect(check.opacity).toBe(1);
      expect(check.top).toBeGreaterThanOrEqual(0);
      expect(check.bottom).toBeLessThanOrEqual(check.viewportHeight);
      expect(check.trackPointerEvents).toBe('auto');
      expect(check.clickable).toBe(true);
      await expect(mobileNav.getByRole('button', { name: activeLabel })).toHaveAttribute('aria-current', 'page');
    };

    // 1) Home -> tap ผลสอบ (/results)
    await mobileNav.getByRole('button', { name: 'ผลสอบ' }).tap();
    await expect(page).toHaveURL(/\/results$/);
    await expectPersistentFrameOneNav('ผลสอบ');

    // Return to Home via bottom nav tap, then 2) Home -> tap ตรวจสอบสถานะ (/status)
    await mobileNav.getByRole('button', { name: 'หน้าแรก' }).tap();
    await expect(page).toHaveURL(/\/$/);
    await expectPersistentFrameOneNav('หน้าแรก');

    await mobileNav.getByRole('button', { name: 'ตรวจสอบสถานะ' }).tap();
    await expect(page).toHaveURL(/\/status$/);
    await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
    await expectPersistentFrameOneNav('ตรวจสอบสถานะ');

    // Return to Home via bottom nav tap, then 3) Home -> tap แก้ไขใบสมัคร (/edit)
    await mobileNav.getByRole('button', { name: 'หน้าแรก' }).tap();
    await expect(page).toHaveURL(/\/$/);
    await expectPersistentFrameOneNav('หน้าแรก');

    await mobileNav.getByRole('button', { name: 'แก้ไขใบสมัคร' }).tap();
    await expect(page).toHaveURL('/edit');
    await expect(page.getByRole('heading', { name: 'เลือกวิธีเข้าถึงใบสมัคร' })).toBeVisible();
    await expectPersistentFrameOneNav('แก้ไขใบสมัคร');

    // 4) Compare with Results -> Edit (/results -> /edit)
    await mobileNav.getByRole('button', { name: 'ผลสอบ' }).tap();
    await expect(page).toHaveURL(/\/results$/);
    await expectPersistentFrameOneNav('ผลสอบ');

    await mobileNav.getByRole('button', { name: 'แก้ไขใบสมัคร' }).tap();
    await expect(page).toHaveURL('/edit');
    await expectPersistentFrameOneNav('แก้ไขใบสมัคร');

    // Verify scroll hide/show still works on Home and tapping back from a scrolled page resets immediately
    await mobileNav.getByRole('button', { name: 'หน้าแรก' }).tap();
    await expect(page).toHaveURL(/\/$/);
    await expectPersistentFrameOneNav('หน้าแรก');
    await page.waitForTimeout(260);
    await page.evaluate(() => window.scrollTo({ top: 520, behavior: 'instant' }));
    await expect(mobileNav).toHaveAttribute('data-nav-hidden', 'true');
    await page.evaluate(() => window.scrollTo({ top: 260, behavior: 'instant' }));
    await expect(mobileNav).toHaveAttribute('data-nav-hidden', 'false');
    await expect.poll(() => mobileNav.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return el === window.__initialMobileNav
        && Number.parseFloat(getComputedStyle(el).opacity) === 1
        && rect.top >= 0
        && rect.bottom <= window.innerHeight;
    })).toBe(true);
  } finally {
    await context.close();
  }
});

test('mobile bottom nav stays visible immediately on route change and Back/Forward while preserving scroll hide/show', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const mobileNav = page.getByRole('navigation', { name: 'เมนูหลักมือถือ' });
  const navState = () => mobileNav.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      hiddenAttr: el.getAttribute('data-nav-hidden'),
      opacity: Number.parseFloat(style.opacity),
      top: rect.top,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
    };
  });
  const expectNavVisibleInViewport = async () => {
    await expect(mobileNav).toHaveAttribute('data-nav-hidden', 'false');
    await expect.poll(async () => {
      const state = await navState();
      return state.opacity === 1 && state.top >= 0 && state.bottom <= state.viewportHeight;
    }).toBe(true);
  };
  const expectNavHidden = async () => {
    await expect(mobileNav).toHaveAttribute('data-nav-hidden', 'true');
    await expect.poll(async () => {
      const state = await navState();
      return state.opacity === 0 && state.top >= state.viewportHeight;
    }).toBe(true);
  };

  // Initially visible on Home
  await expectNavVisibleInViewport();
  await expect(mobileNav.getByRole('button', { name: 'หน้าแรก' })).toHaveAttribute('aria-current', 'page');

  // Scroll down on Home using user wheel input until mobile bottom nav hides
  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, 560);
  await expectNavHidden();

  // Click an in-page link on Home while navbar is hidden -> navigate to /status
  await page.getByRole('navigation', { name: 'ทางลัดบริการหลัก' }).getByRole('button', { name: /ตรวจสอบสถานะ/ }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
  // Navbar must appear immediately on destination page without scrolling
  await expectNavVisibleInViewport();
  await expect(mobileNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');

  // Scroll down on /status until hidden, then navigate to /edit via in-page button (same PublicPortalLayout)
  const statusMaxScroll = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(statusMaxScroll).toBeGreaterThan(60);
  await page.mouse.wheel(0, 260);
  await expectNavHidden();

  await page.getByRole('button', { name: 'ดำเนินการแก้ไข' }).click();
  await expect(page).toHaveURL('/edit');
  await expect(page.getByRole('heading', { name: 'เลือกวิธีเข้าถึงใบสมัคร' })).toBeVisible();
  await expectNavVisibleInViewport();
  await expect(mobileNav.getByRole('button', { name: 'แก้ไขใบสมัคร' })).toHaveAttribute('aria-current', 'page');

  // Browser Back -> /status (must stay visible immediately and after restoration settles)
  await page.goBack();
  await expect(page).toHaveURL(/\/status$/);
  await expectNavVisibleInViewport();
  await page.waitForTimeout(400);
  await expectNavVisibleInViewport();
  await expect(mobileNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');

  // Browser Back -> / (must stay visible immediately and after browser restores scroll to y=560)
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expectNavVisibleInViewport();
  await page.waitForTimeout(400);
  await expectNavVisibleInViewport();
  await expect(mobileNav.getByRole('button', { name: 'หน้าแรก' })).toHaveAttribute('aria-current', 'page');

  // Browser Forward -> /status (must stay visible immediately and after restoration settles)
  await page.goForward();
  await expect(page).toHaveURL(/\/status$/);
  await expectNavVisibleInViewport();
  await page.waitForTimeout(400);
  await expectNavVisibleInViewport();
  await expect(mobileNav.getByRole('button', { name: 'ตรวจสอบสถานะ' })).toHaveAttribute('aria-current', 'page');

  // Verify scroll-down hides and scroll-up reveals within the same page after Back navigation
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expectNavVisibleInViewport();
  await page.waitForTimeout(400);
  await expectNavVisibleInViewport();

  await page.mouse.wheel(0, 420);
  await expectNavHidden();

  await page.mouse.wheel(0, -240);
  await expectNavVisibleInViewport();
});

test('pending status displays as บันทึกใบสมัคร across status lookup, applicant pages, filters, and admin pages', async ({ page }) => {
  const pendingFixture = await createReviewFixture();
  const approvedFixture = await createReviewFixture();
  await approveApplicationFixture(approvedFixture.id);

  // 1) Public /status page legend and search result card
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/status');
  await expect(page.locator('.pc-status-legend-card .status-badge').first()).toHaveText('บันทึกใบสมัคร');

  const statusInput = page.locator('.lookup-card').getByRole('textbox', { name: /ชื่อภาษาอังกฤษของผู้เข้าสอบ/ });
  await statusInput.fill(pendingFixture.name);
  await statusInput.press('Enter');
  const pendingCard = page.locator('.pc-status-card.status-result').filter({ hasText: pendingFixture.name });
  await expect(pendingCard).toBeVisible();
  await expect(pendingCard.locator('.status-badge')).toHaveText('บันทึกใบสมัคร');
  await expect(pendingCard).toContainText('เจ้าหน้าที่กำลังตรวจสอบข้อมูลใบสมัครและหลักฐานการชำระเงิน');

  // 2) Signed-in /applications cards, filter buttons, and detail page
  await page.goto('/api/auth/google/start?returnTo=/applications&testPersona=candidate');
  await makeHeatSelfOwned(pendingFixture.id);
  await makeHeatSelfOwned(approvedFixture.id);
  await page.goto('/applications');

  const pendingAppCard = page.locator('.application-card').filter({ hasText: pendingFixture.name });
  const approvedAppCard = page.locator('.application-card').filter({ hasText: approvedFixture.name });
  await expect(pendingAppCard).toBeVisible();
  await expect(approvedAppCard).toBeVisible();
  await expect(pendingAppCard.locator('.status-badge')).toHaveText('บันทึกใบสมัคร');

  const filterGroup = page.getByRole('group', { name: 'กรองตามสถานะใบสมัคร' });
  await filterGroup.getByRole('button', { name: 'บันทึกใบสมัคร', exact: true }).click();
  await expect(pendingAppCard).toBeVisible();
  await expect(approvedAppCard).toHaveCount(0);

  await filterGroup.getByRole('button', { name: 'อนุมัติแล้ว', exact: true }).click();
  await expect(approvedAppCard).toBeVisible();
  await expect(pendingAppCard).toHaveCount(0);

  await filterGroup.getByRole('button', { name: 'ทั้งหมด', exact: true }).click();
  await pendingAppCard.getByRole('button', { name: 'ดูรายละเอียด' }).click();
  await expect(page).toHaveURL(`/applications/${pendingFixture.id}`);
  await expect(page.locator('.detail-summary .status-badge')).toHaveText('บันทึกใบสมัคร');
  await expect(page.locator('.notice-amber')).toContainText('เจ้าหน้าที่กำลังตรวจสอบข้อมูลและหลักฐานการชำระเงิน');

  // 3) Admin dashboard and review queue use the same pending label
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await expect(page.locator('.admin-live-metric.pending')).toContainText('รอตรวจสลิป');

  await page.goto('/portal-admin/review');
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  await page.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
  await page.getByLabel('ประเภท', { exact: true }).selectOption('รายบุคคล');
  await expect(page.locator('.records')).toContainText(pendingFixture.name);
  await expect(page.locator('.records')).not.toContainText(approvedFixture.name);
  await page.locator('.records tbody tr').filter({ hasText: pendingFixture.name }).click();
  await expect(page.locator('.review-detail .badge')).toHaveText('รอตรวจสลิป');
});

test('login popup uses Pearl & Cobalt palette, preserves Google sign-in, and handles Escape/close/backdrop cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');

  const trigger = page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true });
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'เข้าสู่ระบบ OCEC Portal' });
  await expect(dialog).toBeVisible();
  const styles = await dialog.evaluate((el) => {
    const dialogStyle = getComputedStyle(el);
    const titleStyle = getComputedStyle(el.querySelector('#auth-dialog-title'));
    const googleBtn = el.querySelector('.demo-account-choice');
    const googleBtnStyle = getComputedStyle(googleBtn);
    return {
      borderColor: dialogStyle.borderColor,
      backgroundColor: dialogStyle.backgroundColor,
      titleColor: titleStyle.color,
      googleBtnBorder: googleBtnStyle.borderColor,
    };
  });
  expect(styles.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(styles.borderColor).toBe('rgb(215, 226, 246)');
  expect(styles.titleColor).toBe('rgb(15, 27, 68)');
  expect(styles.googleBtnBorder).toBe('rgb(203, 214, 236)');

  // Escape dismisses and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Backdrop click dismisses
  await trigger.click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(10, 10);
  await expect(dialog).toHaveCount(0);

  // Close button dismisses
  await trigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'ปิดหน้าต่างเข้าสู่ระบบ' }).click();
  await expect(dialog).toHaveCount(0);

  // Google login flow still works end-to-end
  await trigger.click();
  await dialog.getByRole('button', { name: 'เข้าสู่ระบบด้วย Google' }).click();
  await expect(page.locator('.pc-account-trigger')).toBeVisible();
});

test('document controls fit all breakpoints and short landscape drawers scroll internally', async ({ page, context }) => {
  const url = 'https://ocec-competition-check.lingzkipz.workers.dev/';
  await context.route(url, route => route.fulfill({ contentType: 'text/html', body: 'test exam card' }));
  for (const [width, height] of [[1280, 800], [1025, 780], [1024, 780], [844, 390], [812, 375], [701, 780], [700, 780], [320, 640]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const tablet = width > 700 && width <= 1024;
    const trigger = page.getByRole('button', { name: tablet ? 'เปิดเมนู' : width <= 700 ? 'เปิดเมนูเอกสาร' : 'เอกสาร', exact: true });
    await trigger.click();
    const menu = page.getByRole(tablet ? 'navigation' : 'menu', { name: tablet ? 'เมนูแท็บเล็ต' : 'เอกสารและดาวน์โหลด' });
    const link = menu.locator('a');
    await expect(link).toHaveAttribute('href', url);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const cert = menu.getByText('ดาวน์โหลดเกียรติบัตร', { exact: true });
    if (height < 400) {
      const drawer = page.locator('#pc-tablet-drawer');
      await expect.poll(() => drawer.evaluate(el => el.clientHeight)).toBeGreaterThan(200);
      // Locator.hover() can scroll the document before the wheel event.
      await page.mouse.move(width / 2, height / 2);
      const beforeScroll = await page.evaluate(() => window.scrollY);
      await page.mouse.wheel(0, 330);
      await expect.poll(() => drawer.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await expect(cert).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => window.scrollY)).toBe(beforeScroll);
    }
    await cert.click();
    await expect(page).toHaveURL('/');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    if (height >= 640) {
      await page.mouse.click(3, 470);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await trigger.click();
    }
    const opened = context.waitForEvent('page');
    await link.click();
    const tab = await opened;
    await expect(tab).toHaveURL(url);
    await tab.close();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expectNoHorizontalOverflow(page);
  }
});

test('OCEC-12 account pages distinguish a failed request from an empty list and retry in place', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
  let unavailable = true;
  await page.route('**/api/applications/mine', route => route.fulfill(unavailable
    ? { status: 503, json: { error: 'Unavailable' } }
    : { json: { applications: [] } }));
  for (const [path, expected] of [
    ['/applications', 'ยังไม่มีใบสมัครในบัญชีนี้'],
    ['/applications/abc', 'ไม่พบใบสมัครที่เลือก'],
    ['/applications/school/abc', 'ไม่พบข้อมูลชุดใบสมัคร'],
    ['/applications/abc/edit', 'แก้ไขข้อมูลใบสมัคร'],
  ]) {
    unavailable = true;
    await page.goto(path);
    await expect(page.getByText('ไม่สามารถโหลดข้อมูลใบสมัครได้')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(expected);
    unavailable = false;
    await page.getByRole('button', { name: 'ลองอีกครั้ง', exact: true }).click();
    await expect(page.locator('main')).toContainText(expected);
    await expect(page).toHaveURL(path);
  }
});

test('OCEC-01 Final deep link requires selection and supports retry after a slow lookup', async ({ page }) => {
  const {publishedFinal,lookup}=await import('./final-entry.js');
  const fixture=await publishedFinal();
  await page.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
  await page.goto('/apply/final?item=' + fixture.heatApplicationItemId + '&round=' + fixture.roundId);
  await expect(page).toHaveURL(/\/apply\/final$/);
  await expect(page.getByLabel('เลือกรายการสอบ',{exact:true})).toHaveValue('');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/applications/final-eligibility/lookup', async route => {
    await held;
    await route.fulfill({status:503,json:{}});
  },{times:1});
  await lookup(page,fixture);
  await expect(page.locator('.final-entry')).toContainText('กำลังตรวจสอบ');
  release();
  await expect(page.locator('.final-entry')).toContainText('กรุณาลองใหม่');
  await lookup(page,fixture);
  await expect(page.locator('.final-entry')).toContainText(fixture.name);
  await page.getByRole('button',{name:'ยืนยันและสมัครสอบ'}).click();
  await expect(page.getByLabel('English First Name')).toHaveValue(fixture.firstName);
});
