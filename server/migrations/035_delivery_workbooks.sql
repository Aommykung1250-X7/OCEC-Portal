CREATE TABLE delivery_workbooks (
  academic_year text NOT NULL,
  competition_id text NOT NULL REFERENCES competitions(id),
  kind text NOT NULL CHECK (kind IN ('mock','papers')),
  drive_file_id text NOT NULL UNIQUE,
  spreadsheet_url text NOT NULL,
  tabs jsonb NOT NULL,
  PRIMARY KEY (academic_year, competition_id, kind)
);
