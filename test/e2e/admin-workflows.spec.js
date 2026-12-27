import { selectCalendarDate } from './application-steps.js';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import readXlsxFile from 'read-excel-file/node';
import { approveApplicationFixture, closeFixtures, createPastPaperFixture, createReviewFixture, createSchoolFinalFixture, replacementTokenFor } from './fixtures.js';

test.afterAll(closeFixtures);

async function adminPage(page, id) {
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(`/portal-admin/applications/${id}`)}&testPersona=admin`);
  await expect(page).toHaveURL(new RegExp(`/portal-admin/applications/${id}`));
  await expect(page.locator('.review-detail')).toBeVisible();
}

test('admin review dialogs fit a small viewport and close from their buttons and Escape', async ({ page }) => {
  const fixture = await createReviewFixture();
  await adminPage(page, fixture.id);
  await page.setViewportSize({ width: 320, height: 800 });

  const openReject = page.getByRole('button', { name: 'ปฏิเสธ', exact: true });
  await openReject.click();
  const rejectDialog = page.getByRole('dialog', { name: 'ปฏิเสธใบสมัคร' });
  await expect(rejectDialog).toBeVisible();
  const rejectClose = rejectDialog.getByRole('button', { name: 'ปิดหน้าต่าง' });
  const rejectDialogBox = await rejectDialog.boundingBox();
  expect(rejectDialogBox).not.toBeNull();
  if (!rejectDialogBox) throw new Error('Reject dialog has no visible bounds');
  expect(rejectDialogBox.x).toBeGreaterThanOrEqual(0);
  expect(rejectDialogBox.y).toBeGreaterThanOrEqual(0);
  expect(rejectDialogBox.x + rejectDialogBox.width).toBeLessThanOrEqual(320);
  expect(rejectDialogBox.y + rejectDialogBox.height).toBeLessThanOrEqual(800);
  await page.keyboard.press('Escape');
  await expect(rejectDialog).not.toBeVisible();
  await expect(page.locator('.review-detail')).toBeVisible();

  await openReject.click();
  const rejectCloseBox = await rejectClose.boundingBox();
  expect(rejectCloseBox?.width).toBeGreaterThanOrEqual(40);
  expect(rejectCloseBox?.height).toBeGreaterThanOrEqual(40);
  await rejectClose.click();
  await expect(rejectDialog).not.toBeVisible();

  await openReject.click();
  await rejectDialog.getByRole('textbox').fill('ข้อมูลไม่ครบ '.repeat(25).slice(0, 240));
  const longRejectDialogBox = await rejectDialog.boundingBox();
  expect(longRejectDialogBox).not.toBeNull();
  if (!longRejectDialogBox) throw new Error('Long reject dialog has no visible bounds');
  expect(longRejectDialogBox.x + longRejectDialogBox.width).toBeLessThanOrEqual(320);
  expect(longRejectDialogBox.y + longRejectDialogBox.height).toBeLessThanOrEqual(800);
  await page.mouse.click(1, 1);
  await expect(rejectDialog).not.toBeVisible();

  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${fixture.name}` }).click();
  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${fixture.name}` });
  await expect(slipDialog).toBeVisible();
  const slipBox = await slipDialog.boundingBox();
  expect(slipBox).not.toBeNull();
  if (!slipBox) throw new Error('Slip dialog has no visible bounds');
  expect(slipBox.x).toBeGreaterThanOrEqual(0);
  expect(slipBox.y).toBeGreaterThanOrEqual(0);
  expect(slipBox.x + slipBox.width).toBeLessThanOrEqual(320);
  expect(slipBox.y + slipBox.height).toBeLessThanOrEqual(800);
  await slipDialog.getByRole('button', { name: 'ปิดหน้าต่าง' }).click();
  await expect(slipDialog).not.toBeVisible();

  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${fixture.name}` }).click();
  await expect(slipDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(slipDialog).not.toBeVisible();
  await expect(page.locator('.review-detail')).toBeVisible();

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('.review-detail')).toBeVisible();
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(pageWidth).toBeLessThanOrEqual(width);
    await openReject.click();
    const responsiveDialogBox = await rejectDialog.boundingBox();
    expect(responsiveDialogBox).not.toBeNull();
    if (!responsiveDialogBox) throw new Error(`Reject dialog has no visible bounds at ${width}px`);
    expect(responsiveDialogBox.x).toBeGreaterThanOrEqual(0);
    expect(responsiveDialogBox.x + responsiveDialogBox.width).toBeLessThanOrEqual(width);
    expect(responsiveDialogBox.y).toBeGreaterThanOrEqual(0);
    expect(responsiveDialogBox.y + responsiveDialogBox.height).toBeLessThanOrEqual(800);
    await page.keyboard.press('Escape');
    await expect(rejectDialog).not.toBeVisible();
  }
});

test('review queue keeps both pages of pending and approved applications inside a 320px viewport', async ({ page }) => {
  const schoolName = `Mobile Queue ${randomUUID()}`;
  const fixtures = await Promise.all(Array.from({ length: 14 }, () => createReviewFixture({ schoolName })));
  await adminPage(page, fixtures[0].id);

  for (const fixture of fixtures.slice(0, 2)) {
    const slipResponse = await page.request.get(`/api/admin/payment-slips/${fixture.slipId}`);
    expect(slipResponse.ok()).toBeTruthy();
    const confirmResponse = await page.request.post(`/api/admin/payment-slips/${fixture.slipId}/confirm-inspection`, {
      data: { paymentId: fixture.paymentId, slipVersion: fixture.slipVersion },
    });
    expect(confirmResponse.ok()).toBeTruthy();
    const response = await page.request.patch(`/api/admin/applications/${fixture.id}/review`, {
      data: { decision: 'approve', paymentId: fixture.paymentId, slipId: fixture.slipId, slipVersion: fixture.slipVersion },
    });
    expect(response.ok()).toBeTruthy();
  }

  await page.goto('/portal-admin/registrations');
  await page.setViewportSize({ width: 320, height: 800 });
  const search = page.getByRole('searchbox', { name: 'ค้นหาใบสมัคร' });
  await search.fill(schoolName);
  await search.press('Enter');
  const records = page.locator('.records');
  await expect(records.locator('#table-title small')).toHaveText('14');
  const seen = new Set();
  for (const [number, count] of [[1, 10], [2, 4]]) {
    if (number === 2) await records.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
    await expect(records.locator('tbody tr')).toHaveCount(count);
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(pageWidth).toBeLessThanOrEqual(320);
    for (const [index, fixture] of fixtures.entries()) {
      const row = records.locator('tbody tr').filter({ hasText: fixture.firstName });
      if (!(await row.count())) continue;
      expect(seen.has(fixture.id)).toBe(false);
      seen.add(fixture.id);
      await expect(row.locator('.badge')).toHaveText(index < 2 ? 'ยืนยันแล้ว' : 'รอตรวจสลิป');
    }
  }
  expect(seen.size).toBe(fixtures.length);
});

test('admin can reject with reason and applicant receives same reason by email', async ({ page }) => {
  const fixture = await createReviewFixture();
  await adminPage(page, fixture.id);
  await page.getByRole('button', { name: 'ปฏิเสธ', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'ปฏิเสธใบสมัคร' });
  await dialog.getByRole('textbox').fill('ข้อมูลไม่ครบสำหรับรอบนี้');
  await dialog.getByRole('button', { name: 'ปฏิเสธใบสมัคร', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const response = await page.request.post('/api/public/applications/status', { data: { name: fixture.name } });
  expect(response.ok()).toBeTruthy();
  const status = await response.json();
  expect(JSON.stringify(status)).toContain('ข้อมูลไม่ครบสำหรับรอบนี้');
  expect(JSON.stringify(status)).not.toContain('adminNotes');
  await page.goto('/status');
  await page.locator('.lookup-card').getByRole('textbox', { name: /ชื่อภาษาอังกฤษของผู้เข้าสอบ/ }).fill(fixture.name);
  await page.locator('.lookup-card').getByRole('button', { name: 'ตรวจสอบสถานะ' }).click();
  await expect(page.locator('.status-result')).toContainText('เหตุผล: ข้อมูลไม่ครบสำหรับรอบนี้');
  await expect(page.locator('.status-result')).not.toContainText('บันทึกภายใน');
});

test('direct slip-upload URL cannot claim local-only success', async ({ page }) => {
  await page.goto('/slip-upload/fake-id');
  await expect(page.locator('body')).toContainText('ลิงก์');
  await expect(page.getByText(/อัปโหลดสลิปสำเร็จ/)).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
});

test('group contact and slip history show the coordinator separately from the applicant', async ({ page }) => {
  const fixture = await createReviewFixture({ source: 'school' });
  const recipient = fixture.email.replace('review-', 'review-owner-');
  await page.setViewportSize({ width: 320, height: 800 });
  await adminPage(page, fixture.id);
  const group = page.locator('.review-group-contact');
  await expect(group).toContainText(recipient);
  await expect(page.getByText('ชื่อกลุ่ม', { exact: true })).toHaveCount(1);
  await expect(page.locator('dl[aria-label="ข้อมูลผู้สมัคร"]')).toContainText(fixture.email);
  await page.getByRole('button', { name: 'แจ้งปัญหา', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'แจ้งปัญหาสลิป' });
  await expect(dialog).toContainText(recipient);
  await expect(dialog).not.toContainText(fixture.email);
  await dialog.getByRole('button', { name: 'ภาพไม่ชัด' }).click();
  await dialog.getByRole('button', { name: 'บันทึกปัญหา' }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto(`/portal-admin/applications/${fixture.id}`);
  const trigger = group.getByRole('button', { name: 'ประวัติการแจ้งปัญหา' });
  await trigger.hover();
  await expect.poll(() => trigger.evaluate(el => getComputedStyle(el, '::after').content)).toContain('ประวัติการแจ้งปัญหา');
  await trigger.click();
  const history = page.getByRole('dialog', { name: 'ประวัติการแจ้งปัญหา' });
  await expect(history).toContainText(recipient);
  await expect(history).toContainText('ภาพไม่ชัด');
  for (const element of [group, history]) {
    expect(await element.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(group).toBeVisible();
});

test('admin issues a replacement link only after API success', async ({ page }) => {
  const fixture = await createReviewFixture();
  await adminPage(page, fixture.id);
  await page.route(`**/api/admin/applications/${fixture.id}/review`, async (route) => {
    if (route.request().method() === 'PATCH') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'slip test failure' }) });
    return route.continue();
  });
  await page.getByRole('button', { name: 'แจ้งปัญหา', exact: true }).click();
  const issueDialog = page.getByRole('dialog', { name: 'แจ้งปัญหาสลิป' });
  await expect(issueDialog).toContainText(fixture.email);
  await issueDialog.getByRole('button', { name: 'หลักฐานการชำระเงินไม่ถูกต้อง', exact: true }).click();
  await issueDialog.getByRole('button', { name: 'บันทึกปัญหา', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('slip test failure');
  await expect(issueDialog).toBeVisible();
  await page.unroute(`**/api/admin/applications/${fixture.id}/review`);
  await issueDialog.getByRole('button', { name: 'บันทึกปัญหา', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('สร้างลิงก์ใช้ครั้งเดียว');
  await page.goto(`/portal-admin/applications/${fixture.id}`);
  await expect(page.locator('.review-detail')).toContainText('หลักฐานการชำระเงินมีปัญหา');
});

test('approve action shows success only after API response', async ({ page }) => {
  const fixture = await createReviewFixture();
  await adminPage(page, fixture.id);
  const approve = page.getByRole('button', { name: 'ยืนยันสลิป', exact: true });
  await expect(approve).toBeEnabled();
  await page.route(`**/api/admin/applications/${fixture.id}/review`, async (route) => {
    if (route.request().method() === 'PATCH') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'approval blocked by test' }) });
    return route.continue();
  });
  await approve.click();
  const confirmDialog = page.getByRole('dialog', { name: 'ยืนยันการชำระเงิน' });
  await confirmDialog.getByRole('button', { name: 'ยืนยันการชำระเงิน', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('approval blocked by test');
  await expect(confirmDialog).toBeVisible();
  const pending = await page.request.get('/api/admin/applications');
  expect(JSON.stringify(await pending.json())).toContain(fixture.id);
  await page.unroute(`**/api/admin/applications/${fixture.id}/review`);
  await confirmDialog.getByRole('button', { name: 'ยืนยันการชำระเงิน', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('อนุมัติใบสมัครแล้ว');
  const status = await page.request.post('/api/public/applications/status', { data: { name: fixture.name } });
  expect(JSON.stringify(await status.json())).toContain('confirmed');
});

test('replacement link uploads once and rejects replay', async ({ page }) => {
  const fixture = await createReviewFixture();
  await adminPage(page, fixture.id);
  await page.getByRole('button', { name: 'แจ้งปัญหา', exact: true }).click();
  const issueDialog = page.getByRole('dialog', { name: 'แจ้งปัญหาสลิป' });
  await issueDialog.getByRole('button', { name: 'หลักฐานการชำระเงินไม่ถูกต้อง', exact: true }).click();
  await issueDialog.getByRole('button', { name: 'บันทึกปัญหา', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('สร้างลิงก์ใช้ครั้งเดียว');
  const token = await replacementTokenFor(fixture.email);
  await page.goto(`/slip-replacement?token=${encodeURIComponent(token)}`);
  const fileInput = page.getByLabel('เลือกไฟล์หลักฐานการชำระเงินฉบับใหม่');
  const image = { mimeType: 'image/png', buffer: await page.screenshot({clip:{ x:0, y:0, width:240, height:320 }}) };
  await fileInput.setInputFiles({ ...image, name: 'first-slip.png' });
  await expect(page.locator('.slip-file-ready-icon')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'แนบไฟล์แล้ว' })).toContainText('first-slip.png');
  await fileInput.setInputFiles({ ...image, name: 'new-slip.png' });
  await expect(page.getByRole('status').filter({ hasText: 'แนบไฟล์แล้ว' })).toContainText('new-slip.png');
  await expect(page.getByText('first-slip.png')).toHaveCount(0);
  const submission = page.waitForRequest('**/api/slip-replacements/submit');
  await page.getByRole('button', { name: 'ส่งหลักฐานฉบับใหม่' }).click();
  await expect(page.locator('.upload-success')).toContainText('ได้รับหลักฐานการชำระเงินฉบับใหม่แล้ว');
  const replay = await page.request.post('/api/slip-replacements/submit', {
    headers: { 'idempotency-key': randomUUID() }, data: (await submission).postDataJSON(),
  });
  expect(replay.status()).toBe(410);
  const invalid = await page.request.post('/api/slip-replacements/validate', { data: { token } });
  expect(invalid.status()).toBe(410);
  await adminPage(page, fixture.id);
  await page.getByRole('button', { name: 'ประวัติการแจ้งปัญหา' }).click();
  await expect(page.getByRole('dialog', { name: 'ประวัติการแจ้งปัญหา' })).toContainText('ได้รับสลิปใหม่แล้ว');
  await page.keyboard.press('Escape');
  const preview = page.locator('.review-slip-image');
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate(img => img.naturalWidth)).toBe(240);
  expect((await preview.boundingBox()).width).toBeGreaterThan(70);
});

test('admin selects a submitted non-rejected Mock batch before adding it to the yearly Google Sheet', async ({ page }) => {
  const fixture = await createSchoolFinalFixture();
  const pending = await createReviewFixture();
  const rejected = await createReviewFixture();
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/mock-papers')}&testPersona=admin`);
  await expect(page).toHaveURL(/\/portal-admin\/mock-papers/);
  const rejectResponse = await page.request.patch(`/api/admin/applications/${rejected.id}/review`, { data: { decision: 'reject', reason: 'Test rejection' } });
  expect(rejectResponse.ok()).toBeTruthy();
  await page.reload();
  await page.getByLabel('ปีการศึกษา', { exact: true }).selectOption({ label: 'ปี 2026' });
  await expect(page.locator('.admin-mock-table-wrap')).toContainText(fixture.name);
  await expect(page.locator('.admin-mock-table-wrap')).toContainText(pending.name);
  await expect(page.locator('.admin-mock-table-wrap')).not.toContainText(rejected.name);
  const filters = page.locator('.admin-mock-filters');
  await expect(filters.getByText('โรงเรียน')).toHaveCount(0);
  await expect(filters.getByLabel('ปีการศึกษา')).toHaveCount(0);
  await filters.getByLabel('รายการสอบ', { exact: true }).selectOption('BBB');
  await filters.getByLabel('ระดับชั้น', { exact: true }).selectOption('PRIMARY 1');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await selectCalendarDate(filters, /^วันที่เริ่มต้น/, today);
  await selectCalendarDate(filters, /^วันที่สิ้นสุด/, today);
  const visibleNames = await page.locator('.admin-mock-table-wrap tbody td:nth-child(2)').allTextContents();
  const mockDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ส่งออก Excel', exact: true }).click();
  const mockReport = await mockDownload;
  expect(mockReport.suggestedFilename()).toBe('ocec-mock-2026.xlsx');
  const mockSheets = await readXlsxFile(await readFile(await mockReport.path()));
  expect(mockSheets[0].data.slice(1).map(row => row[1])).toEqual(visibleNames);

  await page.getByLabel('ซิงค์เฉพาะใบสมัครที่อนุมัติแล้ว').uncheck();
  let sent;
  await page.route('**/api/admin/mock-sheets/add', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ selected: 1, inserted: 1, skipped: 0, results: [{ competition: 'BBB', inserted: 1, tab: 'HEAT', spreadsheetUrl: 'https://sheets.google.test/mock#gid=8' }] }) });
  });
  await page.getByRole('button', { name: 'ซิงค์เข้า Google Sheets' }).first().click();
  await expect(page.getByRole('link', { name: /BBB HEAT · เพิ่ม/ })).toHaveAttribute('href', 'https://sheets.google.test/mock#gid=8');
  expect(sent).toEqual({ kind: 'mock', approvedOnly: false, year: '2569', competition: 'BBB', grade: 'PRIMARY 1', startDate: today, endDate: today });
});

test('admin Excel export contains the filtered past-paper rows', async ({ page }) => {
  const fixture = await createPastPaperFixture();
  await approveApplicationFixture(fixture.id);
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/mock-papers')}&testPersona=admin`);
  await page.getByRole('tab', { name: /รายการซื้อข้อสอบเก่า/ }).click();
  await page.getByLabel('ปีการศึกษา', { exact: true }).selectOption({ label: 'ปี 2026' });
  await page.getByPlaceholder('ค้นหาชื่อผู้สมัคร โรงเรียน เลขใบสมัคร หรือชื่อข้อสอบเก่า').fill(fixture.firstName);
  await expect(page.locator('.admin-mock-table-wrap tbody tr')).toHaveCount(1);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ส่งออก Excel' }).first().click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const sheets = await readXlsxFile(await readFile(await download.path()));
  expect(sheets[0].data).toHaveLength(2);
  expect(sheets[0].data[0]).toHaveLength(18);
  expect(sheets[0].data[1]).toContain(fixture.name);
  expect(sheets[0].data[1][5]).toBe('2026');
  expect(sheets[0].data[1].some((cell) => String(cell).includes(fixture.paperTitle))).toBeTruthy();
});

test('admin report filters count each paper once across exams, rounds and academic years', async ({ page }, testInfo) => {
  const makeRow = (id, source, year, roundType, examIds, paperIds) => ({
    id, source, year, roundType, submitted: '2026-01-02T00:00:00Z', status: 'confirmed', candidate: 'Student ' + id, school: 'Test School',
    competitions: examIds.map(exam => ({ id: exam, short: exam.toUpperCase(), grade: 'PRIMARY 1', roundType })),
    pastPapers: paperIds.map((exam, index) => ({
      id: id + index, competitionId: exam, competitionShort: exam.toUpperCase(), title: 'Past Paper ' + index, name: 'Past Paper ' + index, paperRoundType: roundType, paperYear: 2026, unitPrice: 250, totalPrice: 250, fee: 250,
    })),
  });
  const applications = [
    makeRow('one', 'self', '2569', 'HEAT', ['bbb', 'hkiso'], ['bbb', 'hkiso']),
    makeRow('two', 'school', '2569', 'FINAL', ['bbb'], ['bbb', 'bbb']),
    makeRow('three', 'school', '2568', 'HEAT', ['hkiso'], ['hkiso']),
  ];
  for (let i = 0; i < 12; i++) {
    applications.push({ ...makeRow('pending' + i, 'self', '2569', 'HEAT', ['bbb'], ['bbb']), status: 'pending' });
  }
  await page.route('**/api/admin/applications', route => route.fulfill({ json: { applications } }));
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/mock-papers&testPersona=admin');
  const year = page.getByLabel('ปีการศึกษา', { exact: true });
  await year.selectOption('2569');
  const stats = page.locator('.admin-mock-stat strong');
  await expect(stats).toHaveText(['14', '13', '1', '4']);
  await page.getByRole('tab', { name: /รายการซื้อข้อสอบเก่า/ }).click();
  await expect(year).toHaveValue('2569');
  const groups = page.locator('.paper-totals article');
  const bbb = groups.filter({ hasText: 'BBB' });
  await expect(bbb).toContainText('3 ชุด');
  await expect(bbb).toContainText('฿750');
  await expect(groups.filter({ hasText: 'HKISO' })).toContainText('1 ชุด');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const approved = page.getByRole('checkbox', { name: 'ซิงค์เฉพาะใบสมัครที่อนุมัติแล้ว' });
  const frame = page.locator('[data-past-paper-buyers-table]');
  await expect(frame.locator('tbody tr')).toHaveCount(4);
  await approved.uncheck();
  await expect(frame.locator('tbody tr')).toHaveCount(16);
  await expect.poll(() => frame.evaluate(el => {
    const top = el.getBoundingClientRect().top;
    return [...el.querySelectorAll('tbody tr')].filter(row => row.getBoundingClientRect().bottom <= top + el.clientHeight + 1).length;
  })).toBe(10);
  await frame.scrollIntoViewIfNeeded();
  await frame.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await frame.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await approved.check();
  await expect(frame.locator('tbody tr')).toHaveCount(4);
  await page.screenshot({ path: testInfo.outputPath('paper-groups.png') });
  await page.getByLabel('รายการสอบที่สมัคร', { exact: true }).selectOption('BBB');
  await expect(groups.filter({ hasText: 'HKISO' })).toContainText('1 ชุด');
  await page.getByLabel('รอบสอบที่สมัคร', { exact: true }).selectOption('FINAL');
  const extra = page.getByRole('button', { name: /ตัวกรองเพิ่มเติม/ });
  await expect(page.locator('[data-past-paper-filters] select:visible')).toHaveCount(2);
  await extra.click();
  await page.getByLabel('รายการแข่งขันของข้อสอบเก่า', { exact: true }).selectOption('BBB');
  await extra.click();
  await expect(extra).toHaveAccessibleName('ตัวกรองเพิ่มเติม (1)');
  await extra.click();
  await page.getByLabel('รายการแข่งขันของข้อสอบเก่า', { exact: true }).selectOption('all');
  await extra.click();
  await expect(groups).toHaveCount(1);
  await expect(bbb).toContainText('2 ชุด');
  await expect(bbb).toContainText('฿500');
  await expect(page.locator('.admin-mock-table tbody tr')).toHaveCount(2);
  const sync = page.getByRole('button', { name: 'ซิงค์เข้า Google Sheets' });
  await expect(sync).toBeDisabled();
  for (const [label, day] of [['วันที่เริ่มต้น', 1], ['วันที่สิ้นสุด', 3]]) {
    await page.getByRole('button', { name: new RegExp(label) }).click();
    const calendar = page.getByRole('dialog', { name: 'เลือกวันที่ (ค.ศ.)' });
    await calendar.getByLabel('ปี ค.ศ.').selectOption('2026');
    await calendar.getByLabel('เดือน').selectOption('0');
    await calendar.getByRole('button', { name: day + ' มกราคม 2026', exact: true }).click();
  }
  let sent;
  const result = { startDate: '2026-01-01', endDate: '2026-01-03', inserted: 2, skipped: 0, approvedOnly: true,
    results: [{ competition: 'BBB', tab: 'FINAL', inserted: 2, spreadsheetUrl: 'https://sheets.google.test/papers#gid=1' }] };
  await page.route('**/api/admin/mock-sheets/add', async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: result });
  });
  await page.route('**/api/admin/mock-sheets/history?*', route => route.fulfill({ json: { history: [
    { id: '1', createdAt: '2026-01-04T00:00:00Z', actor: 'Admin A', result },
  ] } }));
  await sync.click();
  expect(sent).toMatchObject({ kind: 'papers', approvedOnly: true, registeredCompetition: 'BBB', round: 'FINAL', startDate: '2026-01-01', endDate: '2026-01-03' });
  await expect(page.locator('.delivery-history')).toContainText('Admin A');
  await expect(page.locator('.delivery-history a')).toHaveAttribute('href', 'https://sheets.google.test/papers#gid=1');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ส่งออก Excel' }).first().click();
  const sheets = await readXlsxFile(await readFile(await (await download).path()));
  expect(sheets[0].data[0]).toHaveLength(18);
  expect(sheets[0].data.slice(1).map(row => `${row[9]} ${row[6]}`)).toEqual(['BBB FINAL', 'BBB FINAL']);
  await page.getByRole('button', { name: 'เลือกช่วงวันที่ถัดไป' }).click();
  await expect(page.getByRole('button', { name: /วันที่เริ่มต้น/ })).toContainText('04/01/2026');
  await expect(page.getByRole('button', { name: /วันที่สิ้นสุด/ })).toContainText('06/01/2026');
  await year.selectOption('2568');
  await expect(groups.filter({ hasText: 'HKISO' })).toContainText('฿250');
  await expect(page.locator('.admin-mock-table tbody tr')).toHaveCount(1);
});

test('admin header search has one focus ring and recent Sheets jobs scroll after ten rows', async ({ page }) => {
  const jobs = Array.from({ length: 17 }, (_, index) => ({
    id: String(index), kind: 'sheets.sync', status: 'completed', created_at: new Date().toISOString(), attempts: index,
  }));
  await page.route('**/api/admin/integrations/status', route => route.fulfill({ json: { queue: { jobs } } }));
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/integrations/sheets&testPersona=admin');
  const search = page.getByRole('searchbox', { name: 'ค้นหาใบสมัคร' });
  await search.focus();
  await expect(search).toHaveCSS('outline-style', 'none');
  await expect(page.getByRole('search')).not.toHaveCSS('box-shadow', 'none');
  await page.getByText('ประวัติการดำเนินการ', { exact: true }).click();
  const list = page.getByRole('region', { name: 'รายการดำเนินการล่าสุด' });
  await expect(list.locator('.activity-row')).toHaveCount(17);
  await list.evaluate(element => element.scrollIntoView({ block: 'center' }));
  await expect(list.locator('.activity-row').nth(9)).toBeInViewport();
  await expect(list.locator('.activity-row').nth(10)).not.toBeInViewport();
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(list.locator('.activity-row').last()).toBeInViewport();
});

test('admin saves a new grade and centre and can choose another open Heat competition', async ({ page }) => {
  const fixture = await createReviewFixture();
  await adminPage(page, fixture.id);
  await page.getByRole('button',{name:'แก้ไขใบสมัคร',exact:true}).click();
  const selected = page.locator('.admin-edit-competition.active');
  await selected.locator('.competition-grade select').selectOption({label:'PRIMARY 2'});
  await selected.locator('.competition-center-field select').selectOption('center-551');
  await page.getByRole('button',{name:'บันทึกการแก้ไข'}).click();
  await expect(page.locator('.review-detail')).toContainText('PRIMARY 2');
  await expect(page.locator('.review-detail')).toContainText('Amnat Charoen');
  await page.getByRole('button',{name:'แก้ไขใบสมัคร',exact:true}).click();
  await selected.getByRole('combobox',{name:/เปลี่ยนรายการสอบ/}).selectOption('hkiso');
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText('HKISO');
  await page.locator('.admin-edit-slip input').setInputFiles({
    name: 'additional.png', mimeType: 'image/png', buffer: await page.screenshot({clip:{x:0,y:0,width:240,height:320}}),
  });
  await page.getByRole('button',{name:'บันทึกการแก้ไข'}).click();
  await expect(page.locator('.review-detail')).toContainText('HKISO HEAT');
  await expect(page.locator('.review-detail')).toContainText('PRIMARY 2');
});

test('admin creates a private replacement link and opens the existing upload page', async ({ page, context }) => {
  const fixture = await createReviewFixture();
  const endpoint = '/api/admin/applications/' + fixture.id + '/slip-link';
  const data = { paymentId: fixture.paymentId };
  await page.goto('/api/auth/google/start?returnTo=/applications&testPersona=candidate');
  expect((await page.request.post(endpoint, { data })).status()).toBe(403);
  await adminPage(page, fixture.id);
  expect((await page.request.post(endpoint, { data })).status()).toBe(409);
  const review = await page.request.patch('/api/admin/applications/' + fixture.id + '/review', {
    data: { ...data, decision: 'slip_issue', reason: 'ภาพไม่ชัด' },
  });
  expect(review.ok()).toBeTruthy();
  const old = await replacementTokenFor(fixture.email);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: 'สร้างลิงก์ใหม่' }).click();
  const dialog = page.getByRole('dialog', { name: 'ลิงก์แนบสลิปใหม่' });
  await expect(dialog).toContainText('ภายใน 3 วัน');
  await expect(dialog).toContainText('ไม่ได้ส่งลิงก์ทางอีเมล');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const link = await dialog.getByRole('textbox').inputValue();
  expect((await page.request.post('/api/slip-replacements/validate', {data:{token:old}})).status()).toBe(410);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async value => { window.copiedLink = value; };
  });
  await dialog.getByRole('button', { name: 'คัดลอกลิงก์' }).click();
  await expect(dialog.getByRole('status')).toHaveText('คัดลอกลิงก์แล้ว');
  expect(await page.evaluate(() => window.copiedLink)).toBe(link);
  const opened = context.waitForEvent('page');
  await dialog.getByRole('link', { name: 'เปิดเพื่อแนบสลิป' }).click();
  const upload = await opened;
  const input = upload.getByLabel('เลือกไฟล์หลักฐานการชำระเงินฉบับใหม่');
  await expect(input).toBeVisible();
  await input.setInputFiles({ name:'manual.png', mimeType:'image/png', buffer:await upload.screenshot() });
  await upload.getByRole('button', { name:'ส่งหลักฐานฉบับใหม่' }).click();
  await expect(upload.locator('.upload-success')).toBeVisible();
  await upload.close();
  await page.reload();
  await expect(page.getByRole('button', {name:'ยืนยันสลิป'})).toBeVisible();
  await expect(page.getByRole('button', {name:'สร้างลิงก์ใหม่'})).toHaveCount(0);
  await page.getByRole('button', { name:'ประวัติการแจ้งปัญหา' }).click();
  const history = page.getByRole('dialog', {name:'ประวัติการแจ้งปัญหา'});
  await expect(history).toContainText('ไม่ได้ส่งอีเมล');
  await expect(history).toContainText('ได้รับสลิปใหม่แล้ว');
});
