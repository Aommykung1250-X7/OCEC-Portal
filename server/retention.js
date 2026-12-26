import { transaction } from './db.js';

// Preserve result and invitation FKs. Use the portal's soft-delete boundary without
// invoking the admin deletion flow, which would reopen claims. Never enqueue Google writes.
const annualCandidates = `
WITH RECURSIVE live AS (
  SELECT id, school_batch_id, source_heat_application_id, submitted_at, status
  FROM applications WHERE deleted_at IS NULL
), protected(id) AS (
  SELECT a.id FROM live a
  WHERE a.status NOT IN ('approved','rejected')
    OR a.submitted_at IS NULL OR a.submitted_at >= $1::date AT TIME ZONE 'Asia/Bangkok'
    OR NOT EXISTS (SELECT 1 FROM application_items WHERE application_id=a.id)
    OR EXISTS (
      SELECT 1 FROM application_items i
      JOIN exam_rounds r ON r.id=i.exam_round_id
      LEFT JOIN results res ON res.application_item_id=i.id
      LEFT JOIN certificate_photos cp ON cp.application_item_id=i.id
      WHERE i.application_id=a.id AND (
        (NOT r.final_manually_closed AND (r.close_date IS NULL OR r.close_date >= $1::date))
        OR r.edit_close_date >= $1::date
        OR (cp.id IS NOT NULL AND cp.drive_file_id IS NULL)
        OR EXISTS (SELECT 1 FROM integration_jobs j WHERE j.status <> 'completed'
          AND (j.payload->>'sourceItemId'=i.id::text OR j.payload->>'applicationItemId'=i.id::text))
        OR (a.status='approved' AND (
          r.exam_date >= $1::date OR res.published_at IS NULL OR res.snapshot_needs_review
          OR res.published_at >= $1::date AT TIME ZONE 'Asia/Bangkok'
          OR (res.eligible_for_final AND (
            NOT EXISTS (SELECT 1 FROM final_invitations fi WHERE fi.heat_application_item_id=i.id)
            OR EXISTS (SELECT 1 FROM final_invitations fi
              JOIN exam_rounds target ON target.id=fi.final_exam_round_id
              WHERE fi.heat_application_item_id=i.id AND fi.claimed_application_id IS NULL
              AND NOT target.final_manually_closed AND (target.close_date IS NULL OR target.close_date >= $1::date))
          ))
        ))
      )
    )
  UNION
  SELECT related.id FROM protected p JOIN live held ON held.id=p.id
  CROSS JOIN LATERAL (
    SELECT held.source_heat_application_id AS id WHERE held.source_heat_application_id IS NOT NULL
    UNION ALL
    SELECT peer.id FROM applications peer WHERE peer.school_batch_id=held.school_batch_id AND peer.deleted_at IS NULL
  ) related
)
SELECT a.id FROM applications a WHERE a.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM protected p WHERE p.id=a.id)
ORDER BY a.id`;

export async function runRetention({ dryRun = true, at = new Date() } = {}) {
  return transaction(async client => {
    if (!dryRun) {
      await client.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ocec-retention'))");
    }
    const { rows: [clock] } = await client.query(`SELECT local_time::date AS day,
      (local_time - interval '3 months') AT TIME ZONE 'Asia/Bangkok' AS cutoff
      FROM (SELECT $1::timestamptz AT TIME ZONE 'Asia/Bangkok' AS local_time) t`, [at]);
    if (!dryRun && (await client.query('SELECT 1 FROM retention_runs WHERE run_date=$1',[clock.day])).rowCount) {
      return { day:clock.day, skipped:true };
    }
    const annual = clock.day.endsWith('-01-01');
    const ids = annual ? (await client.query(dryRun ? annualCandidates : annualCandidates + ' FOR UPDATE OF a',
      [clock.day])).rows.map(row => row.id) : [];
    const countOrDelete = async (table, predicate, value) => {
      const action = dryRun ? 'SELECT count(*)::int AS n FROM' : 'DELETE FROM';
      const result = await client.query(`${action} ${table} WHERE ${predicate}`,[value]);
      return dryRun ? result.rows[0].n : result.rowCount;
    };
    const counts = {
      audits: await countOrDelete('audit_logs','created_at < $1',clock.cutoff),
      jobs: await countOrDelete('integration_jobs',"status='completed' AND updated_at < $1 AND (kind='gmail.send' OR kind LIKE 'sheets.%')",clock.cutoff),
      applications: ids.length,
      photos: ids.length ? await countOrDelete('certificate_photos',
        'application_item_id IN (SELECT id FROM application_items WHERE application_id=ANY($1::uuid[]))',ids) : 0,
    };
    if (!dryRun) {
      if (ids.length) {
        await client.query(`UPDATE applications SET deleted_at=now(), delete_reason='annual_retention', version=version+1
          WHERE id=ANY($1::uuid[])`,[ids]);
        await client.query("UPDATE application_items SET duplicate_key='deleted:' || id::text || ':' || duplicate_key WHERE application_id=ANY($1::uuid[])",[ids]);
      }
      await client.query('INSERT INTO retention_runs(run_date,counts) VALUES($1,$2)',[clock.day,counts]);
    }
    return { day:clock.day, dryRun, annual, ...counts, ...(dryRun ? { applicationIds:ids } : {}) };
  });
}

export function startRetention(logger) {
  if (process.env.PORTAL_RETENTION_ENABLED !== 'true') return () => {};
  const run = () => runRetention({ dryRun:false }).then(result => {
    if (!result.skipped) logger.info({ retention: result }, 'Portal retention completed');
  }).catch(error => logger.error({ code:error.code }, 'Retention failed, retrying next hour'));
  const timer = setInterval(run, 3600000);
  timer.unref();
  run();
  return () => clearInterval(timer);
}
