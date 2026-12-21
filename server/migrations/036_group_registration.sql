-- Keep school_name as the stable shared slip owner for existing integrations.
-- The actual school belongs to each applicant.
ALTER TABLE school_batches ADD COLUMN IF NOT EXISTS group_name varchar(255);
