import { CANONICAL_GRADES, normalizeGradeKey } from './competitionGrades.js';

const NAME_PREFIX_REGEX = /^(?:(?:mr|mrs|ms|miss|master|dr|prof)\.?\s+|(?:ด\.ช\.|ด\.ญ\.|เด็กชาย|เด็กหญิง|น\.ส\.|นางสาว|นาย|นาง)\s*)+/iu;

const SHORT_GRADE_ALIASES = new Map([
  ['p1', 'PRIMARY 1'], ['p 1', 'PRIMARY 1'], ['prathom 1', 'PRIMARY 1'], ['ป.1', 'PRIMARY 1'], ['ป 1', 'PRIMARY 1'], ['grade 1', 'PRIMARY 1'], ['g1', 'PRIMARY 1'],
  ['p2', 'PRIMARY 2'], ['p 2', 'PRIMARY 2'], ['prathom 2', 'PRIMARY 2'], ['ป.2', 'PRIMARY 2'], ['ป 2', 'PRIMARY 2'], ['grade 2', 'PRIMARY 2'], ['g2', 'PRIMARY 2'],
  ['p3', 'PRIMARY 3'], ['p 3', 'PRIMARY 3'], ['prathom 3', 'PRIMARY 3'], ['ป.3', 'PRIMARY 3'], ['ป 3', 'PRIMARY 3'], ['grade 3', 'PRIMARY 3'], ['g3', 'PRIMARY 3'],
  ['p4', 'PRIMARY 4'], ['p 4', 'PRIMARY 4'], ['prathom 4', 'PRIMARY 4'], ['ป.4', 'PRIMARY 4'], ['ป 4', 'PRIMARY 4'], ['grade 4', 'PRIMARY 4'], ['g4', 'PRIMARY 4'],
  ['p5', 'PRIMARY 5'], ['p 5', 'PRIMARY 5'], ['prathom 5', 'PRIMARY 5'], ['ป.5', 'PRIMARY 5'], ['ป 5', 'PRIMARY 5'], ['grade 5', 'PRIMARY 5'], ['g5', 'PRIMARY 5'],
  ['p6', 'PRIMARY 6'], ['p 6', 'PRIMARY 6'], ['prathom 6', 'PRIMARY 6'], ['ป.6', 'PRIMARY 6'], ['ป 6', 'PRIMARY 6'], ['grade 6', 'PRIMARY 6'], ['g6', 'PRIMARY 6'],
  ['s1', 'SECONDARY 1'], ['s 1', 'SECONDARY 1'], ['m1', 'SECONDARY 1'], ['m 1', 'SECONDARY 1'], ['ม.1', 'SECONDARY 1'], ['ม 1', 'SECONDARY 1'], ['grade 7', 'SECONDARY 1'], ['g7', 'SECONDARY 1'],
  ['s2', 'SECONDARY 2'], ['s 2', 'SECONDARY 2'], ['m2', 'SECONDARY 2'], ['m 2', 'SECONDARY 2'], ['ม.2', 'SECONDARY 2'], ['ม 2', 'SECONDARY 2'], ['grade 8', 'SECONDARY 2'], ['g8', 'SECONDARY 2'],
  ['s3', 'SECONDARY 3'], ['s 3', 'SECONDARY 3'], ['m3', 'SECONDARY 3'], ['m 3', 'SECONDARY 3'], ['ม.3', 'SECONDARY 3'], ['ม 3', 'SECONDARY 3'], ['grade 9', 'SECONDARY 3'], ['g9', 'SECONDARY 3'],
  ['ss', 'SENIOR SECONDARY'], ['senior', 'SENIOR SECONDARY'], ['s4', 'SENIOR SECONDARY'], ['s5', 'SENIOR SECONDARY'], ['s6', 'SENIOR SECONDARY'],
  ['m4', 'SENIOR SECONDARY'], ['m5', 'SENIOR SECONDARY'], ['m6', 'SENIOR SECONDARY'],
  ['ม.4', 'SENIOR SECONDARY'], ['ม.5', 'SENIOR SECONDARY'], ['ม.6', 'SENIOR SECONDARY'],
  ['p2 - scratch', 'PRIMARY 2 - Scratch'], ['p3 - scratch', 'PRIMARY 3 - Scratch'], ['p4 - scratch', 'PRIMARY 4 - Scratch'],
  ['p5 - blockly', 'PRIMARY 5 - Blockly'], ['p6 - blockly', 'PRIMARY 6 - Blockly'], ['s1 - blockly', 'SECONDARY 1 - Blockly'],
  ['s2 - python', 'SECONDARY 2 - Python'], ['s3 - python', 'SECONDARY 3 - Python'], ['ss - python', 'SENIOR SECONDARY - Python'],
]);

const CANONICAL_KEY_TO_LABEL = new Map(CANONICAL_GRADES.map((g) => [normalizeGradeKey(g.label), g.label]));

export function normalizeResultText(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');
}

export function normalizeResultNumber(value) {
  return String(value ?? '').normalize('NFKC').trim().toUpperCase();
}

export function normalizeResultName(value) {
  const cleaned = String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const stripped = cleaned.replace(NAME_PREFIX_REGEX, '').trim();
  return stripped.toLocaleLowerCase('en');
}

export function canonicalGradeLabel(value) {
  const key = normalizeGradeKey(value);
  if (!key) return '';
  if (CANONICAL_KEY_TO_LABEL.has(key)) return CANONICAL_KEY_TO_LABEL.get(key);
  if (SHORT_GRADE_ALIASES.has(key)) return SHORT_GRADE_ALIASES.get(key);
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function normalizeResultGrade(value) {
  return normalizeGradeKey(canonicalGradeLabel(value));
}

function normalizeFormatKey(value) {
  const text = normalizeResultText(value);
  if (!text) return '';
  if (text.includes('online') || text.includes('ออนไลน์')) return 'online';
  if (text.includes('paper') || text.includes('onsite') || text.includes('กระดาษ')) return 'paper';
  return text;
}

function identityKey(row) {
  return `${normalizeResultName(row.name)}\u001f${normalizeResultText(row.school)}\u001f${normalizeResultGrade(row.grade)}`;
}

function schoolGradeKey(row) {
  return `${normalizeResultText(row.school)}\u001f${normalizeResultGrade(row.grade)}`;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 3) return 4;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function isCloseName(a, b) {
  const na = normalizeResultName(a);
  const nb = normalizeResultName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ta = na.split(' ').filter(Boolean);
  const tb = nb.split(' ').filter(Boolean);
  if (ta.length >= 2 && ta.length === tb.length && [...ta].sort().join(' ') === [...tb].sort().join(' ')) return true;
  const maxDist = Math.min(na.length, nb.length) >= 6 ? 2 : 1;
  return levenshtein(na, nb) <= maxDist;
}

function compareFields(rosterRow, awardRow) {
  const diffs = [];
  if (normalizeResultName(rosterRow.name) !== normalizeResultName(awardRow.name)) diffs.push('name');
  if (normalizeResultText(rosterRow.school) !== normalizeResultText(awardRow.school)) diffs.push('school');
  if (normalizeResultGrade(rosterRow.grade) !== normalizeResultGrade(awardRow.grade)) diffs.push('grade');
  if (rosterRow.format && awardRow.format && normalizeFormatKey(rosterRow.format) !== normalizeFormatKey(awardRow.format)) diffs.push('format');
  if (rosterRow.center && awardRow.center && normalizeResultText(rosterRow.center) !== normalizeResultText(awardRow.center)) diffs.push('center');
  return diffs;
}

const KIND_PRIORITY = { duplicate: 0, conflict: 1, suggested: 2, unmatched: 3, exact: 4 };

export function matchRows(roster = [], awards = []) {
  const rosterList = Array.isArray(roster) ? roster : [];
  const awardList = Array.isArray(awards) ? awards : [];

  const rosterByNo = new Map();
  const awardByNo = new Map();
  const rosterByIdentity = new Map();
  const awardByIdentity = new Map();

  for (const row of rosterList) {
    const no = normalizeResultNumber(row.no);
    const idKey = identityKey(row);
    if (!rosterByNo.has(no)) rosterByNo.set(no, []);
    rosterByNo.get(no).push(row);
    if (!rosterByIdentity.has(idKey)) rosterByIdentity.set(idKey, []);
    rosterByIdentity.get(idKey).push(row);
  }
  for (const row of awardList) {
    const no = normalizeResultNumber(row.no);
    const idKey = identityKey(row);
    if (!awardByNo.has(no)) awardByNo.set(no, []);
    awardByNo.get(no).push(row);
    if (!awardByIdentity.has(idKey)) awardByIdentity.set(idKey, []);
    awardByIdentity.get(idKey).push(row);
  }

  const cases = [];
  const usedRoster = new Set();
  const usedAward = new Set();

  // 1) Group collisions / duplicates FIRST (same exam number within a side OR same person identity within a side).
  const dupNos = new Set();
  for (const [no, rows] of rosterByNo.entries()) if (rows.length > 1) dupNos.add(no);
  for (const [no, rows] of awardByNo.entries()) if (rows.length > 1) dupNos.add(no);

  const dupIdentities = new Set();
  for (const [key, rows] of rosterByIdentity.entries()) if (rows.length > 1) dupIdentities.add(key);
  for (const [key, rows] of awardByIdentity.entries()) if (rows.length > 1) dupIdentities.add(key);

  // Connected-component closure over duplicate exam numbers & duplicate identities so no colliding row slips into exact!
  const rosterById = new Map(rosterList.map((r) => [r.id, r]));
  const awardById = new Map(awardList.map((a) => [a.id, a]));

  const seedRows = [
    ...rosterList.filter((r) => dupNos.has(normalizeResultNumber(r.no)) || dupIdentities.has(identityKey(r))),
    ...awardList.filter((a) => dupNos.has(normalizeResultNumber(a.no)) || dupIdentities.has(identityKey(a))),
  ];

  const visitedSeeds = new Set();
  for (const seed of seedRows) {
    const seedKey = `${seed.side || (rosterById.has(seed.id) ? 'roster' : 'awards')}:${seed.id}`;
    if (visitedSeeds.has(seedKey)) continue;

    const compRoster = new Set();
    const compAward = new Set();
    const reasons = new Set();
    const queue = [seed];
    visitedSeeds.add(seedKey);

    const seenNumbers = new Set(), seenIdentities = new Set();
    for (let index=0; index<queue.length; index++) {
      const cur = queue[index];
      const isRoster = rosterById.has(cur.id);
      if (isRoster) compRoster.add(cur.id);
      else compAward.add(cur.id);

      const no = normalizeResultNumber(cur.no);
      const idKey = identityKey(cur);
      if (dupNos.has(no)) reasons.add(`พบเลขประจำตัวสอบซ้ำ (${cur.no})`);
      if (dupIdentities.has(idKey)) reasons.add(`พบชื่อ โรงเรียน และระดับชั้นซ้ำ (${cur.name})`);

      const neighbors = [];
      if (!seenNumbers.has(no)) {
        seenNumbers.add(no);
        neighbors.push(...(rosterByNo.get(no) || []), ...(awardByNo.get(no) || []));
      }
      if (dupIdentities.has(idKey) && !seenIdentities.has(idKey)) {
        seenIdentities.add(idKey);
        neighbors.push(...(rosterByIdentity.get(idKey) || []), ...(awardByIdentity.get(idKey) || []));
      }
      for (const n of neighbors) {
        const nSide = rosterById.has(n.id) ? 'roster' : 'awards';
        const nk = `${nSide}:${n.id}`;
        if (!visitedSeeds.has(nk)) {
          visitedSeeds.add(nk);
          queue.push(n);
        }
      }
    }

    const rIds = [...compRoster].filter((id) => !usedRoster.has(id));
    const aIds = [...compAward].filter((id) => !usedAward.has(id));
    if (rIds.length || aIds.length) {
      rIds.forEach((id) => usedRoster.add(id));
      aIds.forEach((id) => usedAward.add(id));
      cases.push({
        id: `dup:${rIds.join(',')}|${aIds.join(',')}`,
        kind: 'duplicate',
        rosterIds: rIds,
        awardIds: aIds,
        reasons: [...reasons],
        diffs: [],
      });
    }
  }

  // 2) Unique exam number matching -> exact OR conflict (with swapped-number detection!)
  for (const r of rosterList) {
    if (usedRoster.has(r.id)) continue;
    const no = normalizeResultNumber(r.no);
    const matchingAwards = (awardByNo.get(no) || []).filter((a) => !usedAward.has(a.id));
    if (matchingAwards.length !== 1) continue;
    const a = matchingAwards[0];
    const diffs = compareFields(r, a);
    usedRoster.add(r.id);
    usedAward.add(a.id);

    if (diffs.length === 0) {
      cases.push({
        id: `exact:${r.id}|${a.id}`,
        kind: 'exact',
        rosterIds: [r.id],
        awardIds: [a.id],
        reasons: ['เลขประจำตัวสอบและข้อมูลผู้เข้าสอบตรงกันครบถ้วน'],
        diffs: [],
      });
    } else {
      // Check if r's identity matches another award row (potential swapped exam numbers!)
      const otherIdentityAwards = (awardByIdentity.get(identityKey(r)) || []).filter((other) => other.id !== a.id);
      const reasons = otherIdentityAwards.length
        ? ['เลขประจำตัวสอบตรงกันแต่ข้อมูลไม่ตรง (อาจสลับเลขกับผู้เข้าสอบรายอื่น)']
        : ['เลขประจำตัวสอบตรงกันแต่รายละเอียดไม่ตรงกัน'];
      cases.push({
        id: `conflict:${r.id}|${a.id}`,
        kind: 'conflict',
        rosterIds: [r.id],
        awardIds: [a.id],
        reasons,
        diffs,
      });
    }
  }

  // 3) Suggested matches on remaining unmatched rows (DIFFERENT exam numbers, NEVER auto-confirmed!)
  // 3a) Exact normalized (name, school, grade) 1-to-1
  const remRosterByIdentity = new Map();
  const remAwardByIdentity = new Map();
  for (const r of rosterList) {
    if (usedRoster.has(r.id)) continue;
    const k = identityKey(r);
    remRosterByIdentity.set(k, [...(remRosterByIdentity.get(k) || []), r]);
  }
  for (const a of awardList) {
    if (usedAward.has(a.id)) continue;
    const k = identityKey(a);
    remAwardByIdentity.set(k, [...(remAwardByIdentity.get(k) || []), a]);
  }

  for (const [k, rRows] of remRosterByIdentity.entries()) {
    const aRows = remAwardByIdentity.get(k) || [];
    if (!aRows.length) continue;
    if (rRows.length === 1 && aRows.length === 1) {
      const [r] = rRows;
      const [a] = aRows;
      usedRoster.add(r.id);
      usedAward.add(a.id);
      cases.push({
        id: `suggested:${r.id}|${a.id}`,
        kind: 'suggested',
        rosterIds: [r.id],
        awardIds: [a.id],
        reasons: ['เลขประจำตัวสอบต่างกัน แต่ชื่อ โรงเรียน และระดับชั้นตรงกัน'],
        diffs: ['no', ...compareFields(r, a)],
      });
    } else {
      // Ambiguous multi-candidate match -> duplicate group, NEVER pick first!
      const rIds = rRows.map((x) => x.id);
      const aIds = aRows.map((x) => x.id);
      rIds.forEach((id) => usedRoster.add(id));
      aIds.forEach((id) => usedAward.add(id));
      cases.push({
        id: `dup:${rIds.join(',')}|${aIds.join(',')}`,
        kind: 'duplicate',
        rosterIds: rIds,
        awardIds: aIds,
        reasons: ['พบผู้เข้าสอบที่ชื่อ โรงเรียน และระดับชั้นตรงกันหลายราย'],
        diffs: ['no'],
      });
    }
  }

  // 3b) Fuzzy name match within SAME (school, grade) — strictly unique 1-to-1 only!
  const remRosters = rosterList.filter((r) => !usedRoster.has(r.id));
  const remAwards = awardList.filter((a) => !usedAward.has(a.id));
  const awardsBySG = new Map();
  for (const a of remAwards) {
    const k = schoolGradeKey(a);
    if (!awardsBySG.has(k)) awardsBySG.set(k, []);
    awardsBySG.get(k).push(a);
  }

  const candidatePairs = [];
  for (const r of remRosters) {
    const pool = awardsBySG.get(schoolGradeKey(r)) || [];
    const close = pool.filter((a) => isCloseName(r.name, a.name));
    if (close.length === 1) {
      candidatePairs.push({ r, a: close[0] });
    }
  }
  // Ensure each award is also uniquely matched by at most 1 roster row
  const awardRefCount = new Map();
  for (const p of candidatePairs) {
    awardRefCount.set(p.a.id, (awardRefCount.get(p.a.id) || 0) + 1);
  }
  for (const { r, a } of candidatePairs) {
    if (usedRoster.has(r.id) || usedAward.has(a.id)) continue;
    if (awardRefCount.get(a.id) !== 1) continue;
    usedRoster.add(r.id);
    usedAward.add(a.id);
    cases.push({
      id: `suggested:${r.id}|${a.id}`,
      kind: 'suggested',
      rosterIds: [r.id],
      awardIds: [a.id],
      reasons: ['ชื่อใกล้เคียงในโรงเรียนและระดับชั้นเดียวกัน (โปรดตรวจสอบก่อนยืนยัน)'],
      diffs: ['no', ...compareFields(r, a)],
    });
  }

  // 4) Remaining unmatched single-side rows
  for (const r of rosterList) {
    if (usedRoster.has(r.id)) continue;
    cases.push({
      id: `unmatched-r:${r.id}`,
      kind: 'unmatched',
      rosterIds: [r.id],
      awardIds: [],
      reasons: ['พบเฉพาะในไฟล์รายชื่อสอบจริง (ยังไม่มีผลรางวัล)'],
      diffs: [],
    });
  }
  for (const a of awardList) {
    if (usedAward.has(a.id)) continue;
    cases.push({
      id: `unmatched-a:${a.id}`,
      kind: 'unmatched',
      rosterIds: [],
      awardIds: [a.id],
      reasons: ['พบเฉพาะในไฟล์ผลรางวัล (ไม่พบในไฟล์รายชื่อสอบจริง)'],
      diffs: [],
    });
  }

  cases.sort((left, right) => KIND_PRIORITY[left.kind] - KIND_PRIORITY[right.kind] || left.id.localeCompare(right.id));
  return cases;
}
