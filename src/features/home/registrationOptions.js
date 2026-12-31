import { formatGregorianCompetitionYear } from '../../competitionDisplay.js';
import { getExamRoundType } from '../../examUtils.js';

export function getRegistrationOptions(catalog = [], finalYears = null) {
  const heat = [], final = [];
  for (const exam of catalog) {
    if (!exam.isOpen) continue;
    const type = getExamRoundType(exam);
    if (type === 'HEAT') { heat.push(exam); continue; }
    if (finalYears && !finalYears.includes(formatGregorianCompetitionYear(exam.year))) continue;
    if (type === 'FINAL' || (type === 'FINAL_X' && exam.competitionId === 'bbb')) final.push(exam);
  }
  return { heat, final };
}
