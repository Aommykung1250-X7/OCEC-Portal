import { getPool } from './db.js';
import { isEligibleForNextRound, nextExamRoundType } from '../shared/examProgression.js';

const escapeHtml = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');

// Render at dispatch so a queued invitation cannot send a superseded result.
export async function progressionMail({ sourceItemId, resultBatchId, targetRoundId }) {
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
