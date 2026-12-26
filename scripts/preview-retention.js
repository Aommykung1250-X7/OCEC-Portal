import { runRetention } from '../server/retention.js';
import { getPool } from '../server/db.js';

try {
  const day = process.argv[2];
  const at = day ? new Date(day + 'T00:00:00+07:00') : new Date();
  if (!Number.isFinite(at.getTime())) throw new Error('Use YYYY-MM-DD');
  console.log(JSON.stringify(await runRetention({ dryRun: true, at }), null, 2));
} finally {
  await getPool().end();
}
