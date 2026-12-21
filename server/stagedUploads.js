import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { currentUser } from './auth.js';
import { getPool, transaction } from './db.js';
import {
  bucketMockEnabled, createBucketUploadUrl, deleteBucketObject, loadBucketObject,
  storeMockBucketUpload, validateMockBucketUpload, writeBucketObject,
} from './objectBucket.js';

const maxBytes = 10 * 1024 * 1024;
const uploadSeconds = 300;
const preparationConcurrency = 4;
// Each of the 200 admitted submissions can queue up to three student photos at once.
const maximumQueuedPreparations = 600;
const uploadIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const replacementTokenPattern = /^[A-Za-z0-9_-]{32,100}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const mimeTypes = {
  slip: new Set(['application/pdf', 'image/jpeg', 'image/png']),
  photo: new Set(['image/jpeg', 'image/png', 'image/webp']),
};
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const waiting = [];
const preparations = new Map();
let activePreparations = 0;

const hash = (data) => createHash('sha256').update(data).digest('hex');

function invalid(message, statusCode = 400, code = 'INVALID_STAGED_UPLOAD') {
  return Object.assign(new Error(message), { statusCode, code });
}

export function stagedStorageEnabled() {
  return process.env.PORTAL_STAGED_UPLOADS_ENABLED === 'true';
}

function uploadScope({ ownerId, replacementToken }) {
  if (replacementToken !== undefined) {
    if (!replacementTokenPattern.test(replacementToken)) throw invalid('ลิงก์อัปโหลดสลิปหมดอายุหรือใช้ไม่ได้', 410);
    return { ownerScope: `replacement:${hash(replacementToken)}`, purpose: 'slip-replacement' };
  }
  if (!ownerId) throw invalid('กรุณาเข้าสู่ระบบก่อนอัปโหลดไฟล์', 401);
  return { ownerScope: `user:${ownerId}`, purpose: 'registration' };
}

function fileNameForStorage(value) {
  return value.replace(/^.*[\\/]/, '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 180);
}

async function mintGrant(body, actor) {
  const { ownerScope, purpose } = uploadScope(actor);
  if (body.purpose !== purpose || (purpose === 'slip-replacement' && body.kind !== 'slip')) {
    throw invalid('ประเภทไฟล์อัปโหลดไม่ตรงกับคำขอ');
  }
  if (!mimeTypes[body.kind].has(body.mimeType)) throw invalid('ชนิดไฟล์นี้ใช้กับเอกสารที่เลือกไม่ได้');
  const fileName = fileNameForStorage(body.fileName);
  if (!fileName) throw invalid('กรุณาเลือกไฟล์ใหม่');
  const id = randomUUID();
  const uploadKey = `ocec/incoming/${id}`;
  const objectKey = `ocec/sealed/${id}`;
  await transaction(async (client) => {
    if (purpose === 'slip-replacement') {
      const live = await client.query(`SELECT 1
        FROM slip_replacement_tokens t JOIN payments p ON p.id=t.payment_id
        WHERE t.token_hash=$1 AND t.used_at IS NULL AND t.revoked_at IS NULL AND t.expires_at>now()
          AND EXISTS (
            SELECT 1 FROM applications a
            WHERE a.deleted_at IS NULL AND a.status='slip_issue'
              AND (a.school_batch_id=p.school_batch_id OR (p.school_batch_id IS NULL AND a.id=p.application_id))
          )`, [ownerScope.slice('replacement:'.length)]);
      if (!live.rowCount) throw invalid('ลิงก์อัปโหลดสลิปหมดอายุหรือใช้ไม่ได้', 410);
    }
    // A school can supply 100 photos and one slip, including one repeat batch after a network failure.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 4106))', [ownerScope]);
    const recent = await client.query(`SELECT count(*)::integer AS grants
      FROM staged_uploads WHERE owner_scope=$1 AND created_at>now()-interval '30 minutes'`, [ownerScope]);
    const limit = purpose === 'registration' ? 220 : 6;
    if (recent.rows[0].grants >= limit) throw invalid('มีการขออัปโหลดไฟล์บ่อยเกินไป กรุณาลองใหม่ภายหลัง', 429);
    await client.query(`INSERT INTO staged_uploads(id, owner_scope, kind, purpose, upload_key, object_key, file_name,
      mime_type, byte_length, sha256, expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+CASE WHEN $4='registration' THEN interval '2 hours' ELSE interval '30 minutes' END)`,
    [id, ownerScope, body.kind, purpose, uploadKey, objectKey, fileName, body.mimeType, body.byteLength, body.sha256]);
  });
  const signed = await createBucketUploadUrl({
    key: uploadKey, mimeType: body.mimeType, byteLength: body.byteLength, sha256: body.sha256, seconds: uploadSeconds,
  });
  return { id, ...signed };
}

function matchesFileType(buffer, mimeType) {
  switch (mimeType) {
    case 'application/pdf': return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'image/jpeg': return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png': return buffer.subarray(0, 8).equals(pngHeader);
    case 'image/webp': return buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    default: return false;
  }
}

async function withPreparationSlot(prepare) {
  if (activePreparations < preparationConcurrency) {
    activePreparations += 1;
  } else {
    if (waiting.length >= maximumQueuedPreparations) throw invalid('ระบบกำลังตรวจไฟล์หลายรายการ กรุณาลองอีกครั้ง', 429);
    await new Promise((resolve) => waiting.push(resolve));
  }
  try {
    return await prepare();
  } finally {
    if (waiting.length) waiting.shift()();
    else activePreparations -= 1;
  }
}

function preparedUpload(record) {
  return {
    uploadId: record.id,
    key: record.object_key,
    fileName: record.file_name,
    mimeType: record.mime_type,
    byteLength: record.byte_length,
    sha256: record.sha256,
    ownerScope: record.owner_scope,
    kind: record.kind,
    purpose: record.purpose,
    draftKey: record.registration_draft_key,
  };
}

async function claimPreparation(scope, verifyToken) {
  const pool = getPool();
  const deadline = Date.now() + 45_000;
  do {
    const existing = await pool.query(`SELECT *
      FROM staged_uploads WHERE id=$1 AND owner_scope=$2 AND kind=$3 AND purpose=$4 AND expires_at>now()`, scope);
    const current = existing.rows[0];
    if (!current) throw invalid('ไฟล์อัปโหลดหมดอายุหรือไม่สามารถใช้กับใบสมัครนี้ได้', 400, 'STAGED_UPLOAD_EXPIRED');
    // A replay can still return its application reference after the worker has moved the file to Drive.
    if (current.prepared_at) return current;
    if (!current.verify_until || new Date(current.verify_until).getTime() <= Date.now()) {
      const claim = await pool.query(`UPDATE staged_uploads
        SET verify_token=$5,verify_until=now()+interval '2 minutes'
        WHERE id=$1 AND owner_scope=$2 AND kind=$3 AND purpose=$4 AND expires_at>now()
          AND prepared_at IS NULL AND (verify_until IS NULL OR verify_until<now())
        RETURNING *`, [...scope, verifyToken]);
      if (claim.rowCount) return claim.rows[0];
    }
    await pause(250);
  } while (Date.now() < deadline);
  throw invalid('ระบบกำลังตรวจไฟล์นี้ กรุณาลองอีกครั้ง', 409, 'STAGED_UPLOAD_BEING_VERIFIED');
}

async function verifyStagedFile(scope) {
  const [uploadId] = scope;
  const pool = getPool();
  return withPreparationSlot(async () => {
    const verifyToken = randomUUID();
    const record = await claimPreparation(scope, verifyToken);
    if (record.prepared_at) return preparedUpload(record);

    try {
      const loaded = await loadBucketObject(record.upload_key, record.byte_length);
      if (loaded.buffer.length !== record.byte_length || loaded.mimeType !== record.mime_type
        || !matchesFileType(loaded.buffer, record.mime_type) || hash(loaded.buffer) !== record.sha256) {
        throw invalid('ข้อมูลไฟล์อัปโหลดไม่ตรงกับไฟล์ที่เลือก กรุณาอัปโหลดใหม่');
      }
      // A browser can still PUT to the incoming key until its signature expires.
      // The sealed key has no browser credential and contains only the exact bytes we checked.
      await writeBucketObject(record.object_key, loaded.buffer, record.mime_type);
      const prepared = await pool.query(`UPDATE staged_uploads SET prepared_at=now(),verify_token=NULL,verify_until=NULL
        WHERE id=$1 AND verify_token=$2 AND verify_until>now() AND expires_at>now() RETURNING *`, [uploadId, verifyToken]);
      if (!prepared.rowCount) throw invalid('ไฟล์อัปโหลดหมดอายุ กรุณาอัปโหลดใหม่', 400, 'STAGED_UPLOAD_EXPIRED');
      return preparedUpload(prepared.rows[0]);
    } catch (error) {
      await pool.query('UPDATE staged_uploads SET verify_token=NULL,verify_until=NULL WHERE id=$1 AND verify_token=$2', [uploadId, verifyToken]);
      if (error.code === 'BUCKET_OBJECT_NOT_FOUND') throw invalid('ยังไม่พบไฟล์ที่อัปโหลด กรุณาแนบไฟล์ใหม่', 400, 'STAGED_UPLOAD_MISSING');
      throw error;
    }
  });
}

export async function prepareStagedFile({ uploadId, ownerId, replacementToken, kind, draftKey }) {
  if (!uploadIdPattern.test(uploadId) || !Object.hasOwn(mimeTypes, kind)) throw invalid('รหัสไฟล์อัปโหลดไม่ถูกต้อง');
  const { ownerScope, purpose } = uploadScope({ ownerId, replacementToken });
  const scope = [uploadId, ownerScope, kind, purpose];
  const key = JSON.stringify(scope);
  const pending = preparations.get(key);
  const work = pending || verifyStagedFile(scope).finally(() => preparations.delete(key));
  if (!pending) preparations.set(key, work);
  const prepared = await work;
  if (prepared.draftKey && prepared.draftKey !== draftKey) {
    throw invalid('ไฟล์นี้ใช้ได้กับฉบับร่างที่แนบไว้เท่านั้น', 400, 'STAGED_UPLOAD_EXPIRED');
  }
  return prepared;
}

export async function consumeStagedFile(client, prepared) {
  const consumed = await client.query(`UPDATE staged_uploads SET consumed_at=clock_timestamp()
    WHERE id=$1 AND owner_scope=$2 AND kind=$3 AND purpose=$4
      AND prepared_at IS NOT NULL AND consumed_at IS NULL AND expires_at>clock_timestamp()
      AND registration_draft_key IS NOT DISTINCT FROM $5
    RETURNING id`, [prepared.uploadId, prepared.ownerScope, prepared.kind, prepared.purpose, prepared.draftKey ?? null]);
  if (!consumed.rowCount) throw invalid('ไฟล์นี้หมดอายุหรือใช้ส่งใบสมัครไปแล้ว', 409, 'STAGED_UPLOAD_CONSUMED');
}

export async function cleanupStagedUploads() {
  const pool = getPool();
  const due = await pool.query(`WITH candidates AS (
    SELECT id FROM staged_uploads
    WHERE (verify_until IS NULL OR verify_until<now())
      AND (cleanup_retry_at IS NULL OR cleanup_retry_at<now())
      AND NOT EXISTS (
        SELECT 1 FROM registration_queue_files f JOIN registration_queue q ON q.id=f.queue_id
        WHERE f.upload_id=staged_uploads.id AND q.status IN ('pending','processing')
      )
      AND (
        (expires_at<now()-interval '5 minutes'
          AND (original_deleted_at IS NULL OR (consumed_at IS NULL AND expired_cleaned_at IS NULL)))
        OR (prepared_at IS NOT NULL AND registration_draft_key IS NOT NULL
          AND original_deleted_at IS NULL AND created_at<now()-interval '10 minutes')
      )
    ORDER BY expires_at LIMIT 40 FOR UPDATE SKIP LOCKED
  )
  UPDATE staged_uploads s SET cleanup_retry_at=now()+interval '20 minutes'
  FROM candidates c WHERE s.id=c.id
  RETURNING s.id, s.upload_key, s.object_key, s.consumed_at, s.original_deleted_at, s.expired_cleaned_at,
    s.expires_at<now()-interval '5 minutes' AS expired`);
  let failures = 0;
  for (const row of due.rows) {
    try {
      if (!row.original_deleted_at) {
        await deleteBucketObject(row.upload_key);
        await pool.query('UPDATE staged_uploads SET original_deleted_at=now() WHERE id=$1 AND original_deleted_at IS NULL', [row.id]);
      }
      // No unconsumed, expired row can become attached after this point.
      if (row.expired && !row.consumed_at && !row.expired_cleaned_at) {
        await deleteBucketObject(row.object_key);
        await pool.query('UPDATE staged_uploads SET expired_cleaned_at=now() WHERE id=$1 AND consumed_at IS NULL', [row.id]);
      }
    } catch {
      failures += 1;
      await pool.query("UPDATE staged_uploads SET cleanup_retry_at=now()+interval '5 minutes' WHERE id=$1", [row.id]);
    }
  }
  return { attempted: due.rowCount, failures };
}

const grantSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['purpose', 'kind', 'fileName', 'mimeType', 'byteLength', 'sha256'],
  properties: {
    purpose: { type: 'string', enum: ['registration', 'slip-replacement'] },
    kind: { type: 'string', enum: ['slip', 'photo'] },
    fileName: { type: 'string', minLength: 1, maxLength: 255 },
    mimeType: { type: 'string', enum: [...new Set([...mimeTypes.slip, ...mimeTypes.photo])] },
    byteLength: { type: 'integer', minimum: 1, maximum: maxBytes },
    sha256: { type: 'string', pattern: digestPattern.source },
    replacementToken: { type: 'string', pattern: replacementTokenPattern.source },
  },
};

async function noStore(_request, reply) {
  reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
}

function registerMockUploadRoute(app) {
  app.register(async (scope) => {
    scope.addContentTypeParser([...new Set([...mimeTypes.slip, ...mimeTypes.photo])], { parseAs: 'buffer', bodyLimit: maxBytes }, (_request, bytes, done) => done(null, bytes));
    scope.put('/api/uploads/staged/mock/:id', {
      bodyLimit: maxBytes,
      onRequest: [noStore, async (request) => {
        const id = request.params.id;
        const mimeType = request.headers['content-type'];
        const byteLength = Number(request.headers['content-length']);
        const checksum = Buffer.from(String(request.headers['x-amz-checksum-sha256'] || ''), 'base64');
        const expires = Number(request.query.expires);
        const signature = String(request.query.signature || '');
        if (!uploadIdPattern.test(id) || !Number.isSafeInteger(expires) || checksum.length !== 32
          || !Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > maxBytes
          || !validateMockBucketUpload({ id, mimeType, byteLength, sha256: checksum.toString('hex'), expires, signature })) {
          throw invalid('ลิงก์อัปโหลดใช้ไม่ได้', 403);
        }
        request.bucketUpload = { id, mimeType, byteLength, sha256: checksum.toString('hex') };
      }],
    }, async (request, reply) => {
      const { id, mimeType, byteLength, sha256 } = request.bucketUpload;
      if (request.body?.length !== byteLength) throw invalid('อัปโหลดไฟล์ไม่สมบูรณ์');
      await storeMockBucketUpload(`ocec/incoming/${id}`, request.body, mimeType, sha256);
      return reply.code(204).send();
    });
  });
}

export function registerStagedUploadRoutes(app) {
  app.get('/api/uploads/staged/config', { onRequest: noStore }, async () => ({ enabled: stagedStorageEnabled() }));
  app.post('/api/uploads/staged', {
    bodyLimit: 4096,
    onRequest: noStore,
    schema: { body: grantSchema },
  }, async (request, reply) => {
    if (!stagedStorageEnabled()) return reply.code(503).send({ error: 'ระบบอัปโหลดหลักฐานยังไม่พร้อมใช้งาน' });
    const body = request.body;
    if (body.purpose === 'registration') {
      if (body.replacementToken) throw invalid('ประเภทคำขออัปโหลดไม่ถูกต้อง');
      const user = await currentUser(request);
      return mintGrant(body, { ownerId: user?.id });
    }
    if (!body.replacementToken) throw invalid('ลิงก์อัปโหลดสลิปหมดอายุหรือใช้ไม่ได้', 410);
    return mintGrant(body, { replacementToken: body.replacementToken });
  });
  if (bucketMockEnabled()) registerMockUploadRoute(app);
}
