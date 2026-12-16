import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { registrationFile } from './application-steps.js';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function submitRegistration(request, endpoint, data) {
  const slip = await registrationFile(request, 'slip', png);
  return request.post(endpoint, {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { ...data, slip },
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

async function registrationSetup(request, roundId, schoolName) {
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
  return { candidate, suffix };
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

  const { candidate, suffix } = await registrationSetup(request, roundId, schoolName);
  const individual = candidate(`LiveIndividual${suffix}`);
  const individualResponse = await submitRegistration(request, '/api/applications/submit', individual);
  expect(individualResponse.status(), await individualResponse.text()).toBe(201);
  await expectReviewState([individual]);

  const applicants = [candidate(`LiveSchoolA${suffix}`), candidate(`LiveSchoolB${suffix}`)];
  const schoolResponse = await submitRegistration(request, '/api/school-batches/submit',
    { schoolName, source: 'manual', applicants });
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

test('rejected individual and shared-slip school applications leave pending counts and remain filterable', async ({ page, request }) => {
  const roundId = await createOpenReviewRound();
  openRoundId = roundId;
  const schoolName = 'Rejection ' + randomUUID();
  const { candidate, suffix } = await registrationSetup(request, roundId, schoolName);
  const individual = candidate('Self' + suffix);
  const applicants = [candidate('First' + suffix), candidate('Second' + suffix)];
  const self = await submitRegistration(request, '/api/applications/submit', individual);
  expect(self.status(), await self.text()).toBe(201);
  const school = await submitRegistration(request, '/api/school-batches/submit', { schoolName, source: 'manual', applicants });
  expect(school.status(), await school.text()).toBe(201);

  await page.goto('/api/auth/google/start?returnTo=/portal-admin/dashboard&testPersona=admin');
  async function queue(status, source = 'all') {
    const params = new URLSearchParams({ status, source, search: schoolName });
    const response = await page.request.get('/api/admin/applications/queue?' + params);
    expect(response.ok()).toBeTruthy();
    return response.json();
  }
  const before = await queue('pending');
  expect(before.total).toBe(3);
  const count = page.locator('.admin-live-metric.pending strong');
  await expect(count).toHaveText(before.pendingTotal.toLocaleString('th-TH'));
  const search = page.getByRole('searchbox', { name: 'ค้นหาใบสมัคร' });
  for (const [i, source] of ['self', 'school'].entries()) {
    const person = i === 0 ? individual : applicants[0];
    await search.fill(person.applicant.firstNameEn);
    await search.press('Enter');
    await page.locator('.records .who').click();
    await page.getByRole('button', { name: 'ไม่อนุมัติใบสมัคร', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'ไม่อนุมัติใบสมัคร?' });
    await dialog.getByLabel('เหตุผลที่ไม่อนุมัติ').fill('ข้อมูลไม่ครบ');
    await dialog.getByRole('button', { name: 'ยืนยันการไม่อนุมัติ' }).click();
    await expect(dialog).toBeHidden();
    const remaining = before.pendingTotal - i - 1;
    const pending = await queue('pending');
    expect(pending.total).toBe(2 - i);
    expect(pending.pendingTotal).toBe(remaining);
    expect(pending.pendingInScope).toBe(remaining);
    const rejected = await queue('rejected', source);
    expect(rejected.pendingInScope).toBe(0);
    expect(rejected.applications).toMatchObject([{ candidate: person.applicant.firstNameEn + ' Student', status: 'rejected' }]);
    await expect(page.locator('.queue-indicator')).toHaveText('รอตรวจสอบ ' + remaining + ' ใบ');
    await expect(page.locator('.review-action-label')).toContainText('ไม่อนุมัติ');
    await expect(page.locator('.review-actions button')).toHaveCount(0);
    await page.getByRole('link', { name: 'ภาพรวมผู้ดูแลระบบ' }).click();
    await expect(count).toHaveText(remaining.toLocaleString('th-TH'));
    await expect(page.locator('nav a[aria-label="ตรวจใบสมัคร"] b')).toHaveText(String(remaining));
  }

  const sibling = (await queue('pending', 'school')).applications;
  expect(sibling).toMatchObject([{ candidate: applicants[1].applicant.firstNameEn + ' Student', hasPendingPayment: true }]);
  await search.fill(schoolName);
  await search.press('Enter');
  await page.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
  const status = page.getByLabel('สถานะใบสมัคร', { exact: true });
  await status.selectOption('rejected');
  await expect(page.locator('.records .badge')).toHaveText(['ไม่อนุมัติ', 'ไม่อนุมัติ']);
  await status.selectOption('pending');
  await expect(page.locator('.records .who')).toHaveCount(1);
  await expect(page.locator('.records .who')).toContainText(applicants[1].applicant.firstNameEn);
  await page.locator('.records .who').click();
  const approved = page.waitForResponse(r => r.url().endsWith('/' + sibling[0].id + '/review') && r.request().method() === 'PATCH');
  await page.getByRole('button', { name: 'อนุมัติใบสมัคร', exact: true }).click();
  expect((await approved).ok()).toBeTruthy();
  expect((await queue('pending')).total).toBe(0);
  expect((await queue('confirmed')).total).toBe(1);
  expect((await queue('rejected')).total).toBe(2);

  await page.locator('.admin-review-root-toggle').click();
  for (const [source, label, person] of [
    ['self', 'สมัครแบบบุคคล', individual],
    ['school', 'สมัครแบบโรงเรียน', applicants[0]],
  ]) {
    await page.locator('#admin-review-nav-items').getByRole('button', { name: label, exact: true }).click();
    await page.locator('#admin-review-' + source + '-items').getByRole('button', { name: 'ไม่อนุมัติ', exact: true }).click();
    await page.locator('.review-search input').fill(schoolName);
    const rows = page.locator('.review-list-item');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(person.applicant.firstNameEn);
    await expect(rows.locator('.review-status-avatar')).toHaveAttribute('aria-label', 'ไม่อนุมัติ');
    await expect(page.locator('.review-queue-head')).toContainText('ไม่อนุมัติ');
  }
});
