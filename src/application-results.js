function isHeatItem(item) {
  return !item?.roundType || item.roundType === "HEAT";
}

function findPublishedResult(application, competition, publishedResults, heatItemCountForCompetition) {
  const candidates = (publishedResults || []).filter((result) => result.applicationId === application.id
    && String(result.year) === String(application.year)
    && (!result.roundType || result.roundType === "HEAT")
    && result.competitionId === competition.id);
  if (competition.applicationItemId) {
    const exact = candidates.find((result) => result.applicationItemId === competition.applicationItemId);
    if (exact) return exact;
    if (heatItemCountForCompetition > 1) return null;
  }
  return candidates.find((result) => !result.applicationItemId) || null;
}

export function getApplicationResultState(application, publishedResults = [], today = "", publicRoundIds = new Set()) {
  const individual = application?.source === "self" && application.status === "confirmed";
  const heat = application?.kind === "Heat";
  const competitions = (application?.competitions || []).filter(item => heat ? isHeatItem(item) : individual);
  if (!heat && !competitions.some(item => publicRoundIds.has(item.roundId))) return null;
  if (!competitions.length) return null;

  const countsByCompetition = new Map();
  competitions.forEach((item) => countsByCompetition.set(item.id, (countsByCompetition.get(item.id) || 0) + 1));
  const items = competitions.map((competition) => {
    const result = heat ? findPublishedResult(application, competition, publishedResults, countsByCompetition.get(competition.id)) : null;
    const canLookup = individual && publicRoundIds.has(competition.roundId);
    const examDayPassed = Boolean(competition.examDate && today && competition.examDate < today);
    return {
      competition,
      result,
      canLookup,
      status: result || canLookup ? "published" : examDayPassed ? "waiting" : "upcoming",
    };
  });

  const resultPhaseStarted = items.some((item) => item.status !== "upcoming");
  if (!resultPhaseStarted) return { status: "before-exam", items };
  return {
    status: items.every((item) => item.status === "published") ? "published" : "waiting",
    items,
  };
}
