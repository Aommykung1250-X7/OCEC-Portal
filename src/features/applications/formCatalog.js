import { getCompetitionGradeLabels } from "../../../shared/competitionGrades.js";

export const FORM_COMPETITIONS = [
  { id: "bbb", short: "BBB", name: "Big Bay Bei (BBB)", subject: "Mathematics", grades: getCompetitionGradeLabels("bbb") },
  { id: "hkiso", short: "HKISO", name: "HKISO", subject: "Science", grades: getCompetitionGradeLabels("hkiso") },
  { id: "hkico", short: "HKICO", name: "HKICO", subject: "Computer", grades: getCompetitionGradeLabels("hkico") },
];

export const DEFAULT_GRADE_CATALOG = [...new Set(FORM_COMPETITIONS.flatMap((competition) => competition.grades))];

export const FORM_PAST_PAPER_GROUPS = [
  { id: "timo", title: "TIMO Past Papers", items: [] },
  { id: "hkimo", title: "HKIMO Past Papers", items: [] },
  { id: "hkiso", title: "HKISO Past Papers", items: [
    { id: "hkiso-2023", competitionId: "hkiso", paperRoundType: "HEAT", paperYear: 2023, title: "HKISO Heat Round 2023–2024", detail: "English Version", price: 200 },
    { id: "hkiso-2024", competitionId: "hkiso", paperRoundType: "HEAT", paperYear: 2024, title: "HKISO Heat Round 2024–2025", detail: "English Version", price: 200 },
  ] },
  { id: "hkico", title: "HKICO Past Papers", items: [
    { id: "hkico-2023", competitionId: "hkico", paperRoundType: "HEAT", paperYear: 2023, title: "HKICO Heat Round 2023–2024", detail: "English Version", price: 250 },
    { id: "hkico-2024", competitionId: "hkico", paperRoundType: "HEAT", paperYear: 2024, title: "HKICO Heat Round 2024–2025", detail: "English Version", price: 250 },
  ] },
  { id: "bbb", title: "Big Bay Bei Past Papers", items: [
    { id: "bbb-2024", competitionId: "bbb", paperRoundType: "HEAT", paperYear: 2024, title: "Qualifier Round 2024", detail: "PDF English + Thai · Thai VDO", price: 250 },
    { id: "bbb-2025", competitionId: "bbb", paperRoundType: "HEAT", paperYear: 2025, title: "Qualifier Round 2025", detail: "PDF English + Thai · Thai VDO", price: 250 },
    { id: "bbb-2026", competitionId: "bbb", paperRoundType: "HEAT", paperYear: 2026, title: "Qualifier Round 2026", detail: "PDF English + Thai · Thai VDO", price: 250 },
  ] },
];

export const DEMO_PAST_PAPERS = FORM_PAST_PAPER_GROUPS.flatMap((group) => group.items.map((item) => ({
  id: item.id,
  competitionId: item.competitionId,
  paperRoundType: item.paperRoundType,
  paperYear: item.paperYear,
  group: group.title,
  title: item.title,
  detail: item.detail,
  name: item.detail ? `${item.title} — ${item.detail}` : item.title,
  price: item.price,
  active: true,
  archived: false,
})));

export const DEMO_PAST_PAPER_SALE_SETTINGS = [
  {
    academicYear: "2026",
    registrationRoundType: "HEAT",
    paperIds: DEMO_PAST_PAPERS.map((paper) => paper.id),
  },
];
