import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { isEligibleForNextRound, nextExamRoundType } from '../shared/examProgression.js';
import { RESULT_STATUS_LABELS } from '../shared/resultColumns.js';
import { expandAcademicYearValues, getEffectivePublicResultYearValues } from './publicVisibility.js';

const clean = (value, length = 255) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, length);
const dateOnly = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));

function yearFilterValues(year) {
  const cleaned = clean(year, 16);
  if (!cleaned || cleaned.toLowerCase() === 'all') return null;
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num <= 0) return [cleaned];
  const counterpart = num >= 2400 ? String(num - 543) : String(num + 543);
  return [...new Set([String(num), counterpart])];
}

/**
 * Returns active entries for a round from `result_heads -> result_versions -> result_entries`,
 * or `null` if and only if the round does NOT have a `result_heads` row.
 */
export async function activeEntries(client, roundId) {
  const head = await client.query(
    `SELECT h.current_version_id, v.version_number, v.published_at,
            r.id AS round_id, r.competition_id, r.year, r.round_type, r.title AS round_title,
            c.short_name, c.name AS competition_name
     FROM result_heads h
     JOIN result_versions v ON v.id = h.current_version_id
     JOIN exam_rounds r ON r.id = h.exam_round_id
     JOIN competitions c ON c.id = r.competition_id
     WHERE h.exam_round_id = $1`,
    [roundId],
  );
  if (!head.rowCount) return null;
  const meta = head.rows[0];
  const entriesRes = await client.query(
    `SELECT e.*
     FROM result_entries e
     WHERE e.version_id = $1
     ORDER BY e.grade_sort_order, e.name, e.exam_no`,
    [meta.current_version_id],
  );
  return entriesRes.rows.map((row) => ({
    id: row.id,
    versionId: meta.current_version_id,
    versionNumber: meta.version_number,
    publishedAt: meta.published_at,
    roundId: meta.round_id,
    competitionId: meta.competition_id,
    shortName: meta.short_name,
    competitionName: meta.competition_name,
    competitionTitle: meta.round_title,
    year: meta.year,
    roundType: meta.round_type,
    personId: row.person_id,
    no: row.exam_no,
    name: row.name,
    school: row.school,
    grade: row.grade,
    gradeSortOrder: row.grade_sort_order,
    format: row.format || '',
    center: row.center || '',
    award: row.award || '',
    status: row.status,
    eligibleForNext: Boolean(row.eligible_for_next),
  }));
}

function buildVersionedNextRound(entry, { today, rightsByPerson, activeTargetRounds }) {
  const sourceRoundType = entry.roundType;
  const sourceCompetitionId = entry.competitionId;
  const rawSourceYear = String(entry.year || '');
  const sourceYear = formatGregorianCompetitionYear(rawSourceYear) || rawSourceYear;
  const targetRoundType = nextExamRoundType(sourceCompetitionId, sourceRoundType);
  const officiallyEligible = Boolean(
    targetRoundType
    && entry.status === 'awarded'
    && entry.eligibleForNext
    && isEligibleForNextRound(entry.award, sourceCompetitionId, sourceRoundType),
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
  const personRights = (rightsByPerson.get(entry.personId) || []).filter(
    (r) => r.source_round_id === entry.roundId && r.target_round_type === targetRoundType,
  );

  const claimedRight = personRights.find((r) => r.state === 'claimed');
  if (claimedRight) {
    return {
      eligible: true,
      canApply: false,
      status: 'claimed',
      targetRoundType,
      targetRoundId: claimedRight.target_round_id,
      targetRoundTitle: claimedRight.target_title || '',
      openDate: claimedRight.open_date ? dateOnly(claimedRight.open_date) : null,
      closeDate: claimedRight.close_date ? dateOnly(claimedRight.close_date) : null,
      actionLabel: '',
      reason: `ใช้สิทธิ์สมัครรอบ ${targetLabel} แล้ว`,
      availableTargetRounds: [],
    };
  }

  const matchingRounds = activeTargetRounds.filter(
    (r) => r.competition_id === sourceCompetitionId
      && (formatGregorianCompetitionYear(r.year) || String(r.year || '')) === sourceYear
      && r.round_type === targetRoundType,
  );

  const isRoundOpen = (r) => !r.final_manually_closed && (
    (r.manual_open_override && (!r.close_date || today <= dateOnly(r.close_date)))
    || (r.schedule_confirmed && r.open_date && r.close_date && today >= dateOnly(r.open_date) && today <= dateOnly(r.close_date))
  );

  const openRounds = matchingRounds
    .filter(isRoundOpen)
    .sort((a, b) => dateOnly(a.close_date).localeCompare(dateOnly(b.close_date)) || a.id.localeCompare(b.id));

  if (openRounds.length) {
    const primary = openRounds[0];
    const primaryRight = personRights.find((r) => r.target_round_id === primary.id && r.state === 'available');
    return {
      eligible: true,
      canApply: true,
      status: 'open',
      targetRoundType,
      targetRoundId: primary.id,
      targetRoundTitle: primary.title || '',
      openDate: primary.open_date ? dateOnly(primary.open_date) : null,
      closeDate: primary.close_date ? dateOnly(primary.close_date) : null,
      sourceResultRightId: primaryRight?.id || null,
      actionLabel,
      reason: '',
      availableTargetRounds: openRounds.map((r) => ({
        roundId: r.id,
        title: r.title || '',
        roundType: r.round_type,
        openDate: r.open_date ? dateOnly(r.open_date) : null,
        closeDate: r.close_date ? dateOnly(r.close_date) : null,
      })),
    };
  }

  const upcoming = matchingRounds.find((r) => !r.final_manually_closed && (!r.schedule_confirmed || !r.open_date || today < dateOnly(r.open_date)));
  if (upcoming) {
    return {
      eligible: true,
      canApply: false,
      status: 'not_open_yet',
      targetRoundType,
      targetRoundId: upcoming.id,
      targetRoundTitle: upcoming.title || '',
      openDate: upcoming.open_date ? dateOnly(upcoming.open_date) : null,
      closeDate: upcoming.close_date ? dateOnly(upcoming.close_date) : null,
      actionLabel: '',
      reason: `รอบ ${targetLabel} ยังไม่เปิดรับสมัคร`,
      availableTargetRounds: [],
    };
  }

  const closed = matchingRounds.find((r) => r.final_manually_closed || (r.close_date && today > dateOnly(r.close_date)));
  if (closed) {
    return {
      eligible: true,
      canApply: false,
      status: 'closed',
      targetRoundType,
      targetRoundId: closed.id,
      targetRoundTitle: closed.title || '',
      openDate: closed.open_date ? dateOnly(closed.open_date) : null,
      closeDate: closed.close_date ? dateOnly(closed.close_date) : null,
      manuallyClosed: Boolean(closed.final_manually_closed),
      actionLabel: '',
      reason: closed.final_manually_closed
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

/**
 * Strict allowlist public DTO matching ResultsPages.jsx — never leaks contact info,
 * edit reasons, admin notes, draft data, or pending results.
 */
export function publicEntry(entry, { nextRound, applicationId = null, applicationItemId = null } = {}) {
  const status = entry.status || (entry.award ? 'awarded' : 'no_award');
  const awardText = status === 'awarded' ? (entry.award || '') : '';
  const statusLabel = RESULT_STATUS_LABELS[status] || '';
  const eligible = Boolean(nextRound?.eligible);

  return {
    sourceType: 'versioned',
    versioned: true,
    schoolVerification: Boolean(entry.schoolVerification),
    personId: entry.personId,
    versionId: entry.versionId,
    applicationId: applicationId || null,
    applicationItemId: applicationItemId || null,
    sourceResultRightId: nextRound?.sourceResultRightId || null,
    targetId: entry.roundId,
    competitionId: entry.competitionId,
    competitionTitle: entry.competitionTitle,
    shortName: entry.shortName || entry.competitionTitle,
    competitionName: entry.competitionName || entry.competitionTitle,
    roundType: entry.roundType,
    round: entry.roundType === 'HEAT' ? 'HEAT ROUND' : entry.roundType === 'FINAL_X' ? 'FINAL X' : 'FINAL ROUND',
    year: entry.year,
    publishedAt: entry.publishedAt,
    examNumber: entry.no || '',
    candidateNo: entry.no || '',
    grade: entry.grade || '',
    gradeSortOrder: entry.gradeSortOrder ?? 999,
    school: entry.school || '',
    schoolName: entry.school || '',
    candidate: entry.name || '',
    candidateName: entry.name || '',
    candidateNameTh: '',
    format: entry.format || '',
    center: entry.center || '',
    status,
    statusLabel,
    award: awardText,
    eligibleForFinal: eligible,
    result: eligible ? 'pass' : 'not-passed',
    nextRound,
  };
}

export async function listVersionedPublishedResults(client, filters = {}) {
  // Pending entries NEVER appear publicly (or as published owner results) until a revised version resolves them!
  const conditions = ["e.status IN ('awarded','no_award','absent')"];
  const params = [];
  let joinOwner = '';

  if (filters.ownerId) {
    // Strictly require explicit admin-verified result_owners binding!
    params.push(filters.ownerId);
    joinOwner = `JOIN result_owners ro ON ro.exam_round_id = h.exam_round_id AND ro.person_id = e.person_id AND ro.active = true AND ro.user_id = $${params.length}`;
    if (filters.applicationId) {
      params.push(filters.applicationId);
      conditions.push(`ro.application_id = $${params.length}`);
    }
  } else {
    const visibleYearValues = await getEffectivePublicResultYearValues(client);
    if (!visibleYearValues.length) return [];
    params.push(visibleYearValues);
    conditions.push(`r.year = ANY($${params.length}::text[])`);
  }

  if (filters.examRoundId) {
    params.push(filters.examRoundId);
    conditions.push(`h.exam_round_id = $${params.length}`);
  }

  const competitionId = clean(filters.competitionId, 80).toLowerCase();
  if (competitionId && competitionId !== 'all') {
    params.push(competitionId);
    conditions.push(`r.competition_id = $${params.length}`);
  }

  const years = yearFilterValues(filters.year);
  if (years) {
    params.push(years);
    conditions.push(`r.year = ANY($${params.length}::text[])`);
  }

  const roundType = clean(filters.roundType, 32).toUpperCase();
  if (roundType && roundType !== 'ALL') {
    params.push(roundType);
    conditions.push(`r.round_type = $${params.length}`);
  }

  const grade = clean(filters.grade, 120);
  if (grade && grade.toLowerCase() !== 'all') {
    params.push(grade);
    conditions.push(`e.grade = $${params.length}`);
  }

  const candidateNo = clean(filters.candidateNo, 80);
  if (candidateNo) {
    params.push(candidateNo);
    conditions.push(`upper(trim(e.exam_no)) = upper(trim($${params.length}))`);
  }

  const q = clean(filters.q, 255);
  if (q) {
    params.push(`%${q}%`);
    const idx = params.length;
    conditions.push(`(e.exam_no ILIKE $${idx} OR e.name ILIKE $${idx} OR e.school ILIKE $${idx})`);
  }

  const ownerCols = filters.ownerId
    ? ', ro.application_id AS bound_application_id, ro.application_item_id AS bound_application_item_id'
    : ', NULL::uuid AS bound_application_id, NULL::uuid AS bound_application_item_id';

  const res = await client.query(
    `SELECT e.*, v.published_at, v.version_number,
            EXISTS (SELECT 1 FROM result_school_links l WHERE l.person_id=e.person_id AND l.exam_round_id=h.exam_round_id
              AND NOT EXISTS (SELECT 1 FROM result_owners o WHERE o.exam_round_id=l.exam_round_id AND o.person_id=l.person_id AND o.active)) school_verification,
            r.id AS round_id, r.competition_id, r.year, r.round_type, r.title AS round_title,
            c.short_name, c.name AS competition_name
            ${ownerCols}
     FROM result_heads h
     JOIN result_versions v ON v.id = h.current_version_id
     JOIN result_entries e ON e.version_id = v.id
     JOIN exam_rounds r ON r.id = h.exam_round_id
     JOIN competitions c ON c.id = r.competition_id
     ${joinOwner}
     WHERE ${conditions.join(' AND ')}
     ORDER BY v.published_at DESC, e.grade_sort_order, e.name, e.exam_no`,
    params,
  );

  if (!res.rowCount) return [];

  const personIds = [...new Set(res.rows.map((row) => row.person_id))];
  const [todayRes, rightsRes, targetRoundsRes] = await Promise.all([
    client.query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today"),
    client.query(
      `SELECT rr.id, rr.person_id, rr.source_round_id, rr.target_round_id, rr.target_round_type, rr.state,
              tr.title AS target_title, tr.open_date, tr.close_date
       FROM result_rights rr
       JOIN exam_rounds tr ON tr.id = rr.target_round_id
       WHERE rr.person_id = ANY($1::uuid[]) AND tr.active = true`,
      [personIds],
    ),
    client.query(
      `SELECT id, competition_id, year, round_type, title, open_date, close_date,
              schedule_confirmed, manual_open_override, final_manually_closed
       FROM exam_rounds
       WHERE active = true AND round_type IN ('FINAL','FINAL_X')`,
    ),
  ]);

  const today = dateOnly(todayRes.rows[0].today);
  const rightsByPerson = new Map();
  for (const r of rightsRes.rows) {
    rightsByPerson.set(r.person_id, [...(rightsByPerson.get(r.person_id) || []), r]);
  }

  return res.rows.map((row) => {
    const entry = {
      id: row.id,
      versionId: row.version_id,
      schoolVerification: row.school_verification,
      publishedAt: row.published_at,
      roundId: row.round_id,
      competitionId: row.competition_id,
      shortName: row.short_name,
      competitionName: row.competition_name,
      competitionTitle: row.round_title,
      year: row.year,
      roundType: row.round_type,
      personId: row.person_id,
      no: row.exam_no,
      name: row.name,
      school: row.school,
      grade: row.grade,
      gradeSortOrder: row.grade_sort_order,
      format: row.format || '',
      center: row.center || '',
      award: row.award || '',
      status: row.status,
      eligibleForNext: Boolean(row.eligible_for_next),
    };
    const nextRound = buildVersionedNextRound(entry, {
      today,
      rightsByPerson,
      activeTargetRounds: targetRoundsRes.rows,
    });
    return publicEntry(entry, {
      nextRound,
      applicationId: row.bound_application_id,
      applicationItemId: row.bound_application_item_id,
    });
  });
}

export async function listVersionedResultFilters(client, visibleYearValues) {
  if (!Array.isArray(visibleYearValues) || !visibleYearValues.length) {
    return { targets: [], grades: [] };
  }
  const [targetsRes, gradesRes] = await Promise.all([
    client.query(
      `SELECT h.exam_round_id AS target_id,
              r.competition_id, c.short_name, c.name AS competition_name, r.title AS competition_title,
              r.year, r.round_type, v.published_at,
              count(e.id) FILTER (WHERE e.status IN ('awarded','no_award','absent'))::int AS result_count
       FROM result_heads h
       JOIN result_versions v ON v.id = h.current_version_id
       JOIN exam_rounds r ON r.id = h.exam_round_id
       JOIN competitions c ON c.id = r.competition_id
       LEFT JOIN result_entries e ON e.version_id = v.id
       WHERE r.year = ANY($1::text[])
       GROUP BY h.exam_round_id, r.competition_id, c.short_name, c.name, r.title, r.year, r.round_type, v.published_at
       HAVING count(e.id) FILTER (WHERE e.status IN ('awarded','no_award','absent')) > 0
       ORDER BY v.published_at DESC, r.year DESC, c.short_name`,
      [visibleYearValues],
    ),
    client.query(
      `SELECT DISTINCT e.grade AS label, e.grade_sort_order AS sort_order
       FROM result_heads h
       JOIN result_entries e ON e.version_id = h.current_version_id
       JOIN exam_rounds r ON r.id = h.exam_round_id
       WHERE e.status IN ('awarded','no_award','absent')
         AND r.year = ANY($1::text[])
       ORDER BY e.grade_sort_order, e.grade`,
      [visibleYearValues],
    ),
  ]);
  return {
    targets: targetsRes.rows.map((row) => ({
      targetId: row.target_id,
      competitionId: row.competition_id,
      shortName: row.short_name || row.competition_title,
      competitionName: row.competition_name || row.competition_title,
      competitionTitle: row.competition_title,
      year: row.year,
      roundType: row.round_type,
      publishedAt: row.published_at,
      count: row.result_count,
    })),
    grades: gradesRes.rows.map((row) => ({ label: row.label, sortOrder: row.sort_order })),
  };
}
