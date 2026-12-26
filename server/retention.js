import { transaction } from './db.js';

// Retain applications, results, and certificate photos across academic years.
// Public visibility by academic year is controlled via public_visibility_settings.
// Retention only expires operational logs and completed delivery history older than 3 months.
export async function runRetention({ dryRun = true, at = new Date() } = {}) {
  return transaction(async client => {
    if (!dryRun) {
      await client.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ocec-retention'))");
    }
    const { rows: [clock] } = await client.query(`SELECT local_time::date AS day,
      (local_time - interval '3 months') AT TIME ZONE 'Asia/Bangkok' AS cutoff
      FROM (SELECT $1::timestamptz AT TIME ZONE 'Asia/Bangkok' AS local_time) t`, [at]);
    if (!dryRun && (await client.query('SELECT 1 FROM retention_runs WHERE run_date=$1', [clock.day])).rowCount) {
      return { day: clock.day, skipped: true };
    }
    const countOrDelete = async (table, predicate, value) => {
      const action = dryRun ? 'SELECT count(*)::int AS n FROM' : 'DELETE FROM';
      const result = await client.query(`${action} ${table} WHERE ${predicate}`, [value]);
      return dryRun ? result.rows[0].n : result.rowCount;
    };
    const counts = {
      audits: await countOrDelete('audit_logs', 'created_at < $1', clock.cutoff),
      jobs: await countOrDelete('integration_jobs', "status='completed' AND updated_at < $1 AND (kind='gmail.send' OR kind LIKE 'sheets.%')", clock.cutoff),
    };
    if (!dryRun) {
      await client.query('INSERT INTO retention_runs(run_date,counts) VALUES($1,$2)', [clock.day, counts]);
    }
    return { day: clock.day, dryRun, ...counts };
  });
}

export function startRetention(logger) {
  if (process.env.PORTAL_RETENTION_ENABLED !== 'true') return () => {};
  const run = () => runRetention({ dryRun: false }).then(result => {
    if (!result.skipped) logger.info({ retention: result }, 'Portal retention completed');
  }).catch(error => logger.error({ code: error.code }, 'Retention failed, retrying next hour'));
  const timer = setInterval(run, 3600000);
  timer.unref();
  run();
  return () => clearInterval(timer);
}
