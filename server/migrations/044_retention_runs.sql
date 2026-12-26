-- Aggregate counts only. One committed run per Bangkok calendar day across replicas.
CREATE TABLE retention_runs (
  run_date date PRIMARY KEY,
  counts jsonb NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_retention_idx ON audit_logs(created_at);
CREATE INDEX integration_jobs_retention_idx ON integration_jobs(updated_at) WHERE status='completed';
