ALTER TABLE integration_jobs ADD COLUMN lease_token uuid;

CREATE INDEX integration_jobs_expired_lease_idx ON integration_jobs(locked_at, id)
  WHERE status = 'running';

CREATE INDEX integration_jobs_upload_pending_idx ON integration_jobs((payload->>'uploadId'))
  WHERE kind = 'drive.transfer_upload' AND status <> 'completed';
