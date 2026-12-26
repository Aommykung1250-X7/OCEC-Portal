import { FINAL_SHIRT_SIZES, FINAL_SHIRT_IMAGE_LABELS } from '../shared/finalShirts.js';
import { getPool, transaction } from './db.js';
import { decodeCenterPosterUpload } from './centerPoster.js';
import { applicationEditWindow, assertApplicationAccess } from './applicationAccess.js';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const versionSql = "to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS version";

export async function saveFinalShirtSizes(applicationId, items, user) {
  if (!Array.isArray(items) || !items.length || items.length > 20
    || items.some(item => !item || !FINAL_SHIRT_SIZES.includes(item.shirtSize))
    || new Set(items.map(item => item.applicationItemId)).size !== items.length) {
    throw fail('กรุณาเลือกไซซ์เสื้อจากรายการที่กำหนดและไม่ส่งรายการสอบซ้ำ');
  }
  return transaction(async client => {
    const application = await assertApplicationAccess(client, applicationId, user, {
      action: 'shirt',
      forUpdate: true,
      notFoundMessage: 'ไม่พบใบสมัคร',
      forbiddenMessage: 'ไม่มีสิทธิ์จัดการไซซ์เสื้อของใบสมัครนี้',
    });
    if (application.status !== 'approved' || !(await applicationEditWindow(client, applicationId)).editable) throw fail('ใบสมัครนี้ยังไม่เปิดให้เปลี่ยนไซซ์เสื้อ',409);
    const context = await client.query(`SELECT ai.id,ai.shirt_size,r.round_type
      FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
      WHERE ai.application_id=$1 ORDER BY ai.id FOR UPDATE OF ai`, [applicationId]);
    const byId = new Map(context.rows.map(row => [row.id,row]));
    if (items.some(item => !['FINAL','FINAL_X'].includes(byId.get(item.applicationItemId)?.round_type))) throw fail('เลือกไซซ์เสื้อได้เฉพาะรายการสอบรอบ Final ของใบสมัครนี้');
    for (const item of items) await client.query('UPDATE application_items SET shirt_size=$1 WHERE id=$2', [item.shirtSize,item.applicationItemId]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
      VALUES($1,'application',$2,'update_shirt_sizes',$3,$4)`, [user.id,applicationId,
      { items: items.map(item => ({ applicationItemId: item.applicationItemId,shirtSize: byId.get(item.applicationItemId).shirt_size })) }, { items }]);
    return { items };
  });
}

function assertImageKind(kind) {
  if (!Object.hasOwn(FINAL_SHIRT_IMAGE_LABELS,kind)) throw fail('ไม่พบประเภทภาพเสื้อ',404);
}

export async function getFinalShirtImage(kind) {
  assertImageKind(kind);
  const result = await getPool().query('SELECT mime_type,content_bytes FROM final_shirt_images WHERE kind=$1',[kind]);
  const row = result.rows[0];
  if (!row) throw fail('ยังไม่มีภาพเสื้อ',404);
  return { content: row.content_bytes,mimeType: row.mime_type };
}

export async function saveFinalShirtImage(kind, upload, actorId) {
  assertImageKind(kind);
  const content = decodeCenterPosterUpload(upload);
  return transaction(async client => {
    const saved = await client.query(`INSERT INTO final_shirt_images(kind,mime_type,content_bytes,updated_by)
      VALUES($1,$2,$3,$4) ON CONFLICT(kind) DO UPDATE SET mime_type=excluded.mime_type,
      content_bytes=excluded.content_bytes,updated_by=excluded.updated_by,updated_at=clock_timestamp()
      RETURNING ${versionSql}`, [kind,upload.mimeType,content,actorId]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
      VALUES($1,'application_asset',$2,'replace',$3)`, [actorId,`final-shirt-${kind}`,{ mimeType: upload.mimeType,byteLength: content.length }]);
    return { version: saved.rows[0].version };
  });
}

export async function removeFinalShirtImage(kind, actorId) {
  assertImageKind(kind);
  return transaction(async client => {
    await client.query('DELETE FROM final_shirt_images WHERE kind=$1',[kind]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action)
      VALUES($1,'application_asset',$2,'remove')`,[actorId,`final-shirt-${kind}`]);
    return { version: null };
  });
}

export async function getExamRoundShirtImage(roundId, kind) {
  assertImageKind(kind);
  const result = await getPool().query(
    'SELECT mime_type, content_bytes FROM exam_round_shirt_images WHERE exam_round_id=$1 AND kind=$2',
    [roundId, kind],
  );
  const row = result.rows[0];
  if (!row) throw fail('ยังไม่มีภาพเสื้อสำหรับรอบสอบนี้', 404);
  return { content: row.content_bytes, mimeType: row.mime_type };
}

export async function saveExamRoundShirtImage(roundId, kind, upload, actorId) {
  assertImageKind(kind);
  const content = decodeCenterPosterUpload(upload);
  return transaction(async client => {
    const roundRes = await client.query('SELECT id, round_type FROM exam_rounds WHERE id=$1 AND active=true', [roundId]);
    const round = roundRes.rows[0];
    if (!round) throw fail('ไม่พบรอบสอบที่ต้องการอัปโหลดภาพเสื้อ', 404);
    if (!['FINAL', 'FINAL_X'].includes(round.round_type)) {
      throw fail('อัปโหลดตารางไซซ์เสื้อได้เฉพาะรอบ Final หรือ Final X เท่านั้น', 400);
    }
    const saved = await client.query(
      `INSERT INTO exam_round_shirt_images(exam_round_id, kind, mime_type, content_bytes, updated_by)
       VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(exam_round_id, kind) DO UPDATE
         SET mime_type=excluded.mime_type,
             content_bytes=excluded.content_bytes,
             updated_by=excluded.updated_by,
             updated_at=clock_timestamp()
       RETURNING ${versionSql}`,
      [roundId, kind, upload.mimeType, content, actorId],
    );
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
       VALUES($1,'exam_round',$2,'replace_shirt_image',$3)`,
      [actorId, roundId, { kind, mimeType: upload.mimeType, byteLength: content.length }],
    );
    return { roundId, kind, version: saved.rows[0].version };
  });
}

export async function removeExamRoundShirtImage(roundId, kind, actorId) {
  assertImageKind(kind);
  return transaction(async client => {
    const roundRes = await client.query('SELECT id FROM exam_rounds WHERE id=$1', [roundId]);
    if (!roundRes.rows[0]) throw fail('ไม่พบรอบสอบ', 404);
    await client.query('DELETE FROM exam_round_shirt_images WHERE exam_round_id=$1 AND kind=$2', [roundId, kind]);
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
       VALUES($1,'exam_round',$2,'remove_shirt_image',$3)`,
      [actorId, roundId, { kind }],
    );
    return { roundId, kind, version: null };
  });
}
