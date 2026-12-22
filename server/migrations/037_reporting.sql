CREATE TABLE report_templates (
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  settings jsonb NOT NULL,
  PRIMARY KEY(owner_id,name)
);
CREATE TABLE report_exports (
  id bigserial PRIMARY KEY,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  settings jsonb NOT NULL,
  row_count integer NOT NULL
);
CREATE TABLE application_sheet_checks (
  application_item_id uuid PRIMARY KEY REFERENCES application_items(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL CHECK(state IN ('matched','missing','outdated','conflict'))
);
CREATE INDEX integration_jobs_item_status_idx ON integration_jobs ((payload->>'applicationItemId'), id DESC) WHERE kind='sheets.sync_item';
CREATE INDEX staged_slip_reference_idx ON payment_slips(staged_upload_id) WHERE staged_upload_id IS NOT NULL;
