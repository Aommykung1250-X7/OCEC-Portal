import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import readXlsxFile from 'read-excel-file/node';

test('Step 1–3 import, conflict resolution, reload persistence, leading-zero Excel export, and desktop/mobile layout', async ({ page }) => {
  const run = randomBytes(4).toString('hex');
  const roundId = `hkimo-heat-e2e-imp-${run}`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
       VALUES($1,'hkimo',$2,'2026','HEAT',current_date-20,current_date-10,false,true)`,
      [roundId, `HKIMO Heat E2E ${run}`],
    );
  } finally {
    await db.end();
  }

  const workDir = await mkdtemp(join(tmpdir(), 'ocec-res-imp-'));
  const rosterCsv = join(workDir, 'roster.csv');
  const awardsCsv = join(workDir, 'awards.csv');
  await writeFile(
    rosterCsv,
    [
      'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รูปแบบสอบ',
      '001,Somchai Jaidee,Alpha Academy,PRIMARY 4,online',
      '003,Nida Sukjai,Beta Academy,PRIMARY 5,paper',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    awardsCsv,
    [
      'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รางวัล',
      '001,Somchai J.,Alpha Academy,PRIMARY 4,GOLD',
      '003,Nida Sukjai,Beta Academy,PRIMARY 5,SILVER',
    ].join('\n'),
    'utf8',
  );

  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/results')}&testPersona=admin`);
    await expect(page.getByRole('heading', { name: 'นำเข้าข้อมูลสอบ' })).toBeVisible();

    await expect(page.getByText('ความครอบคลุมของไฟล์ผลรางวัล')).toHaveCount(0);
    await expect(page.getByTestId('upload-roster')).toBeDisabled();
    await page.getByRole('button', {name:'เลขประจำตัว Final',exact:true}).click();
    await expect(page.getByRole('heading',{name:'ไฟล์เลขประจำตัวสอบ'})).toBeVisible();
    await page.getByRole('button', {name:'ผลสอบ',exact:true}).click();
    // Select our isolated round
    await expect(page.locator('#result-round-select')).toBeDisabled();
    await page.getByRole('combobox',{ name:'รายการสอบ',exact:true }).selectOption('hkimo');
    await page.locator('#result-round-select').selectOption(roundId);

    await page.getByTestId('upload-roster').setInputFiles(rosterCsv);
    const competition = page.getByRole('combobox',{name:'รายการสอบ',exact:true});
    await competition.selectOption('');
    await expect(page.locator('#result-round-select')).toBeDisabled();
    await expect(page.getByTestId('upload-roster')).toBeDisabled();
    await expect(page.getByTestId('upload-awards')).toBeDisabled();
    await competition.selectOption('hkimo');
    await expect(page.locator('#result-round-select')).toHaveValue('');
    await page.locator('#result-round-select').selectOption(roundId);
    await expect(page.getByTestId('upload-roster')).toHaveValue('');
    // Upload roster & awards CSV files
    await page.getByTestId('upload-roster').setInputFiles(rosterCsv);
    await expect(page.getByRole('button',{name:'เริ่มตรวจสอบและจับคู่ผลสอบ'})).toBeDisabled();
    await page.getByTestId('upload-awards').setInputFiles(awardsCsv);

    // Verify 5-row preview preserves leading zero '001'
    await expect(page.locator('td.res-mono').filter({ hasText: /^001$/ }).first()).toBeVisible();

    // Save column template for roster
    await page.getByRole('button', { name: 'บันทึกแม่แบบคอลัมน์' }).first().click();
    await expect(page.locator('.toast')).toContainText('บันทึกแม่แบบคอลัมน์');

    // Select coverage = all and start matching
    await page.getByRole('button', { name: 'เริ่มตรวจสอบและจับคู่ผลสอบ' }).click();

    // Step 2-3 Review: 1 conflict (001 name mismatch), 1 exact (003)
    await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 1');
    await expect(page.locator('[data-case-kind="conflict"]')).toHaveCount(1);

    // A different name cannot be paired by a bulk decision. Revert a batch before continuing.
    await page.getByLabel('การแก้ไขหลายรายการ').selectOption('awards');
    await page.getByRole('button',{name:'เลือกทั้งหมดตามตัวกรอง (1)'}).click();
    await page.getByRole('button',{name:'ตรวจสอบที่เลือก (1)'}).click();
    await page.getByRole('button',{name:'ยืนยันแก้ไข 1 รายการ'}).click();
    await page.getByRole('button',{name:'ย้อนการแก้ไขล่าสุด'}).click();
    await expect(page.getByTestId('save-status')).toHaveText('บันทึกแล้ว');

    // Resolve conflict using roster data -> verify autosave 'บันทึกแล้ว' and 'รอตรวจสอบ 0'
    await page.getByRole('button', { name: 'ใช้ข้อมูลจากไฟล์รายชื่อ' }).click();
    await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 0');
    await expect(page.getByTestId('save-status')).toHaveText('บันทึกแล้ว');

    // Reload page -> verify draft restores with 'รอตรวจสอบ 0'
    await page.reload();
    await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 0');

    // Export checked Excel and verify leading zero '001', award 'GOLD', and ZERO contact info / PII
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'ส่งออก Excel ที่ตรวจแล้ว' }).click(),
    ]);
    const savedPath = join(workDir, 'exported.xlsx');
    await download.saveAs(savedPath);
    const parsedSheets = await readXlsxFile(savedPath);
    const rows = Array.isArray(parsedSheets[0]?.data) ? parsedSheets[0].data : parsedSheets;
    const headerRow = rows[0].map((v) => String(v || ''));
    expect(headerRow).toContain('เลขประจำตัวสอบ');
    expect(headerRow).toContain('รางวัล');
    expect(headerRow.join('|')).not.toMatch(/email|phone|เบอร์|อีเมล|วันเกิด|ที่อยู่/i);
    const row001 = rows.find((r) => String(r[0]) === '001');
    expect(row001, 'Leading zero exam number 001 must remain string 001').toBeTruthy();
    expect(row001[1]).toBe('Somchai Jaidee');
    expect(row001[6]).toBe('GOLD');

    // Responsive check at 390px mobile & 1280px desktop — zero horizontal overflow!
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const bounds = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        doc: document.documentElement.scrollWidth,
      }));
      expect(bounds.doc, `Admin results review overflows at ${width}px`).toBeLessThanOrEqual(bounds.viewport);
    }
  } finally {
    const cleanDb = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await cleanDb.connect();
    try {
      await cleanDb.query('UPDATE exam_rounds SET active = false WHERE id = $1', [roundId]);
    } finally {
      await cleanDb.end();
    }
    await rm(workDir, { recursive: true, force: true });
  }
});
