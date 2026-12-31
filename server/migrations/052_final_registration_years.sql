-- NULL follows all open years, an empty array hides every regular FINAL entry.
ALTER TABLE public_visibility_settings ADD COLUMN final_years text[];
