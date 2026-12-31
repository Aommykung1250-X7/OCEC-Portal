import { currentResultByNumber, matchesFinalIdentity } from './finalIdentity.js';
import { isPublishedAwardEligible, nextExamRoundType } from '../shared/examProgression.js';
import { normalizeAcademicYear } from './publicVisibility.js';
import { canonicalGradeLabel, normalizeResultGrade } from '../shared/resultMatching.js';
import { ensureResultRightsForOpenTargets } from './resultRights.js';

function fail(message, statusCode = 403, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

export function splitEnglishName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstNameEn: '', middleNameEn: '', lastNameEn: '' };
  if (parts.length === 1) return { firstNameEn: parts[0], middleNameEn: '', lastNameEn: '' };
  if (parts.length === 2) return { firstNameEn: parts[0], middleNameEn: '', lastNameEn: parts[1] };
  return { firstNameEn: parts[0], middleNameEn: parts.slice(1, -1).join(' '), lastNameEn: parts[parts.length - 1] };
}

/**
 * Verifies ownership, target round, active head version, and `available` state under `FOR UPDATE`,
 * then atomically claims the progression right for `itemId` inside the submission transaction.
 */
export async function claimResultRight(
  client,
  { sourceResultRightId, sourceResultVersionId, sourceIdentity, targetRoundId, userId, itemId = null, applicationId = null, grantHash = null, acceptedAt = null },
) {
  if (!sourceResultRightId || !targetRoundId || !userId) {
    throw fail('ข้อมูลสิทธิ์สมัครรอบถัดไปไม่ครบถ้วน', 403, { code: 'INVALID_RESULT_RIGHT' });
  }

  // Match the publication lock order and keep the head stable through finalization.
  await client.query(`SELECT h.exam_round_id FROM result_heads h
    JOIN result_rights rr ON h.exam_round_id=rr.source_round_id WHERE rr.id=$1 FOR SHARE OF h`, [sourceResultRightId]);
  const rightRes = await client.query(
    `SELECT rr.*, h.current_version_id,
            sr.competition_id AS source_comp, sr.year AS source_year, sr.round_type AS source_type,
            tr.competition_id AS target_comp, tr.year AS target_year, tr.round_type AS target_type,
            e.award AS entry_award, e.status AS entry_status, e.eligible_for_next AS entry_eligible,
            e.exam_no AS entry_exam_no, e.grade AS entry_grade
     FROM result_rights rr
     JOIN exam_rounds sr ON sr.id=rr.source_round_id AND sr.active
     JOIN exam_rounds tr ON tr.id=rr.target_round_id AND tr.active
     LEFT JOIN result_heads h ON h.exam_round_id = rr.source_round_id
     LEFT JOIN result_entries e ON e.version_id = h.current_version_id AND e.person_id = rr.person_id AND e.exam_round_id=sr.id
     WHERE rr.id = $1
     FOR UPDATE OF rr`,
    [sourceResultRightId],
  );
  if (!rightRes.rowCount) {
    throw fail('ไม่พบสิทธิ์สมัครรอบถัดไปที่ระบุ', 403, { code: 'RESULT_RIGHT_NOT_FOUND' });
  }
  const right = rightRes.rows[0];

  if (right.target_round_id !== targetRoundId || right.source_comp !== right.target_comp ||
      !normalizeAcademicYear(right.source_year) || normalizeAcademicYear(right.source_year) !== normalizeAcademicYear(right.target_year) ||
      nextExamRoundType(right.source_comp,right.source_type) !== right.target_type) {
    throw fail('สิทธิ์นี้ไม่ได้ใช้สำหรับรอบสอบที่เลือก', 403, { code: 'WRONG_TARGET_ROUND' });
  }
  if (right.state === 'claimed') {
    throw fail('สิทธิ์สมัครรอบถัดไปนี้ถูกใช้งานไปแล้ว ไม่สามารถสมัครซ้ำได้', 409, { code: 'RIGHT_ALREADY_CLAIMED' });
  }
  if (right.state !== 'available') {
    throw fail('สิทธิ์สมัครรอบถัดไปนี้ถูกเพิกถอนแล้ว', 403, { code: 'RIGHT_REVOKED' });
  }
  if ((sourceResultVersionId && sourceResultVersionId !== right.current_version_id) || !right.current_version_id || right.current_version_id !== right.source_version_id) {
    throw fail('ผลสอบรอบต้นทางมีการอัปเดตใหม่ กรุณาตรวจสอบสิทธิ์จากผลสอบฉบับล่าสุด', 409, { code: 'STALE_RESULT_RIGHT' });
  }
  if (right.entry_status !== 'awarded' || !isPublishedAwardEligible(right.entry_award, right.source_comp, right.source_type, right.entry_eligible)) {
    throw fail('ผลสอบฉบับปัจจุบันไม่เข้าเกณฑ์สมัครรอบถัดไป', 403, { code: 'RIGHT_INELIGIBLE' });
  }

  const ownerRes = await client.query(
    `SELECT application_id FROM result_owners
     WHERE exam_round_id = $1 AND person_id = $2 AND user_id = $3 AND active = true FOR SHARE`,
    [right.source_round_id, right.person_id, userId],
  );
  right.boundApplicationId = ownerRes.rows[0]?.application_id;
  if (sourceIdentity) {
    // Recheck the original pair independently of edits to the new application.
    const entry = await currentResultByNumber(client, right.source_comp, right.source_year, right.source_type,
      sourceIdentity.examNo?.trim());
    if (!entry || entry.person_id !== right.person_id || entry.current_version_id !== right.current_version_id ||
        !matchesFinalIdentity(entry, userId, sourceIdentity.candidateName)) {
      throw fail('กรุณาตรวจสอบเลขสอบ ชื่อ และบัญชีอีกครั้ง', 403, { code: 'RESULT_OWNER_MISMATCH' });
    }
  } else if (!ownerRes.rowCount && grantHash) {
    const grant = await client.query(`SELECT fg.id,fg.heat_application_id FROM final_verification_grants fg
      JOIN available_school_results s ON s.right_id=fg.result_right_id AND s.item_id=fg.heat_application_item_id
      WHERE fg.result_right_id=$1 AND fg.verified_user_id=$2 AND fg.token_hash=$3
        AND fg.claimed_at IS NULL AND fg.expires_at>COALESCE($4::timestamptz,now()) FOR UPDATE OF fg`,
      [sourceResultRightId,userId,grantHash,acceptedAt]);
    if (grant.rowCount) {
      right.grantId = grant.rows[0].id;
      right.boundApplicationId = grant.rows[0].heat_application_id;
    }
  }
  if (!sourceIdentity && !ownerRes.rowCount && !right.grantId) {
    throw fail('บัญชีนี้ไม่มีสิทธิ์ใช้ผลสอบรายการนี้ กรุณาติดต่อเจ้าหน้าที่เพื่อยืนยันเจ้าของผลสอบ', 403, {
      code: 'RESULT_OWNER_MISMATCH',
    });
  }

  // If itemId is already created, stamp claimed immediately; otherwise return right so caller calls finalizeClaimResultRight!
  if (itemId) {
    await finalizeClaimResultRight(client, { sourceResultRightId, userId, applicationId, itemId });
  }
  return right;
}

export async function finalizeClaimResultRight(client, { sourceResultRightId, userId, applicationId, itemId }) {
  const updated = await client.query(
    `UPDATE result_rights
     SET state = 'claimed',
         claimed_application_id = $2,
         claimed_item_id = $3,
         claimed_by_user_id = $4,
         claimed_at = now(),
         updated_at = now()
     WHERE id = $1 AND state = 'available'
     RETURNING id`,
    [sourceResultRightId, applicationId, itemId, userId],
  );
  if (!updated.rowCount) {
    throw fail('สิทธิ์สมัครรอบถัดไปนี้ถูกใช้งานไปแล้ว', 409, { code: 'RIGHT_ALREADY_CLAIMED' });
  }
  await client.query(
    'UPDATE application_items SET source_result_right_id = $2 WHERE id = $1',
    [itemId, sourceResultRightId],
  );
}

/**
 * Lists all open, available `result_rights` bound to `userId` via `result_owners`,
 * formatted cleanly for `/api/applications/final-eligibility` and `ApplicationFormPage` prefill
 * (including walk-in examinees with NO prior HEAT application!).
 */
export async function listAvailableResultRightChoicesForUser(client, userId, grantHash = null) {
  if (!userId) return [];
  await ensureResultRightsForOpenTargets(client);

  const [rowsRes, gradesRes, centersRes] = await Promise.all([
    client.query(
      `SELECT rr.id AS right_id, rr.person_id, rr.source_round_id, rr.target_round_id,
              rr.competition_id, rr.academic_year, rr.target_round_type,
              e.exam_no, e.name AS candidate_name, e.school AS school_name, e.grade AS grade_label, e.format, e.center, e.award,
              sr.round_type AS source_round_type,
              tr.title AS competition, tr.year, tr.round_type,
              c.short_name,
              coalesce(ro.application_id,s.application_id) AS bound_application_id, ro.application_item_id AS bound_application_item_id,
              s.right_id IS NOT NULL AS school_verified,
              ap.first_name_en, ap.middle_name_en, ap.last_name_en, ap.first_name_th, ap.last_name_th,
              ap.gender, ap.certificate_school_name, ap.date_of_birth, ap.contact_email, ap.contact_phone, ap.address,
              u.email AS owner_email
       FROM result_rights rr
       JOIN result_heads h ON h.exam_round_id = rr.source_round_id AND h.current_version_id = rr.source_version_id
       JOIN result_entries e ON e.version_id=h.current_version_id AND e.exam_round_id=rr.source_round_id AND e.person_id=rr.person_id
       LEFT JOIN result_owners ro ON ro.exam_round_id = rr.source_round_id AND ro.person_id = rr.person_id AND ro.active = true AND ro.user_id = $1
       LEFT JOIN final_verification_grants fg ON fg.result_right_id=rr.id AND fg.token_hash=$2
         AND fg.verified_user_id=$1 AND fg.claimed_at IS NULL AND fg.expires_at>now()
       LEFT JOIN available_school_results s ON s.right_id=fg.result_right_id AND s.item_id=fg.heat_application_item_id
       JOIN users u ON u.id = $1
       JOIN exam_rounds sr ON sr.id = rr.source_round_id
       JOIN exam_rounds tr ON tr.id = rr.target_round_id AND tr.active = true
       JOIN competitions c ON c.id = tr.competition_id
       LEFT JOIN applications a ON a.id = coalesce(ro.application_id,s.application_id) AND a.deleted_at IS NULL
       LEFT JOIN applicants ap ON ap.id = a.applicant_id
       WHERE rr.state = 'available' AND (ro.id IS NOT NULL OR s.right_id IS NOT NULL)
         AND tr.final_manually_closed = false
         AND (
           (tr.manual_open_override = true AND (tr.close_date IS NULL OR (now() AT TIME ZONE 'Asia/Bangkok')::date <= tr.close_date))
           OR (tr.schedule_confirmed = true AND tr.open_date IS NOT NULL AND tr.close_date IS NOT NULL
               AND (now() AT TIME ZONE 'Asia/Bangkok')::date BETWEEN tr.open_date AND tr.close_date)
         )
       ORDER BY tr.year DESC, tr.title, e.exam_no`,
      [userId,grantHash],
    ),
    client.query('SELECT id, label FROM grade_catalog WHERE active = true'),
    client.query('SELECT id, code, name FROM exam_centers WHERE active = true'),
  ]);

  const gradeIdByKey = new Map(gradesRes.rows.map((g) => [normalizeResultGrade(g.label), g.id]));
  const onlineCenter = centersRes.rows.find((c) => c.code === '500');

  return rowsRes.rows.map((row) => {
    const parsedName = splitEnglishName(row.candidate_name);
    const canonicalGrade = canonicalGradeLabel(row.grade_label);
    const resolvedGradeId = gradeIdByKey.get(normalizeResultGrade(canonicalGrade)) || '';
    const resolvedFormat = row.format === 'online' ? 'online' : 'paper';
    const resolvedCenterId = resolvedFormat === 'online' ? (onlineCenter?.id || 'center-500') : 'center-final-overseas';
    const dob = row.date_of_birth instanceof Date
      ? row.date_of_birth.toISOString().slice(0, 10)
      : String(row.date_of_birth || '').slice(0, 10);

    return {
      sourceResultRightId: row.right_id,
      personId: row.person_id,
      sourceHeatApplicationId: null,
      sourceApplicationItemId: null,
      boundApplicationId: row.bound_application_id || null,
      sourceRoundType: row.source_round_type,
      schoolGrant: row.school_verified,
      fromResultRight: true,
      applicant: {
        firstNameEn: parsedName.firstNameEn || row.first_name_en || '',
        middleNameEn: parsedName.middleNameEn || '',
        lastNameEn: parsedName.lastNameEn || row.last_name_en || '',
        firstNameTh: row.first_name_th || '',
        lastNameTh: row.last_name_th || '',
        gender: row.gender || '',
        certificateSchoolName: row.certificate_school_name || '',
        dateOfBirth: dob || '',
        schoolName: row.school_name || '',
        contactEmail: row.contact_email || row.owner_email || '',
        contactPhone: row.contact_phone || '',
        address: row.address || {},
      },
      item: {
        roundId: row.target_round_id,
        roundType: row.round_type,
        sourceExamNumber: row.exam_no || '',
        sourceGradeId: resolvedGradeId,
        sourceGradeLabel: canonicalGrade || row.grade_label || '',
        gradeId: resolvedGradeId,
        format: resolvedFormat,
        centerId: resolvedCenterId,
        examEmail: resolvedFormat === 'online' ? (row.contact_email || row.owner_email || '') : '',
        competition: row.competition,
        competitionId: row.competition_id,
        shortName: row.short_name,
        year: row.year,
      },
    };
  });
}
