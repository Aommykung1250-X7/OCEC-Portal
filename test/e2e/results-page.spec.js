import { expect, test } from '@playwright/test';
import pg from 'pg';
import { closeFixtures, createSchoolFinalFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('public results page shows the three-step guide even when no results are published', async ({ page }) => {
  await page.route('**/api/results/filters', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ results: [], total: 0, filters: { targets: [], competitions: [], years: [], rounds: [], grades: [] } }),
  }));
  await page.goto('/results');
  const guide = page.getByRole('region', { name: 'ขั้นตอนการตรวจผลและสมัครรอบถัดไป' });
  const input = page.getByLabel('เลขประจำตัวสอบ');
  await expect(input).toBeVisible();
  await expect(guide.getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'รอประกาศผลอย่างเป็นทางการ' })).toHaveCount(0);

  await input.fill('00001');
  await input.press('Enter');
  await expect(page.getByRole('alert')).toContainText('กรุณาเลือกรายการสอบ');
  await expect(guide).toBeVisible();
});

test('exact exam-number search preserves leading zeros, submits on Enter, hides unpublished results, and rejects stripped zeros', async ({ page }) => {
  const published = await createSchoolFinalFixture({ examNumber: '00421' });
  const unpublished = await createSchoolFinalFixture({ examNumber: '00998', published: false });

  const resultRequests = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/results')) resultRequests.push(url);
  });
  await page.goto('/');
  await expect(page.locator('header')).toBeVisible();
  expect(resultRequests).toHaveLength(0);
  await page.goto('/results');
  // Announcement table and table-specific tabs/controls must not be rendered
  await expect(page.locator('table')).toHaveCount(0);
  await expect(page.locator('.pc-results-table, .pc-results-tabs')).toHaveCount(0);
  await expect(page.getByText(/ตารางประกาศผลสอบ|ดูประกาศผลทั้งหมด/)).toHaveCount(0);

  const input = page.getByLabel('เลขประจำตัวสอบ');
  await page.getByLabel('รายการสอบ', { exact: true }).selectOption('bbb-heat-2569');
  expect([...new Set(resultRequests.map(({ pathname }) => pathname))]).toEqual(['/api/results/filters']);

  // Exact match with leading zeros via Enter key
  await input.fill(published.examNumber);
  await input.press('Enter');
  await expect(page.locator('table')).toHaveCount(0);
  const card = page.locator('.pc-result-individual-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('00421');
  await expect(card).toContainText(published.name);
  await expect(card).toContainText('1ST AWARD');
  await expect(card).toContainText('PRIMARY 1');
  await expect(card.locator('.pc-result-round-badge')).toHaveText('BBB HEAT 2026');
  await expect(card.getByRole('definition').filter({ hasText: /^BBB HEAT 2026$/ })).toBeVisible();
  await expect(card).not.toContainText(/ปี\s+2569/);
  await expect(card.getByRole('button', { name: 'สมัครสอบ Final', exact: true })).toBeVisible();
  const lookup = resultRequests.find(({ pathname }) => pathname === '/api/results');
  expect(lookup.searchParams.get('candidateNo')).toBe(published.examNumber);
  expect(lookup.searchParams.get('examRoundId')).toBe('bbb-heat-2569');

  // Stripping leading zeros MUST NOT match
  await input.fill('421');
  await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();
  await expect(page.locator('.results-empty-state')).toBeVisible();
  await expect(page.locator('.results-empty-state')).toContainText('ไม่พบผลสอบ');

  // Unpublished result MUST NOT be found
  await input.fill(unpublished.examNumber);
  await input.press('Enter');
  await expect(page.locator('.results-empty-state')).toBeVisible();
});

test('duplicate exam numbers return only the selected round and verify the selected card', async ({ page }) => {
  const sharedNo = '00777';
  const bbb = await createSchoolFinalFixture({ examNumber: sharedNo, award: '1ST AWARD' });
  const timo = await createSchoolFinalFixture({ award: 'GOLD AWARD' });
  const timoHeat = `${timo.roundId}-heat`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
      VALUES($1,'timo','TIMO','2569','HEAT',current_date-20,current_date-10,false,true)`, [timoHeat]);
    await db.query('UPDATE application_items SET exam_round_id=$1,exam_number=$2 WHERE application_id=$3', [timoHeat, sharedNo, timo.heatApplicationId]);
    await db.query("UPDATE exam_rounds SET competition_id='timo',title='TIMO Final' WHERE id=$1", [timo.roundId]);
  } finally {
    await db.end();
  }

  await page.goto('/results');
  await page.getByLabel('เลขประจำตัวสอบ').fill(sharedNo);
  const round = page.getByLabel('รายการสอบ', { exact: true });
  await round.selectOption('bbb-heat-2569');
  await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();

  const cards = page.locator('.pc-result-individual-card');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText(bbb.name);
  await expect(cards).not.toContainText(timo.name);

  await round.selectOption(timoHeat);
  await expect(cards).toHaveCount(0);
  await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText(timo.name);
  await expect(cards).toContainText('GOLD AWARD');
  await expect(cards).not.toContainText(bbb.name);
  await cards.getByRole('button', { name: 'สมัครสอบ Final', exact: true }).click();
  await expect(cards.locator('.pc-card-verify-panel')).toContainText('TIMO');
});

test('stale search responses do not overwrite the latest search and API errors display clearly', async ({ page }) => {
  await createSchoolFinalFixture();
  await page.goto('/results');

  let resolveSlow;
  const slowGate = new Promise((resolve) => { resolveSlow = resolve; });

  await page.route('**/api/results?*', async (route) => {
    const url = new URL(route.request().url());
    const candidateNo = url.searchParams.get('candidateNo');
    if (candidateNo === '00111') {
      await slowGate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: [{
            applicationId: '11111111-1111-1111-1111-111111111111',
            applicationItemId: '11111111-1111-1111-1111-111111111112',
            targetId: 'bbb-heat-2569',
            competitionId: 'bbb',
            competitionTitle: 'Big Bay Bei (BBB)',
            shortName: 'BBB',
            roundType: 'HEAT',
            round: 'HEAT ROUND',
            year: '2569',
            candidateNo: '00111',
            examNumber: '00111',
            candidateName: 'Stale Old Student',
            grade: 'PRIMARY 1',
            schoolName: 'Old School',
            award: '1ST AWARD',
            eligibleForFinal: true,
            nextRound: { eligible: true, canApply: false, status: 'closed', targetRoundType: 'FINAL', reason: 'ปิดรับสมัครรอบ Final แล้ว' },
          }],
          total: 1,
        }),
      });
      return;
    }
    if (candidateNo === '00222') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: [{
            applicationId: '22222222-2222-2222-2222-222222222221',
            applicationItemId: '22222222-2222-2222-2222-222222222222',
            targetId: 'bbb-heat-2569',
            competitionId: 'bbb',
            competitionTitle: 'Big Bay Bei (BBB)',
            shortName: 'BBB',
            roundType: 'HEAT',
            round: 'HEAT ROUND',
            year: '2569',
            candidateNo: '00222',
            examNumber: '00222',
            candidateName: 'Latest Fast Student',
            grade: 'PRIMARY 2',
            schoolName: 'Latest School',
            award: 'GOLD AWARD',
            eligibleForFinal: true,
            nextRound: { eligible: true, canApply: false, status: 'not_open_yet', targetRoundType: 'FINAL', reason: 'รอบ Final ยังไม่เปิดรับสมัคร' },
          }],
          total: 1,
        }),
      });
      return;
    }
    if (candidateNo === '00500') {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'ระบบค้นหาผลสอบขัดข้องชั่วคราว' }),
      });
      return;
    }
    await route.continue();
  });

  const input = page.getByLabel('เลขประจำตัวสอบ');
  await page.getByLabel('รายการสอบ', { exact: true }).selectOption('bbb-heat-2569');
  await input.fill('00111');
  await input.press('Enter');
  await expect(page.getByText('กำลังค้นหาผลสอบ...')).toBeVisible();

  // Issue newer search while first is still in flight
  await input.fill('00222');
  await input.press('Enter');
  await expect(page.locator('.pc-result-individual-card')).toContainText('Latest Fast Student');

  // Now release stale response — MUST NOT overwrite latest result!
  resolveSlow();
  await page.waitForTimeout(150);
  await expect(page.locator('.pc-result-individual-card')).toHaveCount(1);
  await expect(page.locator('.pc-result-individual-card')).toContainText('Latest Fast Student');
  await expect(page.locator('.pc-result-individual-card')).not.toContainText('Stale Old Student');

  // Error state
  await input.fill('00500');
  await input.press('Enter');
  await expect(page.getByRole('alert')).toContainText('ระบบค้นหาผลสอบขัดข้องชั่วคราว');
});

test('unified results page and legacy /final/confirm redirect fit mobile and desktop viewports', async ({ page }) => {
  const fixture = await createSchoolFinalFixture({ examNumber: '00320' });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/results?candidateNo=${fixture.examNumber}&examRoundId=bbb-heat-2569`);
    await expect(page.locator('.pc-results-header')).toBeVisible();
    await expect(page.getByLabel('รายการสอบ', { exact: true })).toHaveValue('bbb-heat-2569');
    await expect(page.locator('.pc-result-individual-card')).toBeVisible();
    const resultsBounds = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      hero: document.querySelector('.pc-results-header').getBoundingClientRect().right,
      card: document.querySelector('.pc-result-individual-card').getBoundingClientRect().right,
    }));
    expect(resultsBounds.document, `results document overflows at ${width}px`).toBeLessThanOrEqual(resultsBounds.viewport);
    expect(resultsBounds.hero, `results hero overflows at ${width}px`).toBeLessThanOrEqual(resultsBounds.viewport);
    expect(resultsBounds.card, `results card overflows at ${width}px`).toBeLessThanOrEqual(resultsBounds.viewport);

    // Legacy /final/confirm redirects cleanly into /results
    await page.goto('/final/confirm');
    await expect(page).toHaveURL(/\/results$/);
    await expect(page.getByLabel('เลขประจำตัวสอบ')).toBeVisible();
  }
});
