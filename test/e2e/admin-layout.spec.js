import { expect, test } from '@playwright/test';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('ten live admin routes fit desktop, tablet and phone widths', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const fixture = await createReviewFixture();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  const routes = ['dashboard', 'registrations', 'exams', 'form-options', 'results', 'final-ids',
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
