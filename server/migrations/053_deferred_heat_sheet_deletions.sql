-- The source item is permanently removed before numbering. Keep its Sheets
-- identity independently, grouped by the round where the admin removed it.
CREATE TABLE deferred_heat_sheet_deletions (
  application_item_id uuid PRIMARY KEY,
  numbering_round_id text NOT NULL REFERENCES exam_rounds(id),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deferred_heat_sheet_deletions_round_idx
  ON deferred_heat_sheet_deletions(numbering_round_id);
