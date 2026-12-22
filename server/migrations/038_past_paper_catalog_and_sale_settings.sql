-- 038: Central past paper catalog structure, sale settings per (academic_year, registration_round_type),
-- and immutable purchase snapshots on application_past_papers.

ALTER TABLE past_papers
  ADD COLUMN IF NOT EXISTS paper_round_type text,
  ADD COLUMN IF NOT EXISTS paper_year integer,
  ADD COLUMN IF NOT EXISTS needs_review boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'past_papers_round_type_check'
  ) THEN
    ALTER TABLE past_papers
      ADD CONSTRAINT past_papers_round_type_check
      CHECK (paper_round_type IS NULL OR paper_round_type IN ('HEAT', 'FINAL'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'past_papers_paper_year_check'
  ) THEN
    ALTER TABLE past_papers
      ADD CONSTRAINT past_papers_paper_year_check
      CHECK (paper_year IS NULL OR (paper_year >= 1900 AND paper_year <= 2399));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS past_papers_structured_lookup_idx
  ON past_papers (competition_id, paper_round_type, paper_year)
  WHERE archived = false;

CREATE TABLE IF NOT EXISTS past_paper_sale_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year text NOT NULL,
  registration_round_type text NOT NULL CHECK (registration_round_type IN ('HEAT', 'FINAL', 'FINAL_X')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (academic_year, registration_round_type)
);

CREATE TABLE IF NOT EXISTS past_paper_sale_items (
  sale_setting_id uuid NOT NULL REFERENCES past_paper_sale_settings(id) ON DELETE CASCADE,
  past_paper_id text NOT NULL REFERENCES past_papers(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sale_setting_id, past_paper_id)
);

CREATE INDEX IF NOT EXISTS past_paper_sale_items_paper_idx
  ON past_paper_sale_items (past_paper_id);

ALTER TABLE application_past_papers
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  ADD COLUMN IF NOT EXISTS unit_price_satang integer,
  ADD COLUMN IF NOT EXISTS total_satang integer,
  ADD COLUMN IF NOT EXISTS title_snapshot text,
  ADD COLUMN IF NOT EXISTS competition_id_snapshot text,
  ADD COLUMN IF NOT EXISTS competition_short_snapshot text,
  ADD COLUMN IF NOT EXISTS paper_year_snapshot integer,
  ADD COLUMN IF NOT EXISTS paper_round_type_snapshot text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'application_past_papers_round_snapshot_check'
  ) THEN
    ALTER TABLE application_past_papers
      ADD CONSTRAINT application_past_papers_round_snapshot_check
      CHECK (paper_round_type_snapshot IS NULL OR paper_round_type_snapshot IN ('HEAT', 'FINAL'));
  END IF;
END $$;

-- 1. Conservative backfill for legacy past_papers metadata (migration-only; ambiguous rows are flagged needs_review=true).
UPDATE past_papers pp
SET competition_id = matched.comp_id
FROM (
  SELECT p.id,
    CASE
      WHEN p.title ~* '(^|[^[:alnum:]])(Big Bay Bei|BBB)($|[^[:alnum:]])' OR p.group_name ~* '(^|[^[:alnum:]])(Big Bay Bei|BBB)($|[^[:alnum:]])' THEN 'bbb'
      WHEN p.title ~* '(^|[^[:alnum:]])HKISO($|[^[:alnum:]])' OR p.group_name ~* '(^|[^[:alnum:]])HKISO($|[^[:alnum:]])' THEN 'hkiso'
      WHEN p.title ~* '(^|[^[:alnum:]])HKICO($|[^[:alnum:]])' OR p.group_name ~* '(^|[^[:alnum:]])HKICO($|[^[:alnum:]])' THEN 'hkico'
      WHEN p.title ~* '(^|[^[:alnum:]])HKIMO($|[^[:alnum:]])' OR p.group_name ~* '(^|[^[:alnum:]])HKIMO($|[^[:alnum:]])' THEN 'hkimo'
      WHEN p.title ~* '(^|[^[:alnum:]])TIMO($|[^[:alnum:]])' OR p.group_name ~* '(^|[^[:alnum:]])TIMO($|[^[:alnum:]])' THEN 'timo'
      ELSE NULL
    END AS comp_id
  FROM past_papers p
  WHERE p.competition_id IS NULL
) matched
WHERE pp.id = matched.id
  AND matched.comp_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM competitions c WHERE c.id = matched.comp_id);

UPDATE past_papers
SET paper_round_type = CASE
    WHEN (title ~* '(^|[^[:alnum:]])FINAL($|[^[:alnum:]])') AND NOT (title ~* '(^|[^[:alnum:]])(HEAT|QUALIFIER)($|[^[:alnum:]])') THEN 'FINAL'
    WHEN (title ~* '(^|[^[:alnum:]])(HEAT|QUALIFIER)($|[^[:alnum:]])') AND NOT (title ~* '(^|[^[:alnum:]])FINAL($|[^[:alnum:]])') THEN 'HEAT'
    ELSE NULL
  END
WHERE paper_round_type IS NULL;

UPDATE past_papers
SET paper_year = CASE
    WHEN title ~ '(19|20)[0-9]{2}' THEN (
      CASE
        -- Single year or consecutive academic range like 2023-2024 / 2023–2024: take the first 4-digit year.
        WHEN (
          SELECT count(DISTINCT m[1])
          FROM regexp_matches(title, '((?:19|20)[0-9]{2})', 'g') AS m
        ) = 1 THEN substring(title FROM '((?:19|20)[0-9]{2})')::integer
        WHEN (
          SELECT count(*)
          FROM regexp_matches(title, '((?:19|20)[0-9]{2})', 'g') AS m
        ) = 2
        AND title ~ '((?:19|20)[0-9]{2})\s*[-–—/]\s*((?:19|20)[0-9]{2})'
        AND ((regexp_match(title, '((?:19|20)[0-9]{2})\s*[-–—/]\s*((?:19|20)[0-9]{2})'))[2])::integer
            = ((regexp_match(title, '((?:19|20)[0-9]{2})\s*[-–—/]\s*((?:19|20)[0-9]{2})'))[1])::integer + 1
        THEN ((regexp_match(title, '((?:19|20)[0-9]{2})\s*[-–—/]\s*((?:19|20)[0-9]{2})'))[1])::integer
        ELSE NULL
      END
    )
    ELSE NULL
  END
WHERE paper_year IS NULL;

UPDATE past_papers
SET needs_review = true
WHERE archived = false
  AND (
    competition_id IS NULL
    OR btrim(competition_id) = ''
    OR paper_round_type IS NULL
    OR paper_round_type NOT IN ('HEAT', 'FINAL')
    OR paper_year IS NULL
    OR paper_year < 1900
    OR paper_year > 2399
  );

-- 2. Backfill historical purchase snapshots on application_past_papers without altering existing amounts or snapshots.
UPDATE application_past_papers app_pp
SET
  unit_price_satang = COALESCE(app_pp.unit_price_satang, app_pp.price_satang),
  total_satang = COALESCE(app_pp.total_satang, app_pp.price_satang * COALESCE(app_pp.quantity, 1)),
  title_snapshot = COALESCE(NULLIF(btrim(app_pp.title_snapshot), ''), NULLIF(btrim(app_pp.snapshot->>'title'), ''), pp.title),
  competition_id_snapshot = COALESCE(NULLIF(btrim(app_pp.competition_id_snapshot), ''), NULLIF(btrim(app_pp.snapshot->>'competitionId'), ''), pp.competition_id),
  competition_short_snapshot = COALESCE(
    NULLIF(btrim(app_pp.competition_short_snapshot), ''),
    NULLIF(btrim(app_pp.snapshot->>'competitionShort'), ''),
    c.short_name
  ),
  paper_year_snapshot = COALESCE(
    app_pp.paper_year_snapshot,
    CASE WHEN (app_pp.snapshot->>'paperYear') ~ '^[0-9]{4}$' THEN (app_pp.snapshot->>'paperYear')::integer ELSE NULL END,
    pp.paper_year
  ),
  paper_round_type_snapshot = COALESCE(
    app_pp.paper_round_type_snapshot,
    CASE WHEN upper(COALESCE(app_pp.snapshot->>'paperRoundType', '')) IN ('HEAT', 'FINAL') THEN upper(app_pp.snapshot->>'paperRoundType') ELSE NULL END,
    pp.paper_round_type
  )
FROM past_papers pp
LEFT JOIN competitions c ON c.id = pp.competition_id
WHERE app_pp.past_paper_id = pp.id;

-- 3. Backfill central past_paper_sale_settings from existing active exam_rounds conservatively.
-- - Keeps HEAT, FINAL, and explicitly configured FINAL_X strictly separate (NEVER merges FINAL_X into FINAL).
-- - Leaves unconfigured FINAL_X without its own row so runtime policy falls back to same-year FINAL.
-- - NEVER auto-enables incomplete or needs_review=true past papers and NEVER assumes unknown round types are HEAT.
-- - Idempotent across repeated migration runs.
WITH round_scopes AS (
  SELECT DISTINCT
    CASE
      WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text
      ELSE r.year
    END AS academic_year,
    r.round_type AS registration_round_type
  FROM exam_rounds r
  WHERE r.active = true
    AND r.year ~ '^[0-9]{4}$'
    AND (
      r.round_type IN ('HEAT', 'FINAL')
      OR (r.round_type = 'FINAL_X' AND r.past_papers_configured = true)
    )
),
inserted_settings AS (
  INSERT INTO past_paper_sale_settings (academic_year, registration_round_type)
  SELECT academic_year, registration_round_type
  FROM round_scopes
  ON CONFLICT (academic_year, registration_round_type) DO NOTHING
  RETURNING id, academic_year, registration_round_type
)
INSERT INTO past_paper_sale_items (sale_setting_id, past_paper_id)
SELECT DISTINCT s.id, pp.id
FROM inserted_settings s
JOIN past_papers pp
  ON pp.active = true
 AND pp.archived = false
 AND pp.needs_review = false
 AND pp.competition_id IS NOT NULL
 AND btrim(pp.competition_id) <> ''
 AND pp.paper_round_type IN ('HEAT', 'FINAL')
 AND pp.paper_year BETWEEN 1900 AND 2399
WHERE (
  -- If an active exam round of the EXACT matching round_type explicitly configured past papers,
  -- include ONLY explicitly selected (and non-excluded) complete papers.
  EXISTS (
    SELECT 1
    FROM exam_rounds r
    WHERE r.active = true
      AND (CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END) = s.academic_year
      AND r.round_type = s.registration_round_type
      AND r.past_papers_configured = true
      AND r.selected_past_paper_ids IS NOT NULL
      AND r.selected_past_paper_ids ? pp.id
      AND NOT (COALESCE(r.excluded_past_paper_ids, '[]'::jsonb) ? pp.id)
  )
  OR (
    -- Unconfigured legacy fallback applies ONLY to HEAT and FINAL (NEVER FINAL_X),
    -- ONLY when this paper's competition actually has an active UNCONFIGURED exam_round in (year, round),
    -- and ONLY for papers whose explicit paper_round_type strictly matches s.registration_round_type.
    s.registration_round_type IN ('HEAT', 'FINAL')
    AND pp.paper_round_type = s.registration_round_type
    AND EXISTS (
      SELECT 1
      FROM exam_rounds r
      WHERE r.active = true
        AND (CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END) = s.academic_year
        AND r.round_type = s.registration_round_type
        AND r.competition_id = pp.competition_id
        AND r.past_papers_configured = false
    )
    AND NOT EXISTS (
      SELECT 1
      FROM exam_rounds r
      WHERE r.active = true
        AND (CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END) = s.academic_year
        AND r.round_type = s.registration_round_type
        AND r.competition_id = pp.competition_id
        AND r.past_papers_configured = true
    )
    AND NOT EXISTS (
      SELECT 1
      FROM competitions c
      WHERE c.id = pp.competition_id
        AND c.past_papers_configured = true
        AND (
          (c.selected_past_paper_ids IS NOT NULL AND NOT (c.selected_past_paper_ids ? pp.id))
          OR (COALESCE(c.excluded_past_paper_ids, '[]'::jsonb) ? pp.id)
        )
    )
  )
)
ON CONFLICT DO NOTHING;
