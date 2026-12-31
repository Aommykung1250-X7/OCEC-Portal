import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createSchoolFinalFixture } from './fixtures.js';

export async function publishedFinal({competition='bbb',special=false,person='candidate',bound=true,middleName='',...options}={}) {
  const fixture=await createSchoolFinalFixture({middleName,...options});
  const db=new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    const source=fixture.roundId+'-source', version=randomUUID(), id=randomUUID(), examNo='000'+fixture.examNumber;
    const award=competition==='bbb'&&!special?'1ST PRIZE AWARD':'GOLD';
    const owner=(await db.query(`INSERT INTO users(google_sub,email,display_name) VALUES($1,$2,'Parent')
      ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email RETURNING id`,['ocec-test-'+person,person+'@ocec.test'])).rows[0].id;
    await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date)
      VALUES($1,$2,'Source','2569',$3,current_date-20,current_date-10)`,[source,competition,special?'FINAL':'HEAT']);
    await db.query('UPDATE exam_rounds SET competition_id=$1,title=$2,round_type=$3 WHERE id=$4',[competition,competition.toUpperCase(),special?'FINAL_X':'FINAL',fixture.roundId]);
    await db.query('UPDATE application_items SET exam_round_id=$1 WHERE id=$2',[source,fixture.heatApplicationItemId]);
    await db.query('INSERT INTO result_versions(id,exam_round_id,version_number) VALUES($1,$2,1)',[version,source]);
    await db.query('INSERT INTO result_heads(exam_round_id,current_version_id) VALUES($1,$2)',[source,version]);
    await db.query(`INSERT INTO result_entries(version_id,exam_round_id,person_id,exam_no,name,school,grade,award,status,eligible_for_next)
      VALUES($1,$2,$3,$4,$5,'Browser School','PRIMARY 1',$6,'awarded',true)`,[version,source,id,examNo,fixture.name,award]);
    if (bound) await db.query(`INSERT INTO result_owners(exam_round_id,person_id,user_id,bound_by,reason) VALUES($1,$2,$3,$3,'Test binding')`,[source,id,owner]);
    return {...fixture,examNo,version,source,special,award};
  } finally { await db.end(); }
}

export async function lookup(page,fixture,no=fixture.examNo,name=fixture.name) {
  await page.getByLabel('เลือกรายการสอบ',{exact:true}).selectOption(fixture.roundId);
  await page.getByLabel('เลขประจำตัวสอบ '+(fixture.special?'FINAL':'HEAT'),{exact:true}).fill(no);
  await page.getByLabel('ชื่อและนามสกุลภาษาอังกฤษ',{exact:true}).fill(name);
  await page.getByRole('button',{name:'ตรวจสอบสิทธิ์',exact:true}).click();
}

export async function confirmFinal(page,fixture) {
  const pending=page.waitForResponse(r=>r.url().endsWith('/final-eligibility/lookup'));
  await lookup(page,fixture);
  fixture.right=(await (await pending).json()).sourceResultRightId;
  await expect(page.locator('.final-entry')).toContainText(fixture.name);
  const award=page.locator('.final-entry .pc-result-award-box.is-gold');
  await expect(award.locator('.pc-result-award-value')).toHaveText(fixture.award);
  await expect(award.locator('svg')).toBeVisible();
  await expect(award).toHaveCSS('background-image',/linear-gradient/);
  expect(await award.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('button',{name:'ยืนยันและสมัครสอบ'}).click();
}
