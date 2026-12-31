import { expandAcademicYearValues } from './publicVisibility.js';

const normalizeName = value => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function matchesFinalIdentity(entry, userId, candidateName) {
  const name = normalizeName(candidateName);
  return Boolean(userId && name && (!entry.user_id || entry.user_id === userId) && normalizeName(entry.name) === name);
}

// Reject ambiguous numbers even if a name could distinguish two records.
export async function currentResultByNumber(client, competitionId, year, source, number) {
  const {rows} = await client.query(`SELECT e.person_id,e.name,e.grade,e.award,e.status,e.eligible_for_next,
      h.current_version_id,h.exam_round_id,btrim(e.exam_no) AS number,o.user_id
    FROM exam_rounds r JOIN result_heads h ON h.exam_round_id=r.id
    JOIN result_entries e ON e.version_id=h.current_version_id AND e.exam_round_id=r.id
    LEFT JOIN result_owners o ON o.exam_round_id=r.id AND o.person_id=e.person_id AND o.active
    WHERE r.active AND r.competition_id=$1 AND r.year=ANY($2::text[]) AND r.round_type=$3
      AND btrim(e.exam_no)=$4 LIMIT 2`,[competitionId,expandAcademicYearValues([year]),source,number]);
  return rows.length === 1 ? rows[0] : null;
}
