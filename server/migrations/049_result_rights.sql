-- Phase 3A: Progression rights derived from published result versions (supporting walk-in examinees)

CREATE TABLE result_rights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL,
  source_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  source_version_id uuid NOT NULL REFERENCES result_versions(id),
  target_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  competition_id text NOT NULL REFERENCES competitions(id),
  academic_year text NOT NULL,
  target_round_type text NOT NULL CHECK (target_round_type IN ('FINAL', 'FINAL_X')),
  exam_no text NOT NULL,
  candidate_name text NOT NULL,
  school_name text NOT NULL,
  grade_label text NOT NULL,
  format text,
  center text,
  award text NOT NULL,
  state text NOT NULL DEFAULT 'available' CHECK (state IN ('available', 'claimed', 'revoked')),
  claimed_application_id uuid REFERENCES applications(id),
  claimed_item_id uuid REFERENCES application_items(id),
  claimed_by_user_id uuid REFERENCES users(id),
  claimed_at timestamptz,
  revoked_reason text,
  ack_reason text,
  ack_by uuid REFERENCES users(id),
  ack_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id, target_round_id)
);
CREATE INDEX result_rights_source_round_idx ON result_rights (source_round_id, state);
CREATE INDEX result_rights_target_round_idx ON result_rights (target_round_id, state);
CREATE INDEX result_rights_person_idx ON result_rights (person_id);

ALTER TABLE application_items
  ADD COLUMN IF NOT EXISTS source_result_right_id uuid REFERENCES result_rights(id);
CREATE UNIQUE INDEX IF NOT EXISTS application_items_source_result_right_uidx
  ON application_items (source_result_right_id)
  WHERE source_result_right_id IS NOT NULL;

ALTER TABLE registration_invite_links
  ADD COLUMN IF NOT EXISTS source_result_right_id uuid REFERENCES result_rights(id);
