import { getPool } from './db.js';

// Only the current slip can be inspected. A shared payment may be confirmed
// while another member still needs that same preview.
export const waitingForReview = `EXISTS (
  SELECT 1 FROM payment_slips ps JOIN payments p ON p.id=ps.payment_id
  JOIN applications a ON (p.application_id=a.id OR (p.application_id IS NULL AND p.school_batch_id=a.school_batch_id))
  WHERE ps.staged_upload_id=u.id AND a.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM payment_slips newer WHERE newer.payment_id=p.id AND newer.version>ps.version)
    AND (a.status='pending' OR (p.status='pending' AND a.status='approved'))
)`;

export async function storageStatus() {
  const result = await getPool().query(`WITH files AS (
    SELECT u.byte_length, u.drive_file_id, ${waitingForReview} AS held,
      EXISTS (SELECT 1 FROM integration_jobs j WHERE j.kind='drive.transfer_upload'
        AND j.payload->>'uploadId'=u.id::text AND j.status='failed') AS failed
    FROM staged_uploads u WHERE u.consumed_at IS NOT NULL AND u.bucket_deleted_at IS NULL
  ) SELECT count(*)::int AS files, coalesce(sum(byte_length),0)::bigint AS bytes,
    count(*) FILTER (WHERE failed)::int AS failed,
    count(*) FILTER (WHERE NOT failed AND drive_file_id IS NULL)::int AS transferring,
    count(*) FILTER (WHERE NOT failed AND drive_file_id IS NOT NULL AND held)::int AS held,
    count(*) FILTER (WHERE NOT failed AND drive_file_id IS NOT NULL AND NOT held)::int AS cleaning FROM files`);
  return result.rows[0];
}
