import { getPool } from './db.js';
import { isEligibleForNextRound, nextExamRoundType } from '../shared/examProgression.js';

const escapeHtml = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');

// Render at dispatch so a queued invitation cannot send a superseded result.
export async function progressionMail({ sourceItemId, resultBatchId, targetRoundId, resultRightId, resultVersionId, ownerUserId }) {
  if (resultRightId) {
    const { rows: [row] } = await getPool().query(
      `SELECT u.email AS recipient_email, e.name AS candidate_name, e.award,
              sr.competition_id, sr.round_type, sr.title AS competition_title,
              rr.target_round_id, rr.state
       FROM result_rights rr
       JOIN result_heads h ON h.exam_round_id = rr.source_round_id AND h.current_version_id = rr.source_version_id
       JOIN result_entries e ON e.version_id = h.current_version_id AND e.person_id = rr.person_id
       JOIN result_owners ro ON ro.exam_round_id = rr.source_round_id AND ro.person_id = rr.person_id AND ro.active = true
       JOIN users u ON u.id = ro.user_id AND u.is_active = true
       JOIN exam_rounds sr ON sr.id = rr.source_round_id
       WHERE rr.id = $1
         AND ($2::uuid IS NULL OR rr.source_version_id = $2::uuid)
         AND ($3::uuid IS NULL OR ro.user_id = $3::uuid)
         AND rr.state = 'available'
         AND e.status = 'awarded'
         AND e.eligible_for_next = true`,
      [resultRightId, resultVersionId || null, ownerUserId || null],
    );
    if (!row || !isEligibleForNextRound(row.award, row.competition_id, row.round_type)) return null;
    const to = row.recipient_email?.trim();
    if (!/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(to || '')) {
      throw Object.assign(new Error('ตรวจสอบอีเมลผู้สมัครก่อนส่งคำเชิญ'), { manualReviewRequired: true, invalidRecipient: true });
    }
    const target = nextExamRoundType(row.competition_id, row.round_type).replace('_', ' ');
    const url = new URL('/apply/final', process.env.APP_ORIGIN || 'http://localhost:3001');
    url.searchParams.set('next', resultRightId);
    if (row.target_round_id) url.searchParams.set('target', row.target_round_id);
    const title = row.competition_title || row.competition_id.toUpperCase();
    const greeting = `ขอแสดงความยินดีกับ ${row.candidate_name} ที่ได้รับรางวัล ${row.award} จาก ${title}`;
    const label = 'สมัครรอบ ' + target;
    const note = 'กรุณาเข้าสู่ระบบด้วยบัญชี Google ที่ยืนยันไว้และตรวจสอบสิทธิ์ก่อนสมัคร';
    return {
      to,
      subject: `OCEC • คุณมีสิทธิ์สมัครรอบ ${target} (${row.competition_id.toUpperCase()})`,
      text: [greeting, note, label, url.href].join('\n\n'),
      html: `<div lang="th" style="font:16px/1.65 sans-serif;color:#132752"><strong>OCEC Portal</strong>
        <p>${escapeHtml(greeting)}</p><p>${note}</p>
        <a href="${escapeHtml(url.href)}" style="display:inline-block;padding:12px 24px;background:#114ccc;color:white;border-radius:24px;text-decoration:none">${label}</a></div>`,
    };
  }

  const { rows: [row] } = await getPool().query(`SELECT ap.contact_email, res.snapshot_candidate_name,
      res.snapshot_competition_title, res.award, r.competition_id, r.round_type
    FROM results res JOIN result_import_batches b ON b.id=res.published_batch_id
    JOIN application_items ai ON ai.id=res.application_item_id
    JOIN applications a ON a.id=ai.application_id
    JOIN applicants ap ON ap.id=a.applicant_id
    JOIN exam_rounds r ON r.id=ai.exam_round_id
    WHERE ai.id=$1 AND b.id=$2 AND b.status='published' AND b.exam_round_id=r.id
      AND a.deleted_at IS NULL AND res.eligible_for_final AND res.published_at IS NOT NULL`,
  [sourceItemId, resultBatchId]);
  if (!row || !isEligibleForNextRound(row.award,row.competition_id,row.round_type)) return null;
  const to = row.contact_email?.trim();
  if (!/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(to || '')) {
    throw Object.assign(new Error('ตรวจสอบอีเมลผู้สมัครก่อนส่งคำเชิญ'), { manualReviewRequired: true, invalidRecipient: true });
  }
  const target = nextExamRoundType(row.competition_id,row.round_type).replace('_',' ');
  const url = new URL('/apply/final', process.env.APP_ORIGIN || 'http://localhost:3001');
  url.searchParams.set('next',sourceItemId);
  if (targetRoundId) url.searchParams.set('target',targetRoundId);
  const title = row.snapshot_competition_title || row.competition_id.toUpperCase();
  const greeting = `ขอแสดงความยินดีกับ ${row.snapshot_candidate_name} ที่ได้รับรางวัล ${row.award} จาก ${title}`;
  const label = 'สมัครรอบ ' + target;
  const note = 'กรุณาเข้าสู่ระบบด้วยบัญชี Google และตรวจสอบสิทธิ์ก่อนสมัคร';
  return {
    to, subject: `OCEC • คุณมีสิทธิ์สมัครรอบ ${target} (${row.competition_id.toUpperCase()})`,
    text: [greeting, note, label, url.href].join('\n\n'),
    html: `<div lang="th" style="font:16px/1.65 sans-serif;color:#132752"><strong>OCEC Portal</strong>
      <p>${escapeHtml(greeting)}</p><p>${note}</p>
      <a href="${escapeHtml(url.href)}" style="display:inline-block;padding:12px 24px;background:#114ccc;color:white;border-radius:24px;text-decoration:none">${label}</a></div>`,
  };
}
