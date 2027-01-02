import { waitingForReview } from './storageStatus.js';
import { randomUUID } from 'node:crypto';
import { getPool, transaction } from './db.js';
import {
  blockedJobPrefix, checkWorkspaceHealth, googleJobsPaused,
  clearGoogleWorkspaceSheetRow,
  deleteGoogleDriveFile,
  renameGoogleDriveCertificatePhoto,
  sendGoogleWorkspaceEmail,
  syncGoogleWorkspaceSheetItem,
} from './googleWorkspace.js';
import { decryptQueuedEmailText } from './integrationQueue.js';
import { deleteStagedUpload, transferStagedUpload } from './stagedUploadTransfer.js';

const RETRY_DELAYS_SECONDS = [30, 60, 120, 300, 600, 1800, 7200];
const LEASE_SECONDS = 60;
const RETRYABLE_KINDS = ['drive.transfer_upload', 'drive.delete_orphan_upload', 'bucket.delete_upload', 'sheets.sync_item'];
const GOOGLE_JOB_SCOPES = {
  'gmail.send': 'https://www.googleapis.com/auth/gmail.send',
  'sheets.sync_item': 'https://www.googleapis.com/auth/spreadsheets',
  'sheets.clear_row': 'https://www.googleapis.com/auth/spreadsheets',
  'drive.rename_photo': 'https://www.googleapis.com/auth/drive.file',
  'drive.transfer_upload': 'https://www.googleapis.com/auth/drive.file',
  'drive.delete_orphan_upload': 'https://www.googleapis.com/auth/drive.file',
};

async function claimJob() {
  const result = await getPool().query(`WITH candidate AS (
      SELECT j.id FROM integration_jobs j
      WHERE (
        (j.status IN ('pending','failed') AND j.next_attempt_at<=now()
          AND coalesce(j.last_error,'') NOT LIKE 'MANUAL_REVIEW_REQUIRED:%'
          AND coalesce(j.last_error,'') NOT LIKE 'GOOGLE_AUTH:%'
          AND (j.attempts<8 OR j.kind=ANY($3::text[])
            OR (j.kind='sheets.clear_row' AND j.payload ? 'numberingRoundId')))
        OR (j.status='running' AND j.locked_at < now()-($1::integer * interval '1 second'))
      ) AND (
        NOT ($4::jsonb ? j.kind) OR (NOT $5 AND EXISTS (
          SELECT 1 FROM google_workspace_connection c
          WHERE c.singleton=true AND c.granted_scopes @> ARRAY[$4::jsonb->>j.kind]::text[]
        ))
      )
      AND (j.kind <> 'bucket.delete_upload' OR NOT EXISTS (
        SELECT 1 FROM staged_uploads u WHERE u.id::text=j.payload->>'uploadId'
          AND u.kind='slip' AND ${waitingForReview}
      ))
      ORDER BY j.next_attempt_at,j.id
      FOR UPDATE OF j SKIP LOCKED LIMIT 1
    )
    UPDATE integration_jobs j SET status='running',attempts=j.attempts+1,locked_at=clock_timestamp(),
      lease_token=$2,updated_at=clock_timestamp()
    FROM candidate WHERE j.id=candidate.id
    RETURNING j.id,j.kind,j.payload,j.attempts,j.lease_token,j.last_error`,
  [LEASE_SECONDS, randomUUID(), RETRYABLE_KINDS, GOOGLE_JOB_SCOPES, googleJobsPaused()]);
  return result.rows[0] || null;
}

function jobLease(job) {
  const controller = new AbortController();
  const values = [job.id, job.lease_token, LEASE_SECONDS];
  const ownership = `id=$1 AND lease_token=$2 AND status='running'
    AND locked_at > clock_timestamp()-($3::integer * interval '1 second')`;
  const lostLease = () => Object.assign(new Error('Integration worker lease expired'), { lostLease: true });
  let renewing = null;
  const timer = setInterval(() => {
    if (renewing || controller.signal.aborted) return;
    renewing = getPool().query(`UPDATE integration_jobs SET locked_at=clock_timestamp() WHERE ${ownership}`, values)
      .then(({ rowCount }) => { if (!rowCount) controller.abort(lostLease()); })
      .catch(() => {})
      .finally(() => { renewing = null; });
  }, LEASE_SECONDS * 250);
  timer.unref?.();

  return {
    signal: controller.signal,
    async markSending() {
      const result = await getPool().query(`UPDATE integration_jobs SET last_error='GMAIL_IN_FLIGHT' WHERE ${ownership}`, values);
      if (!result.rowCount) throw lostLease();
    },
    async assert() {
      controller.signal.throwIfAborted();
      const result = await getPool().query(`SELECT 1 FROM integration_jobs WHERE ${ownership}`, values);
      if (!result.rowCount) throw lostLease();
    },
    async commit(work) {
      return transaction(async (client) => {
        const result = await client.query(`SELECT 1 FROM integration_jobs WHERE ${ownership} FOR UPDATE`, values);
        if (!result.rowCount) throw lostLease();
        return work(client);
      });
    },
    stop() { clearInterval(timer); },
  };
}

async function execute(job, lease) {
  if (job.kind === 'gmail.send') {
    if (job.last_error === 'GMAIL_IN_FLIGHT') {
      throw Object.assign(new Error('ตรวจสอบกล่องส่งแล้วก่อนส่งอีเมลซ้ำ'), { manualReviewRequired: true });
    }
    // Suppress pre-existing progression jobs too. Admins now contact parents directly.
    if (job.payload.resultBatchId || job.payload.resultRightId) return;
    const mail = job.payload;
    if (!mail) return;
    const payload = { ...mail, messageId: `ocec-job-${job.id}@portal` };
    if (payload.encryptedText) {
      payload.text = decryptQueuedEmailText(payload.encryptedText);
      delete payload.encryptedText;
    }
    if (payload.encryptedHtml) {
      payload.html = decryptQueuedEmailText(payload.encryptedHtml);
      delete payload.encryptedHtml;
    }
    return sendGoogleWorkspaceEmail(payload, lease);
  }
  if (job.kind === 'sheets.sync_item') return syncGoogleWorkspaceSheetItem(job.payload.applicationItemId, lease, job.payload.repair === true);
  if (job.kind === 'sheets.clear_row') return clearGoogleWorkspaceSheetRow(job.payload, null, lease);
  if (job.kind === 'drive.rename_photo') return renameGoogleDriveCertificatePhoto(job.payload.applicationItemId, lease);
  if (job.kind === 'drive.transfer_upload') return transferStagedUpload(job, lease);
  if (job.kind === 'bucket.delete_upload') return deleteStagedUpload(job, lease);
  if (job.kind === 'drive.delete_orphan_upload') return deleteGoogleDriveFile(job.payload.fileId, { signal: lease.signal });
  throw new Error(`Unsupported integration job: ${job.kind}`);
}

export async function processIntegrationJob() {
  const job = await claimJob();
  if (!job) return false;
  const lease = jobLease(job);
  let mailAccepted = false;
  try {
    const finalize = await execute(job, lease);
    mailAccepted = job.kind === 'gmail.send';
    await lease.commit(async (client) => {
      if (typeof finalize === 'function') await finalize(client);
      await client.query(`UPDATE integration_jobs SET status='completed',locked_at=NULL,lease_token=NULL,
        completed_at=now(),last_error=NULL,updated_at=now() WHERE id=$1`, [job.id]);
    });
  } catch (error) {
    if (error?.lostLease) return true;
    const rejectedDelete = job.kind === 'sheets.clear_row' && job.payload.numberingRoundId
      && job.attempts >= 8 && error?.googleStatus >= 400 && error.googleStatus < 500
      && ![408, 409, 429].includes(error.googleStatus);
    const manual = mailAccepted || Boolean(error?.manualReviewRequired) || rejectedDelete;
    const delay = RETRY_DELAYS_SECONDS[Math.min(job.attempts - 1, RETRY_DELAYS_SECONDS.length - 1)];
    const prefix = error?.googleAccount ? blockedJobPrefix(error.googleAccount) : '';
    const message = manual && job.kind === 'gmail.send' && !error?.invalidRecipient
      ? 'ตรวจสอบอีเมลในกล่องส่งแล้วก่อนลองใหม่ ระบบหยุดส่งซ้ำอัตโนมัติ'
      : prefix + String(error?.message || 'Integration request failed');
    try {
      await lease.commit((client) => client.query(`UPDATE integration_jobs SET status='failed',
        attempts=CASE WHEN $4::boolean THEN greatest(attempts,8) ELSE attempts END,locked_at=NULL,lease_token=NULL,
        next_attempt_at=now()+($2::integer * interval '1 second'),last_error=$3,updated_at=now() WHERE id=$1`,
      [job.id, manual ? 0 : Math.max(delay, error?.retryAfterSeconds || 0), (manual ? `MANUAL_REVIEW_REQUIRED: ${message}` : message).slice(0, 500), manual]));
    } catch (failureError) {
      if (!failureError?.lostLease) throw failureError;
    }
  } finally {
    lease.stop();
  }
  return true;
}

export function startIntegrationWorker(logger = console) {
  let stopped = false;
  let timer;
  const schedule = (delay) => {
    if (!stopped) timer = setTimeout(run, delay).unref();
  };
  const run = async () => {
    try {
      schedule(await processIntegrationJob() ? 25 : 3000);
    } catch (error) {
      logger.error?.({ err: error }, 'Integration worker cycle failed');
      schedule(3000);
    }
  };
  const probe = () => checkWorkspaceHealth().catch(() => logger.warn?.('Google health check unavailable'));
  const probeTimer = setInterval(probe, 15 * 60_000);
  probeTimer.unref();
  probe();
  schedule(3000);
  logger.info?.('PostgreSQL integration worker started');
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(probeTimer);
  };
}
