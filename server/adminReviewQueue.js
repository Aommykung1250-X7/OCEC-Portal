import { getPool } from './db.js';

const pageSize = 10;

export const adminReviewQueueQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    source: { type: 'string', enum: ['all', 'self', 'school'] },
    status: { type: 'string', enum: ['all', 'pending', 'issue', 'confirmed', 'rejected'] },
    examRound: { type: 'string', maxLength: 220 },
    search: { type: 'string', maxLength: 255 },
    page: { type: 'integer', minimum: 1, maximum: 1000000 },
  },
};

const roundKey = "upper(c.short_name) || '|' || replace(r.round_type, '_', ' ') || '|' || r.year";

export async function listAdminReviewQueue({ source = 'all', status = 'pending', examRound = 'all', search = '', page = 1 } = {}) {
  const { rows: [queue] } = await getPool().query(`
    WITH submitted AS MATERIALIZED (
      SELECT a.id, a.source, a.status, a.submitted_at, a.total_satang, a.review_note, a.applicant_id, a.school_batch_id,
        EXISTS (SELECT 1 FROM payments p WHERE p.status='pending' AND p.application_id=a.id)
          OR (a.school_batch_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM payments p WHERE p.status='pending' AND p.school_batch_id=a.school_batch_id
          )) AS has_pending_payment
      FROM applications a
      WHERE a.deleted_at IS NULL AND a.status <> 'draft'
        AND EXISTS (SELECT 1 FROM application_items ai WHERE ai.application_id=a.id)
    ), review_states AS (
      -- A shared payment can remain pending after one student is rejected.
      SELECT *, CASE
        WHEN status = 'rejected' THEN 'rejected'
        WHEN status = 'slip_issue' THEN 'issue'
        WHEN status = 'approved' AND NOT has_pending_payment THEN 'confirmed'
        ELSE 'pending'
      END AS review_status
      FROM submitted
    ), scoped AS MATERIALIZED (
      SELECT * FROM review_states
      WHERE ($1 = 'all' OR ($1 = 'school') = (source = 'school'))
        AND ($2 = 'all' OR review_status = $2)
    ), matched AS MATERIALIZED (
      SELECT s.*, concat_ws(' ', ap.first_name_en, nullif(ap.middle_name_en, ''), ap.last_name_en) AS candidate
      FROM scoped s JOIN applicants ap ON ap.id=s.applicant_id
      WHERE ($3 = 'all' OR EXISTS (
        SELECT 1 FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
        JOIN competitions c ON c.id=r.competition_id
        WHERE ai.application_id=s.id AND ${roundKey} = $3
      )) AND ($4 = '' OR strpos(lower(concat_ws(' ', ap.first_name_en, nullif(ap.middle_name_en, ''), ap.last_name_en)), $4) > 0
        OR strpos(lower(concat_ws(' ', ap.first_name_th, ap.last_name_th)), $4) > 0
        OR EXISTS (SELECT 1 FROM school_batches sb WHERE sb.id=s.school_batch_id
          AND strpos(lower(coalesce(sb.group_name,sb.school_name)), $4) > 0)
        OR strpos(lower(ap.school_name), $4) > 0 OR strpos(lower(ap.contact_email), $4) > 0
        OR strpos(s.id::text, $4) > 0 OR EXISTS (
          SELECT 1 FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
          JOIN competitions c ON c.id=r.competition_id JOIN grade_catalog g ON g.id=ai.grade_id
          WHERE ai.application_id=s.id AND (
            strpos(lower('OC-' || r.year || '-' || s.id::text), $4) > 0
            OR strpos(lower(ai.exam_number), $4) > 0 OR strpos(lower(c.short_name), $4) > 0
            OR strpos(lower(c.name), $4) > 0 OR strpos(lower(c.subject), $4) > 0
            OR strpos(lower(c.short_name || ' · ' || g.label), $4) > 0 OR strpos(r.year, $4) > 0
          )
        ))
    ), totals AS (
      SELECT count(*)::int AS total, greatest(1, least($5::int, ceil(count(*) / $6::numeric)))::int AS page
      FROM matched
    ), current_page AS (
      SELECT * FROM matched ORDER BY submitted_at DESC, id DESC
      LIMIT $6 OFFSET (SELECT (page - 1) * $6 FROM totals)
    ), summaries AS (
      SELECT p.id, p.submitted_at, p.candidate,
        CASE WHEN p.source='school' THEN 'school' ELSE 'self' END AS source,
        CASE WHEN p.status='approved' THEN 'confirmed' WHEN p.status='slip_issue' THEN 'pending' ELSE p.status END AS status,
        CASE WHEN p.status='slip_issue' THEN coalesce(nullif(p.review_note, ''), 'รอตรวจสอบสลิป') ELSE '' END AS "slipIssue",
        (p.review_status = 'pending' AND p.has_pending_payment) AS "hasPendingPayment", p.total_satang / 100.0 AS "totalPayment",
        (SELECT jsonb_agg(jsonb_build_object('short', c.short_name, 'name', c.name, 'roundType', r.round_type,
          'format', CASE WHEN ai.format='online' THEN 'Online Exam' ELSE 'Paper-Based' END)
          ORDER BY r.year DESC, c.short_name, r.id)
          FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
          WHERE ai.application_id=p.id) AS competitions
      FROM current_page p
    )
    SELECT totals.*,
      (SELECT count(*)::int FROM scoped) AS "scopedTotal",
      (SELECT count(*)::int FROM scoped WHERE review_status = 'pending') AS "pendingInScope",
      (SELECT count(*)::int FROM review_states WHERE review_status = 'pending') AS "pendingTotal",
      (SELECT coalesce(jsonb_agg(to_jsonb(s) - 'submitted_at' ORDER BY s.submitted_at DESC, s.id DESC), '[]'::jsonb)
        FROM summaries s) AS applications,
      (SELECT coalesce(jsonb_agg(to_jsonb(options)), '[]'::jsonb) FROM (
        SELECT DISTINCT ${roundKey} AS key, c.short_name AS short, r.round_type AS "roundType", r.year
        FROM exam_rounds r JOIN competitions c ON c.id=r.competition_id
        WHERE EXISTS (SELECT 1 FROM application_items ai JOIN submitted s ON s.id=ai.application_id WHERE ai.exam_round_id=r.id)
      ) options) AS "examRounds"
    FROM totals`, [source, status, examRound, search.trim().toLowerCase(), page, pageSize]);
  return { ...queue, pageSize };
}
