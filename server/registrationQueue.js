import { randomUUID } from 'node:crypto';
import { submitIndividualApplication, submitSchoolBatch, validateRegistrationQueueEntry } from './applications.js';
import { submissionRequestHash } from './applicationSubmissionReceipts.js';
import { getPool, transaction } from './db.js';
import { decryptQueuedEmailText, encryptQueuedEmailText } from './integrationQueue.js';

const processingLimit = 200;
const maximumAttempts = 8;
const maximumBacklog = 3000;
const leaseMs = 120_000;

function rejection(message, statusCode = 409) {
  return Object.assign(new Error(message), { statusCode });
}

function publicStatus({ id, status, result, error }) {
  return { id, status, ...(result && { result }), ...(error && { error }) };
}

export async function adminRegistrationStatus(id) {
  const { rows: [row] } = await getPool().query(
    'SELECT status,result,error FROM registration_queue WHERE id=$1', [id],
  );
  if (!row) return { status: 'not_found' };
  if (row.status === 'failed') return { status: 'failed', error: row.error };
  if (row.status !== 'completed') return { status: row.status };
  const { application, batch } = row.result;
  return {
    status: 'completed',
    applicationIds: batch ? batch.applicationIds : [application.id],
    batchId: batch?.id,
  };
}

export async function registrationQueueStatus(ownerId, id) {
  const { rows: [row] } = await getPool().query(
    'SELECT id,status,result,error FROM registration_queue WHERE owner_id=$1 AND id=$2', [ownerId, id],
  );
  if (!row) throw rejection('ไม่พบคำขอส่งใบสมัคร', 404);
  return publicStatus(row);
}

export async function enqueueRegistration(kind, user, requestId, body, finalGrantToken) {
  const hash = submissionRequestHash(body);
  const payload = encryptQueuedEmailText(JSON.stringify({ body, finalGrantToken }));
  return transaction(async (client) => {
    // Serialize only repeat attempts of this same request.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`registration-queue:${user.id}:${kind}:${requestId}`]);
    const previous = (await client.query(
      'SELECT id,status,request_hash,result,error FROM registration_queue WHERE owner_id=$1 AND kind=$2 AND request_id=$3',
      [user.id, kind, requestId],
    )).rows[0];
    if (previous) {
      if (previous.request_hash !== hash) throw rejection('ข้อมูลการส่งเปลี่ยนไป กรุณาตรวจสอบใบสมัคร');
      return publicStatus(previous);
    }
    await validateRegistrationQueueEntry(client, kind, user, body, finalGrantToken);
    const { rows: [row] } = await client.query(`
      INSERT INTO registration_queue(owner_id, kind, request_id, request_hash, payload)
      SELECT $1,$2,$3,$4,$5
      WHERE (SELECT count(*) FROM registration_queue WHERE status IN ('pending','processing')) < $6
      RETURNING id,status`, [user.id, kind, requestId, hash, payload, maximumBacklog]);
    if (!row) throw rejection('คิวรับสมัครเต็มชั่วคราว ระบบจะลองส่งอีกครั้ง', 503);

    const applicants = kind === 'school' ? body.applicants : [body];
    const photos = applicants.flatMap(({ certificatePhoto }) => certificatePhoto ? [certificatePhoto.uploadId] : []);
    const ids = [body.slip.uploadId, ...photos];
    if (new Set(ids).size !== ids.length) throw rejection('แต่ละรายการต้องใช้ไฟล์ที่แนบแยกกัน', 400);
    const staged = await client.query(`
      UPDATE staged_uploads SET expires_at=GREATEST(expires_at, now()+interval '48 hours')
      WHERE owner_scope=$2 AND purpose='registration' AND consumed_at IS NULL AND expires_at>now()
        AND (registration_draft_key IS NULL OR registration_draft_key=$3)
        AND ((id=$1::uuid AND kind='slip') OR (id=ANY($4::uuid[]) AND kind='photo'))
      RETURNING id`, [ids[0], `user:${user.id}`, kind === 'school' ? body.registrationDraftKey ?? null : null, photos]);
    if (staged.rowCount !== ids.length) {
      throw Object.assign(rejection('ไฟล์แนบหมดอายุหรือใช้ไม่ได้ กรุณาเลือกไฟล์อีกครั้ง', 400), {
        code: 'STAGED_UPLOAD_EXPIRED',
      });
    }
    const pinned = await client.query(`
      INSERT INTO registration_queue_files(upload_id,queue_id)
      SELECT upload_id,$2 FROM unnest($1::uuid[]) AS upload_id
      ON CONFLICT DO NOTHING`, [ids, row.id]);
    if (pinned.rowCount !== ids.length) throw rejection('ไฟล์แนบนี้อยู่ในคำขอที่ส่งไว้แล้ว');
    return publicStatus(row);
  });
}

async function claimRegistrations(limit) {
  return transaction(async (client) => {
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_xact_lock(607824,200) AS acquired');
    if (!lock.acquired) return [];
    const { rows: [count] } = await client.query(`
      SELECT count(*)::int AS active FROM registration_queue WHERE status='processing' AND lease_until>now()`);
    const room = Math.max(0, Math.min(limit, processingLimit - count.active));
    if (!room) return [];
    const { rows } = await client.query(`
      WITH next AS (
        SELECT id FROM registration_queue
        WHERE (status='pending' AND available_at<=now()) OR (status='processing' AND lease_until<=now())
        ORDER BY available_at, accepted_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
      )
      UPDATE registration_queue q SET status='processing', attempts=attempts+1,
        lease_token=$2, lease_until=now()+($3 * interval '1 millisecond')
      FROM next WHERE q.id=next.id RETURNING q.*`, [room, randomUUID(), leaseMs]);
    return rows;
  });
}

async function runRegistration(job) {
  const pulse = setInterval(() => {
    getPool().query(`UPDATE registration_queue SET lease_until=now()+($3 * interval '1 millisecond')
      WHERE id=$1 AND lease_token=$2 AND lease_until>now()`, [job.id, job.lease_token, leaseMs]).catch(() => {});
  }, leaseMs / 4);
  pulse.unref();
  try {
    await getPool().query(`UPDATE staged_uploads s SET expires_at=GREATEST(s.expires_at, now()+interval '48 hours')
      FROM registration_queue_files f JOIN registration_queue q ON q.id=f.queue_id
      WHERE s.id=f.upload_id AND q.id=$1 AND q.lease_token=$2 AND s.consumed_at IS NULL`,
    [job.id, job.lease_token]);
    const { body, finalGrantToken } = JSON.parse(decryptQueuedEmailText(job.payload));
    const { rows: [user] } = await getPool().query('SELECT email,is_admin FROM users WHERE id=$1', [job.owner_id]);
    const result = job.kind === 'school'
      ? { batch: await submitSchoolBatch(body, job.owner_id, user.email, job.request_id, { acceptedAt: job.accepted_at }) }
      : { application: await submitIndividualApplication(body, job.owner_id, finalGrantToken, {
        requestId: job.request_id, userEmail: user.email, isAdmin: user.is_admin, acceptedAt: job.accepted_at,
      }) };
    await getPool().query(`UPDATE registration_queue SET status='completed', payload=NULL, result=$3,
      lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2`, [job.id, job.lease_token, result]);
  } catch (error) {
    const status = Number(error.statusCode);
    const transient = !status || status >= 500 || status === 429 || error.code === 'STAGED_UPLOAD_BEING_VERIFIED';
    if (transient && job.attempts < maximumAttempts) {
      await getPool().query(`UPDATE registration_queue SET status='pending', lease_token=NULL,lease_until=NULL,
        available_at=now()+($3 * interval '1 second') WHERE id=$1 AND lease_token=$2`,
      [job.id, job.lease_token, Math.min(300, 2 ** job.attempts)]);
      return;
    }
    const message = transient
      ? 'ระบบยังบันทึกใบสมัครไม่ได้ กรุณาติดต่อเจ้าหน้าที่พร้อมเลขอ้างอิง'
      : error.message;
    await transaction(async (client) => {
      const updated = await client.query(`UPDATE registration_queue SET status='failed',payload=NULL,error=$3,
        lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2`, [job.id, job.lease_token, message]);
      if (updated.rowCount) await client.query('DELETE FROM registration_queue_files WHERE queue_id=$1', [job.id]);
    });
  } finally {
    clearInterval(pulse);
  }
}

export function startRegistrationWorker(logger, { limit = processingLimit, intervalMs = 250 } = {}) {
  const active = new Set();
  let stopped = false;
  let poll;
  function wake() {
    if (stopped || poll || active.size >= limit) return;
    poll = claimRegistrations(limit - active.size).then((jobs) => {
      for (const job of jobs) {
        const work = runRegistration(job).catch(() => logger.error({ queueId: job.id }, 'Registration queue processing failed'));
        active.add(work);
        void work.finally(() => { active.delete(work); wake(); });
      }
    }).catch(() => logger.error('Registration queue claim failed')).finally(() => { poll = null; });
  }
  const timer = setInterval(wake, intervalMs);
  timer.unref();
  wake();
  return {
    wake,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await poll;
      await Promise.all(active);
    },
  };
}
