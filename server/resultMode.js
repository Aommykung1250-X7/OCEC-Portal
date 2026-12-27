const VALID_MODES = new Set(['off', 'draft', 'publish']);

/**
 * Single primary results system by default (`publish` for all rounds).
 * Supports explicit `RESULT_MODE=off|draft|publish` and optional `RESULT_ROUND_IDS`
 * comma-separated allowlist for staging, tests, or emergency write shutoff.
 */
export function resultModeFor(roundId = null, env = process.env) {
  const rawMode = String(env?.RESULT_MODE ?? '').trim().toLowerCase();
  const mode = VALID_MODES.has(rawMode) ? rawMode : 'publish';
  if (mode === 'off') return 'off';

  const rawRounds = env?.RESULT_ROUND_IDS;
  if (rawRounds === undefined || rawRounds === null || String(rawRounds).trim() === '') {
    // If RESULT_ROUND_IDS is explicitly set to empty string while RESULT_MODE is explicitly set in tests,
    // check whether caller explicitly configured RESULT_ROUND_IDS as empty vs unset.
    if (rawRounds !== undefined && rawMode) return 'off';
    return mode;
  }

  const allowed = new Set(
    String(rawRounds)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );
  if (!roundId) return allowed.size > 0 ? mode : 'off';
  return allowed.has(String(roundId).trim()) ? mode : 'off';
}
