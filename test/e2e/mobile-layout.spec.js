import { expect, test } from '@playwright/test';
import { fillApplicationStudent, nextApplicationStep, selectApplicationSource, expectOversizedSlipError } from './application-steps.js';
import { clearMockHeatRegistrationDrafts, closeFixtures, createReviewFixture, createSchoolFinalFixture, makeHeatSelfOwned } from './fixtures.js';

const widths = [320, 390, 430];
test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 1, reducedMotion: 'reduce' });
test.beforeEach(clearMockHeatRegistrationDrafts);
test.afterAll(closeFixtures);

async function verifyMobileWidths(page, testInfo, target, label, verify) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    await verify(width);
    const dimensions = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
    }));
    expect(dimensions.content, `${label} at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);
    await target.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await target.screenshot({ path: testInfo.outputPath(`${label}-${width}.png`), animations: 'disabled' });
  }
}

async function expectFullText(locator) {
  for (const element of await locator.all()) {
    await expect(element).toBeVisible();
    const width = await element.evaluate((node) => {
      const style = getComputedStyle(node);
      return { available: node.clientWidth, used: node.scrollWidth, wraps: style.whiteSpace === 'normal' };
    });
    expect(width.used).toBeLessThanOrEqual(width.available + 1);
    expect(width.wraps).toBe(true);
  }
}

const signIn = (page, role, path) => page.goto(
  `/api/auth/google/start?returnTo=${encodeURIComponent(path)}&testPersona=${role}`,
);

const validSlipPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

async function expectUploadLayout(upload) {
  await expectFullText(upload.locator('.file-drop-copy strong'));
  const copy = await upload.locator('.file-drop-copy').boundingBox();
  const action = await upload.locator('.file-select-label').boundingBox();
  expect(action.y).toBeGreaterThanOrEqual(copy.y + copy.height - 1);
}

async function expectPaymentUploadReadableAndInteractive(page, testInfo, upload, width) {
  const isMobileLayout = width <= 639;
  const copy = upload.locator('.file-drop-copy');
  const title = copy.locator('strong');
  const icon = upload.locator('.file-drop-icon');
  const actionLabel = upload.locator('.file-select-label');
  const refundWarning = page.locator('.refund-warning');
  const confirmCheck = page.locator('.confirm-check').first();

  const checkGeometry = async (stageLabel) => {
    const dimensions = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    }));
    expect(dimensions.content, `${stageLabel} horizontal overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport);

    const uploadBox = await upload.boundingBox();
    const iconBox = await icon.boundingBox();
    const copyBox = await copy.boundingBox();
    const refundBox = await refundWarning.boundingBox();
    const confirmBox = await confirmCheck.boundingBox();
    expect(uploadBox, `${stageLabel} upload box at ${width}px`).not.toBeNull();
    expect(uploadBox.height, `${stageLabel} touch target height at ${width}px`).toBeGreaterThanOrEqual(44);
    expect(uploadBox.x, `${stageLabel} upload left bound at ${width}px`).toBeGreaterThanOrEqual(0);
    expect(uploadBox.x + uploadBox.width, `${stageLabel} upload right bound at ${width}px`).toBeLessThanOrEqual(width + 1);
    expect(uploadBox.y, `${stageLabel} does not overlap refund warning at ${width}px`).toBeGreaterThanOrEqual(refundBox.y + refundBox.height - 1);
    expect(confirmBox.y, `${stageLabel} does not overlap confirm checkbox at ${width}px`).toBeGreaterThanOrEqual(uploadBox.y + uploadBox.height - 1);
    expect(copyBox.x, `${stageLabel} copy does not overlap icon at ${width}px`).toBeGreaterThanOrEqual(iconBox.x + iconBox.width - 1);
    expect(copyBox.x + copyBox.width, `${stageLabel} copy fits inside upload at ${width}px`).toBeLessThanOrEqual(uploadBox.x + uploadBox.width + 1);

    await expect(title).toBeVisible();
    const titleMetrics = await title.evaluate((node) => {
      const style = getComputedStyle(node);
      return { available: node.clientWidth, used: node.scrollWidth, wraps: style.whiteSpace === 'normal' };
    });
    expect(titleMetrics.used, `${stageLabel} title overflow at ${width}px`).toBeLessThanOrEqual(titleMetrics.available + 1);
    if (isMobileLayout) {
      expect(titleMetrics.wraps, `${stageLabel} mobile title wraps at ${width}px`).toBe(true);
      await expect(actionLabel).toBeHidden();
    } else {
      await expect(actionLabel).toBeVisible();
      const actionBox = await actionLabel.boundingBox();
      expect(actionBox, `${stageLabel} desktop action box at ${width}px`).not.toBeNull();
      expect(actionBox.x, `${stageLabel} desktop action does not overlap copy at ${width}px`).toBeGreaterThanOrEqual(copyBox.x + copyBox.width - 1);
      expect(actionBox.x + actionBox.width, `${stageLabel} desktop action fits inside upload at ${width}px`).toBeLessThanOrEqual(uploadBox.x + uploadBox.width + 1);
    }

    for (const hint of await copy.locator('small').all()) {
      await expect(hint).toBeVisible();
      const hintMetrics = await hint.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          available: node.clientWidth,
          used: node.scrollWidth,
          right: rect.right,
          ellipsized: style.overflowX === 'hidden' && style.textOverflow === 'ellipsis',
        };
      });
      if (hintMetrics.ellipsized) {
        expect(hintMetrics.available, `${stageLabel} ellipsized text width at ${width}px`).toBeGreaterThan(0);
      } else {
        expect(hintMetrics.used, `${stageLabel} small text overflow at ${width}px`).toBeLessThanOrEqual(hintMetrics.available + 1);
      }
      expect(hintMetrics.right, `${stageLabel} small text right bound at ${width}px`).toBeLessThanOrEqual(uploadBox.x + uploadBox.width + 1);
    }
  };

  await checkGeometry('payment-upload-initial');
  await upload.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await upload.screenshot({ path: testInfo.outputPath(`payment-upload-${width}.png`), animations: 'disabled' });

  const openChooser = async () => {
    const choosing = page.waitForEvent('filechooser');
    if (isMobileLayout) await title.tap();
    else await upload.click();
    const chooser = await choosing;
    expect(await chooser.element().evaluate((el) => el.closest('label')?.matches('.registration-slip'))).toBe(true);
    const accept = await upload.locator('input[type="file"]').getAttribute('accept');
    expect(accept).toContain('image/jpeg');
    expect(accept).toContain('image/png');
    expect(accept).toContain('application/pdf');
    return chooser;
  };

  const firstLongFileName = `payment-slip-2026-long-unbroken-filename-${width}-0123456789abcdef-initial.png`;
  const firstChooser = await openChooser();
  await firstChooser.setFiles({ name: firstLongFileName, mimeType: 'image/png', buffer: validSlipPng });
  await expect(title).toHaveText('แนบหลักฐานการชำระเงินแล้ว');
  await expect(upload.locator('.slip-file-name')).toContainText(firstLongFileName);
  if (!isMobileLayout) await expect(actionLabel).toHaveText('เปลี่ยนไฟล์');
  await checkGeometry('payment-upload-selected');

  const replacementFileName = `payment-slip-2026-replacement-unbroken-filename-${width}-fedcba9876543210.png`;
  const secondChooser = await openChooser();
  await secondChooser.setFiles({ name: replacementFileName, mimeType: 'image/png', buffer: validSlipPng });
  await expect(title).toHaveText('แนบหลักฐานการชำระเงินแล้ว');
  await expect(upload.locator('.slip-file-name')).toContainText(replacementFileName);
  await checkGeometry('payment-upload-replaced');
  await upload.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await upload.screenshot({ path: testInfo.outputPath(`payment-upload-selected-${width}.png`), animations: 'disabled' });
}

test('admin dashboard keeps the application trend visible on mobile without the old summary', async ({ page }, testInfo) => {
  await signIn(page, 'admin', '/portal-admin/dashboard');
  const trend = page.locator('.trend');
  await expect(trend.getByRole('heading', { name: 'แนวโน้มการสมัคร' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'ทางลัดสำหรับผู้ดูแลระบบ' })).toHaveCount(0);
  for (const name of ['สถานะใบสมัคร', 'รายการที่ต้องดำเนินการ', 'สถานะรับสมัคร']) {
    await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  }
  await verifyMobileWidths(page, testInfo, trend, 'admin-dashboard', async () => {
    await expect(trend.locator('.curves')).toBeVisible();
  });
});

test('exam formats and payment upload stay readable in the individual registration form', async ({ page }, testInfo) => {
  await signIn(page, 'candidate', '/apply');
  await selectApplicationSource(page);
  await fillApplicationStudent(page);
  await nextApplicationStep(page);
  await page.locator('.competition-select input').first().check();
  const picker = page.locator('.competition-card-selected .competition-format-picker');
  await expect(picker.getByRole('radio')).toHaveCount(2);
  await verifyMobileWidths(page, testInfo, picker, 'exam-formats', async () => {
    await expectFullText(picker.locator('strong'));
  });

  await page.locator('.competition-grade select').first().selectOption({ index: 1 });
  await page.locator('.competition-center-field select').first().selectOption({ index: 1 });
  await nextApplicationStep(page);
  await nextApplicationStep(page);
  const upload = page.locator('.registration-slip');
  await expect(upload.getByText('แนบหลักฐานการชำระเงิน', { exact: true })).toBeVisible();
  await expectOversizedSlipError(page);
  for (const width of [...widths, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    await expectPaymentUploadReadableAndInteractive(page, testInfo, upload, width);
  }
});

test('landscape slips use a compact preview that still opens the full image', async ({ page }, testInfo) => {
  const fixture = await createReviewFixture();
  const mockSlip = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect x="10" y="10" width="580" height="380" rx="20" fill="white" stroke="#263f68" stroke-width="5"/><text x="300" y="195" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#263f68">QA PAYMENT SLIP</text><text x="300" y="237" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#526580">Sample attachment</text></svg>';
  await page.route(`**/api/admin/payment-slips/${fixture.slipId}`, (route) => route.fulfill({
    contentType: 'image/svg+xml', body: mockSlip,
  }));
  await signIn(page, 'admin', `/portal-admin/applications/${fixture.id}`);
  const preview = page.locator('.review-slip-preview');
  const panel = page.getByRole('region', { name: 'หลักฐานการชำระเงิน' });
  await expect(preview.getByRole('img')).toBeVisible();
  await verifyMobileWidths(page, testInfo, panel, 'admin-slip-preview', async () => {
    const frame = await preview.boundingBox();
    const image = await preview.getByRole('img').boundingBox();
    expect(frame.height - image.height).toBeLessThanOrEqual(48);
    expect(frame.height).toBeLessThanOrEqual(240);
  });
  await preview.tap();
  await expect(page.locator('dialog.work-pop').getByRole('img')).toBeVisible();
});

test('admin number import gives instructions and its file action separate space', async ({ page }, testInfo) => {
  const fixture = await createSchoolFinalFixture();
  await signIn(page, 'admin', '/portal-admin/final-ids');
  const upload = page.locator('.results-import-file-drop');
  await expect(upload.locator('input')).toBeDisabled();
  await verifyMobileWidths(page, testInfo, upload, 'final-number-upload', () => expectUploadLayout(upload));
  await expect(page.getByLabel('เลือกรายการสอบและรอบ Final')).toBeDisabled();
  await page.getByRole('combobox',{name:'รายการสอบ',exact:true}).selectOption('bbb');
  await page.getByRole('combobox', { name: 'เลือกรายการสอบและรอบ Final', exact: true }).selectOption(fixture.roundId);
  await expect(upload.locator('input')).toBeEnabled();
  await verifyMobileWidths(page, testInfo, upload, 'final-number-upload-ready', () => expectUploadLayout(upload));
});

test('long names wrap inside the application detail instead of being shortened', async ({ page }, testInfo) => {
  const fixture = await createSchoolFinalFixture();
  await signIn(page, 'candidate', '/applications');
  await makeHeatSelfOwned(fixture.heatApplicationId);
  const fullName = 'Alexandria Charlotte Montgomery';
  await page.route('**/api/applications/mine', async (route) => {
    const response = await route.fetch();
    const payload = await response.json();
    payload.applications.find((application) => application.id === fixture.heatApplicationId).candidate = fullName;
    await route.fulfill({ response, json: payload });
  });
  await page.goto(`/applications/${fixture.heatApplicationId}`);
  const summary = page.locator('.detail-summary');
  const name = summary.getByRole('heading', { name: fullName });
  await expect(name).toBeVisible();
  await verifyMobileWidths(page, testInfo, summary, 'application-name', () => expectFullText(name));
});
