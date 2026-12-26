-- NULL means the application predates the choice or the client did not supply it.
ALTER TABLE applications ADD COLUMN template_publication_opt_out boolean;
