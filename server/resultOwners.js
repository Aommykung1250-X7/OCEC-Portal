import { cleanCellText } from '../shared/resultColumns.js';
import { getPool, transaction } from './db.js';
import { enqueueIntegrationJob } from './integrationQueue.js';
import { listVersionedPublishedResults } from './resultReadModel.js';
import { ensureResultRightsForOpenTargets } from './resultRights.js';

function fail(message, statusCode = 400, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

/**
 * Explicitly binds a verified portal user account as owner of a published result person.
 * Never infers ownership from matching name or file email!
 */
export async function bindResultOwner(
  client,
  { examRoundId, personId, userId, actorId, reason, applicationItemId = null, queueMail = true },
) {
  const cleanedReason = cleanCellText(reason);
  if (!cleanedReason) throw fail('กรุณาระบุเหตุผลหรือหลักฐานที่ตรวจสอบก่อนผูกบัญชีเจ้าของผลสอบ');
  if (!examRoundId || !personId || !userId) throw fail('ข้อมูลไม่ครบถ้วน (examRoundId, personId, userId)');

  // 1) Verify user exists & active
  const userRes = await client.query('SELECT id, email, display_name, is_active FROM users WHERE id = $1', [userId]);
  if (!userRes.rowCount || !userRes.rows[0].is_active) throw fail('ไม่พบบัญชีผู้ใช้ที่ใช้งานอยู่', 404);

  // 2) Verify person exists in the round's current head version
  const entryRes = await client.query(
    `SELECT e.person_id, e.exam_no, e.name, e.status, e.eligible_for_next, h.current_version_id
     FROM result_heads h
     JOIN result_entries e ON e.version_id = h.current_version_id
     WHERE h.exam_round_id = $1 AND e.person_id = $2`,
    [examRoundId, personId],
  );
  if (!entryRes.rowCount) {
    throw fail('ไม่พบบุคคลนี้ในผลสอบฉบับปัจจุบันของรอบนี้', 404);
  }
  const entry = entryRes.rows[0];

  // 3) Optional applicationItemId check: must belong to same exam round and not deleted; also verify owner match unless admin explicitly binds student self-claim from school batch
  let applicationId = null;
  if (applicationItemId) {
    const itemRes = await client.query(
      `SELECT ai.id, ai.application_id, ai.exam_round_id, a.owner_user_id, a.source, a.deleted_at
       FROM application_items ai
       JOIN applications a ON a.id = ai.application_id
       WHERE ai.id = $1`,
      [applicationItemId],
    );
    if (!itemRes.rowCount || itemRes.rows[0].deleted_at) {
      throw fail('ไม่พบรายการใบสมัครที่ระบุ', 404);
    }
    const item = itemRes.rows[0];
    if (item.exam_round_id !== examRoundId) {
      throw fail('ใบสมัครที่เลือกไม่ได้อยู่ในรอบสอบเดียวกัน', 400);
    }
    if (item.source !== 'school' && item.owner_user_id !== userId) {
      throw fail('บัญชีที่เลือกไม่ตรงกับเจ้าของใบสมัครรายบุคคลที่ระบุ', 400);
    }
    applicationId = item.application_id;
  }

  // 4) Lock existing active owner row (if reassigning)
  const prevRes = await client.query(
    `SELECT id, user_id FROM result_owners
     WHERE exam_round_id = $1 AND person_id = $2 AND active = true
     FOR UPDATE`,
    [examRoundId, personId],
  );
  const previousUserId = prevRes.rows[0]?.user_id || null;
  if (prevRes.rowCount) {
    await client.query('UPDATE result_owners SET active = false, updated_at = now() WHERE id = $1', [prevRes.rows[0].id]);
  }

  const inserted = await client.query(
    `INSERT INTO result_owners(exam_round_id, person_id, user_id, application_item_id, application_id, bound_by, reason, active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,true)
     RETURNING *`,
    [examRoundId, personId, userId, applicationItemId, applicationId, actorId, cleanedReason],
  );

  await client.query(
    `INSERT INTO result_owner_audit(exam_round_id, person_id, previous_user_id, new_user_id, application_item_id, actor_user_id, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [examRoundId, personId, previousUserId, userId, applicationItemId, actorId, cleanedReason],
  );

  await client.query(
    `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data)
     VALUES ($1,'result_owner',$2,'bind_result_owner',$3::jsonb,$4::jsonb)`,
    [
      actorId,
      inserted.rows[0].id,
      JSON.stringify({ previousUserId }),
      JSON.stringify({ examRoundId, personId, userId, applicationItemId, applicationId, reason: cleanedReason }),
    ],
  );

  // 5) Ensure target-round rights exist & queue progression email to the verified owner account if eligible & available
  if (queueMail && entry.status === 'awarded' && entry.eligible_for_next) {
    await ensureResultRightsForOpenTargets(client);
    const rights = await client.query(
      `SELECT id FROM result_rights
       WHERE source_round_id = $1 AND person_id = $2 AND state = 'available'`,
      [examRoundId, personId],
    );
    for (const right of rights.rows) {
      await enqueueIntegrationJob(
        client,
        'gmail.send',
        { resultRightId: right.id, resultVersionId: entry.current_version_id, ownerUserId: userId },
        `progression-right:${right.id}:${userId}`,
      );
    }
  }

  return {
    id: inserted.rows[0].id,
    examRoundId,
    personId,
    userId,
    userEmail: userRes.rows[0].email,
    userDisplayName: userRes.rows[0].display_name,
    applicationItemId,
    applicationId,
    reason: cleanedReason,
  };
}

/**
 * Returns ONLY published results explicitly bound to `userId` via `result_owners`.
 * Never leaks results by matching candidate name or contact email!
 */
export async function ownedEntries(client, userId, applicationId = null) {
  if (!userId) return [];
  return listVersionedPublishedResults(client, {
    ownerId: userId,
    ...(applicationId ? { applicationId } : {}),
  });
}

export async function listRoundOwnerBindings(examRoundId) {
  const res = await getPool().query(
    `SELECT ro.id, ro.exam_round_id, ro.person_id, ro.user_id, ro.application_item_id, ro.application_id,
            ro.reason, ro.created_at, ro.updated_at,
            u.email AS user_email, u.display_name AS user_name,
            b.display_name AS bound_by_name
     FROM result_owners ro
     JOIN users u ON u.id = ro.user_id
     LEFT JOIN users b ON b.id = ro.bound_by
     WHERE ro.exam_round_id = $1 AND ro.active = true
     ORDER BY ro.updated_at DESC`,
    [examRoundId],
  );
  return res.rows.map((row) => ({
    id: row.id,
    examRoundId: row.exam_round_id,
    personId: row.person_id,
    userId: row.user_id,
    userEmail: row.user_email,
    userName: row.user_name,
    applicationItemId: row.application_item_id || null,
    applicationId: row.application_id || null,
    reason: row.reason,
    boundByName: row.bound_by_name || '',
    updatedAt: row.updated_at,
  }));
}

export async function searchUsersForBinding(query = '') {
  const q = cleanCellText(query);
  const res = q
    ? await getPool().query(
      `SELECT id, email, display_name, is_admin
       FROM users
       WHERE is_active = true AND (email ILIKE $1 OR display_name ILIKE $1)
       ORDER BY display_name, email LIMIT 25`,
      [`%${q}%`],
    )
    : await getPool().query(
      `SELECT id, email, display_name, is_admin
       FROM users
       WHERE is_active = true
       ORDER BY updated_at DESC LIMIT 25`,
    );
  return res.rows.map((r) => ({ id: r.id, email: r.email, displayName: r.display_name, isAdmin: r.is_admin }));
}

export async function bindResultOwnerTransaction(payload) {
  return transaction((client) => bindResultOwner(client, payload));
}
