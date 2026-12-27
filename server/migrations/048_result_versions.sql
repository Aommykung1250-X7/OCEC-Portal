-- Phase 2: Versioned published results and single active head pointer per exam round

CREATE TABLE result_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  previous_version_id uuid REFERENCES result_versions(id),
  draft_id uuid UNIQUE REFERENCES result_drafts(id),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  diff jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL DEFAULT '',
  published_by uuid REFERENCES users(id),
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exam_round_id, version_number)
);
CREATE INDEX result_versions_round_idx ON result_versions (exam_round_id, version_number DESC);

CREATE TABLE result_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES result_versions(id) ON DELETE CASCADE,
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  person_id uuid NOT NULL,
  exam_no text NOT NULL,
  name text NOT NULL,
  school text NOT NULL,
  grade text NOT NULL,
  grade_sort_order integer NOT NULL DEFAULT 999,
  format text,
  center text,
  award text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('awarded', 'no_award', 'absent', 'pending')),
  eligible_for_next boolean NOT NULL DEFAULT false,
  source_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  special boolean NOT NULL DEFAULT false,
  edited boolean NOT NULL DEFAULT false,
  edit_reason text NOT NULL DEFAULT '',
  legacy_result_id uuid,
  UNIQUE (version_id, person_id),
  UNIQUE (version_id, exam_no)
);
CREATE INDEX result_entries_version_no_idx ON result_entries (version_id, upper(trim(exam_no)));
CREATE INDEX result_entries_round_version_idx ON result_entries (exam_round_id, version_id, grade_sort_order, name);
CREATE INDEX result_entries_person_idx ON result_entries (exam_round_id, person_id);

CREATE TABLE result_heads (
  exam_round_id text PRIMARY KEY REFERENCES exam_rounds(id) ON DELETE CASCADE,
  current_version_id uuid NOT NULL REFERENCES result_versions(id),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE result_drafts
  ADD CONSTRAINT result_drafts_base_version_fkey
  FOREIGN KEY (base_version_id) REFERENCES result_versions(id);
