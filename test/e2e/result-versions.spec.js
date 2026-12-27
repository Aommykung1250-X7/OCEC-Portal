import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

test('Unresolved draft disables publish while v1 stays live, v2 diff & single-person clone update cleanly', async ({ page, context }) => {
  const run = randomBytes(4).toString('hex');
  const roundId = `timo-heat-e2e-ver-${run}`;
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  let prevVisibilityRow = null;
  try {
    prevVisibilityRow = (await db.query('SELECT results_years, status_years FROM public_visibility_settings WHERE singleton=true')).rows[0] || null;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
       VALUES($1,'timo',$2,'2026','HEAT',current_date-20,current_date-10,false,true)`,
      [roundId, `TIMO Heat Ver ${run}`],
    );
    await db.query(
      `INSERT INTO public_visibility_settings(singleton, results_years, status_years)
       VALUES(true, ARRAY['2026'], ARRAY['2026'])
       ON CONFLICT(singleton) DO UPDATE SET
         results_years = ARRAY(SELECT DISTINCT unnest(public_visibility_settings.results_years || ARRAY['2026']))`,
    );
  } finally {
    await db.end();
  }

  const workDir = await mkdtemp(join(tmpdir(), 'ocec-res-ver-'));
  const rosterV1 = join(workDir, 'roster-v1.csv');
  const awardsV1 = join(workDir, 'awards-v1.csv');
  const rosterV2 = join(workDir, 'roster-v2.csv');
  const awardsV2 = join(workDir, 'awards-v2.csv');

  await writeFile(rosterV1, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น\n00101,Ada Original,Alpha,PRIMARY 4\n00102,Ben Original,Alpha,PRIMARY 4\n', 'utf8');
  await writeFile(awardsV1, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รางวัล\n00101,Ada Original,Alpha,PRIMARY 4,GOLD\n00102,Ben Original,Alpha,PRIMARY 4,BRONZE\n', 'utf8');

  await writeFile(rosterV2, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น\n00101,Ada Updated,Alpha,PRIMARY 4\n00102,Ben Original,Alpha,PRIMARY 4\n', 'utf8');
  await writeFile(awardsV2, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รางวัล\n00101,Ada WrongName,Alpha,PRIMARY 4,SILVER\n00102,Ben Original,Alpha,PRIMARY 4,BRONZE\n', 'utf8');

  try {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/results')}&testPersona=admin`);

    // 1) Publish v1 cleanly
    await expect(page.locator('#result-round-select')).toBeDisabled();
    await page.getByRole('combobox',{ name:'รายการสอบ',exact:true }).selectOption('timo');
    await page.locator('#result-round-select').selectOption(roundId);
    await page.getByTestId('upload-roster').setInputFiles(rosterV1);
    await page.getByTestId('upload-awards').setInputFiles(awardsV1);
    await page.getByRole('button', { name: 'เริ่มตรวจสอบและจับคู่ผลสอบ' }).click();
    await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 0');
    await page.getByRole('button', { name: 'ไปสรุปและประกาศผล →' }).click();
    await expect(page.getByText('ข้อมูลที่ยังมีปัญหา 0 รายการ')).toBeVisible();
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'ประกาศผลสอบ' }).click();
    await expect(page.getByText('ฉบับที่ 1 (ฉบับปัจจุบัน)')).toBeVisible();

    // Verify v1 is live in a separate public page
    const publicPage = await context.newPage();
    await publicPage.goto(`/results?candidateNo=00101&examRoundId=${encodeURIComponent(roundId)}`);
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('Ada Original');
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('GOLD');

    // 2) Start v2 import with 1 unresolved conflict (00101 name mismatch)
    await page.getByRole('button', { name: 'นำเข้าไฟล์ชุดใหม่' }).click();
    await page.getByTestId('upload-roster').setInputFiles(rosterV2);
    await page.getByTestId('upload-awards').setInputFiles(awardsV2);
    await page.getByRole('button', { name: 'เริ่มตรวจสอบและจับคู่ผลสอบ' }).click();
    await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 1');

    // Jump straight to Step 4 Summary while unresolved -> must show 'ข้อมูลที่ยังมีปัญหา 1' and disable Publish!
    await page.getByRole('button', { name: 'ไปสรุปและประกาศผล →' }).click();
    await expect(page.getByTestId('summary-issues-banner')).toContainText('ข้อมูลที่ยังมีปัญหา 1');
    await expect(page.getByRole('button', { name: 'ประกาศผลสอบ' })).toBeDisabled();

    // Public page STILL shows v1 untouched!
    await publicPage.reload();
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('Ada Original');
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('GOLD');

    // 3) Go back, resolve conflict, confirm REUSED_NUMBER continuity as same person, publish v2 with required reason
    await page.getByRole('button', { name: 'กลับไปจัดการรายการที่ค้าง' }).click();
    await page.getByRole('button', { name: 'ใช้ข้อมูลจากไฟล์รายชื่อ' }).click();
    await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 0');
    await expect(page.getByTestId('save-status')).toHaveText('บันทึกแล้ว');
    await page.getByRole('button', { name: 'ไปสรุปและประกาศผล →' }).click();
    // 00101 changed name from 'Ada Original' to 'Ada Updated' -> continuity panel asks admin to confirm!
    await expect(page.getByTestId('continuity-conflicts-panel')).toBeVisible();
    await page.getByRole('button', { name: 'ยืนยันเป็นคนเดิม (คงสิทธิ์และประวัติเดิม)' }).click();
    await expect(page.getByText('ข้อมูลที่ยังมีปัญหา 0 รายการ')).toBeVisible();
    await expect(page.getByText('ความเปลี่ยนแปลงเทียบกับฉบับที่ 1')).toBeVisible();
    await page.locator('#publish-reason-input').fill('อัปเดตผลสอบฉบับที่ 2 ตามคะแนนที่ตรวจซ้ำ');
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'ประกาศผลสอบ' }).click();
    await expect(page.getByText('ฉบับที่ 2 (ฉบับปัจจุบัน)')).toBeVisible();

    // Public page now shows v2!
    await publicPage.reload();
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('Ada Updated');
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('SILVER');

    // 4) Single-person clone edit -> publish v3
    await page.getByRole('button', { name: 'แก้ไขรายคน' }).click();
    await page.getByRole('tab', { name: /รายการที่ตรวจแล้ว/ }).click();
    await page.locator('tr', { hasText: '00102' }).getByRole('button', { name: 'แก้ไข' }).click();
    const editDialog = page.getByRole('dialog', { name: 'แก้ไขผลสอบรายคน' });
    await editDialog.locator('input').nth(1).fill('Ben Corrected');
    await editDialog.locator('input').last().fill('แก้ตัวสะกดชื่อตามบัตรประชาชน');
    await editDialog.getByRole('button', { name: 'บันทึกการแก้ไข' }).click();
    await expect(page.getByTestId('save-status')).toHaveText('บันทึกแล้ว');
    await page.getByRole('button', { name: 'ไปสรุปและประกาศผล →' }).click();
    await expect(page.getByRole('button',{name:'ประกาศผลสอบ'})).toBeDisabled();
    await page.getByRole('button', { name: 'ยืนยันเป็นคนเดิม (คงสิทธิ์และประวัติเดิม)' }).click();
    await expect(page.getByTestId('continuity-conflicts-panel')).toHaveCount(0);
    await page.locator('#publish-reason-input').fill('แก้ชื่อ 00102 ตามคำร้อง');
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: 'ประกาศผลสอบ' }).click();
    await expect(page.getByText('ฉบับที่ 3 (ฉบับปัจจุบัน)')).toBeVisible();

    await publicPage.goto(`/results?candidateNo=00102&examRoundId=${encodeURIComponent(roundId)}`);
    await expect(publicPage.locator('.pc-result-individual-card')).toContainText('Ben Corrected');
    await publicPage.close();
  } finally {
    const restoreDb = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await restoreDb.connect();
    try {
      await restoreDb.query('DELETE FROM result_heads WHERE exam_round_id = $1', [roundId]);
      await restoreDb.query('UPDATE exam_rounds SET active = false WHERE id = $1', [roundId]);
      if (prevVisibilityRow) {
        await restoreDb.query(
          'UPDATE public_visibility_settings SET results_years=$1, status_years=$2 WHERE singleton=true',
          [prevVisibilityRow.results_years, prevVisibilityRow.status_years],
        );
      } else {
        await restoreDb.query('DELETE FROM public_visibility_settings WHERE singleton=true');
      }
    } finally {
      await restoreDb.end();
    }
    await rm(workDir, { recursive: true, force: true });
  }
});
