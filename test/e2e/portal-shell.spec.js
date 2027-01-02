import { expect, test } from '@playwright/test';
import { nextApplicationStep } from './application-steps.js';
import { closeFixtures, createSchoolFinalFixture, withExamDates, withHeatYear } from './fixtures.js';

test.afterAll(closeFixtures);

async function mockHomepageExamYears(page) {
  await page.clock.setFixedTime(new Date('2027-01-25T05:00:00Z'));
  await page.route('**/api/catalog', async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    await route.fulfill({ response, json: { ...catalog, competitions: [
      { id: 'timo', short: 'TIMO', name: 'TIMO' },
      { id: 'hkimo', short: 'HKIMO', name: 'HKIMO' },
      { id: 'bbb', short: 'BBB', name: 'BBB' },
      { id: 'hkiso', short: 'HKISO', name: 'HKISO' },
    ], exams: [
      {
        id: 'timo-heat-title-test', competitionId: 'timo', roundType: 'HEAT', year: '2027',
        isOpen: true, scheduleConfirmed: true, openDate: '2027-01-23', closeDate: '2027-01-30', examDate: '2027-02-07',
        centerIds: ['test-center'], prices: { paperBased: 755, onlineExam: 655 },
      },
      { id: 'hkimo-final-title-test', competitionId: 'hkimo', roundType: 'FINAL', year: '2027' },
      { id: 'bbb-final-x-title-test', competitionId: 'bbb', roundType: 'FINAL_X', year: '2027', finalManuallyClosed: true, closeDate: '2027-01-30' },
      { id: 'hkiso-heat-previous-year', competitionId: 'hkiso', roundType: 'HEAT', year: '2569' },
    ] } });
  });
}

test('homepage card titles show the configured round and years sort chronologically across calendars', async ({ page }) => {
  await mockHomepageExamYears(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');
  const yearSelect = page.locator('#open-exams .home-year-select');
  await expect(yearSelect).toHaveValue('2027');
  await expect(yearSelect).toHaveCSS('background-position', 'calc(100% - 14px) 50%');
  await expect(yearSelect.locator('option')).toHaveText(['ปีการศึกษา 2027', 'ปีการศึกษา 2026']);
  await expect(yearSelect.locator('option:checked')).toHaveText('ปีการศึกษา 2027');
  const titles = page.locator('#open-exams .home-round-code');
  for (const title of ['TIMO HEAT 2027', 'HKIMO FINAL 2027', 'BBB FINAL X 2027', 'HKISO']) {
    await expect(titles.filter({ hasText: new RegExp(`^${title}$`) })).toHaveCount(1);
  }
  await expect(page.locator('.flight-feature-name strong')).toHaveText('TIMO HEAT 2027');
  await expect(page.locator('.flight-year')).toContainText('ปีการศึกษา 2027');
  await expect(page.locator('.flight-feature')).not.toContainText('Paper / Online');
  const heatCard = page.locator('#open-exams .home-round-card').filter({ hasText: 'TIMO HEAT 2027' });
  const finalCard = page.locator('#open-exams .home-round-card').filter({ hasText: 'HKIMO FINAL 2027' });
  await expect(heatCard.locator('.home-round-badge')).toHaveText('เปิดรับสมัคร');
  await expect(finalCard.locator('.home-round-badge')).toHaveText('ยังไม่เปิดรับสมัคร');
  const manuallyClosed = page.locator('#open-exams .home-round-card').filter({ hasText: 'BBB FINAL X 2027' });
  await expect(manuallyClosed.locator('.home-round-badge')).toHaveText('ปิดรับสมัคร');
  for (const [card, round] of [[heatCard, 'HEAT ROUND'], [finalCard, 'FINAL ROUND'], [manuallyClosed, 'FINAL X ROUND']]) {
    const tag = card.locator('.home-round-type');
    await expect(tag).toHaveText(round, { timeout: 1500 });
    const status = await card.locator('.home-round-badge').boundingBox();
    const label = await tag.boundingBox();
    expect(label.x).toBeGreaterThan(status.x + status.width);
    expect(Math.abs(label.y - status.y)).toBeLessThan(5);
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  const badgeColor = card => card.locator('.home-round-badge').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(await badgeColor(manuallyClosed)).not.toBe(await badgeColor(finalCard));
  await expect(manuallyClosed.getByRole('button')).toHaveCount(0);
  await expect(heatCard.locator('.home-round-registration-dates')).toHaveText('23 ม.ค. 2027 - 30 ม.ค. 2027');
  await expect(heatCard.locator('.home-round-date-row')).toContainText('วันสอบ 7 ก.พ. 2027');
  await expect(finalCard.locator('.home-round-registration')).toHaveCount(0);
  await expect(page.locator('#open-exams .home-round-card').getByText(/ปี \d{4} \/ รอบ/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('homepage exam cards show full English competition names', async ({ page }) => {
  await page.route('**/api/catalog', async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    await route.fulfill({ response, json: { ...catalog, exams: [] } });
  });
  const names = [
    'Thailand International Mathematical Olympiad',
    'Big Bay Bei Mathematical Olympiad',
    'Hong Kong International Mathematical Olympiad',
    'Hong Kong International Science Olympiad',
    'Hong Kong International Computational Olympiad',
  ];

  await page.goto('/');
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const headings = page.locator('#open-exams').getByRole('heading', { level: 3 });
    for (const name of names) {
      await expect(headings.filter({ hasText: name }).first()).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('header and footer help open the configured LINE OA safely', async ({ page }) => {
  await page.goto('/');
  const links = page.getByRole('link', { name: /ศูนย์ช่วยเหลือ/ });
  await expect(links).toHaveCount(1);
  await expect(links.first()).toHaveAttribute('href', 'https://lin.ee/3hzFg1z');
  await expect(links.first()).toHaveAttribute('target', '_blank');
  await expect(links.first()).toHaveAttribute('rel', 'noopener noreferrer');
  await page.goto('/status');
  await expect(page.getByRole('link', { name: /ศูนย์ช่วยเหลือ/ })).toHaveAttribute('href', 'https://lin.ee/3hzFg1z');
});

test('exam schedule reflects catalog date and year after reload', async ({ page }) => {
  await withExamDates({ all: '2027-01-23' }, async () => {
    await page.goto('/');
    const heatDate = page.locator('#open-exams .home-round-card').filter({ has: page.locator('.home-round-code').filter({ hasText: / HEAT \d{4}$/ }) }).locator('.home-round-date-row').first();
    await expect(heatDate).toContainText('23 ม.ค. 2027');
    await page.reload();
    await expect(heatDate).toContainText('23 ม.ค. 2027');
  });
});

test('schedule with no exam date shows an honest unscheduled state', async ({ page }) => {
  await withExamDates({ all: null }, async () => {
    await page.goto('/');
    const cards = page.locator('#open-exams .home-round-card').filter({ has: page.locator('.home-round-code').filter({ hasText: / HEAT \d{4}$/ }) }).locator('.home-round-date-row');
    await expect(cards.first()).toContainText('รอประกาศกำหนดการ');
    await expect(cards.first()).not.toContainText('13 ธันวาคม 2026');
  });
});

test('homepage actions open the application and status routes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'เข้าสู่การสมัครสอบรอบ HEAT', exact: true }).click();
  await expect(page).toHaveURL(/\/apply$/);
  await expect(page.getByRole('radio', { name: /สมัครแบบบุคคล/ })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('radio', { name: /สมัครแบบกลุ่ม/ }).check();
  await nextApplicationStep(page);
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบเพื่อกรอกข้อมูลผู้สมัคร' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบด้วย Google' })).toBeVisible();

  await page.goto('/');
  await page.getByRole('region', { name: /ก้าวแรกของคุณ/ }).getByRole('button', { name: 'ตรวจสอบสถานะใบสมัคร', exact: true }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
});

test('homepage shortcuts work with reduced motion and the application guide remains readable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const guide = page.locator('#how-to-apply');
  await guide.scrollIntoViewIfNeeded();
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await expect(guide.getByRole('heading').first()).toHaveCSS('opacity', '1');
  const shortcuts = page.getByRole('navigation', { name: 'ทางลัดบริการหลัก' });
  await expect(shortcuts.getByRole('button')).toHaveCount(3);
  await shortcuts.getByRole('button', { name: /ผลสอบ/ }).click();
  await expect(page).toHaveURL(/\/results$/);
  await expect(page.locator('#results-exam-round')).toBeVisible();
});

test('desktop public navigation tracks the current route and underlines its tab', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'เมนูหน้าเว็บ' });
  const indicator = nav.locator('.pc-desktop-nav-indicator');

  for (const [label, path] of [['หน้าแรก', '/'], ['ผลสอบ', '/results'], ['ตรวจสอบสถานะ', '/status'], ['หน้าแรก', '/']]) {
    const tab = nav.getByRole('button', { name: label, exact: true });
    await tab.click();
    await expect(page).toHaveURL(new RegExp(path + '$'));
    await expect(nav.locator('[aria-current="page"]')).toHaveText(label);
    await expect(indicator).toHaveCSS('opacity', '1');
    await expect.poll(async () => {
      const [line, button] = await Promise.all([indicator.boundingBox(), tab.boundingBox()]);
      return Math.abs(line.x - button.x) < 2 && Math.abs(line.width - button.width) < 2;
    }).toBe(true);
  }
});

test('homepage marks open rounds and scrolls the exam carousel in both directions', async ({ page }) => {
  await mockHomepageExamYears(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const rounds = page.locator('#open-exams');
  await expect(rounds.locator('.home-round-card.is-open .home-round-badge').first()).toHaveText('เปิดรับสมัคร');
  const track = rounds.locator('.home-rounds-track');
  const previous = rounds.getByRole('button', { name: 'เลื่อนไปทางซ้าย' });
  const next = rounds.getByRole('button', { name: 'เลื่อนไปทางขวา' });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect.poll(() => track.evaluate((element) => element.scrollLeft)).toBeGreaterThan(100);
  await previous.click();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
});

test('homepage with no open rounds still lists competitions and offers status lookup', async ({ page }) => {
  await page.route('**/api/catalog', async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    await route.fulfill({ response, json: { ...catalog, exams: [] } });
  });

  await page.goto('/');
  const rounds = page.locator('#open-exams');
  await expect(rounds.locator('.home-round-card').first()).toBeVisible();
  await expect(rounds.locator('.home-round-badge').first()).toHaveText('ยังไม่เปิดรับสมัคร');
  const actions = page.locator('.registration-actions');
  const notice = actions.getByRole('status');
  await expect(notice).toHaveText('ติดตามประกาศการเปิดรับสมัครได้ทาง Facebook : OCEC TH');
  await expect(notice.getByRole('link')).toHaveAttribute('href', 'https://www.facebook.com/OCECTH');
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await notice.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    for (const round of ['HEAT', 'FINAL']) {
      const button = actions.getByRole('button', { name: 'เข้าสู่การสมัครสอบรอบ ' + round });
      await expect(button).toBeDisabled();
      expect((await button.boundingBox()).y).toBeGreaterThan(box.y + box.height);
    }
  }
  const openFilter = rounds.getByRole('button', { name: 'เฉพาะรอบที่เปิดรับ' });
  await openFilter.click();
  await expect(rounds.getByRole('heading', { name: 'ขณะนี้ยังไม่มีรอบสอบที่เปิดรับสมัคร' })).toBeVisible();
  await expect(rounds.locator('.home-round-card')).toHaveCount(0);
  await rounds.getByRole('button', { name: 'ดูรายการสอบทั้งหมด' }).click();
  await expect(openFilter).toHaveAttribute('aria-pressed', 'false');
  await expect(rounds.locator('.home-round-card').first()).toBeVisible();
  await openFilter.click();
  await rounds.getByRole('button', { name: 'ตรวจสอบสถานะใบสมัคร', exact: true }).click();
  await expect(page).toHaveURL(/\/status$/);
  await expect(page.getByRole('heading', { name: 'ตรวจสอบสถานะใบสมัคร' })).toBeVisible();
});

test('homepage populated and empty layouts fit mobile and desktop viewports', async ({ page }) => {
  const viewports = [
    { width: 320, height: 800 },
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ];

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('region', { name: /ก้าวแรกของคุณ/ })).toBeVisible();
    await expect(page.locator('.home-round-card').first()).toBeVisible();
    await expect(page.locator('#how-to-apply')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await page.getByRole('button', { name: 'เข้าสู่การสมัครสอบรอบ HEAT', exact: true }).evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  }

  await page.route('**/api/catalog', async (route) => {
    const response = await route.fetch();
    const catalog = await response.json();
    await route.fulfill({ response, json: { ...catalog, exams: [], competitions: [] } });
  });

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'ยังไม่มีรายการสอบในปีการศึกษานี้' })).toBeVisible();
    await expect(page.locator('.home-round-card')).toHaveCount(0);
    await expect(page.locator('#how-to-apply')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('admin round labels follow the catalog academic year', async ({ page }) => {
  await withHeatYear('2570', async () => {
    await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/dashboard')}&testPersona=admin`);
    await expect(page.locator('.topbar-round')).toHaveText('รอบสอบ 2027');
    await expect(page.locator('.round-switch')).toHaveCount(0);
  });
});

test('admin dashboard fits 320, 390, and 1280 pixel viewports', async ({ page }) => {
  for (const viewport of [
    { width: 320, height: 800 },
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/dashboard')}&testPersona=admin`);
    await expect(page.locator('.admin-home-page')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('wide admin navigation stays open until its keyboard-operated toggle is used', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  const sidebar = page.locator('.sidebar');
  const header = page.locator('header');
  const dashboardLink = sidebar.getByRole('link', { name: 'ภาพรวมผู้ดูแลระบบ', exact: true });
  const dashboardLabel = dashboardLink.getByText('ภาพรวมผู้ดูแลระบบ', { exact: true });
  await header.getByRole('button', { name: 'ย่อแถบเมนู' }).click({ timeout: 4000 });
  const expand = header.getByRole('button', { name: 'ขยายแถบเมนู' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expect(dashboardLabel).toBeHidden();

  await expand.press('Enter', { timeout: 4000 });
  await expect(header.getByRole('button', { name: 'ย่อแถบเมนู' })).toHaveAttribute('aria-expanded', 'true');
  await expect(dashboardLabel).toBeVisible();

  await page.getByRole('heading', { name: 'ภาพรวมผู้ดูแลระบบ' }).click({ timeout: 4000 });
  const collapse = header.getByRole('button', { name: 'ย่อแถบเมนู' });
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await collapse.press('Enter', { timeout: 4000 });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  await expect(dashboardLabel).toBeHidden();
});

test('mobile admin navigation opens as a drawer and closes from the scrim', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/dashboard')}&testPersona=admin`);

  const sidebar = page.locator('.sidebar');
  const scrim = page.locator('.sidebar-scrim');
  await expect(sidebar.locator('.round-switch')).toHaveCount(0);
  await expect(scrim).toBeHidden();
  await page.getByRole('button', { name: 'เปิดเมนู' }).click();
  await expect(scrim).toBeVisible();
  await expect(sidebar).toBeInViewport();

  await scrim.click({ position: { x: 380, y: 400 } });
  await expect(scrim).toBeHidden();
});

test('login dialog opens, supports Escape, and restores focus to its trigger', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByRole('banner').getByRole('button', { name: 'เข้าสู่ระบบ', exact: true });
  await trigger.click();

  const dialog = page.getByRole('dialog', { name: 'เข้าสู่ระบบ OCEC Portal' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'เข้าสู่ระบบด้วย Google' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('authenticated account menu opens and closes on outside press', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await page.getByRole('button', { name: 'เข้าสู่ระบบด้วย Google' }).click();

  const trigger = page.getByRole('button', { name: /^บัญชีผู้ใช้/ });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const menu = page.locator('#account-menu-panel');
  await expect(menu).toBeVisible();

  await page.locator('#homepage-title').click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toHaveCount(0);
});

test('on mobile the top header stays in place and the bottom navigation reveals on upscroll and route change', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const header = page.getByRole('banner');
  const nav = page.getByRole('navigation', { name: 'เมนูหลักมือถือ' });
  await expect(nav).toHaveAttribute('data-nav-hidden', 'false');
  await page.mouse.move(160, 310);
  await page.mouse.wheel(0, 500);
  await expect(nav).toHaveAttribute('data-nav-hidden', 'true');
  await expect.poll(async () => Math.round((await header.boundingBox()).y)).toBe(0);
  await page.mouse.wheel(0, -100);
  await expect(nav).toHaveAttribute('data-nav-hidden', 'false');
  await nav.getByRole('button', { name: 'ผลสอบ', exact: true }).click();
  await expect(page).toHaveURL(/\/results$/);
  await expect(nav).toHaveAttribute('data-nav-hidden', 'false');
  await expect(nav.getByRole('button', { name: 'ผลสอบ', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('public header and login dialog fit 320, 390, and 1280 pixel viewports', async ({ page }) => {
  for (const viewport of [
    { width: 320, height: 800 },
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('banner')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByRole('banner').getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'เข้าสู่ระบบ OCEC Portal' });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth;
    })).toBe(true);
  }
});

test('public footer fits 320, 390, and 1280 pixel viewports', async ({ page }) => {
  for (const viewport of [
    { width: 320, height: 800 },
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    await footer.scrollIntoViewIfNeeded();
    await expect(footer).toBeVisible();
    const credit = footer.getByRole('link', { name: 'UIcons by Flaticon' });
    await expect(credit).toBeVisible();
    await expect(credit).toHaveAttribute('href', 'https://www.flaticon.com/uicons');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('admin overview metrics, review navigation and exam import tabs use the live portal routes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await expect(page.locator('.admin-live-metric')).toHaveCount(4);
  await expect(page.locator('.admin-live-metric .today')).toHaveCount(4);
  await expect(page.locator('.admin-live-metric svg:not(.lucide)')).toHaveCount(0);
  for (const days of [14, 7, 30]) {
    await page.getByRole('combobox', { name: 'ช่วงเวลาแนวโน้มการสมัคร' }).selectOption(String(days));
    await expect(page.locator('.admin-live-day')).toHaveCount(days);
    await expect(page.locator('.trend .curves')).toBeVisible();
    await expect(page.locator('.trend .series-line')).toHaveCount(2);
  }

  await page.getByRole('button', { name: 'รายการใบสมัคร', exact: true }).click();
  await expect(page).toHaveURL(/\/portal-admin\/registrations$/);
  await expect(page.locator('.records')).toBeVisible();
  await expect(page.locator('.admin-live-metrics')).toHaveCount(0);
  await page.getByRole('link', { name: 'นำเข้าข้อมูลสอบ', exact: true }).click();
  const tabs = page.getByRole('navigation', { name: 'นำเข้าข้อมูลสอบ' });
  await tabs.getByRole('button', { name: 'เลขประจำตัว Final', exact: true }).click();
  await expect(page).toHaveURL(/\/portal-admin\/final-ids$/);
  await tabs.getByRole('button', { name: 'ผลสอบ', exact: true }).click();
  await expect(page).toHaveURL(/\/portal-admin\/results$/);
});

test('admin import keeps scope across tabs and provides workbook templates', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/results&testPersona=admin');
  const year = page.getByRole('combobox', { name: 'ปีการศึกษา', exact: true });
  const competition = page.getByRole('combobox', { name: 'รายการสอบ', exact: true });
  await year.selectOption('2026');
  await competition.selectOption('bbb');
  const resultTargets = page.getByLabel('เลือกรายการสอบและรอบเพื่อนำเข้าผลสอบ');
  await expect(resultTargets.locator('option[value="bbb-heat-2569"]')).toHaveCount(1);
  await expect(resultTargets.locator('option[value="hkico-heat-2569"]')).toHaveCount(0);
  await resultTargets.selectOption('bbb-heat-2569');
  const resultDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ดาวน์โหลดไฟล์ตัวอย่างผลรางวัล' }).click();
  expect((await resultDownload).suggestedFilename()).toBe('ocec-results-awards.xlsx');

  await page.getByRole('button', { name: 'เลขประจำตัว Final', exact: true }).click();
  await expect(year).toHaveValue('2026');
  await expect(competition).toHaveValue('bbb');
  await expect(page.getByLabel('เลือกรายการสอบและรอบ Final').locator('option[value="bbb-heat-2569"]')).toHaveCount(0);
  const idDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ดาวน์โหลดไฟล์ตัวอย่าง' }).click();
  expect((await idDownload).suggestedFilename()).toBe('ocec-final-ids-template.xlsx');
  await page.getByRole('button', { name: 'ผลสอบ', exact: true }).click();
  await expect(resultTargets).toHaveValue('bbb-heat-2569');
  await competition.selectOption('hkico');
  await expect(resultTargets).toHaveValue('');
});

test('admin import animates menu and tab changes and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  await page.getByRole('link', { name: 'นำเข้าข้อมูลสอบ', exact: true }).click();
  const workspace = page.locator('.admin-import-workspace');
  await expect(workspace).toHaveCSS('animation-name', 'adminArrive');
  await expect(workspace).toHaveCSS('animation-duration', '0.36s');
  await expect(workspace.getByText('จับคู่ด้วยเลขประจำตัวสอบ')).toBeVisible();
  await expect(workspace.getByText('รางวัล', { exact: true })).toBeVisible();
  await workspace.getByRole('button', { name: 'เลขประจำตัว Final' }).click();
  await expect(workspace.getByText('จับคู่ด้วยชื่อผู้สมัครและโรงเรียน')).toBeVisible();
  await expect(workspace.getByText('รางวัล', { exact: true })).toHaveCount(0);
  await expect(workspace).toHaveCSS('animation-name', 'adminArrive');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await workspace.getByRole('button', { name: 'ผลสอบ', exact: true }).click();
  await expect(workspace).toHaveCSS('animation-name', 'none');
});

test('admin import saves CSV drafts, filters unmatched rows and blocks both commit actions', async ({ page }) => {
  const fixture = await createSchoolFinalFixture();
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/results&testPersona=admin');
  const workspace = page.locator('.admin-import-workspace');
  const upload = workspace.getByLabel('นำเข้าไฟล์', { exact: true });
  const header = 'CANDIDATE NO,GRADE,SCHOOL NAME,CANDIDATE NAME';
  const resultRound = workspace.locator('#result-round-select');
  await expect(resultRound).toBeDisabled();
  await workspace.getByRole('combobox',{name:'รายการสอบ',exact:true}).selectOption('bbb');
  await resultRound.selectOption(fixture.roundId);
  await workspace.getByTestId('upload-roster').setInputFiles({
    name:'roster.csv',mimeType:'text/csv',buffer:Buffer.from(header+'\n91001,PRIMARY 1,Example School,Test User'),
  });
  await workspace.getByTestId('upload-awards').setInputFiles({
    name:'results.csv',mimeType:'text/csv',buffer:Buffer.from(header+',AWARD\n91001,PRIMARY 1,Example School,Another User,1ST AWARD'),
  });
  await workspace.getByRole('button',{name:'เริ่มตรวจสอบและจับคู่ผลสอบ'}).click();
  await expect(workspace.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 1');
  await workspace.getByRole('tab',{name:/ขัดแย้ง/}).click();
  await expect(workspace.getByText('Test User')).toBeVisible();
  await workspace.getByRole('button',{name:'ไปสรุปและประกาศผล →'}).click();
  await expect(workspace.getByRole('button',{name:'ประกาศผลสอบ',exact:true})).toBeDisabled();
  await workspace.getByRole('button', { name: 'เลขประจำตัว Final' }).click();
  await workspace.getByLabel('เลือกรายการสอบและรอบ Final').selectOption(fixture.roundId);
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({
    name: 'numbers.csv', mimeType: 'text/csv',
    buffer: Buffer.from([header, ...Array.from({ length: 13 }, (_, i) =>
      `${92001 + i},PRIMARY 1,Example School,Final User ${i + 1}`)].join('\n')),
  });
  await expect(workspace.getByText('Final User 1', { exact: true })).toBeVisible();
  await workspace.getByRole('button', { name: 'ถัดไป' }).click();
  await expect(workspace.getByText('Final User 13')).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'บันทึกเลขประจำตัวสอบ' })).toBeDisabled();
  await workspace.getByRole('button', { name: 'ผลสอบ', exact: true }).click();
  await workspace.getByRole('button',{name:'เปิดฉบับร่างเดิมต่อ'}).click();
  await expect(workspace.getByText('Test User')).toBeVisible();
});
