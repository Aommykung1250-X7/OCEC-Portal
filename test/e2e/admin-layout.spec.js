import { expect, test } from '@playwright/test';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('admin year, search and filter controls highlight only their outer frame', async ({ page }, testInfo) => {
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/mock-papers&testPersona=admin');
  async function checkFrame(selector) {
    const frame = page.locator(selector).first();
    const input = frame.locator('select, input');
    await expect(input).toBeVisible();
    await input.blur();
    const idle = await frame.evaluate(node => getComputedStyle(node).borderColor);
    await input.focus();
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('box-shadow', 'none');
    await expect(input).toHaveCSS('outline-style', 'none');
    await expect(frame).not.toHaveCSS('border-color', idle);
    if (selector === '.admin-year-select') {
      const coversIcons = await frame.evaluate(node => [...node.querySelectorAll('svg')].every(icon => {
        const rect = icon.getBoundingClientRect();
        return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === node.querySelector('select');
      }));
      expect(coversIcons).toBe(true);
      await page.locator('.page-heading').screenshot({ path: testInfo.outputPath('year-' + page.viewportSize().width + '.png'), animations: 'disabled' });
    }
    await input.blur();
    await expect(frame).toHaveCSS('border-color', idle);
  }
  await checkFrame('.admin-year-select');
  await checkFrame('.admin-mock-search');
  await checkFrame('header form[role="search"]');
  const exam = page.locator('.admin-mock-filters select').first();
  await exam.focus();
  await expect(exam).not.toHaveCSS('box-shadow', 'none');
  await expect(exam).toHaveCSS('outline-style', 'none');
  await page.goto('/portal-admin/dashboard');
  await checkFrame('.controls .select');
  await checkFrame('.trend .select');
  await page.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
  await checkFrame('.filters .select');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/portal-admin/results');
  await checkFrame('.admin-year-select');
});

test('ten live admin routes fit desktop, tablet and phone widths', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const fixture = await createReviewFixture();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  const routes = ['dashboard', 'registrations', 'exams', 'past-paper-sales', 'form-options', 'results', 'final-ids',
    'mock-papers', 'integrations/sheets', 'review', 'applications/' + fixture.id, 'applications/' + fixture.id + '/edit'];
  for (const route of routes) {
    if (route !== 'dashboard') await page.goto('/portal-admin/' + route);
    await expect(page.locator('.portal-admin main h1')).toBeVisible();
    if (route === 'review') {
      await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
      await expect(page.locator('.records .who').first()).toBeVisible();
    }
    if (route === 'applications/' + fixture.id) await expect(page.locator('.review-detail')).toBeVisible();
    if (route === 'registrations') await expect(page.locator('.records .who').first()).toBeVisible();
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 940 });
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, route + ' at ' + width).toBeLessThanOrEqual(0);
      if ([1440, 390].includes(width)) {
        await page.screenshot({ path: testInfo.outputPath(route.split('/').at(-1) + '-' + width + '.png'), animations: 'disabled' });
      }
    }
  }
  expect(errors).toEqual([]);
});
