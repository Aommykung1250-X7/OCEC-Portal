import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

const slip = {
  fileName: 'slip.png',
  mimeType: 'image/png',
  dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
};

async function submitRegistration(request, endpoint, data, staged) {
  if (!staged) return request.post(endpoint, { data: { ...data, slip } });

  const bytes = Buffer.from(slip.dataBase64, 'base64');
  const issued = await request.post('/api/uploads/staged', {
    data: {
      purpose: 'registration', kind: 'slip', fileName: slip.fileName, mimeType: slip.mimeType,
      byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  });
  expect(issued.status(), await issued.text()).toBe(200);
  const grant = await issued.json();
  expect(grant.url).toMatch(/^\/api\/uploads\/staged\/mock\//);
  const uploaded = await request.put(grant.url, { headers: grant.headers, data: bytes });
  expect(uploaded.status(), await uploaded.text()).toBe(204);
  return request.post(endpoint, {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { ...data, slip: { uploadId: grant.id } },
  });
}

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
  const slipRequests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === `/api/admin/payment-slips/${fixture.slipId}`) slipRequests.push(request);
  });
  const eventResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/admin/applications/events');
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/review&testPersona=admin');
  expect((await eventResponse).headers()['content-type']).toContain('text/event-stream');
  const queue = page.locator('.review-queue');
  const rows = queue.locator('.review-list-item');
  const pending = page.locator('.queue-indicator');
  const selected = page.locator('.review-detail h2');
  const search = queue.getByRole('textbox');
  const round = queue.getByLabel('รายการสอบและรอบสอบ');
  await search.fill(schoolName);
  await round.selectOption({ label: 'BBB HEAT ROUND 2096' });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(fixture.name);
  await expect(selected).toHaveText(fixture.name);
  const initialCount = Number((await pending.innerText()).match(/\d+/)[0]);
  const initialScopedPending = Number(await queue.locator('.queue-pill').innerText());
  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${fixture.name}` }).click();
  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${fixture.name}` });
  const slipViewer = slipDialog.locator('iframe');
  await expect(slipViewer).toBeVisible();
  const slipContents = await slipViewer.getAttribute('src');
  expect(slipContents).toMatch(/^data:application\/pdf;base64,/);

  async function expectReviewState(newCandidates) {
    const names = [fixture.name, ...newCandidates.map(({ applicant }) => `${applicant.firstNameEn} ${applicant.lastNameEn}`)];
    await expect(pending).toHaveText(`รอตรวจสอบ ${initialCount + newCandidates.length} ใบ`);
    await expect(queue.locator('.queue-pill')).toHaveText(String(initialScopedPending + newCandidates.length));
    await expect(rows).toHaveCount(names.length);
    for (const name of names) {
      await expect(rows.getByText(name, { exact: true })).toBeVisible();
    }
    await expect(selected).toHaveText(fixture.name);
    await expect(slipViewer).toBeVisible();
    await expect(slipViewer).toHaveAttribute('src', slipContents);
    expect(slipRequests).toHaveLength(1);
    await expect(search).toHaveValue(schoolName);
    await expect(round.locator('option:checked')).toHaveText('BBB HEAT ROUND 2096');
  }
  await expectReviewState([]);

  const signedIn = await request.get('/api/auth/google/start?returnTo=/apply&testPersona=candidate');
  expect(signedIn.ok()).toBeTruthy();
  expect((await request.get('/api/admin/applications/events')).status()).toBe(403);
  const staged = process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true';
  const configuration = await request.get('/api/uploads/staged/config');
  expect(await configuration.json()).toEqual({ enabled: staged });
  const catalog = await (await request.get('/api/catalog')).json();
  const items = [{
    roundId,
    gradeId: catalog.grades.find(({ label }) => label === 'PRIMARY 1').id,
    centerId: catalog.centers.find(({ code }) => code === '554').id,
    format: 'paper',
  }];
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
  const individualResponse = await submitRegistration(request, '/api/applications/submit', individual, staged);
  expect(individualResponse.status(), await individualResponse.text()).toBe(201);
  await expectReviewState([individual]);

  const applicants = [candidate(`LiveSchoolA${suffix}`), candidate(`LiveSchoolB${suffix}`)];
  const schoolResponse = await submitRegistration(request, '/api/school-batches/submit',
    { schoolName, source: 'manual', applicants }, staged);
  expect(schoolResponse.status(), await schoolResponse.text()).toBe(201);
  await expectReviewState([individual, ...applicants]);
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
