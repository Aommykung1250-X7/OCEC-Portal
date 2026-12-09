import { getExamRoundType } from './examUtils.js';

const COMPETITION_META = {
  timo: {
    short: 'TIMO',
    englishName: 'Thailand International Mathematical Olympiad',
  },
  bbb: {
    short: 'BBB',
    englishName: 'Big Bay Bei Mathematical Olympiad',
  },
  hkimo: {
    short: 'HKIMO',
    englishName: 'Hong Kong International Mathematical Olympiad',
  },
  hkiso: {
    short: 'HKISO',
    englishName: 'Hong Kong International Science Olympiad',
  },
  hkico: {
    short: 'HKICO',
    englishName: 'Hong Kong International Computational Olympiad',
  },
};

export function getCompetitionDisplayMeta(exam, competition) {
  const id = String(exam?.competitionId || competition?.id || '').toLowerCase();
  const known = COMPETITION_META[id];
  const short = competition?.short || known?.short || (exam?.title || competition?.name || 'OCEC').split(/\s+/)[0];
  const name = known?.englishName || competition?.name || exam?.title || short;
  const featuredName = known?.englishName || exam?.description || name;
  return { id, short, name, featuredName };
}

export function formatGregorianCompetitionYear(value) {
  const year = Number(value);
  if (!Number.isInteger(year) || year <= 0) return '';
  return String(year >= 2400 ? year - 543 : year);
}

export function formatCompetitionRoundTitle(short, exam) {
  if (!exam) return short;
  const round = getExamRoundType(exam).replaceAll('_', ' ');
  return [short, round, formatGregorianCompetitionYear(exam.year)].filter(Boolean).join(' ');
}
