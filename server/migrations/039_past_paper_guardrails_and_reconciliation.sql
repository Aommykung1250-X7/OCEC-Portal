-- 039: Forward migration to enforce past-paper completeness guardrails and safely reconcile
-- databases that already executed migration 038 before FINAL_X separation and needs_review filtering.
-- Safe and idempotent for:
--   1. Brand new databases
--   2. Pre-038 databases upgrading sequentially through 038 -> 039
--   3. Databases that already applied the earlier version of 038
-- Never overwrites admin-edited sale settings and never deletes historical application_past_papers.

-- 1. Flag incomplete catalog papers as needs_review=true (one-way escalation only: never clears an existing needs_review=true flag).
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

-- 2. Review queue table for transparent post-migration reconciliation records.
CREATE TABLE IF NOT EXISTS past_paper_migration_review_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  migration_version text NOT NULL,
  academic_year text NOT NULL,
  registration_round_type text NOT NULL,
  past_paper_id text NOT NULL,
  reason text NOT NULL,
  action_taken text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (migration_version, academic_year, registration_round_type, past_paper_id, reason)
);

-- 3. Remove any incomplete, needs_review, inactive, or archived papers from active sale allowlists
--    and log every removed item for admin visibility. Historical purchases are never modified.
WITH invalid_sale_items AS (
  SELECT
    i.sale_setting_id,
    s.academic_year,
    s.registration_round_type,
    i.past_paper_id,
    pp.active,
    pp.archived,
    pp.needs_review,
    pp.competition_id,
    pp.paper_round_type,
    pp.paper_year
  FROM past_paper_sale_items i
  JOIN past_paper_sale_settings s ON s.id = i.sale_setting_id
  JOIN past_papers pp ON pp.id = i.past_paper_id
  WHERE pp.active = false
     OR pp.archived = true
     OR pp.needs_review = true
     OR pp.competition_id IS NULL
     OR btrim(pp.competition_id) = ''
     OR pp.paper_round_type IS NULL
     OR pp.paper_round_type NOT IN ('HEAT', 'FINAL')
     OR pp.paper_year IS NULL
     OR pp.paper_year < 1900
     OR pp.paper_year > 2399
),
logged_invalid AS (
  INSERT INTO past_paper_migration_review_items (
    migration_version,
    academic_year,
    registration_round_type,
    past_paper_id,
    reason,
    action_taken,
    details
  )
  SELECT
    '039_past_paper_guardrails_and_reconciliation.sql',
    academic_year,
    registration_round_type,
    past_paper_id,
    'incomplete_or_needs_review_in_allowlist',
    'removed_from_sale_allowlist',
    jsonb_build_object(
      'active', active,
      'archived', archived,
      'needsReview', needs_review,
      'competitionId', competition_id,
      'paperRoundType', paper_round_type,
      'paperYear', paper_year
    )
  FROM invalid_sale_items
  ON CONFLICT DO NOTHING
)
DELETE FROM past_paper_sale_items i
USING invalid_sale_items inv
WHERE i.sale_setting_id = inv.sale_setting_id
  AND i.past_paper_id = inv.past_paper_id;

-- 4. Reconcile explicitly configured FINAL_X rounds that an earlier 038 run merged into FINAL.
-- 4a. Create dedicated (academic_year, 'FINAL_X') sale settings where active FINAL_X exam_rounds
--     had explicit past_papers_configured = true and no FINAL_X sale setting exists yet.
WITH configured_final_x_years AS (
  SELECT DISTINCT
    CASE
      WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text
      ELSE r.year
    END AS academic_year
  FROM exam_rounds r
  WHERE r.active = true
    AND r.round_type = 'FINAL_X'
    AND r.past_papers_configured = true
    AND r.year ~ '^[0-9]{4}$'
),
inserted_final_x_settings AS (
  INSERT INTO past_paper_sale_settings (academic_year, registration_round_type)
  SELECT academic_year, 'FINAL_X'
  FROM configured_final_x_years
  ON CONFLICT (academic_year, registration_round_type) DO NOTHING
  RETURNING id, academic_year, registration_round_type
)
INSERT INTO past_paper_sale_items (sale_setting_id, past_paper_id)
SELECT DISTINCT s.id, pp.id
FROM inserted_final_x_settings s
JOIN past_papers pp
  ON pp.active = true
 AND pp.archived = false
 AND pp.needs_review = false
 AND pp.competition_id IS NOT NULL
 AND btrim(pp.competition_id) <> ''
 AND pp.paper_round_type IN ('HEAT', 'FINAL')
 AND pp.paper_year BETWEEN 1900 AND 2399
WHERE EXISTS (
  SELECT 1
  FROM exam_rounds r
  WHERE r.active = true
    AND r.round_type = 'FINAL_X'
    AND r.past_papers_configured = true
    AND (CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END) = s.academic_year
    AND r.selected_past_paper_ids IS NOT NULL
    AND r.selected_past_paper_ids ? pp.id
    AND NOT (COALESCE(r.excluded_past_paper_ids, '[]'::jsonb) ? pp.id)
)
ON CONFLICT DO NOTHING;

-- 4b. For FINAL settings that still carry FINAL_X-only papers from an earlier 038 run:
--     - If FINAL setting was NEVER manually edited by an admin (updated_by IS NULL and no audit log),
--       safely remove ONLY those FINAL_X-only papers that were not eligible for FINAL itself.
--     - If FINAL setting WAS manually edited by an admin, DO NOT remove anything; record a review
--       item so the admin can verify safely without losing intentional selections.
WITH final_x_leaked_candidates AS (
  SELECT
    s.id AS sale_setting_id,
    s.academic_year,
    i.past_paper_id,
    (
      s.updated_by IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM audit_logs al
        WHERE al.entity_type = 'past_paper_sale_setting'
          AND al.entity_id = s.academic_year || ':FINAL'
      )
    ) AS admin_modified
  FROM past_paper_sale_settings s
  JOIN past_paper_sale_items i ON i.sale_setting_id = s.id
  JOIN past_papers pp ON pp.id = i.past_paper_id
  WHERE s.registration_round_type = 'FINAL'
    -- Paper was explicitly selected by an active configured FINAL_X round in the same year
    AND EXISTS (
      SELECT 1
      FROM exam_rounds rx
      WHERE rx.active = true
        AND rx.round_type = 'FINAL_X'
        AND rx.past_papers_configured = true
        AND (CASE WHEN rx.year ~ '^[0-9]{4}$' AND rx.year::integer >= 2400 THEN (rx.year::integer - 543)::text ELSE rx.year END) = s.academic_year
        AND rx.selected_past_paper_ids IS NOT NULL
        AND rx.selected_past_paper_ids ? i.past_paper_id
        AND NOT (COALESCE(rx.excluded_past_paper_ids, '[]'::jsonb) ? i.past_paper_id)
    )
    -- AND paper was NOT explicitly selected by any active configured FINAL round in the same year
    AND NOT EXISTS (
      SELECT 1
      FROM exam_rounds rf
      WHERE rf.active = true
        AND rf.round_type = 'FINAL'
        AND rf.past_papers_configured = true
        AND (CASE WHEN rf.year ~ '^[0-9]{4}$' AND rf.year::integer >= 2400 THEN (rf.year::integer - 543)::text ELSE rf.year END) = s.academic_year
        AND rf.selected_past_paper_ids IS NOT NULL
        AND rf.selected_past_paper_ids ? i.past_paper_id
        AND NOT (COALESCE(rf.excluded_past_paper_ids, '[]'::jsonb) ? i.past_paper_id)
    )
    -- AND paper would NOT have been eligible via unconfigured FINAL legacy migration
    AND NOT (
      pp.paper_round_type = 'FINAL'
      AND EXISTS (
        SELECT 1
        FROM exam_rounds rf_uncfg
        WHERE rf_uncfg.active = true
          AND rf_uncfg.round_type = 'FINAL'
          AND (CASE WHEN rf_uncfg.year ~ '^[0-9]{4}$' AND rf_uncfg.year::integer >= 2400 THEN (rf_uncfg.year::integer - 543)::text ELSE rf_uncfg.year END) = s.academic_year
          AND rf_uncfg.competition_id = pp.competition_id
          AND rf_uncfg.past_papers_configured = false
      )
      AND NOT EXISTS (
        SELECT 1
        FROM exam_rounds rf_cfg
        WHERE rf_cfg.active = true
          AND rf_cfg.round_type = 'FINAL'
          AND (CASE WHEN rf_cfg.year ~ '^[0-9]{4}$' AND rf_cfg.year::integer >= 2400 THEN (rf_cfg.year::integer - 543)::text ELSE rf_cfg.year END) = s.academic_year
          AND rf_cfg.competition_id = pp.competition_id
          AND rf_cfg.past_papers_configured = true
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
),
logged_leaks AS (
  INSERT INTO past_paper_migration_review_items (
    migration_version,
    academic_year,
    registration_round_type,
    past_paper_id,
    reason,
    action_taken,
    details
  )
  SELECT
    '039_past_paper_guardrails_and_reconciliation.sql',
    academic_year,
    'FINAL',
    past_paper_id,
    CASE WHEN admin_modified THEN 'final_x_overlap_admin_modified_final' ELSE 'final_x_merged_into_final_by_038' END,
    CASE WHEN admin_modified THEN 'flagged_for_manual_review' ELSE 'removed_from_final_after_separating_final_x' END,
    jsonb_build_object('adminModified', admin_modified)
  FROM final_x_leaked_candidates
  ON CONFLICT DO NOTHING
)
DELETE FROM past_paper_sale_items i
USING final_x_leaked_candidates cand
WHERE i.sale_setting_id = cand.sale_setting_id
  AND i.past_paper_id = cand.past_paper_id
  AND cand.admin_modified = false;
