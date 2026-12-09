CREATE TABLE registration_drafts (
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_key text NOT NULL,
  revision uuid NOT NULL,
  snapshot jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, draft_key)
);

CREATE INDEX registration_drafts_expiry_idx ON registration_drafts (expires_at);
