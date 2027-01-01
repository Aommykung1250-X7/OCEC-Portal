import { createHash, randomBytes } from 'node:crypto';
import { getPool, transaction } from './db.js';
import { computeRoundLifecycle, normalizeRoundType } from '../shared/roundLifecycle.js';
import { previewFinalInvite } from './finalRegistrationLookup.js';
import { finalPackageCatalogFields } from './finalPackages.js';

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function hashTempLinkToken(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function dateOnly(value) {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function computeLinkStatus(row, now = new Date()) {
  if (row.used_at) return 'used';
  if (row.revoked_at) return 'revoked';
  if (new Date(row.expires_at).getTime() <= now.getTime()) return 'expired';
  return 'active';
}

function serializeLink(row) {
  const status = computeLinkStatus(row);
  return {
    id: row.id,
    examRoundId: row.exam_round_id,
    competitionId: row.competition_id,
    year: row.year,
    roundType: row.round_type,
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    sourceApplicationItemId: row.source_application_item_id || null,
    sourceResultRightId: row.source_result_right_id || null,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    usedAt: row.used_at ? new Date(row.used_at).toISOString() : null,
    usedApplicationId: row.used_application_id || null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    status,
  };
}

async function queryActiveRound(client, roundId) {
  const res = await client.query(
    `SELECT r.*, c.short_name, c.name AS competition_name
     FROM exam_rounds r
     JOIN competitions c ON c.id = r.competition_id
     WHERE r.id = $1 AND r.active = true`,
    [roundId],
  );
  return res.rows[0] || null;
}

export async function createTempRegistrationLink(roundId, payload, actorId) {
  const recipientEmail = normalizeEmail(payload?.recipientEmail);
  const recipientName = String(payload?.recipientName || '').trim();
  const expiresAtRaw = String(payload?.expiresAt || '').trim();
  const sourceApplicationItemId = payload?.sourceApplicationItemId ? String(payload.sourceApplicationItemId).trim() : null;
  const sourceResultRightId = payload?.sourceResultRightId ? String(payload.sourceResultRightId).trim() : null;

  if (recipientEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    throw httpError(400, 'กรุณาระบุอีเมลผู้สมัครให้ถูกต้อง');
  }
  if (sourceApplicationItemId && sourceResultRightId) {
    throw httpError(400, 'ระบุได้เพียง sourceApplicationItemId หรือ sourceResultRightId อย่างใดอย่างหนึ่ง');
  }
  if (!recipientEmail && sourceApplicationItemId) {
    throw httpError(400, 'ต้องระบุอีเมลเมื่อเจาะจงสิทธิ์ต้นทาง');
  }
  if (recipientName.length > 160) {
    throw httpError(400, 'กรุณาระบุชื่อผู้สมัคร (ไม่เกิน 160 ตัวอักษร)');
  }
  const expiresAt = new Date(expiresAtRaw);
  if (!expiresAtRaw || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    throw httpError(400, 'วันหมดอายุของลิงก์ต้องอยู่ในอนาคต');
  }

  return transaction(async (client) => {
    const round = await queryActiveRound(client, roundId);
    if (!round) throw httpError(404, 'ไม่พบรอบสอบที่ต้องการสร้างลิงก์');

    if (round.round_type !== 'HEAT') {
      if (!recipientName || !sourceResultRightId || !payload.examNo || !payload.sourceResultVersionId || sourceApplicationItemId)
        throw httpError(400,'กรุณาตรวจผลสอบและยืนยันสิทธิ์ก่อนสร้างลิงก์');
      const preview = await previewFinalInvite(client, roundId, payload.examNo);
      if (!preview.eligible || preview.sourceResultRightId !== sourceResultRightId ||
          preview.sourceResultVersionId !== payload.sourceResultVersionId || preview.name.trim() !== recipientName)
        throw httpError(409,'ข้อมูลผลสอบหรือสิทธิ์เปลี่ยนแปลง กรุณาตรวจสอบใหม่');
    } else if (sourceResultRightId) throw httpError(400,'สิทธิ์ไม่ตรงกับรอบสอบ');

    const lifecycle = computeRoundLifecycle({
      id: round.id,
      competitionId: round.competition_id,
      year: round.year,
      roundType: round.round_type,
      openDate: dateOnly(round.open_date),
      closeDate: dateOnly(round.close_date),
      examDate: dateOnly(round.exam_date),
      scheduleConfirmed: round.schedule_confirmed,
      manualOpenOverride: round.manual_open_override,
      finalManuallyClosed: round.final_manually_closed,
      venueName: round.venue_name,
      ...finalPackageCatalogFields(round),
      sourceResultsPublished: true, // previewFinalInvite already verified the published head.
    });

    if (lifecycle.sourceBlocker) {
      throw httpError(400, `ยังไม่สามารถสร้างลิงก์ได้ เนื่องจาก${lifecycle.sourceBlocker}`);
    }
    if (lifecycle.status !== 'closed') {
      throw httpError(400, 'สร้างลิงก์สมัครชั่วคราวได้เฉพาะรอบที่ปิดรับสมัครแล้ว');
    }

    const token = randomBytes(32).toString('base64url');
    const tokenHash = hashTempLinkToken(token);
    const inserted = await client.query(
      `INSERT INTO registration_invite_links(
         token_hash, exam_round_id, competition_id, year, round_type,
         recipient_email, recipient_name, source_application_item_id, source_result_right_id, expires_at, created_by
       )
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        tokenHash,
        round.id,
        round.competition_id,
        round.year,
        round.round_type,
        recipientEmail,
        recipientName,
        sourceApplicationItemId,
        sourceResultRightId,
        expiresAt.toISOString(),
        actorId,
      ],
    );
    const row = inserted.rows[0];
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
       VALUES($1,'exam_round',$2,'create_temp_registration_link',$3::jsonb)`,
      [
        actorId,
        round.id,
        JSON.stringify({
          linkId: row.id,
          recipientEmail,
          recipientName,
          expiresAt: row.expires_at,
          roundType: round.round_type,
          year: round.year,
        }),
      ],
    );
    const path = normalizeRoundType(round.round_type) === 'HEAT'
      ? `/apply?invite=${encodeURIComponent(token)}`
      : `/apply/final?late=${encodeURIComponent(token)}`;
    return {
      link: serializeLink(row),
      token,
      path,
    };
  });
}

export async function listTempRegistrationLinks(roundId) {
  const res = await getPool().query(
    `SELECT * FROM registration_invite_links
     WHERE exam_round_id = $1
     ORDER BY created_at DESC`,
    [roundId],
  );
  return res.rows.map(serializeLink);
}

export async function revokeTempRegistrationLink(linkId, actorId) {
  return transaction(async (client) => {
    const res = await client.query(
      `SELECT * FROM registration_invite_links WHERE id = $1 FOR UPDATE`,
      [linkId],
    );
    const row = res.rows[0];
    if (!row) throw httpError(404, 'ไม่พบลิงก์สมัครชั่วคราว');
    if (row.used_at) throw httpError(409, 'ลิงก์นี้ถูกใช้ส่งใบสมัครไปแล้ว');
    const updated = row.revoked_at
      ? row
      : (await client.query(
          `UPDATE registration_invite_links
           SET revoked_at = now(), revoked_by = $2
           WHERE id = $1
           RETURNING *`,
          [linkId, actorId],
        )).rows[0];
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
       VALUES($1,'exam_round',$2,'revoke_temp_registration_link',$3::jsonb)`,
      [actorId, row.exam_round_id, JSON.stringify({ linkId: row.id, recipientEmail: row.recipient_email })],
    );
    return serializeLink(updated);
  });
}

export async function validateTempRegistrationLink(rawToken, user = null) {
  const token = String(rawToken || '').trim();
  if (!token) throw httpError(400, 'ไม่พบรหัสลิงก์สมัครสอบ');

  const pool = getPool();
  const res = await pool.query(
    `SELECT l.*, r.title AS round_title, r.active AS round_active, r.venue_name,
            c.short_name AS competition_short, c.name AS competition_name,
            EXISTS (
              SELECT 1 FROM result_rights rr
              JOIN result_heads h ON h.exam_round_id=rr.source_round_id AND h.current_version_id=rr.source_version_id
              WHERE rr.id=l.source_result_right_id AND rr.target_round_id=r.id
            ) AS source_results_published
     FROM registration_invite_links l
     JOIN exam_rounds r ON r.id = l.exam_round_id
     JOIN competitions c ON c.id = l.competition_id
     WHERE l.token_hash = $1`,
    [hashTempLinkToken(token)],
  );
  const row = res.rows[0];
  if (!row || !row.round_active) {
    throw httpError(404, 'ไม่พบลิงก์สมัครสอบนี้หรือลิงก์ไม่ถูกต้อง');
  }
  if (row.revoked_at) {
    throw httpError(410, 'ลิงก์สมัครสอบนี้ถูกยกเลิกแล้ว');
  }
  if (row.used_at) {
    throw httpError(410, 'ลิงก์สมัครสอบนี้ถูกใช้ส่งใบสมัครแล้ว');
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw httpError(410, 'ลิงก์สมัครสอบนี้หมดอายุแล้ว');
  }
  if (row.round_type !== 'HEAT' && !row.source_results_published) {
    throw httpError(403, 'ยังไม่มีการประกาศผลรอบต้นทางสำหรับรอบสอบนี้');
  }

  if (!user) {
    return {
      valid: true,
      requiresSignIn: true,
      roundId: row.exam_round_id,
      competitionId: row.competition_id,
      competitionShort: row.competition_short,
      competitionName: row.competition_name,
      year: row.year,
      roundType: row.round_type,
      expiresAt: new Date(row.expires_at).toISOString(),
    };
  }

  if (row.recipient_email && !user.isAdmin && normalizeEmail(user.email) !== normalizeEmail(row.recipient_email)) {
    throw httpError(403, 'บัญชีที่เข้าสู่ระบบไม่ตรงกับผู้มีสิทธิ์ของลิงก์สมัครสอบนี้');
  }

  return {
    valid: true,
    requiresSignIn: false,
    draftScopeId: row.id,
    roundId: row.exam_round_id,
    competitionId: row.competition_id,
    competitionShort: row.competition_short,
    competitionName: row.competition_name,
    year: row.year,
    roundType: row.round_type,
    expiresAt: new Date(row.expires_at).toISOString(),
    prefill: null,
  };
}

export async function lockAndVerifyTempLinkInTx(client, rawToken, { roundIds = [], userEmail = '', isAdmin = false, acceptedAt = null } = {}) {
  const token = String(rawToken || '').trim();
  if (!token) return null;
  const res = await client.query(
    `SELECT * FROM registration_invite_links WHERE token_hash = $1 FOR UPDATE`,
    [hashTempLinkToken(token)],
  );
  const row = res.rows[0];
  if (!row) throw httpError(403, 'ลิงก์สมัครสอบไม่ถูกต้อง');
  if (row.revoked_at) throw httpError(403, 'ลิงก์สมัครสอบนี้ถูกยกเลิกแล้ว');
  if (row.used_at) throw httpError(409, 'ลิงก์สมัครสอบนี้ถูกใช้งานไปแล้ว');
  if (new Date(row.expires_at).getTime() <= (acceptedAt?.getTime() ?? Date.now())) throw httpError(403, 'ลิงก์สมัครสอบนี้หมดอายุแล้ว');
  const accountEmail = normalizeEmail(userEmail);
  if (!accountEmail || (row.recipient_email && !isAdmin && accountEmail !== normalizeEmail(row.recipient_email))) {
    throw httpError(403, 'บัญชีที่เข้าสู่ระบบไม่ตรงกับผู้มีสิทธิ์ของลิงก์สมัครสอบนี้');
  }
  const uniqueRounds = [...new Set(roundIds.filter(Boolean))];
  if (!uniqueRounds.length || uniqueRounds.some((id) => id !== row.exam_round_id)) {
    throw httpError(403, 'ลิงก์สมัครสอบนี้ใช้ได้เฉพาะรายการและรอบสอบที่กำหนดไว้เท่านั้น');
  }
  // Scope FINAL eligibility to the signed-in account, never a form-supplied email.
  return { ...row, recipient_email: row.recipient_email || accountEmail };
}

export async function consumeTempLinkInTx(client, linkId, applicationId) {
  await client.query(
    `UPDATE registration_invite_links
     SET used_at = now(), used_application_id = $2
     WHERE id = $1 AND used_at IS NULL`,
    [linkId, applicationId],
  );
}
