import { chromium, webkit } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const engine = process.argv.includes('webkit') ? webkit : chromium;
const browser = await engine.launch();
try {
  const page = await browser.newPage({
    baseURL: 'http://localhost:5190/',
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Bangkok',
  });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  page.on('request', (r) => {
    if (r.url().includes('/api/')) errors.push(r.url());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const click = (name) => button(name).click();
  const shot = (name) => page.screenshot({ path: 'shots/' + name + '.png' });
  const desktop = () => page.setViewportSize({ width: 1440, height: 900 });
  await mkdir('shots', { recursive: true });
  await page.goto('/');
  await page.locator('h1').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const go = async (view) => {
    await page.goto('/#' + view);
    await page.locator('.work h1').waitFor();
  };
  for (const view of ['rounds', 'options', 'results', 'final', 'mock', 'sheets']) {
    await desktop();
    await go(view);
    console.log(view, await page.locator('h1').innerText());
    for (const width of [1440, 1280, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: width < 750 ? 844 : 900 });
      await page.waitForTimeout(80);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (overflow > 1) errors.push(view + ' ' + width + ' overflow ' + overflow);
      if ([1440, 390].includes(width)) await shot(view + (width < 750 ? '-small' : ''));
    }
  }
  await desktop();
  await page.goto('/');
  await page.locator('.who').first().click();
  await click('แก้ไขใบสมัคร');
  await page.locator('.admin-edit-application-page').waitFor();
  await shot('edit');
  await page.getByRole('textbox', { name: /^โรงเรียน/ }).fill('โรงเรียนตัวอย่าง');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('edit-small');
  await page.locator('form.admin-edit-layout button[type=submit]').click();
  await shot('edited');
  await page.locator('.review').getByText('โรงเรียนตัวอย่าง', { exact: true }).waitFor();
  await page.locator('.zoom-slip').click();
  await page.locator('.review-slip-demo-image').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.review').waitFor();
  await page.keyboard.press('Escape');
  await desktop();
  await click('รายการใบสมัคร');
  await page.locator('.filter-btn').click();
  await page.locator('.filters select').nth(3).selectOption('Final');
  await page.locator('.who').first().click();
  await click('แก้ไขใบสมัคร');
  const packageFields = page.locator('.admin-edit-competition.active').first();
  await packageFields.scrollIntoViewIfNeeded();
  await shot('edit-final');
  await packageFields.getByRole('radio', { name: /Full Student/ }).check();
  assert.equal(await page.locator('.admin-edit-pay-now strong').innerText(), '฿1,450');
  await click('เพิ่ม Guest');
  const guest = page.locator('.final-guest-row');
  await guest.locator('input').first().fill('Jane');
  await guest.locator('input').last().fill('Example');
  await guest.locator('select').selectOption('L');
  assert.equal(await page.locator('.admin-edit-pay-now strong').innerText(), '฿2,700');
  await page.locator('.admin-edit-slip input').setInputFiles('shots/edit.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await packageFields.scrollIntoViewIfNeeded();
  await shot('edit-final-small');
  await page.locator('form.admin-edit-layout button[type=submit]').click();
  await shot('final-saved');
  await page.locator('.review').getByText('Full Student', { exact: true }).waitFor();
  await page.locator('.zoom-slip').click();
  await page.locator('img.slip-img').waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('Jane Example · L').waitFor();
  await click('แก้ไขใบสมัคร');
  assert.equal(await page.locator('.admin-edit-pay-now strong').innerText(), '฿0');
  await page.locator('.admin-edit-footer').getByText('ยกเลิก').click();
  await page.locator('.review').waitFor();
  await page.keyboard.press('Escape');
  await desktop();
  await go('rounds');
  await click('สร้างรายการสอบประจำปี');
  await page.locator('.work-pop select').selectOption('bbb');
  await click('สร้างรายการสอบ');
  assert.equal(await page.locator('.round-card').count(), 3);
  await page.locator('.exam-tabs button').first().click();
  await page.locator('.round-title select').selectOption('2026');
  await click('แก้ไขรอบสอบ');
  await shot('round-edit');
  await click('บันทึกร่าง');
  await page.locator('.work-pop').waitFor({ state: 'hidden' });
  await go('options');
  await click('เพิ่มบัญชี');
  for (const [label, value] of [
    ['ธนาคาร', 'ตัวอย่าง'],
    ['ชื่อบัญชี', 'บัญชีทดสอบ'],
    ['เลขที่บัญชี', '1234567890'],
  ])
    await page.locator('.work-pop').getByLabel(label, { exact: true }).fill(value);
  await click('บันทึก');
  await page.locator('.ledger').getByText('บัญชีทดสอบ').waitFor();
  const download = async (name) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click(name)]);
    return {
      name: file.suggestedFilename(),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await readFile(await file.path()),
    };
  };
  await click('นำเข้าข้อมูลสอบ');
  const exam = page.getByRole('combobox', { name: 'รายการสอบ', exact: true });
  const round = page.getByRole('combobox', { name: 'รอบสอบ', exact: true });
  const year = page.getByRole('combobox', { name: 'ปีการศึกษา', exact: true });
  assert.equal(await page.locator('.nav-item.current').innerText(), 'นำเข้าข้อมูลสอบ');
  await exam.selectOption('bbb');
  await click('เลขประจำตัว Final');
  await round.selectOption('FINAL_X');
  await click('ผลสอบ');
  assert.equal(await round.inputValue(), 'HEAT');
  await round.selectOption('FINAL_X');
  await click('เลขประจำตัว Final');
  assert.equal(await exam.inputValue(), 'bbb');
  assert.equal(await round.inputValue(), 'FINAL_X');
  assert.deepEqual(await round.locator('option').allTextContents(), ['Final', 'Final X']);
  await year.selectOption('2025');
  await click('ผลสอบ');
  assert.equal(await year.inputValue(), '2025');
  assert.equal(await round.inputValue(), 'FINAL_X');
  await round.selectOption('HEAT');
  await page.goBack();
  await page
    .locator('.import-modes button[aria-pressed=true]')
    .filter({ hasText: 'เลขประจำตัว Final' })
    .waitFor();
  await page.goForward();
  await page.locator('.import-modes button[aria-pressed=true]').filter({ hasText: 'ผลสอบ' }).waitFor();
  await year.selectOption('2026');
  await exam.selectOption('timo');
  for (const [view, action] of [
    ['results', 'ประกาศผลสอบ'],
    ['final', 'บันทึกเลขประจำตัวสอบ'],
  ]) {
    if (view === 'final') await click('เลขประจำตัว Final');
    const file = await download('ดาวน์โหลดไฟล์ตัวอย่าง');
    if (view === 'results') {
      const csv =
        'CANDIDATE NO,GRADE,SCHOOL NAME,CANDIDATE NAME,AWARD\n123,P1,School,Jane,GOLD\n123,P1,School,James,GOLD';
      await page
        .locator('.upload input')
        .setInputFiles({ name: 'duplicate.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await page.getByText(/พบเลขประจำตัวสอบซ้ำ/).waitFor();
      assert.ok(await button(action).isDisabled());
    }
    await page.locator('.upload input').setInputFiles(file);
    await page.locator('.switches').waitFor();
    await shot(view + '-upload');
    if (view === 'results') {
      await click('เลขประจำตัว Final');
      assert.equal(await round.inputValue(), 'FINAL');
      assert.equal(await page.locator('.ledger').count(), 0);
      assert.ok(await button('บันทึกเลขประจำตัวสอบ').isDisabled());
      await click('ผลสอบ');
      assert.equal(await round.inputValue(), 'HEAT');
      await page.getByText(file.name, { exact: true }).waitFor();
    }
    console.log(view, await page.locator('.work [role=alert],.switches').allInnerTexts());
    while (await button('เลือกใบสมัคร').count()) {
      assert.equal(await button(action).isDisabled(), true);
      await click('เลือกใบสมัคร');
      await page.locator('.work-pop select').selectOption({ index: 1 });
      await click('ใช้ข้อมูลจากใบสมัคร');
    }
    await click(action);
    await click('ยืนยัน' + action);
    await page.locator('.upload.locked').waitFor();
  }
  await click('ผลสอบ');
  await page.locator('.upload.locked').waitFor();
  assert.ok(await button('ประกาศผลสอบ').isDisabled());
  await go('mock');
  await click('ข้อสอบเก่า');
  assert.ok((await download('ส่งออก Excel')).buffer.length > 500);
  await go('sheets');
  await click('ซิงก์ใบสมัครที่ยืนยันแล้ว');
  await page.getByText('ซิงก์ใบสมัครปี 2026', { exact: true }).waitFor();
  await shot('synced');
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    'OK: five pages, linked import tabs, six widths, edit, draft, account, workbook round-trips, mock export & simulated sync',
  );
} finally {
  await browser.close();
}
