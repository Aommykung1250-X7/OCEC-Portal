CREATE TABLE staged_uploads (
  id uuid PRIMARY KEY,
  owner_scope text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('slip', 'photo')),
  purpose text NOT NULL CHECK (purpose IN ('registration', 'slip-replacement')),
  upload_key text NOT NULL UNIQUE,
  object_key text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  byte_length integer NOT NULL CHECK (byte_length BETWEEN 1 AND 10485760),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  verify_until timestamptz,
  verify_token uuid,
  prepared_at timestamptz,
  consumed_at timestamptz,
  drive_file_id text,
  bucket_deleted_at timestamptz,
  original_deleted_at timestamptz,
  expired_cleaned_at timestamptz,
  cleanup_retry_at timestamptz,
  CONSTRAINT staged_upload_purpose_kind CHECK (purpose <> 'slip-replacement' OR kind = 'slip'),
  CONSTRAINT staged_upload_consumption_prepared CHECK (consumed_at IS NULL OR prepared_at IS NOT NULL)
);

CREATE INDEX staged_uploads_owner_created_idx ON staged_uploads(owner_scope, created_at);
CREATE INDEX staged_uploads_cleanup_idx ON staged_uploads(expires_at)
  WHERE original_deleted_at IS NULL OR (consumed_at IS NULL AND expired_cleaned_at IS NULL);
