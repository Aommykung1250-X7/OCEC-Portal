import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { app } from '../server/index.js';
import { getPool } from '../server/db.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Result drafts DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  app.log.level = 'silent';

  async function sessionCookieFor(userId) {
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    await getPool().query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
      [createHash('sha256').update(token).digest('hex'), userId],
    );
    return `ocec_session=${token}`;
  }

  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await app.close();
    await getPool().end();
  });

  test('แอดมินสองคนบันทึกพร้อมกันต้องไม่เขียนทับกัน, รองรับ chunk idempotent, ตรวจ 403 และ template', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const adminEmail = `rd-adm-${run}@example.test`;
    const prevAdminEmails = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = [prevAdminEmails, adminEmail].filter(Boolean).join(',');
    const users = await db.query(
      `INSERT INTO users(google_sub,email,display_name,is_admin) VALUES
        ($1,$2,'Admin D',true),
        ($3,$4,'User D',false)
       RETURNING id`,
      [`rd-adm-${run}`, adminEmail, `rd-usr-${run}`, `rd-usr-${run}@example.test`],
    );
    const [adminId, userId] = users.rows.map((r) => r.id);
    const adminHeaders = { cookie: await sessionCookieFor(adminId) };
    const userHeaders = { cookie: await sessionCookieFor(userId) };

    const roundId = `hkimo-heat-rd-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
       VALUES($1,'hkimo','HKIMO Heat','2026','HEAT',current_date-20,current_date-10,false,true)`,
      [roundId],
    );

    // Non-admin MUST receive 403
    const forbidden = await app.inject({
      method: 'POST',
      url: '/api/admin/result-drafts',
      headers: userHeaders,
      payload: { roundId, coverage: 'winners' },
    });
    assert.equal(forbidden.statusCode, 403);

    // Reject > 20,000 rows in draft metadata
    const tooLarge = await app.inject({
      method: 'POST',
      url: '/api/admin/result-drafts',
      headers: adminHeaders,
      payload: { roundId, coverage: 'winners', files: { roster: { fileName: 'huge.xlsx', rowCount: 20001 } } },
    });
    assert.equal(tooLarge.statusCode, 400);

    // Create draft with conflict row (001 name mismatch)
    const created = await app.inject({
      method: 'POST',
      url: '/api/admin/result-drafts',
      headers: adminHeaders,
      payload: {
        roundId,
        coverage: 'winners',
        files: {
          roster: { fileName: 'roster.xlsx', sheetName: 'Roster', rowCount: 2, mapping: { no: 'ID', name: 'Name' } },
          awards: { fileName: 'awards.xlsx', sheetName: 'Awards', rowCount: 1, mapping: { no: 'ID', award: 'Award' } },
        },
      },
    });
    assert.equal(created.statusCode, 201);
    const draftId = created.json().draft.id;

    const rosterRows = [
      { line: 2, no: '001', name: 'Ada Alpha', school: 'School A', grade: 'PRIMARY 4', format: 'online' },
      { line: 3, no: '002', name: 'Ben Beta', school: 'School A', grade: 'PRIMARY 4', format: 'paper' },
    ];
    const awardRows = [
      { line: 2, no: '001', name: 'Ada A.', school: 'School A', grade: 'PRIMARY 4', award: 'GOLD' },
    ];

    // Upload part 0 twice (idempotent retry with same content)
    const p1 = await app.inject({ method: 'PUT', url: `/api/admin/result-drafts/${draftId}/parts/roster/0`, headers: adminHeaders, payload: { rows: rosterRows } });
    const p1Retry = await app.inject({ method: 'PUT', url: `/api/admin/result-drafts/${draftId}/parts/roster/0`, headers: adminHeaders, payload: { rows: rosterRows } });
    assert.equal(p1.statusCode, 200);
    assert.equal(p1Retry.statusCode, 200);
    assert.equal(p1Retry.json().idempotent, true);

    const p2 = await app.inject({ method: 'PUT', url: `/api/admin/result-drafts/${draftId}/parts/awards/0`, headers: adminHeaders, payload: { rows: awardRows } });
    assert.equal(p2.statusCode, 200);

    // Complete upload -> computes conflict + unmatched on server
    const completed = await app.inject({ method: 'POST', url: `/api/admin/result-drafts/${draftId}/complete`, headers: adminHeaders });
    assert.equal(completed.statusCode, 200);
    const { draft, review } = completed.json();
    assert.equal(draft.status, 'open');
    assert.equal(review.cases.some((c) => c.kind === 'conflict'), true);

    // Concurrent PATCH by two admins with the same revision -> strictly [200, 409]!
    const actions = [
      { op: 'pair', rosterId: 'roster:2', awardId: 'awards:2', prefer: 'roster' },
      { op: 'status', rosterId: 'roster:3', status: 'no_award' },
    ];
    const save = () => app.inject({
      method: 'PATCH',
      url: `/api/admin/result-drafts/${draftId}`,
      headers: adminHeaders,
      payload: { revision: draft.revision, actions },
    });
    const concurrent = await Promise.all([save(), save()]);
    assert.deepEqual(concurrent.map((x) => x.statusCode).sort(), [200, 409]);

    // Reload latest draft for round preserves decisions & leading zeros
    const latest = await app.inject({ method: 'GET', url: `/api/admin/result-drafts?roundId=${encodeURIComponent(roundId)}`, headers: adminHeaders });
    assert.equal(latest.statusCode, 200);
    assert.equal(latest.json().draft.id, draftId);
    assert.equal(latest.json().review.issues.length, 0);
    assert.equal(latest.json().review.entries.find((e) => e.no === '001')?.award, 'GOLD');

    // Column templates store ONLY mapping
    const tplPut = await app.inject({
      method: 'PUT',
      url: '/api/admin/result-templates/hkimo/roster',
      headers: adminHeaders,
      payload: { mapping: { no: 'เลขประจำตัวสอบ', name: 'ชื่อ-นามสกุล', school: 'โรงเรียน', grade: 'ระดับชั้น' } },
    });
    assert.equal(tplPut.statusCode, 200);
    const tplGet = await app.inject({ method: 'GET', url: '/api/admin/result-templates/hkimo/roster', headers: adminHeaders });
    assert.equal(tplGet.statusCode, 200);
    assert.equal(tplGet.json().template.mapping.no, 'เลขประจำตัวสอบ');

    // RESULT_MODE=off disables creating new drafts
    const prevMode = process.env.RESULT_MODE;
    process.env.RESULT_MODE = 'off';
    try {
      const offRes = await app.inject({
        method: 'POST',
        url: '/api/admin/result-drafts',
        headers: adminHeaders,
        payload: { roundId, coverage: 'all' },
      });
      assert.equal(offRes.statusCode, 403);
    } finally {
      if (prevMode === undefined) delete process.env.RESULT_MODE;
      else process.env.RESULT_MODE = prevMode;
    }
  });
}
