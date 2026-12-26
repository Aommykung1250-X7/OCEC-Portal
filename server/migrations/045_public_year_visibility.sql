CREATE TABLE IF NOT EXISTS public_visibility_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  results_years text[] NULL,
  status_years text[] NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id)
);

INSERT INTO public_visibility_settings (singleton, results_years, status_years)
VALUES (
  true,
  (
    SELECT CASE WHEN yr IS NOT NULL THEN ARRAY[yr] ELSE NULL END
    FROM (
      SELECT COALESCE(
        (
          SELECT MAX(CASE WHEN y ~ '^[0-9]{4}$' AND y::integer >= 2400 THEN (y::integer - 543)::text ELSE y END)
          FROM (
            SELECT coalesce(res.snapshot_year, r.year) AS y
            FROM results res
            JOIN application_items ai ON ai.id = res.application_item_id
            JOIN exam_rounds r ON r.id = ai.exam_round_id
            WHERE res.published_at IS NOT NULL
          ) pub
          WHERE y ~ '^[0-9]{4}$'
        ),
        (
          SELECT MAX(CASE WHEN year ~ '^[0-9]{4}$' AND year::integer >= 2400 THEN (year::integer - 543)::text ELSE year END)
          FROM exam_rounds
          WHERE active = true AND schedule_confirmed = true AND year ~ '^[0-9]{4}$'
        ),
        (
          SELECT MAX(CASE WHEN year ~ '^[0-9]{4}$' AND year::integer >= 2400 THEN (year::integer - 543)::text ELSE year END)
          FROM exam_rounds
          WHERE active = true AND year ~ '^[0-9]{4}$'
        )
      ) AS yr
    ) r_init
  ),
  (
    SELECT CASE WHEN yr IS NOT NULL THEN ARRAY[yr] ELSE NULL END
    FROM (
      SELECT COALESCE(
        (
          SELECT MAX(CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END)
          FROM applications a
          JOIN application_items ai ON ai.application_id = a.id
          JOIN exam_rounds r ON r.id = ai.exam_round_id
          WHERE a.status <> 'draft' AND a.deleted_at IS NULL AND r.year ~ '^[0-9]{4}$'
        ),
        (
          SELECT MAX(CASE WHEN year ~ '^[0-9]{4}$' AND year::integer >= 2400 THEN (year::integer - 543)::text ELSE year END)
          FROM exam_rounds
          WHERE active = true AND schedule_confirmed = true AND year ~ '^[0-9]{4}$'
        ),
        (
          SELECT MAX(CASE WHEN year ~ '^[0-9]{4}$' AND year::integer >= 2400 THEN (year::integer - 543)::text ELSE year END)
          FROM exam_rounds
          WHERE active = true AND year ~ '^[0-9]{4}$'
        )
      ) AS yr
    ) s_init
  )
)
ON CONFLICT (singleton) DO NOTHING;
