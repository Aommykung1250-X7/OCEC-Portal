import { normalizeIdentityText } from '../shared/registrationIdentity.js';
import { purgeDuplicateApplication } from './purgeDuplicateApplication.js';
import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { isEligibleForNextRound, nextExamRoundType } from '../shared/examProgression.js';
import { normalizeGradeKey } from '../shared/competitionGrades.js';
import { computeRoundLifecycle } from '../shared/roundLifecycle.js';
import { getPool, transaction } from './db.js';
import { enqueueCertificatePhotoRenameJobs, enqueueIntegrationJob } from './integrationQueue.js';
import { expandAcademicYearValues, getEffectivePublicResultYearValues } from './publicVisibility.js';
import { listVersionedPublishedResults, listVersionedResultFilters } from './resultReadModel.js';
import { hasResultHead } from './resultVersions.js';

const clean = (value, length = 255) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, length);
const normalized = (value) => clean(value).toLocaleLowerCase('en');
const dateOnly = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10);

function fail(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function isFinalEligible(award, competitionId, roundType = 'HEAT') {
  return isEligibleForNextRound(award, competitionId, roundType);
}

function mapImportRow(row) {
  return {
    id: row.id,
    rowNumber: row.row_number,
    candidateNo: row.candidate_no,
    examNumber: row.candidate_no,
    grade: row.grade,
    school: row.school_name,
    schoolName: row.school_name,
    candidate: row.candidate_name,
    candidateName: row.candidate_name,
    award: row.award || '',
    applicationItemId: row.application_item_id || '',
    applicationId: row.application_id || '',
    applicationCandidateName: row.application_candidate_name || '',
    applicationSchoolName: row.application_school_name || '',
    applicationGrade: row.application_grade || '',
    matchStatus: row.match_status,
    matchNote: row.match_note || '',
    result: isFinalEligible(row.award, row.competition_id, row.round_type) ? 'pass' : 'not-passed',
  };
}

async function readResultBatch(client, batchId) {
  const batch = await client.query(`SELECT b.*,r.competition_id,r.year,r.round_type,r.title,
      c.name AS competition_title,c.short_name
    FROM result_import_batches b JOIN exam_rounds r ON r.id=b.exam_round_id
    JOIN competitions c ON c.id=r.competition_id WHERE b.id=$1`, [batchId]);
  if (!batch.rowCount) return null;
  const rows = await client.query(`SELECT ir.*,a.id AS application_id,
      concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS application_candidate_name,
      ap.school_name AS application_school_name,g.label AS application_grade,r.competition_id,r.round_type
    FROM result_import_rows ir LEFT JOIN application_items ai ON ai.id=ir.application_item_id
    LEFT JOIN applications a ON a.id=ai.application_id LEFT JOIN applicants ap ON ap.id=a.applicant_id
    LEFT JOIN grade_catalog g ON g.id=ai.grade_id LEFT JOIN exam_rounds r ON r.id=ai.exam_round_id
    WHERE ir.batch_id=$1 ORDER BY ir.row_number`, [batchId]);
  return {
    id: batch.rows[0].id,
    examRoundId: batch.rows[0].exam_round_id,
    fileName: batch.rows[0].file_name,
    status: batch.rows[0].status,
    published: batch.rows[0].status === 'published',
    publishedAt: batch.rows[0].published_at,
    competitionId: batch.rows[0].competition_id,
    year: batch.rows[0].year,
    roundType: batch.rows[0].round_type,
    rows: rows.rows.map(mapImportRow),
  };
}

export async function listAdminResultWorkflows({ summary = false } = {}) {
  if (summary) {
    const { rows } = await getPool().query(`SELECT DISTINCT ON (b.exam_round_id) b.exam_round_id,
        (SELECT count(*)::int FROM result_import_rows ir WHERE ir.batch_id=b.id AND ir.match_status <> 'matched') AS "issueCount"
      FROM result_import_batches b WHERE b.status IN ('published','draft')
      ORDER BY b.exam_round_id, CASE b.status WHEN 'published' THEN 0 ELSE 1 END, b.created_at DESC`);
    return Object.fromEntries(rows.map(({ exam_round_id, issueCount }) => [exam_round_id, { issueCount }]));
  }
  const batches = await getPool().query(`SELECT DISTINCT ON (exam_round_id) id,exam_round_id
    FROM result_import_batches
    WHERE status IN ('published','draft')
    ORDER BY exam_round_id, CASE status WHEN 'published' THEN 0 ELSE 1 END, created_at DESC`);
  const workflows = {};
  for (const batch of batches.rows) workflows[batch.exam_round_id] = await readResultBatch(getPool(), batch.id);
  return workflows;
}

async function lockExamRoundResults(client, examRoundId) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`result:${examRoundId}`]);
  const round = await client.query(`SELECT r.id,r.competition_id,r.round_type,r.year,r.title,
      c.short_name,c.name AS competition_name
    FROM exam_rounds r JOIN competitions c ON c.id=r.competition_id
    WHERE r.id=$1 AND r.active=true FOR UPDATE OF r`, [examRoundId]);
  if (!round.rowCount) throw fail('ไม่พบรายการสอบรอบนี้', 404);
  return round.rows[0];
}

async function hasPublishedResultsForRound(client, examRoundId) {
  if (await hasResultHead(client, examRoundId)) return true;
  const publishedBatch = await client.query("SELECT 1 FROM result_import_batches WHERE exam_round_id=$1 AND status='published' LIMIT 1", [examRoundId]);
  if (publishedBatch.rowCount) return true;
  const publishedRows = await client.query(`SELECT 1 FROM results res
    JOIN application_items ai ON ai.id=res.application_item_id
    WHERE ai.exam_round_id=$1 AND res.published_at IS NOT NULL LIMIT 1`, [examRoundId]);
  return Boolean(publishedRows.rowCount);
}

export async function importResultRows(examRoundId, fileName, inputRows, adminId) {
  if (!Array.isArray(inputRows) || !inputRows.length || inputRows.length > 20000) throw fail('จำนวนแถวผลสอบต้องอยู่ระหว่าง 1 ถึง 20,000 แถว');
  const rows = inputRows.map((row) => ({
    candidateNo: clean(row.candidateNo ?? row.examNumber, 80),
    grade: clean(row.grade, 120),
    school: clean(row.schoolName ?? row.school, 255),
    candidate: clean(row.candidateName ?? row.candidate, 255),
    award: clean(row.award, 80).toUpperCase(),
  }));
  if (rows.some((row) => !row.candidateNo || !row.grade || !row.school || !row.candidate || !row.award)) throw fail('ทุกแถวต้องมีข้อมูล CANDIDATE NO, GRADE, SCHOOL NAME, CANDIDATE NAME และ AWARD');
  return transaction(async (client) => {
    await lockExamRoundResults(client, examRoundId);
    if (await hasPublishedResultsForRound(client, examRoundId)) throw fail('รอบสอบนี้ประกาศผลแล้วและปิดการแก้ไขข้อมูล', 409);
    await client.query("DELETE FROM result_import_batches WHERE exam_round_id=$1 AND status='draft'", [examRoundId]);
    const batch = await client.query(`INSERT INTO result_import_batches(exam_round_id,file_name,imported_by)
      VALUES($1,$2,$3) RETURNING id`, [examRoundId, clean(fileName, 255) || 'results.xlsx', adminId]);
    const duplicateNumbers = new Set(rows.filter((row, index) => rows.findIndex((other) => other.candidateNo === row.candidateNo) !== index).map((row) => row.candidateNo));
    const candidateNumbers = [...new Set(rows.map((row) => row.candidateNo))];
    const found = await client.query(`SELECT ai.id AS application_item_id,ai.exam_number,g.label AS grade,
        ap.school_name,concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS candidate_name
      FROM application_items ai JOIN applications a ON a.id=ai.application_id
      JOIN applicants ap ON ap.id=a.applicant_id JOIN grade_catalog g ON g.id=ai.grade_id
      WHERE ai.exam_round_id=$1 AND ai.exam_number=ANY($2::text[]) AND a.status<>'draft' AND a.deleted_at IS NULL`, [examRoundId, candidateNumbers]);
    const byNumber = new Map();
    for (const item of found.rows) byNumber.set(item.exam_number, [...(byNumber.get(item.exam_number) || []), item]);
    const seenItems = new Set();
    for (const [index, row] of rows.entries()) {
      const matches = byNumber.get(row.candidateNo) || [];
      let item = matches.length === 1 ? matches[0] : null;
      let status = matches.length === 1 ? 'matched' : 'unmatched';
      let note = matches.length ? '' : 'ไม่พบเลขประจำตัวสอบในรอบนี้';
      if (duplicateNumbers.has(row.candidateNo) || matches.length > 1) {
        status = 'duplicate'; note = matches.length > 1 ? 'เลขประจำตัวสอบตรงกับหลายใบสมัคร' : 'เลขประจำตัวสอบซ้ำในไฟล์';
      } else if (item && seenItems.has(item.application_item_id)) {
        status = 'duplicate'; note = 'ใบสมัครเดียวกันปรากฏมากกว่าหนึ่งแถวในไฟล์';
      } else if (item) {
        const mismatches = [];
        if (normalizeGradeKey(row.grade) !== normalizeGradeKey(item.grade)) mismatches.push('ระดับชั้น');
        if (normalized(row.school) !== normalized(item.school_name)) mismatches.push('โรงเรียน');
        if (normalized(row.candidate) !== normalized(item.candidate_name)) mismatches.push('ชื่อผู้สมัคร');
        if (mismatches.length) { status = 'data_mismatch'; note = `ข้อมูลไม่ตรงกับใบสมัคร: ${mismatches.join(', ')}`; }
        seenItems.add(item.application_item_id);
      }
      await client.query(`INSERT INTO result_import_rows(batch_id,row_number,candidate_no,grade,school_name,candidate_name,award,application_item_id,match_status,match_note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [batch.rows[0].id, index + 2, row.candidateNo, row.grade, row.school, row.candidate, row.award, item?.application_item_id || null, status, note]);
    }
    return readResultBatch(client, batch.rows[0].id);
  });
}

export async function resolveResultImportRow(rowId, action, applicationItemId, adminId) {
  return transaction(async (client) => {
    const roundLookup = await client.query(`SELECT b.exam_round_id
      FROM result_import_rows ir JOIN result_import_batches b ON b.id=ir.batch_id
      WHERE ir.id=$1`, [rowId]);
    if (!roundLookup.rowCount) throw fail('ไม่พบแถวผลสอบ', 404);
    await lockExamRoundResults(client, roundLookup.rows[0].exam_round_id);
    const found = await client.query(`SELECT ir.*,b.exam_round_id,b.status AS batch_status,r.competition_id
      FROM result_import_rows ir JOIN result_import_batches b ON b.id=ir.batch_id
      JOIN exam_rounds r ON r.id=b.exam_round_id WHERE ir.id=$1 FOR UPDATE OF ir,b`, [rowId]);
    if (!found.rowCount) throw fail('ไม่พบแถวผลสอบ', 404);
    const row = found.rows[0];
    if (row.batch_status !== 'draft' || await hasPublishedResultsForRound(client, row.exam_round_id)) throw fail('ประกาศผลแล้ว จึงไม่สามารถแก้ไขข้อมูลได้', 409);
    let itemId = row.application_item_id;
    if (action === 'manual_match') {
      const item = await client.query(`SELECT ai.id,ai.exam_round_id FROM application_items ai JOIN applications a ON a.id=ai.application_id
        WHERE ai.id=$1 AND ai.exam_round_id=$2 AND a.status<>'draft'`, [applicationItemId, row.exam_round_id]);
      if (!item.rowCount) throw fail('ใบสมัครที่เลือกไม่อยู่ในรอบสอบนี้');
      itemId = item.rows[0].id;
    } else if (action !== 'confirm' && action !== 'use_application') throw fail('คำสั่งแก้ไขรายการไม่ถูกต้อง');
    if (!itemId) throw fail('โปรดเลือกใบสมัครที่ต้องการจับคู่ก่อน');
    const linked = await client.query(`SELECT ai.id,ai.grade_id,g.label AS grade,ap.school_name,
        concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS candidate_name
      FROM application_items ai JOIN applications a ON a.id=ai.application_id JOIN applicants ap ON ap.id=a.applicant_id
      JOIN grade_catalog g ON g.id=ai.grade_id WHERE ai.id=$1`, [itemId]);
    if (!linked.rowCount) throw fail('ไม่พบใบสมัครที่เชื่อมโยง');
    const actual = linked.rows[0];
    if (action === 'use_application') {
      await client.query(`UPDATE result_import_rows SET application_item_id=$1,grade=$2,school_name=$3,candidate_name=$4,match_status='matched',match_note=NULL WHERE id=$5`, [itemId, actual.grade, actual.school_name, actual.candidate_name, rowId]);
    } else {
      await client.query(`UPDATE result_import_rows SET application_item_id=$1,match_status='matched',match_note=NULL WHERE id=$2`, [itemId, rowId]);
    }
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
      VALUES($1,'result_import_row',$2,'resolve_conflict',$3,$4)`, [adminId,rowId,{ matchStatus: row.match_status, matchNote: row.match_note },{ action, applicationItemId: itemId }]);
    return readResultBatch(client, row.batch_id);
  });
}

export async function publishResultBatch(examRoundId, adminId) {
  return transaction(async (client) => {
    const round = await lockExamRoundResults(client, examRoundId);
    if (await hasPublishedResultsForRound(client, examRoundId)) throw fail('ประกาศผลรอบนี้แล้ว', 409);
    const batchResult = await client.query(`SELECT b.* FROM result_import_batches b
      WHERE b.exam_round_id=$1 AND b.status='draft'
      ORDER BY b.created_at DESC LIMIT 1 FOR UPDATE OF b`, [examRoundId]);
    if (!batchResult.rowCount) throw fail('ยังไม่มีผลสอบฉบับร่าง', 409);
    const batch = batchResult.rows[0];
    const rows = await client.query(`SELECT ir.*,
        g.sort_order AS grade_sort_order,
        concat_ws(' ', nullif(ap.first_name_th, ''), nullif(ap.last_name_th, '')) AS candidate_name_th
      FROM result_import_rows ir
      LEFT JOIN application_items ai ON ai.id=ir.application_item_id
      LEFT JOIN applications a ON a.id=ai.application_id
      LEFT JOIN applicants ap ON ap.id=a.applicant_id
      LEFT JOIN grade_catalog g ON g.id=ai.grade_id
      WHERE ir.batch_id=$1 ORDER BY ir.row_number FOR UPDATE OF ir`, [batch.id]);
    const unresolved = rows.rows.filter((row) => row.match_status !== 'matched' || !row.application_item_id);
    if (!rows.rowCount || unresolved.length) throw fail(`แก้รายการจับคู่ไม่สำเร็จให้ครบก่อนประกาศ (${unresolved.length} รายการ)`, 409);
    const itemIds = rows.rows.map((row) => row.application_item_id);
    if (new Set(itemIds).size !== itemIds.length) throw fail('พบใบสมัครซ้ำในผลสอบ โปรดแก้ไขก่อนประกาศผล', 409);
    await client.query("UPDATE result_import_batches SET status='published',published_by=$1,published_at=now() WHERE id=$2", [adminId, batch.id]);
    await client.query("DELETE FROM result_import_batches WHERE exam_round_id=$1 AND status='draft' AND id<>$2", [examRoundId, batch.id]);
    const eligibleRows = [];
    for (const row of rows.rows) {
      const eligible = isFinalEligible(row.award, round.competition_id, round.round_type);
      await client.query(`INSERT INTO results(
          application_item_id,award,eligible_for_final,published_at,published_by,
          published_batch_id,snapshot_exam_round_id,snapshot_competition_id,
          snapshot_competition_short_name,snapshot_competition_name,snapshot_competition_title,
          snapshot_year,snapshot_round_type,snapshot_candidate_no,snapshot_grade,
          snapshot_grade_sort_order,snapshot_school_name,snapshot_candidate_name,
          snapshot_candidate_name_th,snapshot_needs_review
        ) VALUES($1,$2,$3,now(),$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,false)
        ON CONFLICT(application_item_id) DO UPDATE SET
          award=excluded.award,
          eligible_for_final=excluded.eligible_for_final,
          published_at=excluded.published_at,
          published_by=excluded.published_by,
          published_batch_id=excluded.published_batch_id,
          snapshot_exam_round_id=excluded.snapshot_exam_round_id,
          snapshot_competition_id=excluded.snapshot_competition_id,
          snapshot_competition_short_name=excluded.snapshot_competition_short_name,
          snapshot_competition_name=excluded.snapshot_competition_name,
          snapshot_competition_title=excluded.snapshot_competition_title,
          snapshot_year=excluded.snapshot_year,
          snapshot_round_type=excluded.snapshot_round_type,
          snapshot_candidate_no=excluded.snapshot_candidate_no,
          snapshot_grade=excluded.snapshot_grade,
          snapshot_grade_sort_order=excluded.snapshot_grade_sort_order,
          snapshot_school_name=excluded.snapshot_school_name,
          snapshot_candidate_name=excluded.snapshot_candidate_name,
          snapshot_candidate_name_th=excluded.snapshot_candidate_name_th,
          snapshot_needs_review=false`, [
        row.application_item_id,
        row.award,
        eligible,
        adminId,
        batch.id,
        round.id,
        round.competition_id,
        round.short_name,
        round.competition_name,
        round.title,
        round.year,
        round.round_type,
        row.candidate_no,
        row.grade,
        row.grade_sort_order ?? 999,
        row.school_name,
        row.candidate_name,
        row.candidate_name_th || '',
      ]);
      if (eligible) eligibleRows.push(row.application_item_id);
    }
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
      VALUES($1,'exam_round',$2,'publish_results',$3)`, [adminId, examRoundId, { batchId: batch.id, rows: rows.rowCount, eligibleForFinal: eligibleRows.length }]);
    let openedFinalRounds = 0;
    const nextRoundType = nextExamRoundType(round.competition_id, round.round_type);
    if (nextRoundType && eligibleRows.length) {
      const expandedYears = expandAcademicYearValues([round.year]);
      const roundYears = expandedYears.length ? expandedYears : [String(round.year)];
      const finals = await client.query(`UPDATE exam_rounds final SET is_open=(
            final.schedule_confirmed = true
            AND NOT final.final_manually_closed
            AND final.open_date IS NOT NULL
            AND final.close_date IS NOT NULL
            AND (
              (now() AT TIME ZONE 'Asia/Bangkok')::date BETWEEN final.open_date AND final.close_date
              OR (final.manual_open_override = true AND (now() AT TIME ZONE 'Asia/Bangkok')::date <= final.close_date)
            )
          ), updated_at=now()
        WHERE final.active=true AND final.competition_id=$1 AND final.year=ANY($2::text[]) AND final.round_type=$3
        RETURNING final.id, final.is_open`, [round.competition_id, roundYears, nextRoundType]);
      openedFinalRounds = finals.rows.filter((final) => final.is_open).length;
      for (const heatItemId of eligibleRows) {
        // One notification per published source item, even if scheduling the next round comes later.
        await enqueueIntegrationJob(client, 'gmail.send', {
          sourceItemId: heatItemId, resultBatchId: batch.id,
          targetRoundId: finals.rowCount === 1 ? finals.rows[0].id : null,
        }, `progression:${batch.id}:${heatItemId}`);
        for (const final of finals.rows) await client.query(`INSERT INTO final_invitations(heat_application_item_id,final_exam_round_id)
          VALUES($1,$2) ON CONFLICT(heat_application_item_id,final_exam_round_id) DO NOTHING`, [heatItemId, final.id]);
      }
    }
    return { published: true, batchId: batch.id, rows: rows.rowCount, eligibleForFinal: eligibleRows.length, openedFinalRounds };
  });
}

function yearFilterValues(year) {
  const cleaned = clean(year, 16);
  if (!cleaned || cleaned.toLowerCase() === 'all') return null;
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num <= 0) return [cleaned];
  const counterpart = num >= 2400 ? String(num - 543) : String(num + 543);
  return [...new Set([String(num), counterpart])];
}

const activePublishedResultGuard = `res.published_at IS NOT NULL AND (
  NOT EXISTS (
    SELECT 1 FROM result_import_batches rb_any
    WHERE rb_any.exam_round_id=ai.exam_round_id AND rb_any.status='published'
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

function buildNextRoundState(row, { today, invitationsByItem, activeTargetRounds }) {
  const sourceRoundType = row.live_round_type || row.round_type;
  const sourceCompetitionId = row.live_competition_id || row.competition_id;
  const rawSourceYear = String(row.live_year || row.year || '');
  const sourceYear = formatGregorianCompetitionYear(rawSourceYear) || rawSourceYear;
  const targetRoundType = nextExamRoundType(sourceCompetitionId, sourceRoundType);
  const officiallyEligible = Boolean(
    targetRoundType
    && row.eligible_for_final
    && isFinalEligible(row.award, sourceCompetitionId, sourceRoundType),
  );

  if (!officiallyEligible) {
    return {
      eligible: false,
      canApply: false,
      status: targetRoundType ? 'ineligible' : 'terminal',
      targetRoundType,
      targetRoundId: null,
      targetRoundTitle: '',
      openDate: null,
      closeDate: null,
      actionLabel: '',
      reason: '',
      availableTargetRounds: [],
    };
  }

  const targetLabel = targetRoundType === 'FINAL_X' ? 'Final X' : 'Final';
  const actionLabel = targetRoundType === 'FINAL_X' ? 'สมัครสอบ Final X' : 'สมัครสอบ Final';
  const itemInvitations = (invitationsByItem.get(row.application_item_id) || []).filter((inv) => inv.competition_id === sourceCompetitionId
    && (formatGregorianCompetitionYear(inv.year) || String(inv.year || '')) === sourceYear
    && inv.round_type === targetRoundType);

  const claimedInvitation = itemInvitations.find((inv) => Boolean(inv.claimed_application_id));
  if (claimedInvitation) {
    return {
      eligible: true,
      canApply: false,
      status: 'claimed',
      targetRoundType,
      targetRoundId: claimedInvitation.final_exam_round_id,
      targetRoundTitle: claimedInvitation.title || '',
      openDate: claimedInvitation.open_date ? dateOnly(claimedInvitation.open_date) : null,
      closeDate: claimedInvitation.close_date ? dateOnly(claimedInvitation.close_date) : null,
      actionLabel: '',
      reason: `ใช้สิทธิ์สมัครรอบ ${targetLabel} แล้ว`,
      availableTargetRounds: [],
    };
  }

  const matchingCatalogRounds = activeTargetRounds.filter((round) => round.competition_id === sourceCompetitionId
    && (formatGregorianCompetitionYear(round.year) || String(round.year || '')) === sourceYear
    && round.round_type === targetRoundType);

  const candidateRounds = itemInvitations.length
    ? itemInvitations.map((inv) => ({
      id: inv.final_exam_round_id,
      title: inv.title || '',
      roundType: inv.round_type,
      openDate: inv.open_date ? dateOnly(inv.open_date) : null,
      closeDate: inv.close_date ? dateOnly(inv.close_date) : null,
      scheduleConfirmed: inv.schedule_confirmed !== undefined ? Boolean(inv.schedule_confirmed) : Boolean(inv.open_date && inv.close_date),
      manualOpenOverride: Boolean(inv.manual_open_override),
      manuallyClosed: Boolean(inv.final_manually_closed),
      hasInvitation: true,
    }))
    : matchingCatalogRounds.map((round) => ({
      id: round.id,
      title: round.title || '',
      roundType: round.round_type,
      openDate: round.open_date ? dateOnly(round.open_date) : null,
      closeDate: round.close_date ? dateOnly(round.close_date) : null,
      scheduleConfirmed: round.schedule_confirmed !== undefined ? Boolean(round.schedule_confirmed) : Boolean(round.open_date && round.close_date),
      manualOpenOverride: Boolean(round.manual_open_override),
      manuallyClosed: Boolean(round.final_manually_closed),
      hasInvitation: false,
    }));

  const isRoundOpen = (round) => !round.manuallyClosed
    && (
      (round.manualOpenOverride && (!round.closeDate || today <= round.closeDate))
      || (round.scheduleConfirmed && Boolean(round.openDate && round.closeDate && today >= round.openDate && today <= round.closeDate))
    );

  // For HEAT -> FINAL, an invitation row is required by resolveDraft (auto-ensured when round exists).
  // For BBB FINAL -> FINAL_X, ensureFinalXInvitations auto-creates the invitation row.
  const openRounds = candidateRounds
    .filter((round) => isRoundOpen(round) && (round.hasInvitation || targetRoundType === 'FINAL_X'))
    .sort((left, right) => String(left.closeDate || '').localeCompare(String(right.closeDate || '')) || left.id.localeCompare(right.id));

  if (openRounds.length) {
    const primary = openRounds[0];
    return {
      eligible: true,
      canApply: true,
      status: 'open',
      targetRoundType,
      targetRoundId: primary.id,
      targetRoundTitle: primary.title,
      openDate: primary.openDate,
      closeDate: primary.closeDate,
      actionLabel,
      reason: '',
      availableTargetRounds: openRounds.map((round) => ({
        roundId: round.id,
        title: round.title,
        roundType: round.roundType,
        openDate: round.openDate,
        closeDate: round.closeDate,
      })),
    };
  }

  const upcomingRound = candidateRounds.find((round) => !round.manuallyClosed && (!round.scheduleConfirmed || !round.openDate || today < round.openDate));
  if (upcomingRound) {
    return {
      eligible: true,
      canApply: false,
      status: 'not_open_yet',
      targetRoundType,
      targetRoundId: upcomingRound.id,
      targetRoundTitle: upcomingRound.title,
      openDate: upcomingRound.openDate,
      closeDate: upcomingRound.closeDate,
      actionLabel: '',
      reason: `รอบ ${targetLabel} ยังไม่เปิดรับสมัคร`,
      availableTargetRounds: [],
    };
  }

  const closedRound = candidateRounds.find((round) => round.manuallyClosed || (round.closeDate && today > round.closeDate));
  if (closedRound) {
    return {
      eligible: true,
      canApply: false,
      status: 'closed',
      targetRoundType,
      targetRoundId: closedRound.id,
      targetRoundTitle: closedRound.title,
      openDate: closedRound.openDate,
      closeDate: closedRound.closeDate,
      manuallyClosed: closedRound.manuallyClosed,
      actionLabel: '',
      reason: closedRound.manuallyClosed
        ? `ปิดรับสมัครรอบ ${targetLabel} ชั่วคราว`
        : `ปิดรับสมัครรอบ ${targetLabel} แล้ว`,
      availableTargetRounds: [],
    };
  }

  return {
    eligible: true,
    canApply: false,
    status: 'not_open_yet',
    targetRoundType,
    targetRoundId: null,
    targetRoundTitle: '',
    openDate: null,
    closeDate: null,
    actionLabel: '',
    reason: `รอบ ${targetLabel} ยังไม่เปิดรับสมัคร`,
    availableTargetRounds: [],
  };
}

export async function listPublishedResults(filters = {}) {
  const targetIdExpr = 'coalesce(res.snapshot_exam_round_id, r.id)';
  const competitionIdExpr = 'coalesce(res.snapshot_competition_id, r.competition_id)';
  const yearExpr = 'coalesce(res.snapshot_year, r.year)';
  const roundTypeExpr = 'coalesce(res.snapshot_round_type, r.round_type)';
  const gradeExpr = 'coalesce(res.snapshot_grade, g.label)';
  const gradeSortExpr = 'coalesce(res.snapshot_grade_sort_order, g.sort_order)';
  const candidateNoExpr = "coalesce(res.snapshot_candidate_no, ai.exam_number, '')";
  const candidateNameExpr = "coalesce(res.snapshot_candidate_name, concat_ws(' ', ap.first_name_en, nullif(ap.middle_name_en, ''), ap.last_name_en))";
  const candidateNameThExpr = "coalesce(res.snapshot_candidate_name_th, concat_ws(' ', nullif(ap.first_name_th, ''), nullif(ap.last_name_th, '')))";
  const schoolNameExpr = "coalesce(res.snapshot_school_name, ap.school_name, '')";

  const conditions = [
    activePublishedResultGuard,
    'NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = ai.exam_round_id)',
  ];
  const params = [];

  const versionedRows = await listVersionedPublishedResults(getPool(), filters);

  if (filters.ownerId) {
    params.push(filters.ownerId);
    conditions.push(`a.owner_user_id=$${params.length} AND a.deleted_at IS NULL`);
  } else {
    const visibleYearValues = await getEffectivePublicResultYearValues();
    if (!visibleYearValues.length) return [];
    params.push(visibleYearValues);
    conditions.push(`${yearExpr}=ANY($${params.length}::text[])`);
  }

  if (filters.applicationId) {
    params.push(filters.applicationId);
    conditions.push(`a.id=$${params.length}`);
  }

  if (filters.examRoundId) {
    params.push(filters.examRoundId);
    conditions.push(`${targetIdExpr}=$${params.length}`);
  }

  const competitionId = clean(filters.competitionId, 80).toLowerCase();
  if (competitionId && competitionId !== 'all') {
    params.push(competitionId);
    conditions.push(`${competitionIdExpr}=$${params.length}`);
  }

  const years = yearFilterValues(filters.year);
  if (years) {
    params.push(years);
    conditions.push(`${yearExpr}=ANY($${params.length}::text[])`);
  }

  const roundType = clean(filters.roundType, 32).toUpperCase();
  if (roundType && roundType !== 'ALL') {
    params.push(roundType);
    conditions.push(`${roundTypeExpr}=$${params.length}`);
  }

  const grade = clean(filters.grade, 120);
  if (grade && grade.toLowerCase() !== 'all') {
    params.push(grade);
    conditions.push(`${gradeExpr}=$${params.length}`);
  }

  const candidateNo = clean(filters.candidateNo, 80);
  if (candidateNo) {
    params.push(candidateNo);
    conditions.push(`upper(trim(${candidateNoExpr})) = upper(trim($${params.length}))`);
  }

  const q = clean(filters.q, 255);
  if (q) {
    params.push(`%${q}%`);
    const idx = params.length;
    conditions.push(`(
      ${candidateNoExpr} ILIKE $${idx}
      OR ${candidateNameExpr} ILIKE $${idx}
      OR ${candidateNameThExpr} ILIKE $${idx}
      OR ${schoolNameExpr} ILIKE $${idx}
    )`);
  }

  const limit = Number.parseInt(filters.limit, 10);
  const offset = Number.parseInt(filters.offset, 10);

  const result = await getPool().query(`SELECT a.id AS application_id,ai.id AS application_item_id,
      ${candidateNoExpr} AS candidate_no,
      ${gradeExpr} AS grade,${gradeSortExpr} AS grade_sort_order,
      ${schoolNameExpr} AS school_name,
      ${candidateNameExpr} AS candidate_name,
      ${candidateNameThExpr} AS candidate_name_th,
      res.award,res.eligible_for_final,res.published_at,
      ${targetIdExpr} AS target_id,
      ${yearExpr} AS year,${roundTypeExpr} AS round_type,
      r.competition_id AS live_competition_id,
      r.year AS live_year,
      r.round_type AS live_round_type,
      coalesce(res.snapshot_competition_title, r.title) AS competition_title,
      ${competitionIdExpr} AS competition_id,
      coalesce(res.snapshot_competition_short_name, c.short_name) AS short_name,
      coalesce(res.snapshot_competition_name, c.name) AS competition_name
    FROM results res JOIN application_items ai ON ai.id=res.application_item_id JOIN applications a ON a.id=ai.application_id
    JOIN applicants ap ON ap.id=a.applicant_id JOIN grade_catalog g ON g.id=ai.grade_id JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY res.published_at DESC,${gradeSortExpr},${candidateNameExpr},res.id`, params);

  const itemIds = result.rows.map((row) => row.application_item_id);
  const invitationsByItem = new Map();
  let activeTargetRounds = [];
  let today = '';

  if (itemIds.length) {
    const [todayRes, invitationsRes, targetRoundsRes] = await Promise.all([
      getPool().query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today"),
      getPool().query(`SELECT fi.heat_application_item_id, fi.final_exam_round_id, fi.claimed_application_id,
          fr.competition_id, fr.year, fr.round_type, fr.title, fr.open_date, fr.close_date, fr.schedule_confirmed, fr.manual_open_override, fr.final_manually_closed
        FROM final_invitations fi
        JOIN exam_rounds fr ON fr.id=fi.final_exam_round_id
        WHERE fi.heat_application_item_id=ANY($1::uuid[]) AND fr.active=true`, [itemIds]),
      getPool().query(`SELECT id, competition_id, year, round_type, title, open_date, close_date, schedule_confirmed, manual_open_override, final_manually_closed
        FROM exam_rounds
        WHERE active=true AND round_type IN ('FINAL','FINAL_X')`),
    ]);
    today = dateOnly(todayRes.rows[0].today);
    activeTargetRounds = targetRoundsRes.rows;
    for (const inv of invitationsRes.rows) {
      invitationsByItem.set(inv.heat_application_item_id, [...(invitationsByItem.get(inv.heat_application_item_id) || []), inv]);
    }
  }

  const legacyMapped = result.rows.map((row) => {
    const nextRound = buildNextRoundState(row, { today, invitationsByItem, activeTargetRounds });
    return {
      sourceType: 'legacy',
      applicationId: row.application_id,
      applicationItemId: row.application_item_id,
      targetId: row.target_id,
      competitionId: row.competition_id,
      competitionTitle: row.competition_title,
      shortName: row.short_name || row.competition_title,
      competitionName: row.competition_name || row.competition_title,
      roundType: row.round_type,
      round: row.round_type === 'HEAT' ? 'HEAT ROUND' : row.round_type === 'FINAL_X' ? 'FINAL X' : 'FINAL ROUND',
      year: row.year,
      publishedAt: row.published_at,
      examNumber: row.candidate_no || '',
      candidateNo: row.candidate_no || '',
      grade: row.grade,
      gradeSortOrder: row.grade_sort_order ?? 999,
      school: row.school_name,
      schoolName: row.school_name,
      candidate: row.candidate_name,
      candidateName: row.candidate_name,
      candidateNameTh: row.candidate_name_th || '',
      status: 'awarded',
      award: row.award,
      eligibleForFinal: nextRound.eligible,
      result: nextRound.eligible ? 'pass' : 'not-passed',
      nextRound,
    };
  });

  const combined = [...versionedRows, ...legacyMapped].sort((left, right) => {
    const tDiff = new Date(right.publishedAt || 0).getTime() - new Date(left.publishedAt || 0).getTime();
    if (tDiff !== 0) return tDiff;
    const gDiff = (left.gradeSortOrder ?? 999) - (right.gradeSortOrder ?? 999);
    if (gDiff !== 0) return gDiff;
    return String(left.candidateName || '').localeCompare(String(right.candidateName || ''), 'en');
  });

  const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const end = Number.isInteger(limit) && limit > 0 ? start + Math.min(limit, 5000) : undefined;
  return combined.slice(start, end);
}

export async function listPublishedResultFilters() {
  const visibleYearValues = await getEffectivePublicResultYearValues();
  if (!visibleYearValues.length) {
    return { targets: [], competitions: [], years: [], rounds: [], grades: [] };
  }
  const [targetsRes, gradesRes, versionedFilters] = await Promise.all([
    getPool().query(`SELECT coalesce(res.snapshot_exam_round_id, r.id) AS target_id,
        coalesce(res.snapshot_competition_id, r.competition_id) AS competition_id,
        coalesce(res.snapshot_competition_short_name, c.short_name) AS short_name,
        coalesce(res.snapshot_competition_name, c.name) AS competition_name,
        coalesce(res.snapshot_competition_title, r.title) AS competition_title,
        coalesce(res.snapshot_year, r.year) AS year,
        coalesce(res.snapshot_round_type, r.round_type) AS round_type,
        MAX(res.published_at) AS published_at,COUNT(*)::int AS result_count
      FROM results res JOIN application_items ai ON ai.id=res.application_item_id
      JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
      WHERE ${activePublishedResultGuard}
        AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = r.id)
        AND coalesce(res.snapshot_year, r.year)=ANY($1::text[])
      GROUP BY 1,2,3,4,5,6,7
      ORDER BY MAX(res.published_at) DESC,6 DESC,3`, [visibleYearValues]),
    getPool().query(`SELECT DISTINCT coalesce(res.snapshot_grade, g.label) AS label,
        coalesce(res.snapshot_grade_sort_order, g.sort_order) AS sort_order
      FROM results res JOIN application_items ai ON ai.id=res.application_item_id
      JOIN exam_rounds r ON r.id=ai.exam_round_id
      JOIN grade_catalog g ON g.id=ai.grade_id
      WHERE ${activePublishedResultGuard}
        AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = r.id)
        AND coalesce(res.snapshot_year, r.year)=ANY($1::text[])
      ORDER BY 2,1`, [visibleYearValues]),
    listVersionedResultFilters(getPool(), visibleYearValues),
  ]);

  const legacyTargets = targetsRes.rows.map((row) => ({
    targetId: row.target_id,
    competitionId: row.competition_id,
    shortName: row.short_name || row.competition_title,
    competitionName: row.competition_name || row.competition_title,
    competitionTitle: row.competition_title,
    year: row.year,
    roundType: row.round_type,
    publishedAt: row.published_at,
    count: row.result_count,
  }));

  const targets = [...versionedFilters.targets, ...legacyTargets].sort(
    (left, right) => new Date(right.publishedAt || 0).getTime() - new Date(left.publishedAt || 0).getTime()
      || Number(right.year) - Number(left.year)
      || String(left.shortName || '').localeCompare(String(right.shortName || '')),
  );

  const competitions = [...new Map(targets.map((t) => [t.competitionId, {
    id: t.competitionId,
    short: t.shortName,
    name: t.competitionName,
  }])).values()];
  const years = [...new Set(targets.map((t) => String(t.year)))].sort((a, b) => Number(b) - Number(a));
  const rounds = [...new Set(targets.map((t) => t.roundType))];
  const gradeMap = new Map();
  for (const g of [...versionedFilters.grades, ...gradesRes.rows.map((r) => ({ label: r.label, sortOrder: r.sort_order }))]) {
    if (!gradeMap.has(g.label)) gradeMap.set(g.label, g.sortOrder ?? 999);
  }
  const grades = [...gradeMap.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([label]) => label);

  return { targets, competitions, years, rounds, grades };
}

const HEAT_NUMBERING_ELIGIBILITY_SQL = "ai.exam_round_id=$1 AND a.status NOT IN ('draft','rejected') AND a.deleted_at IS NULL";

function isHeatRoundClosedForNumbering(exam, today) {
  const lifecycle = computeRoundLifecycle({
    competitionId: exam.competition_id,
    year: exam.year,
    roundType: exam.round_type,
    openDate: exam.open_date ? dateOnly(exam.open_date) : '',
    closeDate: exam.close_date ? dateOnly(exam.close_date) : '',
    examDate: exam.exam_date ? dateOnly(exam.exam_date) : '',
    scheduleConfirmed: exam.schedule_confirmed,
    manualOpenOverride: exam.manual_open_override,
    finalManuallyClosed: exam.final_manually_closed,
    sourceResultsPublished: true,
  }, { today });
  return lifecycle.status === 'closed';
}

async function numberingRound(db, id, lock = false) {
  if (lock) await db.query("SELECT pg_advisory_xact_lock(hashtext('heat-exam-number-generation'))");
  const { rows: [exam] } = await db.query(`SELECT id,title,competition_id,year,round_type,open_date,close_date,exam_date,
      schedule_confirmed,manual_open_override,final_manually_closed,(now() AT TIME ZONE 'Asia/Bangkok')::date AS today
    FROM exam_rounds WHERE id=$1 AND active=true ${lock ? 'FOR UPDATE' : ''}`, [id]);
  if (!exam) throw fail('ไม่พบรายการสอบรอบนี้', 404);
  if (exam.round_type !== 'HEAT') throw fail('ออกเลขประจำตัวสอบอัตโนมัติได้เฉพาะรอบ HEAT');
  const roundClosed = isHeatRoundClosedForNumbering(exam, dateOnly(exam.today));
  if (lock && !roundClosed) throw fail('โปรดปิดรับสมัครรายการสอบนี้ก่อนสร้างเลขประจำตัวสอบ', 409);
  return { ...exam, roundClosed };
}

async function numberingRows(db, roundId, lock = false) {
  const { rows } = await db.query(`SELECT ai.id,ai.exam_number,ec.code,ec.id AS center_id,ec.name AS center_name,
      a.id AS application_id,a.version,a.submitted_at,a.source,ap.first_name_en,ap.middle_name_en,ap.last_name_en,
      ap.school_name,g.label AS grade,
      ARRAY(SELECT r.title FROM application_items other JOIN exam_rounds r ON r.id=other.exam_round_id
            WHERE other.application_id=a.id ORDER BY r.id) AS exams
    FROM application_items ai JOIN applications a ON a.id=ai.application_id JOIN applicants ap ON ap.id=a.applicant_id
    JOIN exam_centers ec ON ec.id=ai.center_id JOIN grade_catalog g ON g.id=ai.grade_id
    WHERE ${HEAT_NUMBERING_ELIGIBILITY_SQL}
    ORDER BY ec.code,g.sort_order,ap.first_name_en,ap.last_name_en,ai.created_at,ai.id
    ${lock ? 'FOR UPDATE OF ai,a,ap' : ''}`, [roundId]);
  const counts = new Map();
  for (const row of rows) {
    row.nameKey = [row.first_name_en, row.middle_name_en, row.last_name_en].map(normalizeIdentityText).filter(Boolean).join(' ');
    counts.set(row.nameKey, (counts.get(row.nameKey) || 0) + 1);
  }
  for (const row of rows) row.duplicate = counts.get(row.nameKey) > 1;
  return rows;
}

export async function getHeatExamNumberPreview(examRoundId) {
  const pool = getPool();
  const exam = await numberingRound(pool, examRoundId);
  const rows = await numberingRows(pool, examRoundId);
  const centers = new Map();
  for (const row of rows) {
    if (!centers.has(row.center_id)) centers.set(row.center_id, {
      centerId: row.center_id, centerCode: row.code, centerName: row.center_name, submitted: 0, alreadyAssigned: 0, toAssign: 0,
    });
    const center = centers.get(row.center_id);
    center.submitted++;
    if (row.exam_number) center.alreadyAssigned++;
    else center.toAssign++;
  }
  const applicants = rows.sort((a,b) => Number(b.duplicate) - Number(a.duplicate)
    || a.nameKey.localeCompare(b.nameKey, 'en') || a.submitted_at - b.submitted_at).map(row => ({
      applicationId: row.application_id, version: row.version, submittedAt: row.submitted_at, source: row.source,
      firstName: [row.first_name_en, row.middle_name_en].filter(Boolean).join(' '), lastName: row.last_name_en,
      school: row.school_name, grade: row.grade, center: row.center_name, exams: row.exams,
      examNumber: row.exam_number, duplicate: row.duplicate,
    }));
  const alreadyAssigned = rows.filter(row => row.exam_number).length;
  const { rows: [sheetDeletion] } = await pool.query(`SELECT
    count(*) FILTER (WHERE status IN ('pending','running'))::int AS pending,
    count(*) FILTER (WHERE status='failed')::int AS failed
    FROM integration_jobs WHERE kind='sheets.clear_row' AND status<>'completed'
      AND payload->>'deleteRow'='true' AND payload->>'examRoundId'=$1`, [examRoundId]);
  return { examRoundId, title: exam.title, year: exam.year, roundClosed: exam.roundClosed, sheetDeletion,
    totalSubmitted: rows.length, alreadyAssigned, toAssign: rows.length - alreadyAssigned, centers: [...centers.values()],
    applicants, duplicateCount: rows.filter(row => row.duplicate).length };
}

export async function removeHeatDuplicate(roundId, applicationId, version) {
  return transaction(async client => {
    await numberingRound(client, roundId, true);
    const rows = await numberingRows(client, roundId, true);
    const target = rows.find(row => row.application_id === applicationId);
    if (!target?.duplicate || target.version !== version) {
      throw fail('ข้อมูลเปลี่ยนแปลงหรือใบสมัครนี้ไม่ซ้ำแล้ว กรุณาตรวจสอบอีกครั้ง', 409);
    }
    return purgeDuplicateApplication(client, applicationId);
  });
}

export async function generateExamNumbers(examRoundId, adminId) {
  return transaction(async (client) => {
    await numberingRound(client, examRoundId, true);
    const rows = await numberingRows(client, examRoundId, true);
    if (rows.some(row => row.duplicate)) throw fail('ยังมีชื่อและนามสกุลซ้ำ กรุณาตรวจสอบก่อนออกเลขประจำตัวสอบ', 409);
    const counters = new Map();
    const priorHeatIds = await client.query(`SELECT ai.exam_number,ec.code FROM application_items ai
        JOIN exam_centers ec ON ec.id=ai.center_id WHERE ai.exam_round_id=$1 AND ai.exam_number IS NOT NULL
      UNION ALL
      SELECT h.exam_number,ec.code FROM application_item_exam_number_history h
        JOIN exam_centers ec ON ec.id=h.center_id WHERE h.exam_round_id=$1
      UNION ALL
      SELECT n.exam_number,ec.code FROM retired_heat_numbers n
        JOIN exam_centers ec ON ec.id=n.center_id WHERE n.exam_round_id=$1`, [examRoundId]);
    for (const item of priorHeatIds.rows) {
      const code = String(item.code).trim();
      const suffix = Number.parseInt(String(item.exam_number).slice(code.length), 10);
      if (String(item.exam_number).startsWith(code) && Number.isFinite(suffix)) counters.set(code, Math.max(counters.get(code) || 0, suffix));
    }
    const assigned = [];
    for (const item of rows.filter((entry) => !entry.exam_number)) {
      const code = String(item.code).trim();
      const next = (counters.get(code) || 0) + 1;
      counters.set(code, next);
      const examNumber = `${code}${String(next).padStart(4, '0')}`;
      await client.query('UPDATE application_items SET exam_number=$1 WHERE id=$2', [examNumber, item.id]);
      assigned.push({ applicationItemId: item.id, examNumber });
    }
    const renameJobsQueued = await enqueueCertificatePhotoRenameJobs(client, assigned.map((entry) => entry.applicationItemId));
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
      VALUES($1,'exam_round',$2,'generate_exam_numbers',$3)`, [adminId, examRoundId, { assigned: assigned.length, alreadyAssigned: rows.length - assigned.length, renameJobsQueued }]);
    return { examRoundId, assigned: assigned.length, alreadyAssigned: rows.length - assigned.length, totalSubmitted: rows.length, renameJobsQueued };
  });
}

async function latestFinalBatch(roundId, batchId = null, client = getPool()) {
  const result = await client.query(`SELECT b.*,r.competition_id,r.year,r.title,c.name AS competition_title
    FROM final_id_import_batches b JOIN exam_rounds r ON r.id=b.exam_round_id JOIN competitions c ON c.id=r.competition_id
    WHERE ($1::text IS NULL OR b.exam_round_id=$1) AND ($2::uuid IS NULL OR b.id=$2) ORDER BY b.created_at DESC LIMIT 1`, [roundId || null,batchId]);
  if (!result.rowCount) return null;
  const batch = result.rows[0];
  const rows = await client.query(`SELECT ir.*,a.id AS application_id,
      concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS application_candidate_name,
      ap.school_name AS application_school_name,g.label AS application_grade
    FROM final_id_import_rows ir LEFT JOIN application_items ai ON ai.id=ir.application_item_id
    LEFT JOIN applications a ON a.id=ai.application_id LEFT JOIN applicants ap ON ap.id=a.applicant_id
    LEFT JOIN grade_catalog g ON g.id=ai.grade_id WHERE ir.batch_id=$1 ORDER BY ir.row_number`, [batch.id]);
  return { id: batch.id, examRoundId: batch.exam_round_id, fileName: batch.file_name, status: batch.status,
    applied: batch.status === 'applied', year: batch.year, competitionId: batch.competition_id, competitionTitle: batch.competition_title,
    rows: rows.rows.map(mapImportRow) };
}

export async function getFinalIdImport(roundId) { return latestFinalBatch(roundId); }

const ELIGIBLE_FINAL_ID_ITEM_SQL = `(
  EXISTS (
    SELECT 1 FROM final_invitations fi
    JOIN results source_result ON source_result.application_item_id=fi.heat_application_item_id AND source_result.eligible_for_final=true
    WHERE fi.final_exam_round_id=ai.exam_round_id AND fi.claimed_application_id=a.id
  )
  OR EXISTS (
    SELECT 1 FROM result_rights rr
    WHERE rr.id=ai.source_result_right_id AND rr.target_round_id=ai.exam_round_id AND rr.state='claimed' AND rr.claimed_item_id=ai.id
  )
)`;

async function getEligibleFinalIdCandidates(client, roundId) {
  const { rows } = await client.query(`SELECT ai.id AS application_item_id,g.label AS grade,ap.school_name,
      concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS candidate_name
    FROM application_items ai JOIN applications a ON a.id=ai.application_id JOIN applicants ap ON ap.id=a.applicant_id
    JOIN grade_catalog g ON g.id=ai.grade_id
    WHERE ai.exam_round_id=$1 AND a.status<>'draft' AND a.deleted_at IS NULL AND ${ELIGIBLE_FINAL_ID_ITEM_SQL}`, [roundId]);
  return rows;
}

export async function listEligibleFinalIdApplicationItems(roundId) {
  return (await getEligibleFinalIdCandidates(getPool(), roundId)).map(({ application_item_id }) => application_item_id);
}

export async function importFinalIds(examRoundId, fileName, inputRows, adminId) {
  if (!Array.isArray(inputRows) || !inputRows.length || inputRows.length > 20000) throw fail('จำนวนแถวเลขประจำตัวสอบ Final ต้องอยู่ระหว่าง 1 ถึง 20,000 แถว');
  const rows = inputRows.map((row) => ({ applicationItemId: row.applicationItemId, candidateNo: clean(row.candidateNo ?? row.examNumber, 80), grade: clean(row.grade, 120), school: clean(row.schoolName ?? row.school, 255), candidate: clean(row.candidateName ?? row.candidate, 255) }));
  if (rows.some((row) => !row.candidateNo || !row.school || !row.candidate)) throw fail('ทุกแถวต้องมี CANDIDATE NO, SCHOOL NAME และ CANDIDATE NAME');
  return transaction(async (client) => {
    const round = await client.query("SELECT id FROM exam_rounds WHERE id=$1 AND active=true AND (round_type='FINAL' OR (round_type='FINAL_X' AND competition_id='bbb')) FOR UPDATE", [examRoundId]);
    if (!round.rowCount) throw fail('เลือกได้เฉพาะรายการสอบรอบ FINAL', 404);
    const used = await client.query(`SELECT 1 FROM final_id_import_batches WHERE exam_round_id=$1 AND status='applied'`, [examRoundId]);
    if (used.rowCount) throw fail('นำเข้าและบันทึกเลขประจำตัวสอบ Final ของรอบนี้แล้ว', 409);
    await client.query("DELETE FROM final_id_import_batches WHERE exam_round_id=$1 AND status='draft'", [examRoundId]);
    const batch = await client.query(`INSERT INTO final_id_import_batches(exam_round_id,file_name,imported_by) VALUES($1,$2,$3) RETURNING id`, [examRoundId,clean(fileName,255) || 'final-ids.xlsx',adminId]);
    const duplicateIds = new Set(rows.filter((row,index) => rows.findIndex((other) => other.candidateNo === row.candidateNo) !== index).map((row) => row.candidateNo));
    const existingIds = await client.query(`SELECT exam_number FROM application_items WHERE exam_round_id=$1 AND exam_number=ANY($2::text[])`, [examRoundId,[...new Set(rows.map((row) => row.candidateNo))]]);
    const alreadyUsed = new Set(existingIds.rows.map((row) => row.exam_number));
    const candidates = await getEligibleFinalIdCandidates(client, examRoundId);
    const claimed = new Set();
    for (const [index,row] of rows.entries()) {
      const matches = candidates.filter((item) => (!row.applicationItemId || row.applicationItemId === item.application_item_id) && normalized(item.candidate_name) === normalized(row.candidate) && normalized(item.school_name) === normalized(row.school) && (!row.grade || normalizeGradeKey(item.grade) === normalizeGradeKey(row.grade)));
      let item = matches.length === 1 ? matches[0] : null;
      let status = matches.length === 1 ? 'matched' : matches.length > 1 ? 'duplicate' : 'unmatched';
      let note = matches.length > 1 ? 'พบผู้สมัครมากกว่าหนึ่งใบสมัคร' : matches.length ? '' : 'ไม่พบชื่อ โรงเรียน และระดับชั้นที่ตรงกัน';
      if (duplicateIds.has(row.candidateNo) || alreadyUsed.has(row.candidateNo)) { status = 'duplicate'; note = alreadyUsed.has(row.candidateNo) ? 'เลขนี้ถูกใช้ในใบสมัครรอบนี้แล้ว' : 'เลขประจำตัวซ้ำในไฟล์'; }
      if (item && claimed.has(item.application_item_id)) { status = 'duplicate'; note = 'ผู้สมัครเดียวกันปรากฏมากกว่าหนึ่งแถว'; }
      if (item) claimed.add(item.application_item_id);
      await client.query(`INSERT INTO final_id_import_rows(batch_id,row_number,candidate_no,grade,school_name,candidate_name,application_item_id,match_status,match_note)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [batch.rows[0].id,index+2,row.candidateNo,row.grade,row.school,row.candidate,item?.application_item_id || null,status,note]);
    }
    return latestFinalBatch(null,batch.rows[0].id,client);
  });
}

export async function resolveFinalIdImportRow(rowId, action, applicationItemId, adminId) {
  return transaction(async (client) => {
    const found = await client.query(`SELECT ir.*,b.exam_round_id,b.status AS batch_status,b.id AS batch_id
      FROM final_id_import_rows ir JOIN final_id_import_batches b ON b.id=ir.batch_id WHERE ir.id=$1 FOR UPDATE OF ir,b`, [rowId]);
    if (!found.rowCount) throw fail('ไม่พบแถวเลข Final',404);
    const row = found.rows[0];
    if (row.batch_status !== 'draft') throw fail('บันทึกรายการนี้แล้ว จึงไม่สามารถแก้ไขได้',409);
    let itemId = row.application_item_id;
    if (action === 'manual_match') {
      const target = await client.query(`SELECT ai.id FROM application_items ai JOIN applications a ON a.id=ai.application_id
        JOIN exam_rounds fr ON fr.id=ai.exam_round_id WHERE ai.id=$1 AND ai.exam_round_id=$2 AND a.status<>'draft'
        AND ${ELIGIBLE_FINAL_ID_ITEM_SQL}`, [applicationItemId,row.exam_round_id]);
      if (!target.rowCount) throw fail('ใบสมัครที่เลือกไม่อยู่ในรอบนี้');
      itemId = target.rows[0].id;
    } else if (action !== 'confirm' && action !== 'use_application') throw fail('คำสั่งแก้ไขรายการไม่ถูกต้อง');
    if (!itemId) throw fail('โปรดเลือกใบสมัครที่ต้องการจับคู่ก่อน');
    const linked = await client.query(`SELECT g.label AS grade,ap.school_name,concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS candidate_name
      FROM application_items ai JOIN applications a ON a.id=ai.application_id JOIN applicants ap ON ap.id=a.applicant_id JOIN grade_catalog g ON g.id=ai.grade_id WHERE ai.id=$1`, [itemId]);
    if (action === 'use_application') await client.query(`UPDATE final_id_import_rows SET application_item_id=$1,grade=$2,school_name=$3,candidate_name=$4,match_status='matched',match_note=NULL WHERE id=$5`, [itemId,linked.rows[0].grade,linked.rows[0].school_name,linked.rows[0].candidate_name,rowId]);
    else await client.query("UPDATE final_id_import_rows SET application_item_id=$1,match_status='matched',match_note=NULL WHERE id=$2", [itemId,rowId]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data) VALUES($1,'final_id_import_row',$2,'resolve_conflict',$3)`, [adminId,rowId,{ action,applicationItemId:itemId }]);
    return latestFinalBatch(null,row.batch_id,client);
  });
}

export async function applyFinalIds(examRoundId, adminId) {
  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`final-ids:${examRoundId}`]);
    const batch = await client.query(`SELECT * FROM final_id_import_batches WHERE exam_round_id=$1 AND status='draft' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [examRoundId]);
    if (!batch.rowCount) throw fail('ยังไม่มีฉบับร่างเลขประจำตัวสอบ Final',409);
    const rows = await client.query('SELECT * FROM final_id_import_rows WHERE batch_id=$1 ORDER BY row_number FOR UPDATE', [batch.rows[0].id]);
    if (!rows.rowCount || rows.rows.some((row) => row.match_status !== 'matched' || !row.application_item_id)) throw fail('โปรดแก้ไขรายการจับคู่ให้ครบก่อนบันทึก',409);
    if (new Set(rows.rows.map((row) => row.application_item_id)).size !== rows.rowCount || new Set(rows.rows.map((row) => row.candidate_no)).size !== rows.rowCount) throw fail('พบเลขประจำตัวสอบหรือใบสมัครซ้ำในไฟล์',409);
    const appliedItemIds = [];
    for (const row of rows.rows) {
      const updated = await client.query(`UPDATE application_items ai SET exam_number=$1 FROM applications a,exam_rounds fr
        WHERE ai.id=$2 AND ai.exam_round_id=$3 AND a.id=ai.application_id AND a.deleted_at IS NULL AND fr.id=ai.exam_round_id
          AND ${ELIGIBLE_FINAL_ID_ITEM_SQL}
        RETURNING ai.id`, [row.candidate_no, row.application_item_id, examRoundId]);
      if (!updated.rowCount) throw fail('ไม่สามารถบันทึกเลขประจำตัวสอบ Final ให้ใบสมัครที่เลือกได้');
      appliedItemIds.push(row.application_item_id);
    }
    const renameJobsQueued = await enqueueCertificatePhotoRenameJobs(client, appliedItemIds);
    await client.query("UPDATE final_id_import_batches SET status='applied',applied_by=$1,applied_at=now() WHERE id=$2", [adminId, batch.rows[0].id]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data) VALUES($1,'exam_round',$2,'import_final_ids',$3)`, [adminId, examRoundId, { batchId: batch.rows[0].id, rows: rows.rowCount, renameJobsQueued }]);
    return { applied: true, rows: rows.rowCount, renameJobsQueued };
  });
}
