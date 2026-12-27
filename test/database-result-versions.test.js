import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { completeDraftUpload, createResultDraft, putDraftPart } from '../server/resultDrafts.js';
import { cloneVersionToDraft, listVersionsForRound, publishVersion } from '../server/resultVersions.js';
import { importResultRows } from '../server/results.js';
import { seed } from '../server/seed.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  test('Result versions DB suite requires disposable local PostgreSQL', { skip: 'Use npm run test:db' }, () => {});
} else {
  test.before(async () => {
    await seed();
  });

  test.after(async () => {
    await getPool().end();
  });

  async function buildOpenDraft({ roundId, adminId, baseVersionId = null, rows }) {
    const d = await createResultDraft({
      roundId,
      coverage: 'all',
      baseVersionId,
      files: {
        roster: { fileName: 'r.xlsx', rowCount: rows.roster.length },
        awards: { fileName: 'a.xlsx', rowCount: rows.awards.length },
      },
    }, adminId);
    await putDraftPart({ draftId: d.id, side: 'roster', partIndex: 0, rows: rows.roster }, adminId);
    await putDraftPart({ draftId: d.id, side: 'awards', partIndex: 0, rows: rows.awards }, adminId);
    const done = await completeDraftUpload(d.id, adminId);
    return done.draft;
  }

  test('กดประกาศซ้ำหรือใช้ร่างอิงฉบับเก่าต้องไม่เกิดสองฉบับปัจจุบัน, rollback เมื่อ sync ล้มเหลว, และกัน legacy write', async () => {
    const db = getPool();
    const run = randomBytes(4).toString('hex');
    const adminId = (await db.query(
      "INSERT INTO users(google_sub,email,display_name,is_admin) VALUES($1,$2,'Admin V',true) RETURNING id",
      [`rv-adm-${run}`, `rv-adm-${run}@example.test`],
    )).rows[0].id;

    const roundId = `timo-heat-rv-${run}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
       VALUES($1,'timo','TIMO Heat','2026','HEAT',current_date-20,current_date-10,false,true)`,
      [roundId],
    );

    const sampleRows = {
      roster: [{ line: 2, no: '001', name: 'Ada V', school: 'Alpha', grade: 'PRIMARY 4' }],
      awards: [{ line: 2, no: '001', name: 'Ada V', school: 'Alpha', grade: 'PRIMARY 4', award: 'GOLD' }],
    };

    const draft1 = await buildOpenDraft({ roundId, adminId, baseVersionId: null, rows: sampleRows });
    const draftStale = await buildOpenDraft({ roundId, adminId, baseVersionId: null, rows: sampleRows });

    // Reject if no sync hook is supplied
    await assert.rejects(
      publishVersion({ draftId: draft1.id, revision: draft1.revision, actorId: adminId, confirm: true }, null),
      { code: 'SYNC_HOOK_REQUIRED' },
    );

    // Rollback cleanly when sync hook fails
    await assert.rejects(
      publishVersion(
        { draftId: draft1.id, revision: draft1.revision, actorId: adminId, confirm: true },
        async () => { throw Object.assign(new Error('Simulated sync failure'), { code: 'SYNC_BOOM' }); },
      ),
      { code: 'SYNC_BOOM' },
    );
    const headAfterFail = await db.query('SELECT * FROM result_heads WHERE exam_round_id=$1', [roundId]);
    assert.equal(headAfterFail.rowCount, 0);

    // Concurrent publish on the same draft -> strictly 1 fulfilled!
    const sync = async () => {};
    const input = { draftId: draft1.id, revision: draft1.revision, actorId: adminId, confirm: true };
    const attempts = await Promise.allSettled([publishVersion(input, sync), publishVersion(input, sync)]);
    assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);

    // Second draft referencing stale baseVersionId=null MUST fail with STALE_VERSION!
    const stale = { draftId: draftStale.id, revision: draftStale.revision, actorId: adminId, confirm: true };
    await assert.rejects(publishVersion(stale, sync), { code: 'STALE_VERSION' });

    // Legacy importResultRows MUST be blocked (409) once round has a result_heads row!
    await assert.rejects(
      importResultRows(roundId, 'legacy.xlsx', [{ candidateNo: '001', grade: 'PRIMARY 4', schoolName: 'Alpha', candidateName: 'Ada V', award: 'GOLD' }], adminId),
      (err) => err.statusCode === 409,
    );

    // Clone v1 -> publish v2 requires non-empty reason and increments version_number to 2
    const v1 = attempts.find((x) => x.status === 'fulfilled').value;
    const cloned = await cloneVersionToDraft(v1.id, adminId);
    await assert.rejects(
      publishVersion({ draftId: cloned.draft.id, revision: cloned.draft.revision, actorId: adminId, confirm: true, reason: '' }, sync),
      { code: 'MISSING_REASON' },
    );
    const v2 = await publishVersion({ draftId: cloned.draft.id, revision: cloned.draft.revision, actorId: adminId, confirm: true, reason: 'ตรวจยืนยันรอบสอง' }, sync);
    assert.equal(v2.number, 2);
    assert.equal(v2.previousId, v1.id);

    const history = await listVersionsForRound(roundId);
    assert.equal(history.currentVersionId, v2.id);
    assert.equal(history.versions.length, 2);
  });
}
