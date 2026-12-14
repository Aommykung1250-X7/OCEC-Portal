-- The application verifies the exact JavaScript filename base after this lookup.
-- Only assign an index key when both engines agree on normalization, case, and
-- the 140-character limit. Other Unicode names remain candidates in the NULL bucket.
CREATE FUNCTION payment_slip_name_lookup(primary_name text, secondary_name text, fallback_name text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN (primary_name || secondary_name) COLLATE "C" !~
    U&'[^\0001-\007F\0E01-\0E3A\0E3F-\0E5B]'
  THEN lower(coalesce(nullif(left(btrim(regexp_replace(
    coalesce(nullif(primary_normalized, ''), nullif(secondary_normalized, ''), fallback_name) COLLATE "C",
    U&'[<>:"/\005C\005C|?*\0001-\001F\007F]', '-', 'g'), ' .'), 140), ''), 'Applicant') COLLATE "C")
  END
  FROM (
    SELECT btrim(regexp_replace(normalize(primary_name, NFKC) COLLATE "C",
        U&'[\0009-\000D \00A0\1680\2000-\200A\2028-\2029\202F\205F\3000\FEFF]+', ' ', 'g')) AS primary_normalized,
      btrim(regexp_replace(normalize(secondary_name, NFKC) COLLATE "C",
        U&'[\0009-\000D \00A0\1680\2000-\200A\2028-\2029\202F\205F\3000\FEFF]+', ' ', 'g')) AS secondary_normalized
  ) AS name_parts
$$;

CREATE FUNCTION applicant_payment_slip_name_lookup(
  first_name_en text, middle_name_en text, last_name_en text, first_name_th text, last_name_th text
)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT public.payment_slip_name_lookup(first_name_en || ' ' || middle_name_en || ' ' || last_name_en,
    coalesce(first_name_th, '') || ' ' || coalesce(last_name_th, ''), 'Applicant')
$$;

CREATE INDEX applicants_payment_slip_name_lookup_idx ON applicants
  (applicant_payment_slip_name_lookup(first_name_en, middle_name_en, last_name_en, first_name_th, last_name_th));

CREATE INDEX school_batches_payment_slip_name_lookup_idx ON school_batches
  (payment_slip_name_lookup(school_name, '', 'School'));

CREATE INDEX applications_applicant_id_idx ON applications(applicant_id);
CREATE INDEX payments_application_id_idx ON payments(application_id) WHERE application_id IS NOT NULL;
CREATE INDEX payments_school_batch_id_idx ON payments(school_batch_id) WHERE school_batch_id IS NOT NULL;
CREATE INDEX payment_slips_payment_upload_idx ON payment_slips(payment_id, uploaded_at);
