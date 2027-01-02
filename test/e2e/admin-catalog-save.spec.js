import { expect, test } from '@playwright/test';
import { closeFixtures, restoreCatalogState, snapshotCatalogState } from './fixtures.js';

let catalogSnapshot;

test.beforeEach(async () => {
  catalogSnapshot = await snapshotCatalogState();
});

test.afterEach(async () => {
  await restoreCatalogState(catalogSnapshot);
  catalogSnapshot = null;
});

test.afterAll(closeFixtures);

async function roundsPage(page) {
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/exams')}&testPersona=admin`);
  await expect(page).toHaveURL(/\/portal-admin\/exams/);
  await expect(page.getByRole('button', { name: 'สร้างรายการสอบประจำปี' })).toBeVisible();
}

async function formOptionsPage(page) {
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/form-options')}&testPersona=admin`);
  await expect(page).toHaveURL(/\/portal-admin\/form-options/);
  await expect(page.locator('.admin-form-options-accordions')).toBeVisible();
}

async function openAccordion(page, title) {
  const accordion = page.locator('.admin-form-option-accordion').filter({ has: page.locator('summary', { hasText: title }) });
  await expect(accordion).toBeVisible();
  if (!(await accordion.evaluate((el) => el.open))) {
    await accordion.locator('summary').click();
  }
  await expect(accordion.locator('.admin-form-option-panel')).toBeVisible();
  return accordion;
}

test('center catalog changes save and remain available after reload', async ({ page }) => {
  await formOptionsPage(page);
  let centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  await centers.getByLabel('รหัสศูนย์สอบใหม่').fill('998');
  await centers.getByLabel('ชื่อศูนย์สอบใหม่').fill('Browser Test Center');
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/admin/catalog/options') && response.request().method() === 'PUT' && response.ok());
  await centers.getByRole('button', { name: 'เพิ่มศูนย์' }).click();
  await saved;
  await expect(centers.getByRole('textbox', { name: 'รหัสศูนย์สอบ Browser Test Center' })).toHaveValue('998');
  await page.reload();
  centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  await expect(centers.getByRole('textbox', { name: 'รหัสศูนย์สอบ Browser Test Center' })).toHaveValue('998');
});

test('admin can cancel or permanently delete an unused center', async ({ page }) => {
  await formOptionsPage(page);
  let centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  await centers.getByLabel('รหัสศูนย์สอบใหม่').fill('978');
  await centers.getByLabel('ชื่อศูนย์สอบใหม่').fill('Mistyped Test Center');
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/admin/catalog/options') && response.request().method() === 'PUT' && response.ok());
  await centers.getByRole('button', { name: 'เพิ่มศูนย์' }).click();
  await saved;
  const row = centers.locator('.center-row-editable').filter({ has: page.getByLabel('รหัสศูนย์สอบ Mistyped Test Center', { exact: true }) });
  const remove = row.getByRole('button', { name: 'ลบ', exact: true });
  const dialog = page.getByRole('dialog', { name: 'ลบศูนย์สอบ?' });
  await remove.click();
  await expect(dialog).toContainText('Mistyped Test Center');
  await dialog.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(row).toBeVisible();

  await remove.click();
  const deleted = page.waitForResponse((response) => response.url().endsWith('/api/admin/centers/center-978') && response.request().method() === 'DELETE');
  await dialog.getByRole('button', { name: 'ลบศูนย์สอบ', exact: true }).click();
  expect((await deleted).status()).toBe(200);
  await expect(row).toHaveCount(0);
  await page.reload();
  centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  await expect(centers.getByLabel('รหัสศูนย์สอบ Mistyped Test Center', { exact: true })).toHaveCount(0);
});

test('payment account selection saves only the chosen account and survives reload', async ({ page }) => {
  await formOptionsPage(page);
  let section = await openAccordion(page, 'บัญชีรับชำระเงิน');
  await expect(section.getByLabel(/ประเภทบัญชี/)).toHaveCount(0);
  await expect(section.getByText(/บัญชีประธาน|บัญชีอื่น/)).toHaveCount(0);
  const initialCount = await section.getByRole('radio', { name: 'แสดงในฟอร์ม Heat' }).count();
  await section.getByLabel('ชื่อธนาคารใหม่').fill('Browser Bank');
  await section.getByLabel('ชื่อบัญชีใหม่').fill('Portal Test Account');
  await section.getByLabel('เลขที่บัญชีใหม่').fill('888-12-3456');
  await section.getByLabel('ตั้งเป็นบัญชีฟอร์ม Heat').check();
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/admin/payment-accounts') && response.request().method() === 'PUT' && response.ok());
  await section.getByRole('button', { name: 'เพิ่มบัญชีรับเงิน' }).click();
  await saved;
  let heatRadios = section.getByRole('radio', { name: 'แสดงในฟอร์ม Heat' });
  let finalRadios = section.getByRole('radio', { name: 'แสดงในฟอร์ม Final / Final X' });
  await expect(heatRadios).toHaveCount(initialCount + 1);
  await expect(heatRadios.first()).not.toBeChecked();
  await expect(heatRadios.last()).toBeChecked();
  await expect(finalRadios.last()).not.toBeChecked();

  await page.reload();
  section = await openAccordion(page, 'บัญชีรับชำระเงิน');
  heatRadios = section.getByRole('radio', { name: 'แสดงในฟอร์ม Heat' });
  finalRadios = section.getByRole('radio', { name: 'แสดงในฟอร์ม Final / Final X' });
  await expect(heatRadios).toHaveCount(initialCount + 1);
  await expect(heatRadios.first()).not.toBeChecked();
  await expect(heatRadios.last()).toBeChecked();
  await expect(finalRadios.last()).not.toBeChecked();
});

test('competition choice edits save to the catalog and load into the round form', async ({ page }) => {
  await formOptionsPage(page);
  const competitions = await openAccordion(page, 'ตั้งค่าระบบ');
  await expect(competitions.getByRole('heading', { name: 'รายการสอบทั้งหมด' })).toBeVisible();
  const timoInput = competitions.getByLabel('ชื่อย่อ TIMO');
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/admin/catalog/options') && response.request().method() === 'PUT' && response.ok());
  await timoInput.fill('TIMO-QA');
  await saved;
  await expect(competitions.getByLabel('ชื่อย่อ TIMO-QA')).toHaveValue('TIMO-QA');

  await roundsPage(page);
  await page.getByRole('button', { name: 'สร้างรายการสอบประจำปี' }).click();
  const dialog = page.getByRole('dialog', { name: 'สร้างรายการสอบประจำปี' });
  await expect(dialog.getByLabel('รายการสอบ')).toContainText('TIMO-QA');
  await expect(dialog.getByLabel('รายการสอบ')).toHaveCSS('background-position', 'calc(100% - 14px) 50%');
});

test('round edit keeps dirty changes after a failed save and persists on retry', async ({ page }) => {
  await roundsPage(page);
  await page.getByRole('button', { name: 'HKICO · 2026' }).click();
  const card = page.locator('[id="admin-exam-hkico-heat-2569"]');
  await card.getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  const editor = page.locator('.admin-single-round-editor');
  const paperInput = editor.getByLabel('ราคา Paper-Based (บาท)');
  await paperInput.fill('899');

  await page.route('**/api/admin/exams/hkico-heat-2569', async (route) => {
    if (route.request().method() === 'PATCH') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'round save blocked by test' }) });
    return route.continue();
  });
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('round save blocked by test');
  await expect(paperInput).toHaveValue('899');
  await page.unroute('**/api/admin/exams/hkico-heat-2569');

  const saved = page.waitForResponse((response) => response.url().endsWith('/api/admin/exams/hkico-heat-2569') && response.request().method() === 'PATCH' && response.ok());
  await editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true }).click();
  await saved;

  await page.reload();
  await page.getByRole('button', { name: 'HKICO · 2026' }).click();
  await page.locator('[id="admin-exam-hkico-heat-2569"]').getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
  await expect(page.locator('.admin-single-round-editor').getByLabel('ราคา Paper-Based (บาท)')).toHaveValue('899');
});

test('admin can add an exam round and close an open round with confirmation', async ({ page }) => {
  await roundsPage(page);
  await page.getByRole('button', { name: 'สร้างรายการสอบประจำปี' }).click();
  const dialog = page.getByRole('dialog', { name: 'สร้างรายการสอบประจำปี' });
  await dialog.getByLabel('รายการสอบ').selectOption('timo');
  const yearInput = dialog.getByLabel('ปีการศึกษา');
  const create = dialog.getByRole('button', { name: 'สร้างและไปหน้าจัดการรอบ' });
  await yearInput.fill('2570');
  await create.click();
  await expect(yearInput).toHaveAttribute('aria-invalid', 'true');
  await yearInput.fill('2027');
  const created = page.waitForResponse((response) => response.url().endsWith('/api/admin/exams/yearly') && response.request().method() === 'POST' && response.ok());
  await dialog.getByRole('button', { name: 'สร้างและไปหน้าจัดการรอบ' }).click();
  await created;
  await expect(page.locator('[data-round-card]')).toHaveCount(2);
  await expect(page.locator('[data-round-type="HEAT"]')).toContainText('ร่าง');
  await expect(page.locator('[data-round-type="FINAL"]')).toContainText('ร่าง');

  await page.getByRole('button', { name: 'BBB · 2026' }).click();
  const existingRound = page.locator('[id="admin-exam-bbb-heat-2569"]');
  const closed = page.waitForResponse((response) => response.url().endsWith('/api/admin/exams/bbb-heat-2569') && response.request().method() === 'PATCH' && response.ok());
  await existingRound.getByRole('button', { name: 'ปิดรับตอนนี้', exact: true }).click();
  await closed;
  await expect(existingRound).toContainText('ปิดรับแล้ว');
});

test('catalog dirty state survives failed automatic save and blocks accidental navigation', async ({ page }) => {
  await formOptionsPage(page);
  const centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  await page.route('**/api/admin/catalog/options', async (route) => {
    if (route.request().method() === 'PUT') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'save blocked by test' }) });
    return route.continue();
  });
  await centers.getByLabel('รหัสศูนย์สอบใหม่').fill('887');
  await centers.getByLabel('ชื่อศูนย์สอบใหม่').fill('Unsaved Dirty Center');
  await centers.getByRole('button', { name: 'เพิ่มศูนย์' }).click();
  await expect(page.getByRole('alert')).toContainText('save blocked by test');
  await page.locator('.sidebar a[href="/portal-admin/review"]').click();
  const confirmation = page.getByRole('dialog', { name: 'ออกจากหน้านี้?' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(page).toHaveURL(/\/portal-admin\/form-options/);
  await expect(centers.getByRole('textbox', { name: 'รหัสศูนย์สอบ Unsaved Dirty Center' })).toHaveValue('887');
  await page.locator('.sidebar a[href="/portal-admin/review"]').click();
  await confirmation.getByRole('button', { name: 'ออกจากหน้า' }).click();
  await expect(page).toHaveURL(/\/portal-admin\/review/);
});

test('saved catalog remains after reload', async ({ page }) => {
  await formOptionsPage(page);
  let centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/admin/catalog/options') && response.request().method() === 'PUT' && response.ok());
  await centers.getByLabel('รหัสศูนย์สอบใหม่').fill('886');
  await centers.getByLabel('ชื่อศูนย์สอบใหม่').fill('Persisted Browser Center');
  await centers.getByRole('button', { name: 'เพิ่มศูนย์' }).click();
  await saved;
  await expect(page.getByRole('status').filter({ hasText: 'บันทึกแล้ว' })).toBeVisible();
  await page.reload();
  centers = await openAccordion(page, 'ศูนย์สอบกลาง');
  await expect(centers.getByRole('textbox', { name: 'รหัสศูนย์สอบ Persisted Browser Center' })).toHaveValue('886');
});

test('central past paper 5-field catalog adds, edits, archives, and persists archived state after reload', async ({ page }) => {
  await formOptionsPage(page);
  let papers = await openAccordion(page, 'ข้อสอบเก่าและราคา');
  const name = `Browser Archive Paper ${Date.now()}`;

  await papers.getByRole('button', { name: 'เพิ่มข้อสอบเก่า' }).click();
  const dialog = page.getByRole('dialog', { name: 'เพิ่มข้อสอบเก่า' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/รายการสอบ/).selectOption('bbb');
  await dialog.getByLabel(/รอบสอบ/).selectOption('HEAT');
  await dialog.getByLabel(/ปีการศึกษา/).fill('2026');
  await dialog.getByLabel(/ชื่อข้อสอบ/).fill(name);
  await dialog.getByLabel(/ราคา/).fill('250');
  const created = page.waitForResponse((response) => response.url().endsWith('/api/admin/past-papers') && response.request().method() === 'POST' && response.ok());
  await dialog.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await created;
  await expect(dialog).not.toBeVisible();

  const row = papers.locator('tbody tr').filter({ hasText: name });
  await expect(row).toHaveCount(1);

  const archived = page.waitForResponse((response) => response.url().includes('/api/admin/past-papers/') && response.url().endsWith('/archive') && response.request().method() === 'POST' && response.ok());
  await row.getByRole('button', { name: /เก็บเข้าคลัง/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ยืนยันเก็บเข้าคลัง' }).click();
  await archived;
  await expect(row).toHaveCount(0);

  await page.reload();
  papers = await openAccordion(page, 'ข้อสอบเก่าและราคา');
  await expect(papers.locator('tbody tr').filter({ hasText: name })).toHaveCount(0);
});

test('catalog panels keep actions in bounds on mobile and desktop', async ({ page }) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await formOptionsPage(page);
    const expectNoOverflow = async () => {
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      }));
      expect(dimensions.content, `page overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport + 1);
    };
    await expectNoOverflow();
    // The payment panel is selected by default.
    await expect(page.locator('.admin-form-option-accordion')).toHaveCount(4);
    await expect(page.locator('.admin-form-option-accordion[open]')).toHaveCount(1);
    await expect(page.locator('#payment-accounts-settings')).toHaveAttribute('open', '');
    await expect(page.locator('summary strong', { hasText: 'ระดับชั้น' })).toHaveCount(0);
    await expect(page.locator('summary strong', { hasText: 'เสื้อรอบ Final' })).toHaveCount(0);

    for (const title of ['บัญชีรับชำระเงิน', 'ข้อสอบเก่าและราคา', 'ศูนย์สอบกลาง', 'ตั้งค่าระบบ']) {
      const panel = await openAccordion(page, title);
      await expectNoOverflow();
      // Verify inputs use clean solid styled borders instead of native browser inset gray frames
      const sampleInput = panel.locator('input.bg-white:not([type="radio"]):not([type="checkbox"]):not([type="file"])').first();
      if (await sampleInput.count()) {
        const style = await sampleInput.evaluate((el) => {
          const cs = getComputedStyle(el);
          return { borderStyle: cs.borderTopStyle, borderWidth: cs.borderTopWidth, bg: cs.backgroundColor };
        });
        expect(style.borderStyle, `${title} input borderStyle`).toBe('solid');
        expect(style.borderWidth, `${title} input borderWidth`).toBe('1px');
        expect(style.bg, `${title} input background`).toBe('rgb(255, 255, 255)');
      }
    }
  }
});

test('round creation and editing remain usable at mobile widths', async ({ page }) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await roundsPage(page);
    const expectNoHorizontalPageOverflow = async () => {
      const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
      expect(dimensions.content, `round page overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport + 1);
    };
    await expectNoHorizontalPageOverflow();

    await page.getByRole('button', { name: 'สร้างรายการสอบประจำปี' }).click();
    const dialog = page.getByRole('dialog', { name: 'สร้างรายการสอบประจำปี' });
    await expect(dialog).toBeVisible();
    await expectNoHorizontalPageOverflow();
    await dialog.getByRole('button', { name: 'ยกเลิก' }).click();

    await page.locator('[data-round-card]').first().getByRole('button', { name: 'ตั้งค่ารอบ', exact: true }).click();
    const editor = page.locator('.admin-single-round-editor');
    await expect(editor).toBeVisible();
    await expect(editor.getByRole('button', { name: 'บันทึกร่าง', exact: true })).toBeVisible();
    await expect(editor.getByRole('button', { name: 'ยืนยันกำหนดการ', exact: true })).toBeVisible();
    await expectNoHorizontalPageOverflow();
  }
});

test('system settings accordion keeps competitions on top and saves public visible academic years below', async ({ page }) => {
  await formOptionsPage(page);
  let settings = await openAccordion(page, 'ตั้งค่าระบบ');

  const compHeading = settings.getByRole('heading', { name: 'รายการสอบทั้งหมด' });
  const visibilityHeading = settings.getByRole('heading', { name: 'ปีการศึกษาที่แสดงบนหน้าสาธารณะ' });
  await expect(compHeading).toBeVisible();
  await expect(visibilityHeading).toBeVisible();

  // Verify public year visibility section sits directly below the competition list section
  const compBox = await compHeading.boundingBox();
  const visibilityBox = await visibilityHeading.boundingBox();
  expect(compBox && visibilityBox && visibilityBox.y > compBox.y).toBe(true);

  const result2026 = settings.getByLabel('แสดงผลสอบปี 2026');
  const status2026 = settings.getByLabel('แสดงสถานะและแก้ไขใบสมัครปี 2026');
  await expect(result2026).toBeChecked();
  await expect(status2026).toBeChecked();

  const savedHide = page.waitForResponse((response) => response.url().endsWith('/api/admin/catalog/options') && response.request().method() === 'PUT' && response.ok());
  await result2026.uncheck();
  await savedHide;

  await page.reload();
  settings = await openAccordion(page, 'ตั้งค่าระบบ');
  await expect(settings.getByLabel('แสดงผลสอบปี 2026')).not.toBeChecked();
  await expect(settings.getByLabel('แสดงสถานะและแก้ไขใบสมัครปี 2026')).toBeChecked();

  // Restore checked state cleanly
  const savedRestore = page.waitForResponse((response) => response.url().endsWith('/api/admin/catalog/options') && response.request().method() === 'PUT' && response.ok());
  await settings.getByLabel('แสดงผลสอบปี 2026').check();
  await savedRestore;
  await expect(settings.getByLabel('แสดงผลสอบปี 2026')).toBeChecked();
});

test('FINAL year selection persists and controls both homepage and dropdown independently',async({page,browser})=>{
  const {publishedFinal}=await import('./final-entry.js');
  const f=await publishedFinal();
  await formOptionsPage(page);
  let settings=await openAccordion(page,'ตั้งค่าระบบ');
  const year='แสดงรายการสมัคร FINAL ปี 2026';
  const saved=()=>page.waitForResponse(r=>r.url().endsWith('/api/admin/catalog/options')&&r.request().method()==='PUT'&&r.ok());
  await expect(settings.getByLabel(year)).toBeChecked();
  const [hidden]=await Promise.all([saved(),settings.getByLabel(year).uncheck()]);
  const {publicVisibility}=hidden.request().postDataJSON();
  expect(publicVisibility.finalYears).not.toContain('2026');
  expect(publicVisibility).not.toHaveProperty('resultsYears');
  expect(publicVisibility).not.toHaveProperty('statusYears');
  await page.reload();
  settings=await openAccordion(page,'ตั้งค่าระบบ');
  await expect(settings.getByLabel(year)).not.toBeChecked();
  const parent=await browser.newPage({viewport:{width:375,height:800}});
  try {
    await parent.goto('/api/auth/google/start?returnTo=/&testPersona=candidate');
    const button=parent.getByRole('button',{name:'เข้าสู่การสมัครสอบรอบ FINAL',exact:true});
    await expect(parent.getByRole('button',{name:'เข้าสู่การสมัครสอบรอบ HEAT',exact:true})).toBeEnabled();
    await expect(button).toBeDisabled();
    await parent.goto('/apply/final');
    await expect(parent.locator('.final-entry')).toContainText('ไม่มีรายการสอบ');
    const hiddenResult=await parent.request.post('/api/applications/final-eligibility/lookup',{
      data:{targetRoundId:f.roundId,examNo:f.examNo,candidateName:f.name},
    });
    expect(await hiddenResult.json()).toEqual({status:'contact_admin'});
    await Promise.all([saved(),settings.getByLabel(year).check()]);
    await parent.reload();
    await expect(parent.getByLabel('เลือกรายการสอบ',{exact:true}).locator('option[value="'+f.roundId+'"]')).toHaveCount(1);
    await parent.goto('/');
    await expect(button).toBeEnabled();
    await Promise.all([saved(),settings.getByRole('button',{name:'กลับไปแสดงทุกปีอัตโนมัติ'}).click()]);
    await expect(settings.getByText('ทุกปีอัตโนมัติ',{exact:true})).toBeVisible();
  } finally {await parent.close();}
});
