import { expect, test } from '@playwright/test';
import pg from 'pg';
import { fillApplicationContactDetails, nextApplicationStep } from './application-steps.js';
import { closeFixtures, createSchoolFinalFixture, makeHeatSelfOwned } from './fixtures.js';

test.afterAll(closeFixtures);

test('BBB Final medal holder sees the Final X invitation and opens the correct prefilled registration form', async ({ page }) => {
  const fixture = await createSchoolFinalFixture({ examNumber: '00881', finalGrades: ['PRIMARY 1', 'PRIMARY 2'] });
  await page.goto('/api/auth/google/start?returnTo=/results&testPersona=candidate');
  const ownerId = await makeHeatSelfOwned(fixture.heatApplicationId);
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const sourceRoundId = `${fixture.roundId}-source`;
    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date)
      VALUES($1,'bbb','BBB Final','2569','FINAL',current_date-20,current_date-10)`, [sourceRoundId]);
    await db.query("UPDATE applications SET source='final' WHERE id=$1", [fixture.heatApplicationId]);
    await db.query("UPDATE application_items SET exam_round_id=$1,center_id='center-final-overseas' WHERE application_id=$2", [sourceRoundId, fixture.heatApplicationId]);
    await db.query("UPDATE exam_rounds SET round_type='FINAL_X' WHERE id=$1", [fixture.roundId]);
    await db.query("UPDATE results SET award='GOLD AWARD' WHERE application_item_id IN (SELECT id FROM application_items WHERE application_id=$1)", [fixture.heatApplicationId]);
    await db.query(`UPDATE applicants ap SET contact_email=u.email FROM applications a,users u
      WHERE a.id=$1 AND a.applicant_id=ap.id AND u.id=$2`, [fixture.heatApplicationId, ownerId]);
  } finally { await db.end(); }

  await page.goto('/applications');
  await page.setViewportSize({ width: 390, height: 844 });
  const card = page.locator('.application-card').filter({ hasText: fixture.name });
  const title = await card.locator('.application-card-title').boundingBox();
  const status = await card.locator('.application-card-status-group').boundingBox();
  expect(title.x).toBeCloseTo(status.x, 0);
  await expect(card.getByText('ได้รับสิทธิ์สมัครรอบ Final X แล้ว')).toBeVisible();
  await card.getByRole('button', { name: 'ยืนยัน', exact: true }).click();

  await expect(page).toHaveURL(/\/results\?candidateNo=00881/);
  await expect(page.getByLabel('รายการสอบ', { exact: true })).toHaveValue(`${fixture.roundId}-source`);
  const resultCard = page.locator('.pc-result-individual-card');
  await expect(resultCard).toHaveCount(1);
  await expect(resultCard).toContainText('00881');
  await expect(resultCard).toContainText('GOLD AWARD');
  await resultCard.getByRole('button', { name: 'สมัครสอบ Final X', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'สมัครสอบ Final X', exact: true })).toBeVisible();
  await expect(page.locator('.final-source-banner')).toContainText('เลขประจำตัวสอบรอบ Final');
  await expect(page.locator('.final-source-banner')).toContainText('00881');
  await expect(page.getByText(/ข้อมูลจากใบสมัครรอบ Final/)).toBeVisible();
  await expect(page.getByLabel('English First Name')).toHaveValue(fixture.firstName);
  await fillApplicationContactDetails(page);
  const draftKey = encodeURIComponent(`final:${fixture.roundId}:${fixture.heatApplicationItemId}`);
  const draftToast = page.locator('.toast').filter({ hasText: 'บันทึกฉบับร่างแล้ว' });
  await expect.poll(async () => {
    const { draft } = await (await page.request.get(`/api/registration-drafts/${draftKey}`)).json();
    return draft?.snapshot?.form?.postalCode;
  }).toBe('10110');
  await expect(draftToast).toHaveCount(0);
  await nextApplicationStep(page);
  await expect(page.locator('.competition-card-selected')).toHaveCount(1);
  await expect(page.locator('.competition-card-selected .competition-card-title > strong')).toHaveText('BBB FINAL X 2026');
  await expect(page.locator('.competition-card-selected .final-original-grade-box')).toContainText('PRIMARY 1');
  await expect(page.locator('.competition-card-selected .competition-grade select')).toHaveValue('PRIMARY 1');
  await expect(draftToast).toBeVisible();
  const toastBounds = await draftToast.boundingBox();
  expect(390 - toastBounds.x - toastBounds.width).toBeCloseTo(10, 0);
  expect(toastBounds.y).toBeLessThan(120);
  expect(toastBounds.width).toBeLessThan(210);
  await expect(draftToast).toBeHidden({ timeout: 6500 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'สมัครสอบ Final X', exact: true })).toBeVisible();
  await expect(page.locator('.competition-card-selected .competition-grade select')).toHaveValue('PRIMARY 1');
  await expect(draftToast).toHaveCount(0);
  await expect(page.getByText(/เปิดฉบับร่างที่บันทึกไว้แล้ว|หมดอายุ \d/)).toHaveCount(0);
});
