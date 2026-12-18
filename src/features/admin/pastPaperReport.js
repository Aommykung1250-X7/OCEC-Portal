import { getPastPaperCompetitionId } from '../../../shared/pastPapers.js';
import { getApplicationRoundType } from '../applications/applicationUtils.js';

export const paperRoundLabels = { HEAT: 'HEAT', FINAL: 'FINAL', FINAL_X: 'FINAL X' };

export function pastPaperReport(applications, competitionCatalog, examCatalog, year) {
  const labels = new Map(competitionCatalog.map(item => [item.id, item.short || item.name]));
  const exams = new Set();
  for (const round of examCatalog) {
    if (year === 'all' || round.year === year) exams.add(labels.get(round.competitionId) || round.title);
  }
  const rows = [];
  for (const application of applications) {
    const competitions = application.competitions || [];
    for (const item of competitions) exams.add(item.short || item.name);
    for (const paper of application.pastPapers || []) {
      const id = getPastPaperCompetitionId(paper, competitionCatalog);
      const item = id ? competitions.find(entry => entry.id === id)
        : competitions.length === 1 ? competitions[0] : null;
      const exam = item?.short || labels.get(id) || item?.name || id?.toUpperCase() || 'ไม่ระบุรายการสอบ';
      const round = item?.roundType || getApplicationRoundType(application);
      exams.add(exam);
      rows.push({ application, paper, exam, round, grade: item?.grade || competitions[0]?.grade, quantity: 1 });
    }
  }
  return { rows, exams: [...exams].filter(Boolean).sort() };
}

export function summarizePapers(rows, exams) {
  const totals = new Map(exams.map(exam => [exam, { exam, sets: 0, total: 0 }]));
  for (const { exam, paper, quantity } of rows) {
    const group = totals.get(exam);
    group.sets += quantity;
    group.total += quantity * Number(paper.fee || 0);
  }
  return [...totals.values()];
}
