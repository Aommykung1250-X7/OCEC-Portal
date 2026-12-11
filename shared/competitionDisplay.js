export const EXAM_ROUND_LABELS = { HEAT: 'HEAT ROUND', FINAL: 'FINAL ROUND', FINAL_X: 'FINAL X' };

export function getExamRoundType(exam) {
  if (exam.roundType) return exam.roundType;
  const round = String(exam.round || '').toUpperCase();
  if (round.includes('FINAL X') || round.includes('FINAL_X')) return 'FINAL_X';
  if (round.includes('FINAL')) return 'FINAL';
  return 'HEAT';
}

export function formatGregorianCompetitionYear(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year <= 0) return '';
  return String(year >= 2400 ? year - 543 : year);
}

export function compareCompetitionYearsDescending(left, right) {
  return Number(formatGregorianCompetitionYear(right)) - Number(formatGregorianCompetitionYear(left));
}

export function formatCompetitionRoundTitle(name, exam) {
  if (!exam) return name;
  const type = getExamRoundType(exam);
  const round = EXAM_ROUND_LABELS[type] || type.replaceAll('_', ' ');
  return [name, round, formatGregorianCompetitionYear(exam.year)].filter(Boolean).join(' ');
}
