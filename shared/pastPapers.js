const CANONICAL_COMPETITIONS = [
  { id: "bbb", short: "BBB", name: "Big Bay Bei (BBB)" },
  { id: "timo", short: "TIMO", name: "TIMO" },
  { id: "hkimo", short: "HKIMO", name: "HKIMO" },
  { id: "hkiso", short: "HKISO", name: "HKISO" },
  { id: "hkico", short: "HKICO", name: "HKICO" },
];

export const COMPETITION_PAST_PAPER_GROUP_TITLES = {
  bbb: "Big Bay Bei Past Papers",
  timo: "TIMO Past Papers",
  hkimo: "HKIMO Past Papers",
  hkiso: "HKISO Past Papers",
  hkico: "HKICO Past Papers",
};

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasWholeWordToken(text, token) {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return false;
  const regex = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(cleanToken)}(?=$|[^\\p{L}\\p{N}])`, "iu");
  return regex.test(String(text || ""));
}

function normalizedCompetitionList(competitionCatalog = []) {
  const byId = new Map();
  for (const item of CANONICAL_COMPETITIONS) {
    byId.set(item.id, item);
  }
  for (const comp of competitionCatalog || []) {
    const id = String(comp?.id || "").trim().toLowerCase();
    if (!id) continue;
    const short = String(comp?.short ?? comp?.short_name ?? comp?.name ?? id).trim();
    byId.set(id, { id, short, name: String(comp?.name || short).trim() });
  }
  return [...byId.values()];
}

export function matchCompetitionIdByShortName(text, competitionCatalog = []) {
  const rawText = String(text || "").trim();
  if (!rawText) return null;
  const competitions = normalizedCompetitionList(competitionCatalog);
  const candidates = [];
  for (const comp of competitions) {
    if (comp.short) candidates.push({ id: comp.id, token: comp.short });
    if (comp.id && comp.id.toLowerCase() !== comp.short.toLowerCase()) {
      candidates.push({ id: comp.id, token: comp.id });
    }
  }
  candidates.push({ id: "bbb", token: "Big Bay Bei" });
  candidates.sort((left, right) => right.token.length - left.token.length);

  for (const candidate of candidates) {
    if (hasWholeWordToken(rawText, candidate.token)) {
      return candidate.id;
    }
  }
  return null;
}

export function getPastPaperCompetitionId(paper, competitionCatalog = []) {
  if (!paper) return null;
  const explicitId = String(paper?.competitionId ?? paper?.competition_id ?? "").trim().toLowerCase();
  const titleText = String(paper?.title || paper?.name || "").trim();
  const groupText = String(paper?.group ?? paper?.group_name ?? "").trim();
  const titleMatch = matchCompetitionIdByShortName(titleText, competitionCatalog);
  const groupMatch = matchCompetitionIdByShortName(groupText, competitionCatalog);

  if (explicitId) {
    if (titleMatch && titleMatch !== explicitId && groupText === "Big Bay Bei Past Papers") {
      return titleMatch;
    }
    return explicitId;
  }
  return titleMatch || groupMatch || null;
}

export function getMatchingPastPapersForCompetition(pastPaperCatalog = [], competitionId, competitionCatalog = []) {
  const targetId = String(competitionId || "").trim().toLowerCase();
  if (!targetId) return [];
  return (pastPaperCatalog || []).filter(
    (paper) => paper && paper.active !== false && getPastPaperCompetitionId(paper, competitionCatalog) === targetId,
  );
}

function roundPastPaperConfigFromEntry(entry) {
  if (entry?.pastPapersConfigured === true) {
    return {
      pastPapersConfigured: true,
      selectedPastPaperIds: Array.isArray(entry.selectedPastPaperIds) ? [...entry.selectedPastPaperIds] : [],
      excludedPastPaperIds: Array.isArray(entry.excludedPastPaperIds) ? [...entry.excludedPastPaperIds] : [],
    };
  }
  return { pastPapersConfigured: false, selectedPastPaperIds: null, excludedPastPaperIds: [] };
}

export function resolveCompetitionPastPaperConfig(
  competitionId,
  { examCatalog = [], competitionCatalog = [], year = "", roundType = "HEAT", roundId = "" } = {},
) {
  const targetId = String(competitionId || "").trim().toLowerCase();
  const targetYear = String(year || "").trim();
  const targetRoundType = String(roundType || "").trim().toUpperCase();
  if (!targetId) {
    return { pastPapersConfigured: false, selectedPastPaperIds: null, excludedPastPaperIds: [] };
  }

  if (roundId) {
    const exactRound = (examCatalog || []).find(
      (item) => item?.id === roundId && String(item?.competitionId || "").trim().toLowerCase() === targetId,
    );
    if (exactRound) {
      return roundPastPaperConfigFromEntry(exactRound);
    }
  }

  const roundsForCompetition = (examCatalog || [])
    .filter((exam) => {
      if (String(exam?.competitionId || "").trim().toLowerCase() !== targetId) return false;
      if (!targetRoundType) return true;
      return String(exam?.roundType || "HEAT").trim().toUpperCase() === targetRoundType;
    })
    .sort((left, right) => Number(right?.year || 0) - Number(left?.year || 0));

  if (roundsForCompetition.length > 0) {
    if (targetYear) {
      const exactYearRound = roundsForCompetition.find((exam) => String(exam?.year || "").trim() === targetYear);
      if (exactYearRound) {
        return roundPastPaperConfigFromEntry(exactYearRound);
      }
    }
    const configuredRound = roundsForCompetition.find((exam) => exam?.pastPapersConfigured === true);
    return roundPastPaperConfigFromEntry(configuredRound);
  }

  const compEntry = (competitionCatalog || []).find(
    (comp) => String(comp?.id || "").trim().toLowerCase() === targetId && comp?.pastPapersConfigured === true,
  );
  if (compEntry) {
    return roundPastPaperConfigFromEntry(compEntry);
  }

  return { pastPapersConfigured: false, selectedPastPaperIds: null, excludedPastPaperIds: [] };
}

export function getInitialSelectedPastPaperIds(matchingPapers = [], config = {}) {
  const savedSelected = Array.isArray(config?.selectedPastPaperIds) ? config.selectedPastPaperIds : [];
  const savedExcluded = Array.isArray(config?.excludedPastPaperIds) ? config.excludedPastPaperIds : [];
  const hasPriorSavedItems = Boolean(config?.pastPapersConfigured) && (savedSelected.length > 0 || savedExcluded.length > 0);
  if (!hasPriorSavedItems) {
    return (matchingPapers || []).map((paper) => paper.id);
  }
  const selectedSet = new Set(savedSelected);
  const excludedSet = new Set(savedExcluded);
  return (matchingPapers || [])
    .filter((paper) => selectedSet.has(paper.id) && !excludedSet.has(paper.id))
    .map((paper) => paper.id);
}

export function isPastPaperSelectable(
  paper,
  { examCatalog = [], competitionCatalog = [], year = "", roundType = "HEAT", roundId = "" } = {},
) {
  if (!paper || paper.active === false) return false;
  const compId = getPastPaperCompetitionId(paper, competitionCatalog);
  if (!compId) return true;
  const config = resolveCompetitionPastPaperConfig(compId, {
    examCatalog,
    competitionCatalog,
    year,
    roundType: roundType || "HEAT",
    roundId: roundId || "",
  });
  const savedSelected = Array.isArray(config.selectedPastPaperIds) ? config.selectedPastPaperIds : [];
  const savedExcluded = Array.isArray(config.excludedPastPaperIds) ? config.excludedPastPaperIds : [];
  const hasPriorSavedItems = Boolean(config.pastPapersConfigured) && (savedSelected.length > 0 || savedExcluded.length > 0);
  if (hasPriorSavedItems) {
    return savedSelected.includes(paper.id) && !savedExcluded.includes(paper.id);
  }
  return !savedExcluded.includes(paper.id);
}

export function filterSelectablePastPapers(pastPaperCatalog = [], options = {}) {
  return (pastPaperCatalog || []).filter((paper) => isPastPaperSelectable(paper, options));
}
