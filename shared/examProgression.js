export function nextExamRoundType(competitionId, sourceRoundType = 'HEAT') {
  if (sourceRoundType === 'HEAT') return 'FINAL';
  return competitionId === 'bbb' && sourceRoundType === 'FINAL' ? 'FINAL_X' : null;
}

export const bbbRankPattern = /^(1ST|2ND|3RD)(?: (?:AWARD|PLACE|PRIZE|PRIZE AWARD))?$/;

export function isEligibleForNextRound(award, competitionId, sourceRoundType = 'HEAT') {
  if (!nextExamRoundType(competitionId, sourceRoundType)) return false;
  const value = String(award ?? '').normalize('NFKC').trim().toUpperCase().replace(/\s+/g, ' ');
  if (competitionId === 'bbb' && sourceRoundType === 'HEAT') return bbbRankPattern.test(value);
  return /^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$/.test(value);
}

// Older snapshots recorded a false flag for BBB's full Prize Award labels.
export function isPublishedAwardEligible(award, competitionId, roundType, storedEligible) {
  if (!isEligibleForNextRound(award, competitionId, roundType)) return false;
  return Boolean(storedEligible) || (competitionId === 'bbb' && roundType === 'HEAT'
    && /PRIZE\s+AWARD$/i.test(String(award).trim()));
}
