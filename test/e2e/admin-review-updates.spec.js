import { nameFixture } from '../nameFixture.js';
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
    await db.query(`UPDATE applications a
      SET deleted_at=COALESCE(a.deleted_at, now()), delete_reason=COALESCE(a.delete_reason, 'e2e_cleanup')
      WHERE EXISTS (SELECT 1 FROM application_items ai WHERE ai.application_id=a.id AND ai.exam_round_id=$1)`, [openRoundId]);
    await db.query(`UPDATE exam_rounds SET active=false, is_open=false, final_manually_closed=true, close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date-1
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
  const suffix = nameFixture(randomUUID().slice(0, 8));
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
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  const pendingBadge = page.locator('nav a[aria-label="ตรวจใบสมัคร"] b');
  const search = page.getByRole('searchbox', { name: 'ค้นหาใบสมัคร' });
  await search.fill(schoolName);
  await search.press('Enter');
  await page.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
  await page.getByLabel('สถานะใบสมัคร', { exact: true }).selectOption('pending');
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  const rows = page.locator('.records tbody tr');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(fixture.name);
  const initialCount = Number(await pendingBadge.innerText());

  await rows.first().locator('button.who').click();
  await expect(page.locator('.review-detail .person h3')).toHaveText(fixture.name);
  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${fixture.name}` }).click();
  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${fixture.name}` });
  const slipViewer = slipDialog.locator('canvas:visible');
  await expect(slipViewer).toBeVisible();
  const slipContents = await slipViewer.evaluate(el => el.toDataURL());


  async function expectReviewState(newCandidates) {
    const names = [fixture.name, ...newCandidates.map(({ applicant }) => `${applicant.firstNameEn} ${applicant.lastNameEn}`)];
    await expect(pendingBadge).toHaveText(String(initialCount + newCandidates.length));
    await expect(rows).toHaveCount(names.length);
    for (const name of names) {
      await expect(page.locator('.records')).toContainText(name);
    }
    await expect(page.locator('.review-detail .person h3')).toHaveText(fixture.name);
    await expect(slipViewer).toBeVisible();
    expect(await slipViewer.evaluate(el => el.toDataURL())).toBe(slipContents);
    expect(slipRequests).toHaveLength(1);
    await expect(search).toHaveValue(schoolName);
  }
  await expectReviewState([]);

  const { candidate, suffix } = await registrationSetup(request, roundId, schoolName);
  const individual = candidate(`LiveIndividual${suffix}`);
  const individualResponse = await submitRegistration(request, '/api/applications/submit', individual);
  expect(individualResponse.status(), await individualResponse.text()).toBe(201);
  await expectReviewState([individual]);

  const applicants = [candidate(`LiveSchoolA${suffix}`), candidate(`LiveSchoolB${suffix}`)];
  applicants[1].applicant.schoolName = 'Another School';
  const schoolResponse = await submitRegistration(request, '/api/school-batches/submit',
    { groupName: schoolName, source: 'manual', applicants });
  expect(schoolResponse.status(), await schoolResponse.text()).toBe(201);
  await expectReviewState([individual, ...applicants]);
});

test('admin review table searches past page one and preserves pagination while a slip stays open', async ({ page }) => {
  const schoolName = `Paged Queue ${randomUUID()}`;
  const older = await createReviewFixture({ mimeType: 'application/pdf', schoolName });
  for (let index = 0; index < 11; index += 1) await createReviewFixture({ schoolName });
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/review&testPersona=admin');
  const records = page.locator('.records');
  const rows = records.locator('tbody tr');
  const search = page.getByRole('searchbox', { name: 'ค้นหาใบสมัคร' });
  const pendingBadge = page.locator('nav a[aria-label="ตรวจใบสมัคร"] b');
  await search.fill(schoolName);
  await search.press('Enter');
  await page.getByRole('button', { name: 'ตัวกรอง', exact: true }).click();
  await page.getByLabel('สถานะใบสมัคร', { exact: true }).selectOption('pending');
  await expect(rows).toHaveCount(10);
  await expect(records.locator('#table-title small')).toHaveText('12');
  await expect(rows.filter({ hasText: older.name })).toHaveCount(0);

  await search.fill(older.name);
  await search.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(older.name);

  await search.fill(schoolName);
  await search.press('Enter');
  await page.getByLabel('สถานะใบสมัคร', { exact: true }).selectOption('pending');
  await expect(rows).toHaveCount(10);
  await records.getByRole('button', { name: 'หน้าถัดไป', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await rows.filter({ hasText: older.name }).locator('button.who').click();
  await page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${older.name}` }).click();
  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${older.name}` });
  await expect(slipDialog.locator('canvas:visible')).toBeVisible();
  const initialCount = Number(await pendingBadge.innerText());

  await createReviewFixture({ schoolName });
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try { await db.query("SELECT pg_notify('ocec_application_review_changed', '')"); }
  finally { await db.end(); }
  await expect(pendingBadge).toHaveText(String(initialCount + 1));
  await expect(rows).toHaveCount(3);
  await expect(records.locator('.pages')).toContainText('11–13 จาก 13');
  await expect(search).toHaveValue(schoolName);
  await expect(page.locator('.review-detail .person h3')).toHaveText(older.name);
  await expect(slipDialog.locator('canvas:visible')).toBeVisible();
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
    await expect(page).toHaveURL(/\/portal-admin\/registrations$/);
    await expect(search).toHaveValue(person.applicant.firstNameEn);
    await expect(page.locator('.records .who')).toHaveCount(1);
    await expect(page.locator('.records .who')).toContainText(person.applicant.firstNameEn);
    await page.locator('.records .who').click();
    await page.getByRole('button', { name: 'ปฏิเสธ', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'ปฏิเสธใบสมัคร' });
    await dialog.getByRole('textbox').fill('ข้อมูลไม่ครบ');
    await dialog.getByRole('button', { name: 'ปฏิเสธใบสมัคร', exact: true }).click();
    await expect(dialog).toBeHidden();
    const remaining = before.pendingTotal - i - 1;
    const pending = await queue('pending');
    expect(pending.total).toBe(2 - i);
    expect(pending.pendingTotal).toBe(remaining);
    expect(pending.pendingInScope).toBe(remaining);
    const rejected = await queue('rejected', source);
    expect(rejected.pendingInScope).toBe(0);
    expect(rejected.applications).toMatchObject([{ candidate: person.applicant.firstNameEn + ' Student', status: 'rejected' }]);
    await expect(page.locator('nav a[aria-label="ตรวจใบสมัคร"] b')).toHaveText(String(remaining));
    await page.locator('.records .who').click();
    await expect(page.locator('.review-actions')).toContainText('ไม่อนุมัติ');
    await expect(page.locator('.review-actions button')).toHaveCount(0);
    await page.keyboard.press('Escape');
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
  await expect(page).toHaveURL(/\/portal-admin\/review$/);
  await expect(page.locator('.portal-admin main h1')).toHaveText('ตรวจใบสมัคร');
  await expect(page.locator('.records .who')).toHaveCount(1);
  await expect(page.locator('.records .who')).toContainText(applicants[1].applicant.firstNameEn);
  await page.locator('.records .who').click();
  await page.getByRole('button', { name: 'ยืนยันสลิป', exact: true }).click();
  const confirmDialog = page.getByRole('dialog', { name: 'ยืนยันการชำระเงิน' });
  const approved = page.waitForResponse((r) => r.url().endsWith('/' + sibling[0].id + '/review') && r.request().method() === 'PATCH');
  await confirmDialog.getByRole('button', { name: 'ยืนยันการชำระเงิน', exact: true }).click();
  expect((await approved).ok()).toBeTruthy();
  expect((await queue('pending')).total).toBe(0);
  expect((await queue('confirmed')).total).toBe(1);
  expect((await queue('rejected')).total).toBe(2);

  await status.selectOption('rejected');
  await expect(page).toHaveURL(/\/portal-admin\/registrations$/);
  const sourceFilter = page.getByLabel('ประเภท', { exact: true });
  for (const [sourceLabel, person] of [
    ['รายบุคคล', individual],
    ['กลุ่ม', applicants[0]],
  ]) {
    await sourceFilter.selectOption(sourceLabel);
    const rows = page.locator('.records tbody tr');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(person.applicant.firstNameEn);
    await expect(rows.locator('.badge')).toHaveText('ไม่อนุมัติ');
  }
});
