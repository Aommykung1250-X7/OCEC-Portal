-- Existing personal presets remain private. Only explicit team saves go here.
CREATE TABLE shared_report_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 70),
  columns text[] NOT NULL CHECK (cardinality(columns) > 0),
  revision integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX shared_report_template_name ON shared_report_templates (lower(name));
