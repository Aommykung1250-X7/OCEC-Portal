import { createHash, randomBytes } from 'node:crypto';
import { getPool, transaction } from './db.js';
import { computeRoundLifecycle, getSourceRoundTypeFor, normalizeRoundType } from '../shared/roundLifecycle.js';
import { isEligibleForNextRound } from '../shared/examProgression.js';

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

async function queryRoundWithSourceStatus(client, roundId) {
  const res = await client.query(
    `SELECT r.*, c.short_name, c.name AS competition_name,
            CASE
              WHEN r.round_type = 'HEAT' THEN true
              ELSE EXISTS (
                SELECT 1
                FROM results res
                JOIN application_items ai ON ai.id = res.application_item_id
                JOIN exam_rounds sr ON sr.id = ai.exam_round_id
                WHERE sr.competition_id = r.competition_id
                  AND sr.year = r.year
                  AND sr.round_type = CASE WHEN r.round_type = 'FINAL_X' THEN 'FINAL' ELSE 'HEAT' END
                  AND res.published_at IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = sr.id)
              ) OR EXISTS (
                SELECT 1
                FROM result_heads h
                JOIN exam_rounds sr ON sr.id = h.exam_round_id
                WHERE sr.competition_id = r.competition_id
                  AND sr.year = r.year
                  AND sr.round_type = CASE WHEN r.round_type = 'FINAL_X' THEN 'FINAL' ELSE 'HEAT' END
              )
            END AS source_results_published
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
  if (!recipientEmail && (sourceApplicationItemId || sourceResultRightId)) {
    throw httpError(400, 'ต้องระบุอีเมลเมื่อเจาะจงสิทธิ์ต้นทาง');
  }
  if (!recipientName || recipientName.length > 160) {
    throw httpError(400, 'กรุณาระบุชื่อผู้สมัคร (ไม่เกิน 160 ตัวอักษร)');
  }
  const expiresAt = new Date(expiresAtRaw);
  if (!expiresAtRaw || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    throw httpError(400, 'วันหมดอายุของลิงก์ต้องอยู่ในอนาคต');
  }

  return transaction(async (client) => {
    const round = await queryRoundWithSourceStatus(client, roundId);
    if (!round) throw httpError(404, 'ไม่พบรอบสอบที่ต้องการสร้างลิงก์');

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
      packagePrices: round.final_package_prices,
      guestPrice: round.final_guest_price_satang !== null && round.final_guest_price_satang !== undefined
        ? Number(round.final_guest_price_satang) / 100
        : null,
      sourceResultsPublished: round.source_results_published,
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
      : `/apply/final?invite=${encodeURIComponent(token)}`;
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

async function findEligibleSourceForTempFinalLink(client, linkRow, userId) {
  const sourceRoundType = getSourceRoundTypeFor(linkRow.round_type);
  if (!sourceRoundType || !userId) return null;

  // 1) Check versioned result_rights first (explicit source_result_right_id OR verified owner in result_owners!)
  const rightRows = await client.query(
    `SELECT rr.id AS right_id, rr.exam_no, rr.candidate_name, rr.school_name, rr.grade_label, rr.format, rr.center, rr.award,
            c.id AS competition_id, c.short_name, c.name AS competition_name,
            ro.application_id, ap.first_name_en, ap.middle_name_en, ap.last_name_en, ap.first_name_th, ap.last_name_th,
            ap.gender, ap.certificate_school_name, ap.date_of_birth, ap.contact_email, ap.contact_phone, ap.address
     FROM result_rights rr
     JOIN result_heads h ON h.exam_round_id = rr.source_round_id AND h.current_version_id = rr.source_version_id
     JOIN competitions c ON c.id = rr.competition_id
     LEFT JOIN result_owners ro ON ro.exam_round_id = rr.source_round_id AND ro.person_id = rr.person_id AND ro.active = true
     LEFT JOIN applications a ON a.id = ro.application_id AND a.deleted_at IS NULL
     LEFT JOIN applicants ap ON ap.id = a.applicant_id
     WHERE rr.target_round_id = $1
       AND rr.state = 'available'
       AND (
         ($2::uuid IS NOT NULL AND rr.id = $2::uuid)
         OR (ro.user_id = $3)
       )
     ORDER BY ($2::uuid IS NOT NULL AND rr.id = $2::uuid) DESC, rr.created_at DESC
     LIMIT 1`,
    [linkRow.exam_round_id, linkRow.source_result_right_id || null, userId],
  );
  if (rightRows.rowCount) {
    const rr = rightRows.rows[0];
    const parts = String(rr.candidate_name || '').trim().split(/\s+/).filter(Boolean);
    const firstName = parts[0] || rr.first_name_en || '';
    const lastName = parts.length > 1 ? parts[parts.length - 1] : (rr.last_name_en || '');
    const middleName = parts.length > 2 ? parts.slice(1, -1).join(' ') : '';
    const dob = rr.date_of_birth instanceof Date ? rr.date_of_birth.toISOString().slice(0, 10) : String(rr.date_of_birth || '').slice(0, 10);
    const addr = rr.address || {};
    const fmt = rr.format === 'online' ? 'Online' : 'Paper-Based';
    return {
      sourceResultRightId: rr.right_id,
      sourceHeatApplicationId: null,
      sourceApplicationItemId: null,
      sourceExamNumber: rr.exam_no || '',
      sourceGrade: rr.grade_label,
      year: linkRow.year,
      roundType: linkRow.round_type,
      candidate: rr.candidate_name,
      school: rr.school_name,
      contactEmail: rr.contact_email || linkRow.recipient_email || '',
      format: fmt,
      center: rr.center || '',
      examEmail: fmt === 'Online' ? (rr.contact_email || linkRow.recipient_email || '') : '',
      heatId: sourceRoundType === 'HEAT' ? rr.exam_no : '',
      finalId: sourceRoundType === 'FINAL' ? rr.exam_no : '',
      competitions: [{
        id: rr.competition_id,
        short: rr.short_name,
        name: rr.competition_name,
        grade: rr.grade_label,
        sourceGrade: rr.grade_label,
        format: fmt,
        center: rr.center || '',
        examEmail: fmt === 'Online' ? (rr.contact_email || linkRow.recipient_email || '') : '',
        roundId: linkRow.exam_round_id,
      }],
      studentInformation: {
        firstName,
        middleName,
        lastName,
        thaiFirstName: rr.first_name_th || '',
        thaiLastName: rr.last_name_th || '',
        gender: rr.gender || '',
        certificateSchoolName: rr.certificate_school_name || '',
        dateOfBirth: dob,
        schoolName: rr.school_name || '',
        email: rr.contact_email || linkRow.recipient_email || '',
        phone: rr.contact_phone || '',
        address1: addr.address1 || '',
        address2: addr.address2 || '',
        city: addr.city || '',
        province: addr.province || '',
        postalCode: addr.postalCode || '',
      },
    };
  }

  const rows = await client.query(
    `SELECT a.id AS source_application_id, a.source, a.owner_user_id,
            ap.first_name_en, ap.middle_name_en, ap.last_name_en, ap.first_name_th, ap.last_name_th,
            ap.gender, ap.certificate_school_name, ap.date_of_birth, ap.school_name,
            ap.contact_email, ap.contact_phone, ap.address,
            ai.id AS source_application_item_id, ai.exam_number, ai.format, ai.online_exam_email AS exam_email,
            c.id AS competition_id, c.short_name, c.name AS competition_name,
            g.label AS source_grade,
            res.award, res.eligible_for_final,
            ec.name AS center_name
     FROM application_items ai
     JOIN applications a ON a.id = ai.application_id
     JOIN applicants ap ON ap.id = a.applicant_id
     JOIN exam_rounds sr ON sr.id = ai.exam_round_id
     JOIN competitions c ON c.id = sr.competition_id
     JOIN grade_catalog g ON g.id = ai.grade_id
     JOIN results res ON res.application_item_id = ai.id
     LEFT JOIN exam_centers ec ON ec.id = ai.center_id
     WHERE a.deleted_at IS NULL
       AND sr.competition_id = $1
       AND sr.year = $2
       AND sr.round_type = $3
       AND res.published_at IS NOT NULL
       AND (
         a.owner_user_id = $4
         OR lower(ap.contact_email) = lower($5)
         OR ($6::uuid IS NOT NULL AND ai.id = $6::uuid)
       )
     ORDER BY ($6::uuid IS NOT NULL AND ai.id = $6::uuid) DESC, a.submitted_at DESC`,
    [
      linkRow.competition_id,
      linkRow.year,
      sourceRoundType,
      userId,
      linkRow.recipient_email,
      linkRow.source_application_item_id || null,
    ],
  );

  for (const row of rows.rows) {
    if (!isEligibleForNextRound(row.award, row.competition_id, sourceRoundType)) continue;
    const dob = row.date_of_birth instanceof Date ? row.date_of_birth.toISOString().slice(0, 10) : String(row.date_of_birth || '').slice(0, 10);
    const addr = row.address || {};
    return {
      sourceHeatApplicationId: row.source_application_id,
      sourceApplicationItemId: row.source_application_item_id,
      sourceExamNumber: row.exam_number || '',
      sourceGrade: row.source_grade,
      year: linkRow.year,
      roundType: linkRow.round_type,
      candidate: [row.first_name_en, row.middle_name_en, row.last_name_en].filter(Boolean).join(' '),
      school: row.school_name,
      contactEmail: row.contact_email,
      format: row.format === 'online' ? 'Online' : 'Paper-Based',
      center: row.center_name || '',
      examEmail: row.exam_email || '',
      heatId: sourceRoundType === 'HEAT' ? row.exam_number : '',
      finalId: sourceRoundType === 'FINAL' ? row.exam_number : '',
      competitions: [{
        id: row.competition_id,
        short: row.short_name,
        name: row.competition_name,
        grade: row.source_grade,
        sourceGrade: row.source_grade,
        format: row.format === 'online' ? 'Online' : 'Paper-Based',
        center: row.center_name || '',
        examEmail: row.exam_email || '',
        roundId: linkRow.exam_round_id,
      }],
      studentInformation: {
        firstName: row.first_name_en || '',
        middleName: row.middle_name_en || '',
        lastName: row.last_name_en || '',
        thaiFirstName: row.first_name_th || '',
        thaiLastName: row.last_name_th || '',
        gender: row.gender || '',
        certificateSchoolName: row.certificate_school_name || '',
        dateOfBirth: dob,
        schoolName: row.school_name || '',
        email: row.contact_email || '',
        phone: row.contact_phone || '',
        address1: addr.address1 || '',
        address2: addr.address2 || '',
        city: addr.city || '',
        province: addr.province || '',
        postalCode: addr.postalCode || '',
      },
    };
  }
  return null;
}

export async function validateTempRegistrationLink(rawToken, user = null) {
  const token = String(rawToken || '').trim();
  if (!token) throw httpError(400, 'ไม่พบรหัสลิงก์สมัครสอบ');

  const pool = getPool();
  const res = await pool.query(
    `SELECT l.*, r.title AS round_title, r.active AS round_active, r.venue_name,
            c.short_name AS competition_short, c.name AS competition_name,
            CASE
              WHEN r.round_type = 'HEAT' THEN true
              ELSE EXISTS (
                SELECT 1
                FROM results rr
                JOIN application_items ai ON ai.id = rr.application_item_id
                JOIN exam_rounds sr ON sr.id = ai.exam_round_id
                WHERE sr.competition_id = r.competition_id
                  AND sr.year = r.year
                  AND sr.round_type = CASE WHEN r.round_type = 'FINAL_X' THEN 'FINAL' ELSE 'HEAT' END
                  AND rr.published_at IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = sr.id)
              ) OR EXISTS (
                SELECT 1
                FROM result_heads h
                JOIN exam_rounds sr ON sr.id = h.exam_round_id
                WHERE sr.competition_id = r.competition_id
                  AND sr.year = r.year
                  AND sr.round_type = CASE WHEN r.round_type = 'FINAL_X' THEN 'FINAL' ELSE 'HEAT' END
              )
            END AS source_results_published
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

  let prefill = null;
  if (row.round_type !== 'HEAT') {
    prefill = await findEligibleSourceForTempFinalLink(pool, { ...row, recipient_email: row.recipient_email || user.email }, user.id);
    if (!prefill) {
      throw httpError(403, 'ไม่พบสิทธิ์การสมัครรอบถัดไปจากผลสอบที่ประกาศแล้วสำหรับบัญชีนี้');
    }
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
    prefill,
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
