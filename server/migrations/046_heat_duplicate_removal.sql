-- Keep only the number reservation, never the identity of a removed applicant.
CREATE TABLE retired_heat_numbers (
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  center_id text NOT NULL REFERENCES exam_centers(id),
  exam_number text NOT NULL,
  PRIMARY KEY (exam_round_id, exam_number)
);

-- Notes remain immutable while their application exists. Only a physical
-- deletion of the parent may cascade through notes and their history.
ALTER TABLE application_admin_notes
  DROP CONSTRAINT application_admin_notes_application_id_fkey,
  ADD FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE;
ALTER TABLE application_admin_note_history
  DROP CONSTRAINT application_admin_note_history_application_id_fkey,
  ADD FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE,
  DROP CONSTRAINT application_admin_note_history_note_id_fkey,
  ADD FOREIGN KEY (note_id) REFERENCES application_admin_notes(id) ON DELETE CASCADE;
CREATE OR REPLACE FUNCTION prevent_application_admin_note_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' AND pg_trigger_depth()>1 AND NOT EXISTS
    (SELECT 1 FROM applications WHERE id=OLD.application_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Application admin note history is immutable';
END;
$$;
