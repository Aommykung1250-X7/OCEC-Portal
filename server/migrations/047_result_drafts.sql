-- Phase 1: Two-file result import drafts, chunked uploads, and saved column mapping templates

CREATE TABLE result_column_templates (
  competition_id text NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('roster', 'awards')),
  mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (competition_id, side)
);

CREATE TABLE result_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  coverage text NOT NULL CHECK (coverage IN ('all', 'winners')),
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'open', 'published', 'superseded')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  base_version_id uuid,
  roster_file_name text NOT NULL DEFAULT '',
  awards_file_name text NOT NULL DEFAULT '',
  roster_sheet_name text NOT NULL DEFAULT '',
  awards_sheet_name text NOT NULL DEFAULT '',
  roster_expected_rows integer NOT NULL DEFAULT 0 CHECK (roster_expected_rows >= 0 AND roster_expected_rows <= 20000),
  awards_expected_rows integer NOT NULL DEFAULT 0 CHECK (awards_expected_rows >= 0 AND awards_expected_rows <= 20000),
  roster_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  awards_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  cloned_entries jsonb NOT NULL DEFAULT '[]'::jsonb,
  decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  continuity_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES users(id),
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_drafts_round_status_idx ON result_drafts (exam_round_id, status, updated_at DESC);

CREATE TABLE result_draft_parts (
  draft_id uuid NOT NULL REFERENCES result_drafts(id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('roster', 'awards')),
  part_index integer NOT NULL CHECK (part_index >= 0),
  content_hash text NOT NULL,
  row_count integer NOT NULL CHECK (row_count >= 0 AND row_count <= 500),
  min_line integer NOT NULL DEFAULT 0,
  max_line integer NOT NULL DEFAULT 0,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (draft_id, side, part_index)
);

CREATE TABLE result_draft_source_rows (
  draft_id uuid NOT NULL REFERENCES result_drafts(id) ON DELETE CASCADE,
  row_id text NOT NULL,
  side text NOT NULL CHECK (side IN ('roster', 'awards')),
  line integer NOT NULL CHECK (line >= 1),
  exam_no text NOT NULL,
  name text NOT NULL,
  school text NOT NULL,
  grade text NOT NULL,
  format text,
  center text,
  award text,
  PRIMARY KEY (draft_id, row_id)
);
CREATE INDEX result_draft_source_rows_side_line_idx ON result_draft_source_rows (draft_id, side, line);
