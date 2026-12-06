export const CANONICAL_GRADES = Object.freeze([
  { id: 'grade-1', label: 'PRIMARY 1', sortOrder: 1 },
  { id: 'grade-2', label: 'PRIMARY 2', sortOrder: 2 },
  { id: 'grade-3', label: 'PRIMARY 3', sortOrder: 3 },
  { id: 'grade-4', label: 'PRIMARY 4', sortOrder: 4 },
  { id: 'grade-5', label: 'PRIMARY 5', sortOrder: 5 },
  { id: 'grade-6', label: 'PRIMARY 6', sortOrder: 6 },
  { id: 'grade-7', label: 'SECONDARY 1', sortOrder: 7 },
  { id: 'grade-8', label: 'SECONDARY 2', sortOrder: 8 },
  { id: 'grade-9', label: 'SECONDARY 3', sortOrder: 9 },
  { id: 'grade-10', label: 'SENIOR SECONDARY', sortOrder: 10 },
  { id: 'grade-11', label: 'PRIMARY 2 - Scratch', sortOrder: 11 },
  { id: 'grade-12', label: 'PRIMARY 3 - Scratch', sortOrder: 12 },
  { id: 'grade-13', label: 'PRIMARY 4 - Scratch', sortOrder: 13 },
  { id: 'grade-14', label: 'PRIMARY 5 - Blockly', sortOrder: 14 },
  { id: 'grade-15', label: 'PRIMARY 6 - Blockly', sortOrder: 15 },
  { id: 'grade-16', label: 'SECONDARY 1 - Blockly', sortOrder: 16 },
  { id: 'grade-17', label: 'SECONDARY 2 - Python', sortOrder: 17 },
  { id: 'grade-18', label: 'SECONDARY 3 - Python', sortOrder: 18 },
  { id: 'grade-19', label: 'SENIOR SECONDARY - Python', sortOrder: 19 },
]);

const STANDARD_P1_TO_SS = Object.freeze([
  'grade-1', 'grade-2', 'grade-3', 'grade-4', 'grade-5', 'grade-6',
  'grade-7', 'grade-8', 'grade-9', 'grade-10',
]);

const STANDARD_P2_TO_SS = Object.freeze([
  'grade-2', 'grade-3', 'grade-4', 'grade-5', 'grade-6',
  'grade-7', 'grade-8', 'grade-9', 'grade-10',
]);

const HKICO_P2_TO_SS = Object.freeze([
  'grade-11', 'grade-12', 'grade-13', 'grade-14', 'grade-15',
  'grade-16', 'grade-17', 'grade-18', 'grade-19',
]);

export const COMPETITION_GRADE_IDS = Object.freeze({
  bbb: STANDARD_P1_TO_SS,
  timo: STANDARD_P1_TO_SS,
  hkimo: STANDARD_P1_TO_SS,
  hkiso: STANDARD_P2_TO_SS,
  hkico: HKICO_P2_TO_SS,
});

const GRADE_BY_ID = new Map(CANONICAL_GRADES.map((grade) => [grade.id, grade]));

export function normalizeGradeKey(label) {
  return String(label || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s*[—–-]\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const CANONICAL_BY_KEY = new Map(CANONICAL_GRADES.map((grade) => [normalizeGradeKey(grade.label), grade]));

export function canonicalGradeForLabel(label) {
  return CANONICAL_BY_KEY.get(normalizeGradeKey(label)) || null;
}

export function getCompetitionGradeIds(competitionId) {
  const key = String(competitionId || '').trim().toLowerCase();
  return [...(COMPETITION_GRADE_IDS[key] || STANDARD_P1_TO_SS)];
}

export function getCompetitionGradeLabels(competitionId) {
  return getCompetitionGradeIds(competitionId)
    .map((id) => GRADE_BY_ID.get(id)?.label)
    .filter(Boolean);
}

export function getCompetitionGradeEntries(competitionId) {
  return getCompetitionGradeIds(competitionId)
    .map((id) => GRADE_BY_ID.get(id))
    .filter(Boolean);
}
