CREATE TABLE public_edit_access (
  application_id uuid PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  failures timestamptz[] NOT NULL DEFAULT '{}',
  blocked_until timestamptz,
  token_hash text,
  application_version integer,
  expires_at timestamptz
);
