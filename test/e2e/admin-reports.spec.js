import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('dashboard opens real filtered records, exports only the selection and opens the correct review', async ({ page }) => {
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
