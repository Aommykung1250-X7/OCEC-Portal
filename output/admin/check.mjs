import { chromium, webkit } from 'playwright';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const engine = process.argv.includes('webkit') ? webkit : chromium;
const browser = await engine.launch();
const baseURL = 'http://localhost:5190/';
try {
  const page = await browser.newPage({ baseURL, reducedMotion: 'reduce' });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (e) => {
    console.error(e);
    errors.push(e.message);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  await page.goto('/');
  await page.locator('h1').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await mkdir('shots', { recursive: true });
  const widths = [1440, 1366, 1280, 1152, 1024, 961, 900, 820, 768, 744, 720, 600, 430, 390, 375, 360, 320];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : width < 740 ? 844 : 900 });
    await page.waitForTimeout(75);
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      clipped: [
        ...document.querySelectorAll(
          'aside,main section, .metric, .nav-item, .panel-head, .distribution, .controls, header, tr',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className + ' ' + (el.scrollWidth - el.clientWidth)),
      logos: [...document.images].filter((i) => !i.naturalWidth).length,
    }));
    if (metrics.overflow || metrics.clipped.length || metrics.logos) errors.push({ width, ...metrics });
    if ([1440, 1366, 1280, 1024, 768, 390, 320].includes(width))
      await page.screenshot({ path: 'shots/' + width + '.png', fullPage: width === 390 });
  }
  console.log(errors);
  assert.deepEqual(errors, []);
  const el = (s) => page.locator(s);
  const click = (s) => el(s).first().click();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const text = (s) => el(s).first().innerText();
  const count = async (s) => Number((await text(s)).replaceAll(',', ''));
  const desktop = () => page.setViewportSize({ width: 1366, height: 768 });
  await desktop();
  const total = await count('.all strong');
  const pending = await count('.pending strong');
  assert.equal(total, pending + (await count('.issue strong')) + (await count('.confirmed strong')));
  await click('.desktop-toggle');
  assert.ok(await el('.collapsed').count());
  await click('.desktop-toggle');
  await click('.metric.pending');
  assert.equal(await count('#table-title small'), pending);
  await click('.who');
  await el('dialog').waitFor();
  await button('ยืนยันสลิป').click();
  await button('ยืนยันการชำระเงิน').click();
  assert.equal(await count('#table-title small'), pending - 1);
  await click('.who');
  await button('แจ้งปัญหา').click();
  await el('textarea').fill('สลิปไม่ชัด');
  await button('บันทึกปัญหา').click();
  assert.equal(await count('#table-title small'), pending - 2);
  await click('.bell');
  await click('.popover button:last-child');
  assert.equal(await text('tbody .badge'), 'สลิปมีปัญหา');
  await click('.profile');
  await button('รีเซ็ตข้อมูลตัวอย่าง').click();
  await button('รีเซ็ตข้อมูล').click();
  assert.equal(await count('.pending strong'), pending);
  await el('.trend select').selectOption('7');
  assert.equal(await el('.hit').count(), 7);
  await click('.series-keys button:last-child');
  await click('.hit:last-of-type');
  assert.equal(await count('#table-title small'), 94);
  assert.equal(await el('.metrics,.charts').count(),0);
  await button('ภาพรวม').click();
  const examCount=await count('.exam-legend b');
  await click('.exam-legend button');
  assert.equal(await count('#table-title small'), examCount);
  await click('.filter-btn');
  await el('.filters select').first().selectOption('confirmed');
  await button('หน้าถัดไป').click();
  assert.ok((await text('.pages')).startsWith('11'));
  await button('หน้าสุดท้าย').click();
  await button('หน้าแรก').click();
  const filtered = await count('#table-title small');
  await click('.controls .primary');
  const downloading = page.waitForEvent('download');
  await button('ดาวน์โหลด CSV').click();
  const download = await downloading;
  const { readFile } = await import('node:fs/promises');
  assert.equal((await readFile(await download.path(), 'utf8')).split('\n').length, filtered + 1);
  await el('.controls select').selectOption('2025');
  assert.equal(await count('.all strong'), 1842);
  await el('.controls select').selectOption('2026');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('OC26-02486');
  await page.keyboard.press('Enter');
  assert.equal(await count('#table-title small'), 1);
  await el('header input').fill('no matching record');
  await el('header input').press('Enter');
  await el('.empty').waitFor();
  await click('.empty button');
  await page.setViewportSize({ width: 320, height: 700 });
  await el('.filters select').last().selectOption('d0');
  assert.equal(await count('#table-title small'), 139);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click('.mobile-toggle');
  await click('dialog .nav-item[aria-expanded]');
  await click('dialog .sub button');
  assert.equal(await count('#table-title small'), examCount);
  await click('.who');
  assert.equal(await el('dialog').evaluate((d) => d.scrollWidth - d.clientWidth), 0);
  await page.keyboard.press('Escape');
  await click('.mobile-toggle');
  await click('dialog .guide');
  await el('.help').waitFor();
  await button('เข้าใจแล้ว').click();
  await click('.controls .primary');
  await el('.export').waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log(
    engine.name(),
    'OK: 17 widths, status changes, reset, charts, search, pagination, year, CSV, mobile menu & dialogs',
  );
} finally {
  await browser.close();
}
