import { isEligibleForNextRound, nextExamRoundType } from './examProgression.js';
import { review } from './resultDecisions.js';
import { normalizeResultGrade, normalizeResultName, normalizeResultNumber, normalizeResultText } from './resultMatching.js';

const COMPARED_FIELDS = ['no', 'name', 'school', 'grade', 'format', 'center', 'award', 'status'];

function fieldDiff(prevEntry, nextEntry) {
  const diff = {};
  for (const field of COMPARED_FIELDS) {
    const before = prevEntry?.[field] ?? '';
    const after = nextEntry?.[field] ?? '';
    if (String(before) !== String(after)) {
      diff[field] = { before, after };
    }
  }
  return diff;
}

export function summarize(draft, previous = null, round = {}) {
  const competitionId = round?.competitionId || draft?.competitionId || '';
  const roundType = round?.roundType || draft?.roundType || 'HEAT';
  const hasNextRound = Boolean(nextExamRoundType(competitionId, roundType));

  const reviewed = review(draft, draft?.decisions || []);
  const allRows = Array.isArray(draft?.rows) ? draft.rows : [];
  const sourceRosterRows = allRows.filter((r) => r.side === 'roster').length;
  const sourceAwardRows = allRows.filter((r) => r.side === 'awards').length;

  const entries = reviewed.entries.map((entry) => {
    const eligibleForNext = Boolean(
      entry.status === 'awarded'
      && hasNextRound
      && isEligibleForNextRound(entry.award, competitionId, roundType),
    );
    return {
      ...entry,
      eligibleForNext,
    };
  });

  const byAward = {};
  let awarded = 0;
  let noAward = 0;
  let absent = 0;
  let pending = 0;
  let eligible = 0;
  let special = 0;
  let edited = 0;

  for (const entry of entries) {
    if (entry.special) special += 1;
    if (entry.edited) edited += 1;

    if (entry.status === 'pending') {
      pending += 1;
      continue;
    }
    if (entry.status === 'awarded') {
      awarded += 1;
      const key = String(entry.award || '').trim().toUpperCase();
      if (key) byAward[key] = (byAward[key] || 0) + 1;
      if (entry.eligibleForNext) eligible += 1;
    } else if (entry.status === 'no_award') {
      noAward += 1;
    } else if (entry.status === 'absent') {
      absent += 1;
    }
  }

  // Real people count excludes pending & excluded (per acceptance spec: awarded + noAward + absent === total)
  const total = awarded + noAward + absent;
  const counts = {
    sourceRosterRows,
    sourceAwardRows,
    total,
    awarded,
    noAward,
    absent,
    pending,
    excluded: reviewed.excluded.length,
    eligible,
    special,
    edited,
    byAward,
  };

  // Compute version diff against previous published version (by personId)
  const added = [];
  const removed = [];
  const changed = [];

  if (previous && Array.isArray(previous.entries)) {
    const prevByPerson = new Map(previous.entries.map((e) => [e.personId, e]));
    const nextByPerson = new Map(entries.map((e) => [e.personId, e]));

    for (const nextEntry of entries) {
      const prevEntry = prevByPerson.get(nextEntry.personId);
      if (!prevEntry) {
        added.push({
          personId: nextEntry.personId,
          no: nextEntry.no,
          name: nextEntry.name,
          school: nextEntry.school,
          grade: nextEntry.grade,
          award: nextEntry.award || '',
          status: nextEntry.status,
          eligibleForNext: nextEntry.eligibleForNext,
        });
      } else {
        const diff = fieldDiff(prevEntry, nextEntry);
        const prevEligible = Boolean(prevEntry.eligibleForNext ?? (prevEntry.status === 'awarded' && hasNextRound && isEligibleForNextRound(prevEntry.award, competitionId, roundType)));
        if (prevEligible !== nextEntry.eligibleForNext) {
          diff.eligibleForNext = { before: prevEligible, after: nextEntry.eligibleForNext };
        }
        if (Object.keys(diff).length > 0) {
          changed.push({
            personId: nextEntry.personId,
            no: nextEntry.no,
            name: nextEntry.name,
            diff,
            before: prevEntry,
            after: nextEntry,
          });
        }
      }
    }

    for (const prevEntry of previous.entries) {
      if (!nextByPerson.has(prevEntry.personId)) {
        removed.push({
          personId: prevEntry.personId,
          no: prevEntry.no,
          name: prevEntry.name,
          school: prevEntry.school,
          grade: prevEntry.grade,
          award: prevEntry.award || '',
          status: prevEntry.status,
        });
      }
    }
  }

  return {
    counts,
    changes: { added, removed, changed },
    issues: reviewed.issues,
    entries,
    excluded: reviewed.excluded,
    cases: reviewed.cases,
  };
}

export function isSamePersonCandidate(prevEntry, nextEntry) {
  return normalizeResultNumber(prevEntry.no) === normalizeResultNumber(nextEntry.no)
    && normalizeResultName(prevEntry.name) === normalizeResultName(nextEntry.name)
    && normalizeResultText(prevEntry.school) === normalizeResultText(nextEntry.school)
    && normalizeResultGrade(prevEntry.grade) === normalizeResultGrade(nextEntry.grade);
}
