import { computeRoundLifecycle, getSourceRoundTypeFor } from '../shared/roundLifecycle.js';
import { isPublishedAwardEligible } from '../shared/examProgression.js';
import { splitEnglishName } from './claimResultRight.js';
import { finalPackageCatalogFields } from './finalPackages.js';
import { normalizeAcademicYear } from './publicVisibility.js';
import { currentResultByNumber, matchesFinalIdentity } from './finalIdentity.js';
import { ensureResultRightsForOpenTargets } from './resultRights.js';

async function findEntry(client, targetRoundId, examNo, allowClosed) {
  const unavailable = null;
  const number = examNo?.trim();
  if (!number) return unavailable;
  const {rows:[target]} = await client.query(`SELECT r.*, open_date::text AS "openDate",
    close_date::text AS "closeDate", exam_date::text AS "examDate",
    (SELECT final_years FROM public_visibility_settings WHERE singleton) AS visible_years
    FROM exam_rounds r WHERE id=$1 AND active`, [targetRoundId]);
  const source = getSourceRoundTypeFor(target);
  if (!target || !source || (source === 'FINAL' && target.competition_id !== 'bbb')) return unavailable;
  if (!allowClosed && target.visible_years && !target.visible_years.includes(normalizeAcademicYear(target.year))) return unavailable;
  // A matching entry below also proves the source has a published head.
  if (!allowClosed && !computeRoundLifecycle({...target, ...finalPackageCatalogFields(target)}).isOpen) return unavailable;
  const entry = await currentResultByNumber(client, target.competition_id, target.year, source, number);
  if (!entry) return unavailable;
  const eligible = entry.status === 'awarded' && isPublishedAwardEligible(entry.award, target.competition_id, source, entry.eligible_for_next);
  if (eligible) await ensureResultRightsForOpenTargets(client, targetRoundId, entry.person_id);
  const {rows:[right]} = await client.query(`SELECT rr.id,rr.state FROM result_rights rr
    JOIN result_heads h ON h.exam_round_id=rr.source_round_id AND h.current_version_id=rr.source_version_id
    WHERE rr.person_id=$1 AND rr.source_round_id=$2 AND rr.target_round_id=$3 AND rr.source_version_id=$4`,
    [entry.person_id,entry.exam_round_id,targetRoundId,entry.current_version_id]);
  return {entry, target, source, right, eligible};
}

export async function previewFinalInvite(client, targetRoundId, examNo) {
  const found = await findEntry(client,targetRoundId,examNo,true);
  if (!found) throw Object.assign(new Error('ไม่พบเลขสอบที่ตรงกันเพียงคนเดียวในผลที่ประกาศ'),{statusCode:404});
  const {entry,target,source,right,eligible} = found;
  return {
    name: entry.name, grade: entry.grade, award: entry.award, competition: target.title,
    year: target.year, sourceRound: source, targetRound: target.round_type,
    eligible: eligible && right?.state === 'available', sourceResultRightId: right?.id,
    sourceResultVersionId: entry.current_version_id,
  };
}

export async function lookupFinalRegistration(client, {targetRoundId, examNo, candidateName, userId, link = null}) {
  const unavailable = {status:'contact_admin'};
  if (!userId || (link && (link.exam_round_id !== targetRoundId || !link.source_result_right_id))) return unavailable;
  const found = await findEntry(client,targetRoundId,examNo,Boolean(link));
  if (!found) return unavailable;
  const {entry,right,eligible} = found;
  if (!matchesFinalIdentity(entry, userId, candidateName) || (link && link.source_result_right_id !== right?.id)) return unavailable;
  if (entry.status === 'pending') return unavailable;
  const details = {targetRoundId, sourceExamNumber:entry.number, ...splitEnglishName(entry.name), award:entry.award};
  if (!eligible) return {status:'ineligible', ...details, ...(entry.status !== 'awarded' && {resultStatus:entry.status})};
  if (right?.state === 'claimed') return {status:'already_claimed'};
  if (right?.state !== 'available') return {status:'ineligible'};
  return {status:'verified', ...details, sourceResultRightId:right.id, sourceResultVersionId:entry.current_version_id};
}
