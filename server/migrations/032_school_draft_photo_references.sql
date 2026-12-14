ALTER TABLE staged_uploads ADD COLUMN registration_draft_key text;
ALTER TABLE staged_uploads ADD CONSTRAINT staged_upload_draft_photo
  CHECK (registration_draft_key IS NULL OR (kind='photo' AND purpose='registration' AND prepared_at IS NOT NULL));

CREATE INDEX staged_uploads_prepared_incoming_cleanup_idx ON staged_uploads(created_at)
  WHERE prepared_at IS NOT NULL AND original_deleted_at IS NULL;
