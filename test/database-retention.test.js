import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getPool } from '../server/db.js';
import { runRetention } from '../server/retention.js';
import { seed } from '../server/seed.js';

const url = process.env.TEST_DATABASE_URL;
test('retention expires only completed 3-month operational history and preserves all applications, results, and photos across Jan 1', { skip: !url }, async t => {
  const target = new URL(url);
  assert.ok(['localhost','127.0.0.1','::1'].includes(target.hostname) && target.pathname.includes('test') && process.env.DATABASE_URL === url);
  t.after(() => getPool().end());
  await seed();
  const db = getPool();
  const at = new Date('2027-01-01T00:00:00+07:00');
  const id = randomUUID();
  const owner = (await db.query(`INSERT INTO users(google_sub,email,display_name) VALUES($1,$2,'Retention') RETURNING id`, [id, id + '@example.test'])).rows[0].id;
  const round = 'retention-' + id;
  await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date)
    VALUES($1,'bbb','Retention','2569','HEAT','2026-01-01','2026-11-01','2026-12-01')`, [round]);
  async function make(status, eligible = false, published = true) {
    const applicant = (await db.query(`INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
      VALUES('Test','Student','2017-01-01','Test','a@example.test','0800000000') RETURNING id`)).rows[0].id;
    const app = (await db.query(`INSERT INTO applications(applicant_id,owner_user_id,source,status,registration_total_satang,submitted_at)
      VALUES($1,$2,'self',$3,0,'2026-01-01') RETURNING id`, [applicant, owner, status])).rows[0].id;
    const item = (await db.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
      VALUES($1,$2,'grade-1','paper','center-554',0,'{}',$3) RETURNING id`, [app, round, randomUUID()])).rows[0].id;
    if (published) await db.query("INSERT INTO results(application_item_id,award,eligible_for_final,published_at) VALUES($1,$2,$3,'2026-12-15')", [item, eligible ? '1ST AWARD' : 'MERIT', eligible]);
    await db.query("INSERT INTO certificate_photos(application_item_id,drive_file_id,file_name,uploaded_by) VALUES($1,$2,'test.jpg',$3)", [item, randomUUID(), owner]);
    return { app, item };
  }
  const done = await make('approved');
  const open = [await make('pending'), await make('approved', true), await make('approved', false, false)];
  const allApps = [done, ...open];
  await db.query(`INSERT INTO audit_logs(entity_type,entity_id,action,created_at)
    VALUES ('test',$1,'expired','2026-09-30T23:59:59+07'),('test',$1,'boundary','2026-10-01T00:00:00+07'),('test',$1,'recent','2026-12-01')`, [id]);
  await db.query(`INSERT INTO integration_jobs(kind,status,payload,updated_at)
    SELECT kind,status,jsonb_build_object('test',$1::text),'2026-09-01' FROM
    (VALUES ('gmail.send','completed'),('sheets.sync_item','completed'),('gmail.send','pending'),('sheets.sync_item','failed')) jobs(kind,status)`, [id]);

  const preview = await runRetention({ at });
  assert.equal(preview.dryRun, true);
  assert.ok(preview.audits >= 1);
  assert.ok(preview.jobs >= 2);
  assert.equal(Object.hasOwn(preview, 'applicationIds'), false);
  assert.equal(Object.hasOwn(preview, 'applications'), false);
  assert.equal(Object.hasOwn(preview, 'photos'), false);

  const executed = await runRetention({ at, dryRun: false });
  assert.equal(executed.dryRun, false);
  assert.equal((await runRetention({ at, dryRun: false })).skipped, true);

  assert.deepEqual((await db.query('SELECT action FROM audit_logs WHERE entity_id=$1 ORDER BY created_at', [id])).rows.map(r => r.action), ['boundary', 'recent']);
  assert.deepEqual((await db.query("SELECT status FROM integration_jobs WHERE payload->>'test'=$1 ORDER BY status", [id])).rows.map(r => r.status), ['failed', 'pending']);

  // Jan 1 must NEVER soft-delete completed applications or delete certificate_photos/results
  assert.equal((await db.query('SELECT 1 FROM applications WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL', [allApps.map(r => r.app)])).rowCount, allApps.length);
  assert.equal((await db.query('SELECT 1 FROM certificate_photos WHERE application_item_id=ANY($1::uuid[])', [allApps.map(r => r.item)])).rowCount, allApps.length);
  assert.equal((await db.query('SELECT 1 FROM results WHERE application_item_id=$1', [done.item])).rowCount, 1);
  assert.equal((await db.query("SELECT 1 FROM integration_jobs WHERE payload->>'applicationItemId'=$1", [done.item])).rowCount, 0);
});
