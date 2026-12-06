-- 026: Per-competition grade sets, round lifecycle & venue, per-round shirt charts,
-- separate Heat/Final payment accounts, application admin soft-delete, and temporary registration links.

-- 1. Ensure canonical competitions exist (safe on existing databases)
INSERT INTO competitions(id, short_name, name, subject) VALUES
  ('bbb', 'BBB', 'Big Bay Bei (BBB)', 'Mathematics'),
  ('timo', 'TIMO', 'TIMO', 'Mathematics'),
  ('hkimo', 'HKIMO', 'HKIMO', 'Mathematics'),
  ('hkiso', 'HKISO', 'HKISO', 'Science'),
  ('hkico', 'HKICO', 'HKICO', 'Computer')
ON CONFLICT (id) DO NOTHING;

-- 2. Normalize canonical grade_catalog labels while preserving existing grade_catalog IDs
--    and all foreign-key references from application_items and exam_round_grades.
DO $$
DECLARE
  rec RECORD;
  keep_id text;
  dup RECORD;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('grade-1',  'PRIMARY 1',                   1),
      ('grade-2',  'PRIMARY 2',                   2),
      ('grade-3',  'PRIMARY 3',                   3),
      ('grade-4',  'PRIMARY 4',                   4),
      ('grade-5',  'PRIMARY 5',                   5),
      ('grade-6',  'PRIMARY 6',                   6),
      ('grade-7',  'SECONDARY 1',                 7),
      ('grade-8',  'SECONDARY 2',                 8),
      ('grade-9',  'SECONDARY 3',                 9),
      ('grade-10', 'SENIOR SECONDARY',           10),
      ('grade-11', 'PRIMARY 2 - Scratch',        11),
      ('grade-12', 'PRIMARY 3 - Scratch',        12),
      ('grade-13', 'PRIMARY 4 - Scratch',        13),
      ('grade-14', 'PRIMARY 5 - Blockly',        14),
      ('grade-15', 'PRIMARY 6 - Blockly',        15),
      ('grade-16', 'SECONDARY 1 - Blockly',      16),
      ('grade-17', 'SECONDARY 2 - Python',       17),
      ('grade-18', 'SECONDARY 3 - Python',       18),
      ('grade-19', 'SENIOR SECONDARY - Python',  19)
    ) AS v(canonical_id, canonical_label, canonical_sort)
  LOOP
    -- Find surviving existing row matching normalized label (case-insensitive, dash-insensitive)
    SELECT id INTO keep_id
    FROM grade_catalog
    WHERE lower(regexp_replace(regexp_replace(btrim(label), '\s*[—–-]\s*', ' - ', 'g'), '\s+', ' ', 'g'))
        = lower(rec.canonical_label)
    ORDER BY (id = rec.canonical_id) DESC, sort_order ASC, id ASC
    LIMIT 1;

    IF keep_id IS NOT NULL THEN
      -- Merge any duplicate rows with equivalent normalized label into keep_id
      FOR dup IN
        SELECT id FROM grade_catalog
        WHERE id <> keep_id
          AND lower(regexp_replace(regexp_replace(btrim(label), '\s*[—–-]\s*', ' - ', 'g'), '\s+', ' ', 'g'))
            = lower(rec.canonical_label)
      LOOP
        UPDATE application_items SET grade_id = keep_id WHERE grade_id = dup.id;
        INSERT INTO exam_round_grades(exam_round_id, grade_id)
          SELECT exam_round_id, keep_id FROM exam_round_grades WHERE grade_id = dup.id
        ON CONFLICT DO NOTHING;
        DELETE FROM exam_round_grades WHERE grade_id = dup.id;
        DELETE FROM grade_catalog WHERE id = dup.id;
      END LOOP;

      UPDATE grade_catalog
      SET label = rec.canonical_label,
          sort_order = rec.canonical_sort
      WHERE id = keep_id;
    ELSE
      -- Also check if canonical_id is already taken by another custom label; if so, generate safe id
      IF EXISTS (SELECT 1 FROM grade_catalog WHERE id = rec.canonical_id) THEN
        INSERT INTO grade_catalog(id, label, sort_order)
        VALUES ('canonical-' || rec.canonical_id, rec.canonical_label, rec.canonical_sort)
        ON CONFLICT (label) DO NOTHING;
      ELSE
        INSERT INTO grade_catalog(id, label, sort_order)
        VALUES (rec.canonical_id, rec.canonical_label, rec.canonical_sort);
      END IF;
    END IF;
  END LOOP;
END $$;

-- 3. Authoritative per-competition grade sets table
CREATE TABLE IF NOT EXISTS competition_grade_sets (
  competition_id text NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  grade_id text NOT NULL REFERENCES grade_catalog(id),
  sort_order integer NOT NULL,
  PRIMARY KEY (competition_id, grade_id)
);
CREATE INDEX IF NOT EXISTS competition_grade_sets_comp_sort_idx
  ON competition_grade_sets(competition_id, sort_order, grade_id);

-- Populate competition_grade_sets for BBB, TIMO, HKIMO, HKISO, HKICO
INSERT INTO competition_grade_sets(competition_id, grade_id, sort_order)
SELECT comp.competition_id, gc.id, mapping.sort_order
FROM (VALUES ('bbb'), ('timo'), ('hkimo')) AS comp(competition_id)
CROSS JOIN (VALUES
  ('PRIMARY 1',        1),
  ('PRIMARY 2',        2),
  ('PRIMARY 3',        3),
  ('PRIMARY 4',        4),
  ('PRIMARY 5',        5),
  ('PRIMARY 6',        6),
  ('SECONDARY 1',      7),
  ('SECONDARY 2',      8),
  ('SECONDARY 3',      9),
  ('SENIOR SECONDARY', 10)
) AS mapping(label, sort_order)
JOIN grade_catalog gc ON gc.label = mapping.label
ON CONFLICT (competition_id, grade_id) DO UPDATE SET sort_order = EXCLUDED.sort_order;

INSERT INTO competition_grade_sets(competition_id, grade_id, sort_order)
SELECT 'hkiso', gc.id, mapping.sort_order
FROM (VALUES
  ('PRIMARY 2',        1),
  ('PRIMARY 3',        2),
  ('PRIMARY 4',        3),
  ('PRIMARY 5',        4),
  ('PRIMARY 6',        5),
  ('SECONDARY 1',      6),
  ('SECONDARY 2',      7),
  ('SECONDARY 3',      8),
  ('SENIOR SECONDARY', 9)
) AS mapping(label, sort_order)
JOIN grade_catalog gc ON gc.label = mapping.label
ON CONFLICT (competition_id, grade_id) DO UPDATE SET sort_order = EXCLUDED.sort_order;

INSERT INTO competition_grade_sets(competition_id, grade_id, sort_order)
SELECT 'hkico', gc.id, mapping.sort_order
FROM (VALUES
  ('PRIMARY 2 - Scratch',       1),
  ('PRIMARY 3 - Scratch',       2),
  ('PRIMARY 4 - Scratch',       3),
  ('PRIMARY 5 - Blockly',       4),
  ('PRIMARY 6 - Blockly',       5),
  ('SECONDARY 1 - Blockly',     6),
  ('SECONDARY 2 - Python',      7),
  ('SECONDARY 3 - Python',      8),
  ('SENIOR SECONDARY - Python', 9)
) AS mapping(label, sort_order)
JOIN grade_catalog gc ON gc.label = mapping.label
ON CONFLICT (competition_id, grade_id) DO UPDATE SET sort_order = EXCLUDED.sort_order;

-- 4. Exam round lifecycle & Final/Final X venue name
ALTER TABLE exam_rounds
  ADD COLUMN IF NOT EXISTS schedule_confirmed boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS manual_open_override boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS venue_name text;

UPDATE exam_rounds
SET schedule_confirmed = false
WHERE open_date IS NULL OR close_date IS NULL;

UPDATE exam_rounds
SET venue_name = 'Onsite'
WHERE round_type IN ('FINAL', 'FINAL_X')
  AND (venue_name IS NULL OR btrim(venue_name) = '');

-- 5. Per-round Final / Final X shirt size chart images
CREATE TABLE IF NOT EXISTS exam_round_shirt_images (
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('chart', 'sample')),
  mime_type text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  content_bytes bytea NOT NULL CHECK (octet_length(content_bytes) BETWEEN 1 AND 5242880),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY (exam_round_id, kind)
);

-- Copy any legacy global final_shirt_images into existing FINAL/FINAL_X rounds so no existing chart is lost
INSERT INTO exam_round_shirt_images(exam_round_id, kind, mime_type, content_bytes, updated_at, updated_by)
SELECT r.id, f.kind, f.mime_type, f.content_bytes, f.updated_at, f.updated_by
FROM exam_rounds r
CROSS JOIN final_shirt_images f
WHERE r.round_type IN ('FINAL', 'FINAL_X')
ON CONFLICT (exam_round_id, kind) DO NOTHING;

-- 6. Separate payment accounts by form group (Heat vs Final / Final X)
ALTER TABLE payment_accounts
  ADD COLUMN IF NOT EXISTS show_in_heat_form boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS show_in_final_form boolean NOT NULL DEFAULT false;

UPDATE payment_accounts
SET show_in_heat_form = show_in_form,
    show_in_final_form = show_in_form
WHERE show_in_form = true
  AND show_in_heat_form = false
  AND show_in_final_form = false;

-- 7. Separate admin soft-delete from rejected status on applications
ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS delete_reason text;

CREATE INDEX IF NOT EXISTS applications_active_idx
  ON applications(submitted_at DESC) WHERE deleted_at IS NULL;

-- 8. Temporary registration invite links (bound to person + competition + year + round)
CREATE TABLE IF NOT EXISTS registration_invite_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  exam_round_id text NOT NULL REFERENCES exam_rounds(id) ON DELETE CASCADE,
  competition_id text NOT NULL REFERENCES competitions(id),
  year text NOT NULL,
  round_type text NOT NULL CHECK (round_type IN ('HEAT', 'FINAL', 'FINAL_X')),
  recipient_email text NOT NULL,
  recipient_name text NOT NULL,
  source_application_item_id uuid REFERENCES application_items(id),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id),
  used_at timestamptz,
  used_application_id uuid REFERENCES applications(id),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS registration_invite_links_round_idx
  ON registration_invite_links(exam_round_id, created_at DESC);
