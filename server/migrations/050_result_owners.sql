-- Phase 3B: Explicit admin-verified owner bindings for published result entries

CREATE TABLE result_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  person_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  application_item_id uuid REFERENCES application_items(id),
  application_id uuid REFERENCES applications(id),
  bound_by uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX result_owners_active_person_uidx
  ON result_owners (exam_round_id, person_id)
  WHERE active = true;
CREATE INDEX result_owners_user_active_idx
  ON result_owners (user_id, exam_round_id)
  WHERE active = true;
CREATE INDEX result_owners_application_idx
  ON result_owners (application_id)
  WHERE active = true AND application_id IS NOT NULL;
CREATE INDEX result_owners_item_idx
  ON result_owners (application_item_id)
  WHERE active = true AND application_item_id IS NOT NULL;

CREATE TABLE result_owner_audit (
  id bigserial PRIMARY KEY,
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  person_id uuid NOT NULL,
  previous_user_id uuid REFERENCES users(id),
  new_user_id uuid NOT NULL REFERENCES users(id),
  application_item_id uuid REFERENCES application_items(id),
  actor_user_id uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX result_owner_audit_round_person_idx ON result_owner_audit (exam_round_id, person_id, created_at DESC);
