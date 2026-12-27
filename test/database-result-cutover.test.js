import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { promisify } from 'node:util';
import { getPool } from '../server/db.js';
import { checkCutover } from '../server/resultCutover.js';
import { seed } from '../server/seed.js';

const execFileAsync = promisify(execFile);
const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Result cutover DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await getPool().end();
  });

  test('checkCutover ตรวจจับ unlinked legacy claim และ active verification grant พร้อม CLI ไม่รั่ว PII', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const userId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Cutover User',false) RETURNING id",
      [`co-u-${run}`, `co-u-${run}@example.test`],
    )).rows[0].id;

    const year = `20${50 + (parseInt(run.slice(0, 2), 16) % 30)}`;
    const heatId = `timo-heat-co-${run}`;
    const finalId = `timo-final-co-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
       VALUES
         ($1,'timo','TIMO Heat CO',$3,'HEAT',current_date-20,current_date-10,false,true),
         ($2,'timo','TIMO Final CO',$3,'FINAL',current_date-1,current_date+10,true,true)`,
      [heatId, finalId, year],
    );

    // 1) Clean round -> 0 blockers
    const clean = await checkCutover(db, heatId);
    assert.deepEqual(clean.blockers, []);

    // 2) Add legacy published result + claimed final_invitation + active verification grant
    const gradeP4 = (await db.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 4'")).rows[0].id;
    const center500 = (await db.query("SELECT id FROM exam_centers WHERE code='500'")).rows[0].id;
    const secretName = `PrivateName_${run}`;
    const applicantId = (await db.query(
      `INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
       VALUES($1,'Secret','2015-01-01','Alpha','secret-pii@example.test','0899998888') RETURNING id`,
      [secretName],
    )).rows[0].id;
    const heatAppId = (await db.query(
      `INSERT INTO applications(owner_user_id,applicant_id,source,status,registration_total_satang)
       VALUES($1,$2,'self','approved',100000) RETURNING id`,
      [userId, applicantId],
    )).rows[0].id;
    const heatItemId = (await db.query(
      `INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,online_exam_email,fee_satang,snapshot,duplicate_key)
       VALUES($1,$2,$3,'online',$4,'secret-pii@example.test',100000,'{}'::jsonb,$5) RETURNING id`,
      [heatAppId, heatId, gradeP4, center500, `dup-co-${run}`],
    )).rows[0].id;
    await db.query(
      `INSERT INTO results(application_item_id,award,eligible_for_final,published_at)
       VALUES($1,'GOLD',true,now())`,
      [heatItemId],
    );
    const invId = (await db.query(
      `INSERT INTO final_invitations(heat_application_item_id,final_exam_round_id,claimed_application_id)
       VALUES($1,$2,$3) RETURNING id`,
      [heatItemId, finalId, heatAppId],
    )).rows[0].id;
    await db.query(
      `INSERT INTO final_verification_grants(token_hash,final_invitation_id,heat_application_id,heat_application_item_id,verified_user_id,expires_at)
       VALUES($1,$2,$3,$4,$5,now() + interval '1 hour')`,
      [`tok-${run}`, invId, heatAppId, heatItemId, userId],
    );

    const blocked = await checkCutover(db, heatId);
    assert.ok(blocked.blockers.includes('ACTIVE_VERIFICATION_GRANT'));
    assert.ok(blocked.blockers.includes('UNLINKED_CLAIM'));

    // 3) CLI exits with code 2 when blocked and prints ZERO PII!
    let cliError = null;
    try {
      await execFileAsync('node', ['scripts/check-result-cutover.js', '--round', heatId], {
        env: { ...process.env, DATABASE_URL: databaseUrl },
      });
    } catch (err) {
      cliError = err;
    }
    assert.ok(cliError, 'CLI must exit non-zero when cutover blockers exist');
    assert.equal(cliError.code, 2);
    const combinedOutput = `${cliError.stdout || ''}\n${cliError.stderr || ''}`;
    assert.ok(combinedOutput.includes('UNLINKED_CLAIM'));
    assert.ok(!combinedOutput.includes(secretName), 'CLI output must not leak candidate name');
    assert.ok(!combinedOutput.includes('secret-pii@example.test'), 'CLI output must not leak email');
    assert.ok(!combinedOutput.includes('0899998888'), 'CLI output must not leak phone');
  });
}
