import { ensureResultRightsForOpenTargets } from './resultRights.js';
import { useSecureCookies } from './config.js';
import { createHash, randomBytes } from 'node:crypto';
import { getPool } from './db.js';
import { listAvailableResultRightChoicesForUser } from './claimResultRight.js';

const normalizeName = (value) => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const hash = (value) => createHash('sha256').update(value).digest('hex');
const grantCookieName = 'ocec_final_verification';
const genericError = () => Object.assign(new Error('ไม่สามารถยืนยันสิทธิ์ Final ได้'), { statusCode: 403 });
const ambiguousError = () => Object.assign(new Error('พบข้อมูลผู้สมัครตรงกันหลายรายการ ไม่สามารถแยกใบสมัครได้ กรุณาติดต่อเจ้าหน้าที่ OCEC'), { statusCode: 403 });

const activePublishedBatchClause = `(
  NOT EXISTS (
    SELECT 1 FROM result_import_batches rb_any
    WHERE rb_any.exam_round_id=heat_item.exam_round_id AND rb_any.status='published'
  )
  OR EXISTS (
    SELECT 1 FROM result_import_batches rb_active
    WHERE rb_active.id=res.published_batch_id AND rb_active.status='published'
  )
  OR (
    res.published_batch_id IS NULL
    AND EXISTS (
      SELECT 1 FROM result_import_rows ir_active
      JOIN result_import_batches rb_active ON rb_active.id=ir_active.batch_id AND rb_active.status='published'
      WHERE ir_active.application_item_id=res.application_item_id
    )
  )
)`;

const eligibleAwardClause = `(
  (heat_round.round_type='HEAT' AND final_round.round_type='FINAL' AND (
    (heat_round.competition_id='bbb' AND upper(trim(res.award)) ~ '^(1ST|2ND|3RD)( (AWARD|PLACE|PRIZE|PRIZE AWARD))?$')
    OR (heat_round.competition_id<>'bbb' AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$')
  ))
  OR (heat_round.round_type='FINAL' AND final_round.round_type='FINAL_X' AND final_round.competition_id='bbb'
    AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$')
)`;

export function finalGrantTokenFromRequest(request) {
  const raw = request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${grantCookieName}=`));
  const token = raw?.slice(grantCookieName.length + 1);
  return token && /^[A-Za-z0-9_-]{32,100}$/.test(token) ? token : null;
}

export function finalGrantCookie(token, maxAge = 600) {
  return `${grantCookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${useSecureCookies() ? '; Secure' : ''}`;
}

export function finalGrantHash(token) { return token ? hash(token) : null; }

const CANONICAL_YEAR_SQL = (expr) => `CASE WHEN ${expr} ~ '^[0-9]{4}$' AND (${expr})::integer >= 2400 THEN ((${expr})::integer - 543)::text ELSE ${expr} END`;

const eligibleInvitations = `SELECT fi.id AS invitation_id, fi.heat_application_item_id, fi.final_exam_round_id,
    heat_application.id AS heat_application_id, heat_application.owner_user_id, heat_application.source AS heat_source,
    heat_application.submitted_at AS heat_submitted_at,
    coalesce(nullif(res.snapshot_candidate_no, ''), heat_item.exam_number, '') AS source_exam_number,
    coalesce(nullif(res.snapshot_grade, ''), g.label, '') AS source_grade_label,
    heat_round.round_type AS source_round_type,
    heat_item.grade_id, heat_item.format, heat_item.center_id, heat_item.online_exam_email,
    ap.first_name_en, ap.middle_name_en, ap.last_name_en, ap.first_name_th, ap.last_name_th,
    ap.gender, ap.certificate_school_name, ap.date_of_birth, ap.school_name, ap.contact_email, ap.contact_phone, ap.address,
    final_round.title AS competition, final_round.year, final_round.round_type,
    c.id AS competition_id, c.short_name
  FROM final_invitations fi
  JOIN application_items heat_item ON heat_item.id=fi.heat_application_item_id
  JOIN applications heat_application ON heat_application.id=heat_item.application_id
  JOIN applicants ap ON ap.id=heat_application.applicant_id
  JOIN grade_catalog g ON g.id=heat_item.grade_id
  JOIN results res ON res.application_item_id=heat_item.id AND res.eligible_for_final=true AND res.published_at IS NOT NULL
  JOIN exam_rounds final_round ON final_round.id=fi.final_exam_round_id
  JOIN exam_rounds heat_round ON heat_round.id=heat_item.exam_round_id
  JOIN competitions c ON c.id=final_round.competition_id
  WHERE fi.claimed_application_id IS NULL AND final_round.active=true
    AND heat_application.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id=heat_item.exam_round_id)
    AND ${activePublishedBatchClause}
    AND ${eligibleAwardClause}
    AND ${CANONICAL_YEAR_SQL('heat_round.year')}=${CANONICAL_YEAR_SQL('final_round.year')} AND final_round.final_manually_closed=false
    AND (
      (final_round.manual_open_override = true AND (final_round.close_date IS NULL OR (now() AT TIME ZONE 'Asia/Bangkok')::date <= final_round.close_date))
      OR (final_round.schedule_confirmed = true AND final_round.open_date IS NOT NULL AND final_round.close_date IS NOT NULL
          AND (now() AT TIME ZONE 'Asia/Bangkok')::date BETWEEN final_round.open_date AND final_round.close_date)
    )
    AND heat_round.competition_id=final_round.competition_id`;

export async function searchSchoolFinalEligibility(candidateName) {
  const name = normalizeName(candidateName);
  if (name.length < 3) return [];
  await ensureFinalXInvitations();
  const result = await getPool().query(`${eligibleInvitations} AND heat_application.source='school'
    AND lower(regexp_replace(trim(concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en)), '[[:space:]]+', ' ', 'g'))=$1
    ORDER BY final_round.year,final_round.title,heat_application.submitted_at DESC`, [name]);
  await ensureResultRightsForOpenTargets(getPool());
  const versioned = await getPool().query(`SELECT target_round_id final_exam_round_id,competition,year,round_type
    FROM available_school_results WHERE lower(candidate_name)=$1`,[name]);
  const seen = new Set();
  return [...result.rows,...versioned.rows].filter((row) => {
    if (seen.has(row.final_exam_round_id)) return false;
    seen.add(row.final_exam_round_id);
    return true;
  }).map((row) => ({ finalRoundId: row.final_exam_round_id, competition: row.competition, round: row.round_type === 'FINAL_X' ? 'FINAL X' : 'FINAL ROUND', year: row.year }));
}

export async function createFinalVerificationGrant({ candidateName, finalRoundId, phoneLast4, sourceApplicationItemId = null, resultPersonId = null }) {
  const name = normalizeName(candidateName);
  if (name.length < 3 || !/^[0-9]{4}$/.test(String(phoneLast4)) || !finalRoundId) throw genericError();
  await ensureFinalXInvitations();
  const params = [name, finalRoundId, phoneLast4];
  let itemClause = '';
  let nameClause = `lower(regexp_replace(trim(concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en)), '[[:space:]]+', ' ', 'g'))=$1`;
  if (sourceApplicationItemId) {
    params.push(sourceApplicationItemId);
    itemClause = ` AND heat_item.id=$${params.length}`;
    nameClause = `(${nameClause} OR lower(regexp_replace(trim(coalesce(res.snapshot_candidate_name, '')), '[[:space:]]+', ' ', 'g'))=$1)`;
  }
  const matches = await getPool().query(`${eligibleInvitations} AND heat_application.source='school'
    AND final_round.id=$2
    AND ${nameClause}
    AND right(regexp_replace(ap.contact_phone, '[^0-9]', '', 'g'),4)=$3${itemClause}
    ORDER BY heat_application.submitted_at DESC`, params);
  if (!sourceApplicationItemId) {
    await ensureResultRightsForOpenTargets(getPool());
    const school = await getPool().query(`SELECT * FROM available_school_results
      WHERE lower(candidate_name)=$1 AND target_round_id=$2
      AND right(regexp_replace(contact_phone,'[^0-9]','','g'),4)=$3
      AND ($4::uuid IS NULL OR person_id=$4)`,[name,finalRoundId,phoneLast4,resultPersonId]);
    if (school.rowCount + (resultPersonId ? 0 : matches.rowCount)>1) throw ambiguousError();
    if (school.rowCount===1) {
      const row=school.rows[0];
      const token=randomBytes(32).toString('base64url');
      await getPool().query(`INSERT INTO final_verification_grants(token_hash,result_right_id,heat_application_id,heat_application_item_id,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '10 minutes')`,[hash(token),row.right_id,row.application_id,row.item_id]);
      return token;
    }
    if (resultPersonId) throw genericError();
  }
  if (matches.rowCount > 1) throw ambiguousError();
  if (matches.rowCount !== 1) throw genericError();
  const row = matches.rows[0];
  const token = randomBytes(32).toString('base64url');
  await getPool().query(`INSERT INTO final_verification_grants(token_hash,final_invitation_id,heat_application_id,heat_application_item_id,expires_at)
    VALUES($1,$2,$3,$4,now()+interval '10 minutes')`, [hash(token), row.invitation_id, row.heat_application_id, row.heat_application_item_id]);
  return token;
}

export async function findLiveFinalGrant(token) {
  if (!token) return null;
  const result = await getPool().query(`SELECT id,verified_user_id FROM final_verification_grants
    WHERE token_hash=$1 AND expires_at>now() AND claimed_at IS NULL`, [hash(token)]);
  return result.rows[0] || null;
}

export async function bindFinalGrantToUser(grantId, userId) {
  const result = await getPool().query(`UPDATE final_verification_grants SET verified_user_id=$2
    WHERE id=$1 AND expires_at>now() AND claimed_at IS NULL
      AND (verified_user_id IS NULL OR verified_user_id=$2) RETURNING id`, [grantId, userId]);
  if (!result.rowCount) throw genericError();
}

export async function bindFinalGrantTokenToUser(token, userId) {
  const grant = await findLiveFinalGrant(token);
  if (!grant) throw genericError();
  await bindFinalGrantToUser(grant.id, userId);
  return grant.id;
}

function toChoice(row) {
  return {
    sourceHeatApplicationId: row.heat_application_id,
    sourceApplicationItemId: row.heat_application_item_id,
    sourceRoundType: row.source_round_type,
    schoolGrant: row.heat_source === 'school',
    applicant: {
      firstNameEn: row.first_name_en, middleNameEn: row.middle_name_en, lastNameEn: row.last_name_en,
      firstNameTh: row.first_name_th || '', lastNameTh: row.last_name_th || '',
      gender: row.gender || '', certificateSchoolName: row.certificate_school_name || '',
      dateOfBirth: row.date_of_birth,
      schoolName: row.school_name, contactEmail: row.contact_email, contactPhone: row.contact_phone,
      address: row.address || {},
    },
    item: {
      roundId: row.final_exam_round_id, roundType: row.round_type, sourceExamNumber: row.source_exam_number || '',
      sourceGradeId: row.grade_id, sourceGradeLabel: row.source_grade_label || '',
      gradeId: row.grade_id, format: row.format,
      centerId: row.center_id, examEmail: row.online_exam_email || '',
      competition: row.competition, competitionId: row.competition_id, shortName: row.short_name, year: row.year,
    },
  };
}

export async function listFinalEligibilityForUser(userId, token) {
  await ensureFinalXInvitations();
  const [resultRightsChoices, owned] = await Promise.all([
    listAvailableResultRightChoicesForUser(getPool(), userId, finalGrantHash(token)),
    getPool().query(`${eligibleInvitations}
    AND ((heat_round.round_type='HEAT' AND heat_application.source='self')
      OR (heat_round.round_type='FINAL' AND heat_application.source IN ('final','self')))
    AND heat_application.owner_user_id=$1
    ORDER BY final_round.year,final_round.title,heat_application.submitted_at DESC,heat_application.id`, [userId]),
  ]);
  let school = [];
  if (token) {
    const verified = await getPool().query(`${eligibleInvitations} AND heat_application.source='school'
      AND fi.id=(SELECT fg.final_invitation_id FROM final_verification_grants fg
        WHERE fg.token_hash=$2 AND fg.verified_user_id=$1
          AND fg.expires_at>now() AND fg.claimed_at IS NULL)
      ORDER BY final_round.year,final_round.title,heat_application.submitted_at DESC`, [userId, hash(token)]);
    school = verified.rows;
  }
  return [...resultRightsChoices, ...owned.rows.map(toChoice), ...school.map(toChoice)];
}

export async function ensureFinalXInvitations(db = getPool()) {
  await db.query(`INSERT INTO final_invitations(heat_application_item_id,final_exam_round_id)
    SELECT ai.id,target.id FROM results res
    JOIN application_items ai ON ai.id=res.application_item_id
    JOIN applications a ON a.id=ai.application_id AND a.deleted_at IS NULL
    JOIN exam_rounds source ON source.id=ai.exam_round_id
    JOIN exam_rounds target ON target.competition_id=source.competition_id AND ${CANONICAL_YEAR_SQL('target.year')}=${CANONICAL_YEAR_SQL('source.year')}
      AND target.active=true
      AND (
        (source.round_type='HEAT' AND target.round_type='FINAL'
          AND NOT EXISTS (
            SELECT 1 FROM final_invitations existing
            JOIN exam_rounds er ON er.id = existing.final_exam_round_id
            WHERE existing.heat_application_item_id = ai.id AND er.round_type = 'FINAL'
          )
          AND (
            (source.competition_id='bbb' AND upper(trim(res.award)) ~ '^(1ST|2ND|3RD)( (AWARD|PLACE|PRIZE|PRIZE AWARD))?$')
            OR (source.competition_id<>'bbb' AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$')
          ))
        OR (source.competition_id='bbb' AND source.round_type='FINAL' AND target.round_type='FINAL_X'
            AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$')
      )
    WHERE res.published_at IS NOT NULL AND res.eligible_for_final=true
      AND (
        NOT EXISTS (SELECT 1 FROM result_import_batches rb_any WHERE rb_any.exam_round_id=ai.exam_round_id AND rb_any.status='published')
        OR EXISTS (SELECT 1 FROM result_import_batches rb_active WHERE rb_active.id=res.published_batch_id AND rb_active.status='published')
        OR (res.published_batch_id IS NULL AND EXISTS (
          SELECT 1 FROM result_import_rows ir_active
          JOIN result_import_batches rb_active ON rb_active.id=ir_active.batch_id AND rb_active.status='published'
          WHERE ir_active.application_item_id=res.application_item_id
        ))
      )
    ON CONFLICT(heat_application_item_id,final_exam_round_id) DO NOTHING`);
}

// A mail link selects an item or resultRightId. It never grants access to its applicant or to an earlier round.
export async function resolveProgressionLink(item, target, userId) {
  await ensureFinalXInvitations();
  // 1) Check versioned result_rights first (authorized strictly via active result_owners!)
  const rightRes = await getPool().query(
    `SELECT rr.id, rr.state, rr.target_round_id, rr.claimed_application_id,
            tr.final_manually_closed, tr.schedule_confirmed, tr.manual_open_override, tr.open_date, tr.close_date,
            (now() AT TIME ZONE 'Asia/Bangkok')::date AS today
     FROM result_rights rr
     JOIN result_heads h ON h.exam_round_id = rr.source_round_id AND h.current_version_id = rr.source_version_id
     JOIN result_owners ro ON ro.exam_round_id = rr.source_round_id AND ro.person_id = rr.person_id AND ro.active = true AND ro.user_id = $3
     JOIN exam_rounds tr ON tr.id = rr.target_round_id AND tr.active = true
     WHERE rr.id = $1 AND ($2::text IS NULL OR rr.target_round_id = $2)`,
    [item, target || null, userId],
  );
  if (rightRes.rowCount === 1) {
    const r = rightRes.rows[0];
    if (r.state === 'claimed' && r.claimed_application_id) {
      return { state: 'claimed', id: r.claimed_application_id };
    }
    const today = r.today instanceof Date ? r.today.toISOString().slice(0, 10) : String(r.today || '').slice(0, 10);
    const openDate = r.open_date instanceof Date ? r.open_date.toISOString().slice(0, 10) : String(r.open_date || '').slice(0, 10);
    const closeDate = r.close_date instanceof Date ? r.close_date.toISOString().slice(0, 10) : String(r.close_date || '').slice(0, 10);
    const isOpen = !r.final_manually_closed && (
      (r.manual_open_override && (!closeDate || today <= closeDate))
      || (r.schedule_confirmed && openDate && closeDate && today >= openDate && today <= closeDate)
    );
    if (r.state === 'available' && isOpen) {
      return { state: 'ready', round: r.target_round_id, rightId: r.id };
    }
    return { state: 'unavailable' };
  }

  const params = [item, target || null];
  const { rows } = await getPool().query(`${eligibleInvitations}
    AND heat_item.id=$1 AND ($2::text IS NULL OR fi.final_exam_round_id=$2)
    AND (heat_application.source='school' OR heat_application.owner_user_id=$3)`, [...params, userId]);
  if (rows.length === 1) {
    const [row] = rows;
    return { state: row.heat_source === 'school' ? 'verify' : 'ready', round: row.final_exam_round_id };
  }
  const { rows: [existing] } = await getPool().query(`SELECT a.id FROM final_invitations fi
    JOIN applications a ON a.id=fi.claimed_application_id
    WHERE fi.heat_application_item_id=$1 AND ($2::text IS NULL OR fi.final_exam_round_id=$2)
      AND a.owner_user_id=$3 AND a.deleted_at IS NULL`, [...params, userId]);
  return existing ? { state:'claimed', id:existing.id } : { state:'unavailable' };
}
