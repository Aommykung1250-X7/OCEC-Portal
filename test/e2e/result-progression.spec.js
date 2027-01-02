import { lookup } from './final-entry.js';
import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { closeFixtures, createSchoolFinalFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('Exam-day grade change keeps HEAT app untouched, walk-in claims FINAL once via owner binding, BBB FINAL->FINAL_X works, and legacy round coexists', async ({ browser }) => {
  const run = randomBytes(4).toString('hex');
  const year = `20${60 + (parseInt(run.slice(0, 2), 16) % 25)}`;
  const heatId = `hkimo-heat-prog-${run}`;
  const finalId = `hkimo-final-prog-${run}`;
  const bbbFinalId = `bbb-final-prog-${run}`;
  const bbbFinalXId = `bbb-finalx-prog-${run}`;

  // Also seed a legacy control round fixture to prove coexistence!
  const legacyFixture = await createSchoolFinalFixture({ examNumber: `00${run.slice(0, 4)}` });

  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  let heatItemId;
  let gradeP4;
  let center554;
  let prevVisibilityRow = null;
  try {
    prevVisibilityRow = (await db.query('SELECT results_years, status_years FROM public_visibility_settings WHERE singleton=true')).rows[0] || null;
    // Ensure candidate & coordinator mock users exist so admin can bind owners
    await db.query(`
      INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ('ocec-test-candidate','candidate@ocec.test','Test Candidate',false),
        ('ocec-test-coordinator','coordinator@ocec.test','Test Coordinator',false)
      ON CONFLICT (google_sub) DO NOTHING
    `);
    const candidateUserId = (await db.query("SELECT id FROM users WHERE google_sub='ocec-test-candidate'")).rows[0].id;

    gradeP4 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 4'")).rows[0].id;
    const gradeP5 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 5'")).rows[0].id;
    const gradeP6 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 6'")).rows[0].id;
    center554 = (await db.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;
    const center500 = (await db.query("SELECT id FROM exam_centers WHERE code='500'")).rows[0].id;

    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,exam_date,is_open,active,schedule_confirmed,online_price_satang,paper_price_satang,venue_name)
       VALUES
         ($1,'hkimo',$5,$7,'HEAT',current_date-20,current_date-10,current_date-15,false,true,true,100000,100000,'Onsite'),
         ($2,'hkimo',$6,$7,'FINAL',current_date-1,current_date+10,current_date+20,true,true,true,150000,150000,'Onsite'),
         ($3,'bbb','BBB Final Prog',$7,'FINAL',current_date-20,current_date-10,current_date-15,false,true,true,150000,150000,'Onsite'),
         ($4,'bbb','BBB Final X Prog',$7,'FINAL_X',current_date-1,current_date+10,current_date+20,true,true,true,180000,180000,'Onsite')`,
      [heatId, finalId, bbbFinalId, bbbFinalXId, `HKIMO Heat ${run}`, `HKIMO Final ${run}`, year],
    );

    for (const rid of [finalId, bbbFinalXId]) {
      for (const gid of [gradeP4, gradeP5, gradeP6]) {
        await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [rid, gid]);
      }
      await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [rid, center500]);
      await db.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [rid, center554]);
    }

    await db.query(
      `INSERT INTO public_visibility_settings(singleton, results_years, status_years)
       VALUES(true, ARRAY['2026', $1], ARRAY['2026', $1])
       ON CONFLICT(singleton) DO UPDATE SET
         results_years = ARRAY(SELECT DISTINCT unnest(public_visibility_settings.results_years || ARRAY['2026', $1]))`,
      [year],
    );

    // Original HEAT application for Child #1: PRIMARY 4, paper, center-554
    const apId = (await db.query(
      `INSERT INTO applicants(first_name_en,last_name_en,first_name_th,last_name_th,gender,date_of_birth,school_name,contact_email,contact_phone)
       VALUES('Nong','Changed','น้อง','เปลี่ยนชั้น','Female','2014-05-10','Alpha School','candidate@ocec.test','0811112222') RETURNING id`,
    )).rows[0].id;
    const appId = (await db.query(
      `INSERT INTO applications(owner_user_id,applicant_id,source,status,registration_total_satang)
       VALUES($1,$2,'self','approved',100000) RETURNING id`,
      [candidateUserId, apId],
    )).rows[0].id;
    heatItemId = (await db.query(
      `INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
       VALUES($1,$2,$3,'paper',$4,100000,'{}'::jsonb,$5) RETURNING id`,
      [appId, heatId, gradeP4, center554, `prog-heat-${run}`],
    )).rows[0].id;
  } finally {
    await db.end();
  }

  const workDir = await mkdtemp(join(tmpdir(), 'ocec-res-prog-'));
  const heatRoster = join(workDir, 'heat-roster.csv');
  const heatAwards = join(workDir, 'heat-awards.csv');
  const bbbRoster = join(workDir, 'bbb-roster.csv');
  const bbbAwards = join(workDir, 'bbb-awards.csv');
  const fxRoster = join(workDir, 'fx-roster.csv');
  const fxAwards = join(workDir, 'fx-awards.csv');

  // Child #1 changed to PRIMARY 5 online on exam day (new exam no 00599), Child #2 is walk-in (00600, no prior HEAT app!)
  await writeFile(
    heatRoster,
    [
      'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รูปแบบสอบ',
      '00599,Nong Changed,Alpha School,PRIMARY 5,online',
      '00600,Walkin Star,Beta School,PRIMARY 6,online',
    ].join('\n'),
    'utf8',
  );
  await writeFile(
    heatAwards,
    [
      'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รางวัล,รูปแบบสอบ',
      '00599,Nong Changed,Alpha School,PRIMARY 5,GOLD,online',
      '00600,Walkin Star,Beta School,PRIMARY 6,SILVER,online',
    ].join('\n'),
    'utf8',
  );
  await writeFile(bbbRoster, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น\n00701,Bbb Finalist,Gamma,PRIMARY 5\n', 'utf8');
  await writeFile(bbbAwards, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รางวัล\n00701,Bbb Finalist,Gamma,PRIMARY 5,GOLD\n', 'utf8');
  await writeFile(fxRoster, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น\n00801,Bbb FinalX,Gamma,PRIMARY 5\n', 'utf8');
  await writeFile(fxAwards, 'เลขประจำตัวสอบ,ชื่อ-นามสกุล,โรงเรียน,ระดับชั้น,รางวัล\n00801,Bbb FinalX,Gamma,PRIMARY 5,GOLD\n', 'utf8');

  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const adminPage = await adminCtx.newPage();
  const candCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const candPage = await candCtx.newPage();
  const strangerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const strangerPage = await strangerCtx.newPage();

  async function publishViaUi(roundId, rosterPath, awardsPath) {
    await adminPage.goto(`/portal-admin/results?round=${encodeURIComponent(roundId)}`);
    await expect(adminPage.locator('#result-round-select')).toBeDisabled();
    await adminPage.getByRole('combobox',{name:'รายการสอบ',exact:true}).selectOption(roundId===heatId?'hkimo':'bbb');
    await adminPage.locator('#result-round-select').selectOption(roundId);
    await adminPage.getByTestId('upload-roster').setInputFiles(rosterPath);
    await adminPage.getByTestId('upload-awards').setInputFiles(awardsPath);
    await adminPage.getByRole('button', { name: 'เริ่มตรวจสอบและจับคู่ผลสอบ' }).click();
    await expect(adminPage.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 0');
    await adminPage.getByRole('button', { name: 'ไปสรุปและประกาศผล →' }).click();
    await adminPage.locator('input[type="checkbox"]').check();
    await adminPage.getByRole('button', { name: 'ประกาศผลสอบ' }).click();
    await expect(adminPage.getByText('ฉบับที่ 1 (ฉบับปัจจุบัน)')).toBeVisible();
  }

  try {
    // 1) Admin signs in & publishes HEAT, BBB FINAL, and BBB FINAL_X
    await adminPage.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/portal-admin/results')}&testPersona=admin`);
    await publishViaUi(heatId, heatRoster, heatAwards);

    const changed = adminPage.locator('tr', { hasText: '00599' });
    await expect(changed).toContainText('ยังไม่ผูกบัญชี');
    await candPage.goto('/api/auth/google/start?returnTo=/applications&testPersona=candidate');
    const card = candPage.locator('.application-card', {hasText:'Nong Changed'});
    await expect(card).toContainText('ประกาศผลแล้ว');
    await expect(card).not.toContainText('ผ่านการสอบรอบ HEAT');
    await card.getByRole('link',{name:'ตรวจผลที่นี่'}).click();
    await expect(candPage.locator('.pc-results-select-wrap select')).toHaveValue(heatId);

    // Explicit binding still protects an existing owner's FINAL right.
    await changed.getByRole('button', { name: 'ผูกบัญชี' }).click();
    const bind = adminPage.getByRole('dialog', { name: 'ผูกบัญชีเจ้าของผลสอบ' });
    await bind.locator('#owner-user-search').fill('candidate@ocec.test');
    await bind.locator('#owner-user-select').selectOption(await bind.locator('option',{hasText:'candidate@ocec.test'}).getAttribute('value'));
    await bind.locator('#owner-app-item').fill(heatItemId);
    await bind.locator('#owner-bind-reason').fill('ตรวจสอบใบสมัครเดิมแล้ว');
    await bind.getByRole('button', { name: 'ยืนยันผูกบัญชีเจ้าของผลสอบ' }).click();
    await expect(changed).toContainText('candidate@ocec.test');

    await adminPage.locator('tr', { hasText: '00600' }).getByRole('button', { name: 'ผูกบัญชี' }).click();
    const bindDialog2 = adminPage.getByRole('dialog', { name: 'ผูกบัญชีเจ้าของผลสอบ' });
    await bindDialog2.locator('#owner-user-search').fill('candidate@ocec.test');
    await expect(bindDialog2.locator('#owner-user-select option', { hasText: 'candidate@ocec.test' })).toHaveCount(1);
    await bindDialog2.locator('#owner-user-select').selectOption(await bindDialog2.locator('#owner-user-select option', {hasText:'candidate@ocec.test'}).getAttribute('value'));
    await bindDialog2.locator('#owner-bind-reason').fill('ยืนยัน Walk-in ด้วยบัตรประชาชน');
    await bindDialog2.getByRole('button', { name: 'ยืนยันผูกบัญชีเจ้าของผลสอบ' }).click();
    await expect(adminPage.locator('tr', { hasText: '00600' })).toContainText('candidate@ocec.test');

    // Publish BBB FINAL & BBB FINAL_X
    await publishViaUi(bbbFinalId, bbbRoster, bbbAwards);
    await publishViaUi(bbbFinalXId, fxRoster, fxAwards);

    // 2) Stranger (coordinator) CANNOT see or claim candidate's progression right!
    await strangerPage.goto(`/api/auth/google/start?returnTo=${encodeURIComponent('/results')}&testPersona=coordinator`);
    await strangerPage.goto(`/results?candidateNo=00599&examRoundId=${encodeURIComponent(heatId)}`);
    await expect(strangerPage.locator('.pc-result-individual-card')).toContainText('Nong Changed');
    await expect(strangerPage.locator('.pc-result-individual-card').getByRole('button',{name:/สมัครสอบ/})).toHaveCount(0);
    await strangerPage.goto('/apply/final?right=old&round=old');
    await expect(strangerPage).toHaveURL(/\/apply\/final$/);
    await lookup(strangerPage,{roundId:finalId,examNo:'00599',name:'Nong Changed'});
    await expect(strangerPage.locator('.final-entry')).toContainText('ตรวจสอบเลข');
    await expect(strangerPage.locator('.final-entry')).not.toContainText('Nong Changed');
    await candPage.goto('/api/auth/google/start?returnTo=/results&testPersona=candidate');
    await candPage.goto(`/results?candidateNo=00599&examRoundId=${encodeURIComponent(heatId)}`);
    await expect(candPage.locator('.pc-result-individual-card')).toContainText('PRIMARY 5');
    await expect(candPage.locator('.pc-result-individual-card')).toContainText('GOLD');
    await expect(candPage.locator('.pc-result-individual-card').getByRole('button',{name:/สมัครสอบ/})).toHaveCount(0);
    for(const [examNo,first] of [['00599','Nong'],['00600','Walkin']]){
      await candPage.goto('/apply/final');
      await lookup(candPage,{roundId:finalId,examNo,name:first==='Nong'?'Nong Changed':'Walkin Star'});
      await candPage.getByRole('button',{name:'ยืนยันและสมัครสอบ'}).click();
      await expect(candPage).toHaveURL(/\/apply\/final$/);
      await expect(candPage.locator('.final-source-banner')).toContainText(examNo);
      await expect(candPage.getByLabel('English First Name')).toHaveValue(first);
    }
    await candPage.goto(`/results?candidateNo=00701&examRoundId=${encodeURIComponent(bbbFinalId)}`);
    await expect(candPage.locator('.pc-result-individual-card')).toContainText('Bbb Finalist');
    await expect(candPage.locator('.pc-result-individual-card').getByRole('button',{name:/สมัครสอบ/})).toHaveCount(0);
    await candPage.goto(`/results?candidateNo=00801&examRoundId=${encodeURIComponent(bbbFinalXId)}`);
    await expect(candPage.locator('.pc-result-individual-card')).toContainText('Bbb FinalX');
    await expect(candPage.locator('.pc-result-individual-card').getByRole('button', { name: /สมัครสอบ/ })).toHaveCount(0);

    // 5) Legacy control round STILL works on /results!
    await candPage.goto(`/results?candidateNo=${legacyFixture.examNumber}&examRoundId=bbb-heat-2569`);
    await expect(candPage.locator('.pc-result-individual-card')).toContainText(legacyFixture.name);

    // 6) Verify original HEAT application in PostgreSQL was NEVER mutated (remains PRIMARY 4 / paper / center-554)!
    const verifyDb = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await verifyDb.connect();
    try {
      const heatRow = (await verifyDb.query('SELECT grade_id, format, center_id FROM application_items WHERE id=$1', [heatItemId])).rows[0];
      expect(heatRow.grade_id).toBe(gradeP4);
      expect(heatRow.format).toBe('paper');
      expect(heatRow.center_id).toBe(center554);
    } finally {
      await verifyDb.end();
    }
  } finally {
    const restoreDb = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await restoreDb.connect();
    try {
      await restoreDb.query(
        'DELETE FROM result_heads WHERE exam_round_id = ANY($1::text[])',
        [[heatId, finalId, bbbFinalId, bbbFinalXId]],
      );
      await restoreDb.query(
        'UPDATE exam_rounds SET active = false WHERE id = ANY($1::text[])',
        [[heatId, finalId, bbbFinalId, bbbFinalXId]],
      );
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
    await adminCtx.close();
    await candCtx.close();
    await strangerCtx.close();
    await rm(workDir, { recursive: true, force: true });
  }
});
