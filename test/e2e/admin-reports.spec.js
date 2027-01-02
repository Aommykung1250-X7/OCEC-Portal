import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('dashboard opens real filtered records, exports only the selection and opens the correct review', async ({
  page,
}) => {
  const self = await createReviewFixture({ source: 'self', roundId: 'bbb-heat-2569' });
  const school = await createReviewFixture({ source: 'school', roundId: 'hkiso-heat-2569' });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await page.getByLabel('ปีการศึกษา', { exact: true }).selectOption('2026');
  await page.locator('.metric.pending').click();
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  await expect(page.locator('.records')).toContainText(school.name);
  await expect(page.locator('.charts')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('searchbox', { name: 'ค้นหาใบสมัคร' });
  await expect(search).toBeFocused();
  await search.fill(self.name);
  await search.press('Enter');
  await expect(page.locator('.records tbody tr')).toHaveCount(1);
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  await page.getByLabel(/ตามตัวกรองที่เลือก/).check();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ดาวน์โหลด CSV' }).click();
  const csv = await readFile(await (await download).path(), 'utf8');
  expect(csv).toContain(self.id);
  expect(csv).not.toContain(school.id);
  await page.locator('button.who').click();
  await expect(page).toHaveURL(new RegExp('/portal-admin/applications/' + self.id + '$'));
  await expect(page.locator('.review-detail .person h3')).toHaveText(self.name);
  await page.goBack();
  await expect(page.locator('.records tbody tr')).toHaveCount(1);
});

test('report selection, drag order, preview and Excel work with Google offline', async ({ page }) => {
  const record = await createReviewFixture();
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/registrations&testPersona=admin');
  await page.route('**/api/admin/google-workspace/**', (route) => route.abort());
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  const dialog = page.getByRole('dialog', { name: 'ส่งออกรายงาน' });
  await dialog.getByLabel('รูปแบบรายงาน').selectOption('รายชื่อออกเลข FINAL');
  await dialog.getByRole('combobox', { name: 'รอบสอบ', exact: true }).selectOption('Heat');
  await dialog.getByRole('combobox', { name: 'สถานะใบสมัคร', exact: true }).selectOption('all');
  const table = dialog.getByRole('table', { name: 'ลำดับคอลัมน์' });
  const publication = dialog.getByRole('checkbox', { name: 'การเผยแพร่เทมเพลตแสดงความยินดี' });
  await publication.check();
  await expect(dialog.locator('.oc-preview th').last()).toHaveText('การเผยแพร่เทมเพลตแสดงความยินดี');
  await publication.uncheck();
  await expect(table.locator('tr')).toHaveCount(4);
  await table.locator('tr').nth(3).dragTo(table.locator('tr').first());
  await expect(table.locator('tr').first()).toContainText('ระดับชั้น');
  await expect(dialog.locator('.oc-preview th')).toHaveText([
    'ระดับชั้น',
    'ชื่อ (ภาษาอังกฤษ)',
    'นามสกุล (ภาษาอังกฤษ)',
    'โรงเรียน',
  ]);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(dialog.locator('.oc-preview th').last()).toBeVisible();
  await table.getByRole('button', { name: 'เลื่อนระดับชั้นลง' }).click();
  await expect(table.locator('tr').nth(1)).toContainText('ระดับชั้น');
  await table.getByRole('button', { name: 'เลื่อนระดับชั้นขึ้น' }).click();
  expect(await dialog.evaluate((d) => d.scrollWidth)).toBeLessThanOrEqual(320);
  const name = 'QA-' + record.firstName;
  await dialog.getByLabel('ชื่อรูปแบบ').fill(name);
  const save = dialog.getByRole('button', { name: 'บันทึกรูปแบบ', exact: true });
  await save.click();
  const confirm = page.getByRole('dialog', { name: 'ยืนยันการบันทึกรูปแบบ' });
  await expect(confirm.locator('li')).toHaveText(['ระดับชั้น', 'ชื่อ (ภาษาอังกฤษ)', 'นามสกุล (ภาษาอังกฤษ)', 'โรงเรียน']);
  expect(await confirm.evaluate(d => d.scrollWidth)).toBeLessThanOrEqual(320);
  await confirm.getByText('ยกเลิก').click();
  await page.setViewportSize({ width: 1280, height: 850 });
  await save.click();
  await confirm.getByText('ยืนยันการบันทึก', { exact: true }).click();
  await expect(dialog.getByLabel('รูปแบบรายงาน')).toHaveValue(name);
  await page.reload();
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  const round = dialog.getByRole('combobox', { name: 'รอบสอบ', exact: true });
  await round.selectOption('Heat');
  await dialog.getByText('รูปแบบที่บันทึก', { exact: true }).click();
  const library = page.getByRole('dialog', { name: 'รูปแบบที่บันทึก' });
  await library.getByLabel('ค้นหารูปแบบ').fill(name);
  await library.getByText('เรียกใช้รูปแบบนี้').click();
  await expect(round).toHaveValue('Heat');
  await expect(table.locator('tr')).toHaveCount(4);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'ดาวน์โหลด Excel' }).click();
  const { default: read } = await import('read-excel-file/node');
  const [sheet] = await read(await (await download).path());
  expect(sheet.data[0]).toEqual(['ระดับชั้น', 'ชื่อ (ภาษาอังกฤษ)', 'นามสกุล (ภาษาอังกฤษ)', 'โรงเรียน']);
  expect(sheet.data).toContainEqual(['PRIMARY 1', record.firstName, 'Student', record.schoolName]);
  expect(sheet.data.every((row) => row.length === 4)).toBeTruthy();
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  await dialog.getByText('รูปแบบที่บันทึก', { exact: true }).click();
  await library.locator('.oc-template-item').filter({ hasText: name }).getByText('เรียกใช้รูปแบบนี้').click();
  await dialog.getByRole('checkbox', { name: 'รายการสอบ', exact: true }).check();
  await expect(table.locator('tr')).toHaveCount(5);
  const csvDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'ดาวน์โหลด CSV' }).click();
  const csv = await readFile(await (await csvDownload).path(), 'utf8');
  expect(csv.split('\n')[0]).toContain('รายการสอบ');
  const saved = await (await page.request.get('/api/admin/reports/templates')).json();
  expect(saved.templates.find(t => t.name === name).columns).toEqual(['grade', 'first', 'last', 'school']);
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  await dialog.getByText('ประวัติการส่งออก').click();
  await expect(dialog.locator('summary').nth(1)).toContainText('QA-' + record.firstName);
});

test('both local portal fonts preload and load after refresh', async ({ page }) => {
  await page.goto('/');
  await page.reload();
  await expect(page.locator('link[rel=preload][as=font]')).toHaveCount(2);
  await expect
    .poll(() =>
      page.evaluate(async () =>
        Promise.all(
          [
            ['Manrope', 'OCEC'],
            ['Noto Sans Thai', 'หน้าแรก'],
          ].map(async ([font, sample]) =>
            (await document.fonts.load('16px "' + font + '"', sample)).some((f) => f.status === 'loaded'),
          ),
        ),
      ),
    )
    .toEqual([true, true]);
});

test('team formats support editing, conflict protection and confirmed deletion', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/registrations&testPersona=admin');
  const url = '/api/admin/reports/templates';
  const name = 'Team ' + Date.now();
  const request = page.request;
  const response = await request.post(url, { data: { name, columns: ['first', 'last'] } });
  expect(response.ok()).toBeTruthy();
  const original = await response.json();
  expect((await request.post(url, { data: { name, columns: ['last'] } })).status()).toBe(409);
  expect((await request.post(url, { data: { name: 'invalid', columns: ['unknown'] } })).status()).toBe(400);
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  const open = page.getByRole('button', { name: 'รูปแบบที่บันทึก' });
  await page.setViewportSize({ width: 320, height: 800 });
  await open.click();
  const row = page.locator('.oc-template-item').filter({ hasText: name });
  await expect(row).toBeVisible();
  expect(await page.getByRole('dialog', { name: 'รูปแบบที่บันทึก' }).evaluate(d => d.scrollWidth)).toBeLessThanOrEqual(320);
  await row.getByText('แก้ไข').click();
  await page.getByLabel('ชื่อรูปแบบ').fill(name + ' updated');
  await page.getByRole('checkbox', { name: 'โรงเรียน', exact: true }).check();
  await page.getByText('บันทึกทับรูปแบบ').click();
  await page.getByText('ยืนยันการบันทึก', { exact: true }).click();
  await expect(page.getByText('บันทึกรูปแบบให้ทีมแล้ว')).toBeVisible();
  const list = async () => (await (await request.get(url)).json()).templates.find(t => t.id === original.id);
  expect(await list()).toEqual({ ...original, revision: 2, name: name + ' updated', columns: ['first', 'last', 'school'] });
  expect((await request.delete(url + '/' + original.id, { data: { revision: 1 } })).status()).toBe(409);
  await open.click();
  await row.getByText('ลบ', { exact: true }).click();
  await page.getByText('ยืนยันการลบ', { exact: true }).click();
  await expect(row).toHaveCount(0);
  expect(await list()).toBeUndefined();
});

test('result roster uses one row per exam, includes all channels and fits the report dialog', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/registrations&testPersona=admin');
  await page.locator('main').getByRole('button', { name: 'ส่งออกรายงาน' }).click();
  const dialog = page.getByRole('dialog', { name: 'ส่งออกรายงาน' });
  const preset = dialog.getByLabel('รูปแบบรายงาน');
  await dialog.getByRole('combobox', { name: 'ช่องทางสมัคร', exact: true }).selectOption('กลุ่ม');
  await dialog.getByLabel('การแยกแถว').selectOption('application');
  const request = page.waitForRequest(req => req.url().endsWith('/reports/preview') &&
    req.postDataJSON()?.name === 'รายชื่อสำหรับจับคู่ผลสอบ');
  await preset.selectOption('รายชื่อสำหรับจับคู่ผลสอบ');
  expect((await request).postDataJSON()).toMatchObject({
    mode: 'item', filters: { source: 'all' }, columns: ['number', 'full', 'school', 'grade'],
  });
  await expect(dialog.getByLabel('การแยกแถว')).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'ช่องทางสมัคร', exact: true })).toHaveCount(0);
  const grid = dialog.locator('.oc-grid');
  for (const [width, rows] of [[1280, 3], [660, 4], [390, 7]]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await grid.evaluate(el => new Set([...el.children].map(x => x.offsetTop)).size)).toBe(rows);
  }
  await preset.selectOption('สรุปใบสมัคร');
  await expect(dialog.getByLabel('การแยกแถว')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'ช่องทางสมัคร', exact: true })).toBeVisible();
});
