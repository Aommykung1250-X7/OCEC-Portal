import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

let openRoundId;
test.afterEach(async () => {
  if (!openRoundId) return;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`UPDATE exam_rounds SET active=false,close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date-1
      WHERE id=$1`, [openRoundId]);
  } finally {
    openRoundId = undefined;
    await db.end();
  }
});

async function createOpenReviewRound() {
  const roundId = `bbb-sse-${randomUUID()}`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,exam_date,paper_price_satang,online_price_satang,schedule_confirmed,active)
      SELECT $1, 'bbb', 'BBB', '2096', 'HEAT', today-1, today+1, today+10, 75500, 65500, true, true
      FROM (SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today) calendar`, [roundId]);
    await db.query(`INSERT INTO exam_round_grades(exam_round_id,grade_id) SELECT $1,id FROM grade_catalog WHERE label='PRIMARY 1'`, [roundId]);
    await db.query(`INSERT INTO exam_round_centers(exam_round_id,center_id) SELECT $1,id FROM exam_centers WHERE code='554'`, [roundId]);
  } finally { await db.end(); }
  return roundId;
}

test('new individual and school submissions update the open review list and count without interrupting the current slip', async ({ page, request }) => {
  const roundId = await createOpenReviewRound();
  openRoundId = roundId;
  const schoolName = `Live Review School ${randomUUID()}`;
  const fixture = await createReviewFixture({ mimeType: 'application/pdf', roundId, schoolName });
  const eventResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/admin/applications/events');
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/review&testPersona=admin');
  expect((await eventResponse).headers()['content-type']).toContain('text/event-stream');
  const queue = page.locator('.review-queue');
  const pending = page.locator('.queue-indicator');
  const selected = page.locator('.review-detail h2');
  await expect(selected).toHaveText(fixture.name);
  const initialCount = Number((await pending.innerText()).match(/\d+/)[0]);
  const search = queue.getByRole('textbox');
  await search.fill(schoolName);
  await queue.getByLabel('รายการสอบและรอบสอบ').selectOption({ label: 'BBB HEAT ROUND 2096' });
  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${fixture.name}` }).click();
  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${fixture.name}` });
  await expect(slipDialog.locator('iframe')).toBeVisible();

  const signedIn = await request.get('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  expect(signedIn.ok()).toBeTruthy();
  expect((await request.get('/api/admin/applications/events')).status()).toBe(403);
  const catalog = await (await request.get('/api/catalog')).json();
  const items = [{
    roundId,
    gradeId: catalog.grades.find(({ label }) => label === 'PRIMARY 1').id,
    centerId: catalog.centers.find(({ code }) => code === '554').id,
    format: 'paper',
  }];
  const slip = {
    fileName: 'slip.png',
    mimeType: 'image/png',
    dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  };
  const suffix = randomUUID().slice(0, 8);
  function candidate(firstName) {
    return {
      applicant: {
        firstNameEn: firstName,
        lastNameEn: 'Student',
        dateOfBirth: '2017-01-01',
        schoolName,
        contactEmail: `${firstName}@example.test`,
        contactPhone: '0812345678',
      },
      items,
    };
  }
  const individual = candidate(`LiveIndividual${suffix}`);
  const individualResponse = await request.post('/api/applications/submit', { data: { ...individual, slip } });
  expect(individualResponse.status(), await individualResponse.text()).toBe(201);
  await expect(pending).toHaveText(`รอตรวจสอบ ${initialCount + 1} ใบ`);
  await expect(queue.getByRole('button', { name: new RegExp(`${individual.applicant.firstNameEn} Student`) })).toBeVisible();

  const applicants = [candidate(`LiveSchoolA${suffix}`), candidate(`LiveSchoolB${suffix}`)];
  const schoolResponse = await request.post('/api/school-batches/submit', {
    data: { schoolName, source: 'manual', applicants, slip },
  });
  expect(schoolResponse.status(), await schoolResponse.text()).toBe(201);
  await expect(pending).toHaveText(`รอตรวจสอบ ${initialCount + 3} ใบ`);
  for (const { applicant } of applicants) {
    await expect(queue.getByRole('button', { name: new RegExp(`${applicant.firstNameEn} Student`) })).toBeVisible();
  }

  await expect(slipDialog.locator('iframe')).toBeVisible();
  await expect(selected).toHaveText(fixture.name);
  await expect(search).toHaveValue(schoolName);
  await expect(queue.getByLabel('รายการสอบและรอบสอบ').locator('option:checked')).toHaveText('BBB HEAT ROUND 2096');
});

test('admin queue searches past page one and refreshes only the current page while a slip stays open', async ({ page }) => {
  const schoolName = `Paged Queue ${randomUUID()}`;
  const older = await createReviewFixture({ mimeType: 'application/pdf', schoolName });
  for (let index = 0; index < 11; index += 1) await createReviewFixture({ schoolName });
  const applicationRequests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/admin/applications')) applicationRequests.push(url);
  });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/review&testPersona=admin');
  const queue = page.locator('.review-queue');
  const rows = queue.locator('.review-list-item');
  const search = queue.getByRole('textbox');
  const round = queue.getByLabel('รายการสอบและรอบสอบ');
  const pending = page.locator('.queue-indicator');
  await search.fill(schoolName);
  await round.selectOption({ label: 'BBB HEAT ROUND 2026' });
  await expect(rows).toHaveCount(10);
  await expect(queue.locator('.review-queue-head')).toContainText('12 จาก');
  await expect(rows.filter({ hasText: older.name })).toHaveCount(0);

  await search.fill(older.name);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(older.name);

  await search.fill(schoolName);
  await expect(rows).toHaveCount(10);
  await queue.getByRole('button', { name: 'หน้า 2', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: older.name }).click();
  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${older.name}` }).click();
  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${older.name}` });
  await expect(slipDialog.locator('iframe')).toBeVisible();
  expect(applicationRequests.some((url) => url.pathname === '/api/admin/applications')).toBe(false);
  const initialCount = Number((await pending.innerText()).match(/\d+/)[0]);
  applicationRequests.length = 0;

  await createReviewFixture({ schoolName });
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try { await db.query("SELECT pg_notify('ocec_application_review_changed', '')"); }
  finally { await db.end(); }
  await expect(pending).toHaveText(`รอตรวจสอบ ${initialCount + 1} ใบ`);
  await expect(rows).toHaveCount(3);
  await expect(queue.getByRole('button', { name: 'หน้า 2', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(search).toHaveValue(schoolName);
  await expect(round.locator('option:checked')).toHaveText('BBB HEAT ROUND 2026');
  await expect(page.locator('.review-detail h2')).toHaveText(older.name);
  await expect(slipDialog.locator('iframe')).toBeVisible();
  const fetches = applicationRequests.filter((url) => url.pathname !== '/api/admin/applications/events');
  expect(fetches.length).toBeGreaterThan(0);
  for (const url of fetches) {
    expect(url.pathname).toBe('/api/admin/applications/queue');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('search')).toBe(schoolName);
  }
});
