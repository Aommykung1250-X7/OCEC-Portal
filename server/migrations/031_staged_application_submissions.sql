ALTER TABLE payment_slips ADD COLUMN staged_upload_id uuid REFERENCES staged_uploads(id);
ALTER TABLE certificate_photos ADD COLUMN staged_upload_id uuid REFERENCES staged_uploads(id);
ALTER TABLE certificate_photos ALTER COLUMN drive_file_id DROP NOT NULL;
ALTER TABLE certificate_photos ADD CONSTRAINT certificate_photos_has_storage
  CHECK (drive_file_id IS NOT NULL OR staged_upload_id IS NOT NULL);
CREATE INDEX payment_slips_staged_upload_idx ON payment_slips(staged_upload_id) WHERE staged_upload_id IS NOT NULL;
CREATE INDEX certificate_photos_staged_upload_idx ON certificate_photos(staged_upload_id) WHERE staged_upload_id IS NOT NULL;

CREATE TABLE application_submission_receipts (
  scope text NOT NULL,
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, request_id)
);
