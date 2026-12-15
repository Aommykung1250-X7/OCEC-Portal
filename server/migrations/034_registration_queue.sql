CREATE TABLE registration_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('individual', 'school')),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  payload text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  result jsonb,
  error text,
  UNIQUE (owner_id, kind, request_id)
);

CREATE INDEX registration_queue_pending ON registration_queue(available_at, accepted_at, id)
  WHERE status = 'pending';
CREATE INDEX registration_queue_processing ON registration_queue(lease_until)
  WHERE status = 'processing';

CREATE TABLE registration_queue_files (
  upload_id uuid PRIMARY KEY REFERENCES staged_uploads(id) ON DELETE CASCADE,
  queue_id uuid NOT NULL REFERENCES registration_queue(id) ON DELETE CASCADE
);
CREATE INDEX registration_queue_files_queue ON registration_queue_files(queue_id);
