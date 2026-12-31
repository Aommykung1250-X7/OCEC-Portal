import { getPool } from './db.js';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export function normalizeAcademicYear(value) {
  const cleaned = String(value ?? '').trim();
  if (!/^\d{4}$/.test(cleaned)) return null;
  const num = Number(cleaned);
  const gregorian = num >= 2400 ? num - 543 : num;
  if (!Number.isInteger(gregorian) || gregorian < 1900 || gregorian > 2399) return null;
  return String(gregorian);
}

export function normalizePublicYears(input, fieldLabel = 'Academic years') {
  if (input === undefined) return undefined;
  if (input === null) return null;
  if (!Array.isArray(input)) throw fail(`${fieldLabel} must be an array of 4-digit years`);
  const unique = new Set();
  for (const item of input) {
    const normalized = normalizeAcademicYear(item);
    if (!normalized) throw fail(`${fieldLabel} contains an invalid academic year: ${String(item ?? '')}`);
    unique.add(normalized);
  }
  return [...unique].sort((left, right) => Number(right) - Number(left));
}

export function expandAcademicYearValues(years) {
  if (!Array.isArray(years) || !years.length) return [];
  const expanded = new Set();
  for (const item of years) {
    const normalized = normalizeAcademicYear(item);
    if (!normalized) continue;
    expanded.add(normalized);
    expanded.add(String(Number(normalized) + 543));
  }
  return [...expanded];
}

const CANONICAL_YEAR_SQL = (expr) =>
  `CASE WHEN ${expr} ~ '^[0-9]{4}$' AND (${expr})::integer >= 2400 THEN ((${expr})::integer - 543)::text ELSE ${expr} END`;

const ACTIVE_PUBLISHED_GUARD_SQL = `res.published_at IS NOT NULL AND (
  NOT EXISTS (
    SELECT 1 FROM result_import_batches rb_any
    WHERE rb_any.exam_round_id=ai.exam_round_id AND rb_any.status='published'
  )
  OR EXISTS (
    SELECT 1 FROM result_import_batches rb_active
    WHERE rb_active.id=res.published_batch_id AND rb_active.status='published'
  )
  OR (
    res.published_batch_id IS NULL
    AND EXISTS (
      SELECT 1 FROM result_import_rows ir_active
      JOIN result_import_batches rb_active ON rb_active.id=ir_active.batch_id AND rb_active.status='published'
      WHERE ir_active.application_item_id=res.application_item_id
    )
  )
)`;

async function loadSingletonRow(client) {
  const { rows } = await client.query(
    'SELECT results_years, status_years, final_years, updated_at, updated_by FROM public_visibility_settings WHERE singleton=true',
  );
  return rows[0] || null;
}

async function resolveDefaultRoundYear(client) {
  const confirmedRes = await client.query(
    `SELECT MAX(${CANONICAL_YEAR_SQL('year')}) AS latest_year
     FROM exam_rounds
     WHERE active = true AND schedule_confirmed = true AND year ~ '^[0-9]{4}$'`,
  );
  const fromConfirmed = normalizeAcademicYear(confirmedRes.rows[0]?.latest_year);
  if (fromConfirmed) return [fromConfirmed];

  const roundsRes = await client.query(
    `SELECT MAX(${CANONICAL_YEAR_SQL('year')}) AS latest_year
     FROM exam_rounds
     WHERE active = true AND year ~ '^[0-9]{4}$'`,
  );
  const fromRounds = normalizeAcademicYear(roundsRes.rows[0]?.latest_year);
  return fromRounds ? [fromRounds] : [];
}

async function resolveDefaultResultYears(client) {
  const publishedRes = await client.query(
    `SELECT MAX(y) AS latest_year FROM (
       SELECT ${CANONICAL_YEAR_SQL('coalesce(res.snapshot_year, r.year)')} AS y
       FROM results res
       JOIN application_items ai ON ai.id = res.application_item_id
       JOIN exam_rounds r ON r.id = ai.exam_round_id
       WHERE ${ACTIVE_PUBLISHED_GUARD_SQL}
         AND coalesce(res.snapshot_year, r.year) ~ '^[0-9]{4}$'
         AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = r.id)
       UNION ALL
       SELECT ${CANONICAL_YEAR_SQL('r.year')} AS y
       FROM result_heads h
       JOIN exam_rounds r ON r.id = h.exam_round_id
       WHERE r.year ~ '^[0-9]{4}$'
     ) published_years`,
  );
  const fromPublished = normalizeAcademicYear(publishedRes.rows[0]?.latest_year);
  if (fromPublished) return [fromPublished];

  return resolveDefaultRoundYear(client);
}

async function resolveDefaultStatusYears(client) {
  const appRes = await client.query(
    `SELECT MAX(${CANONICAL_YEAR_SQL('r.year')}) AS latest_year
     FROM applications a
     JOIN application_items ai ON ai.application_id = a.id
     JOIN exam_rounds r ON r.id = ai.exam_round_id
     WHERE a.status <> 'draft' AND a.deleted_at IS NULL AND r.year ~ '^[0-9]{4}$'`,
  );
  const fromApps = normalizeAcademicYear(appRes.rows[0]?.latest_year);
  if (fromApps) return [fromApps];

  return resolveDefaultRoundYear(client);
}

export async function loadPublicVisibilityState(client = getPool()) {
  const row = await loadSingletonRow(client);
  const finalYears = normalizePublicYears(row?.final_years ?? null, 'finalYears');
  const resultsConfigured = Array.isArray(row?.results_years);
  const statusConfigured = Array.isArray(row?.status_years);

  const resultsYears = resultsConfigured
    ? normalizePublicYears(row.results_years, 'resultsYears')
    : await resolveDefaultResultYears(client);
  const statusYears = statusConfigured
    ? normalizePublicYears(row.status_years, 'statusYears')
    : await resolveDefaultStatusYears(client);

  const yearsRes = await client.query(
    `SELECT DISTINCT y FROM (
       SELECT ${CANONICAL_YEAR_SQL('year')} AS y FROM exam_rounds WHERE active = true AND year ~ '^[0-9]{4}$'
       UNION
       SELECT ${CANONICAL_YEAR_SQL('coalesce(res.snapshot_year, r.year)')} AS y
       FROM results res
       JOIN application_items ai ON ai.id = res.application_item_id
       JOIN exam_rounds r ON r.id = ai.exam_round_id
       WHERE ${ACTIVE_PUBLISHED_GUARD_SQL} AND coalesce(res.snapshot_year, r.year) ~ '^[0-9]{4}$'
         AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = r.id)
       UNION
       SELECT ${CANONICAL_YEAR_SQL('r.year')} AS y
       FROM result_heads h
       JOIN exam_rounds r ON r.id = h.exam_round_id
       WHERE r.year ~ '^[0-9]{4}$'
       UNION
       SELECT ${CANONICAL_YEAR_SQL('r.year')} AS y
       FROM applications a
       JOIN application_items ai ON ai.application_id = a.id
       JOIN exam_rounds r ON r.id = ai.exam_round_id
       WHERE a.status <> 'draft' AND a.deleted_at IS NULL AND r.year ~ '^[0-9]{4}$'
     ) all_years`,
  );

  const availableSet = new Set([
    ...yearsRes.rows.map((item) => normalizeAcademicYear(item.y)).filter(Boolean),
    ...resultsYears,
    ...statusYears,
    ...(finalYears || []),
  ]);
  const availableYears = [...availableSet].sort((left, right) => Number(right) - Number(left));

  return {
    resultsYears,
    statusYears,
    finalYears,
    resultsConfigured,
    statusConfigured,
    availableYears,
    updatedAt: row?.updated_at?.toISOString?.() || row?.updated_at || null,
  };
}

export async function getEffectivePublicResultYears(client = getPool()) {
  const row = await loadSingletonRow(client);
  if (Array.isArray(row?.results_years)) {
    return normalizePublicYears(row.results_years, 'resultsYears');
  }
  return resolveDefaultResultYears(client);
}

export async function getEffectivePublicStatusYears(client = getPool()) {
  const row = await loadSingletonRow(client);
  if (Array.isArray(row?.status_years)) {
    return normalizePublicYears(row.status_years, 'statusYears');
  }
  return resolveDefaultStatusYears(client);
}

export async function getEffectivePublicResultYearValues(client = getPool()) {
  return expandAcademicYearValues(await getEffectivePublicResultYears(client));
}

export async function getEffectivePublicStatusYearValues(client = getPool()) {
  return expandAcademicYearValues(await getEffectivePublicStatusYears(client));
}

export function normalizePublicVisibilityInput(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail('publicVisibility must be an object');
  }
  const hasResults = Object.hasOwn(input, 'resultsYears');
  const hasStatus = Object.hasOwn(input, 'statusYears');
  const hasFinal = Object.hasOwn(input, 'finalYears');
  if (!hasResults && !hasStatus && !hasFinal) return undefined;
  return {
    ...(hasFinal && { finalYears: normalizePublicYears(input.finalYears, 'finalYears') }),
    hasResults,
    hasStatus,
    resultsYears: hasResults ? normalizePublicYears(input.resultsYears, 'resultsYears') : undefined,
    statusYears: hasStatus ? normalizePublicYears(input.statusYears, 'statusYears') : undefined,
  };
}

export async function persistPublicVisibilitySettings(client, normalizedInput, actorId) {
  if (!normalizedInput) return;
  await client.query('INSERT INTO public_visibility_settings (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING');
  const { rows: [current] } = await client.query(
    'SELECT results_years, status_years, final_years FROM public_visibility_settings WHERE singleton=true FOR UPDATE',
  );
  const nextResults = normalizedInput.hasResults ? normalizedInput.resultsYears : (current?.results_years ?? null);
  const nextStatus = normalizedInput.hasStatus ? normalizedInput.statusYears : (current?.status_years ?? null);
  await client.query(
    `UPDATE public_visibility_settings
     SET results_years = $1::text[],
         status_years = $2::text[],
         final_years = $4::text[],
         updated_at = now(),
         updated_by = $3
     WHERE singleton = true`,
    [nextResults, nextStatus, actorId || null, normalizedInput.finalYears === undefined ? current.final_years : normalizedInput.finalYears],
  );
}
