-- Imported references are optional hints. Only verified matches become links.
ALTER TABLE result_draft_source_rows ADD COLUMN roster_item_ref text;
CREATE TABLE result_school_links (
  exam_round_id text NOT NULL REFERENCES exam_rounds(id),
  person_id uuid NOT NULL,
  item_id uuid NOT NULL UNIQUE REFERENCES application_items(id),
  PRIMARY KEY (exam_round_id, person_id)
);
ALTER TABLE final_verification_grants
  ALTER COLUMN final_invitation_id DROP NOT NULL,
  ADD COLUMN result_right_id uuid REFERENCES result_rights(id),
  ADD CONSTRAINT one_grant_source CHECK (num_nonnulls(final_invitation_id,result_right_id)=1);

-- School references grant no ownership. Keep the same short-lived phone + signed-in user flow.
CREATE VIEW available_school_results AS
SELECT rr.id right_id, rr.person_id, rr.target_round_id, rr.candidate_name,
       ai.id item_id, a.id application_id, ap.contact_phone, tr.title competition, tr.year, tr.round_type
FROM result_school_links l
JOIN result_rights rr ON rr.source_round_id=l.exam_round_id AND rr.person_id=l.person_id
JOIN result_heads h ON h.exam_round_id=l.exam_round_id AND h.current_version_id=rr.source_version_id
JOIN result_entries e ON e.version_id=h.current_version_id AND e.person_id=l.person_id
JOIN application_items ai ON ai.id=l.item_id AND ai.exam_round_id=l.exam_round_id
JOIN applications a ON a.id=ai.application_id AND a.source='school' AND a.deleted_at IS NULL AND a.status='approved'
JOIN applicants ap ON ap.id=a.applicant_id
JOIN exam_rounds tr ON tr.id=rr.target_round_id AND tr.active AND NOT tr.final_manually_closed
WHERE rr.state='available' AND e.status='awarded' AND e.eligible_for_next
  AND NOT EXISTS (SELECT 1 FROM result_owners o WHERE o.exam_round_id=l.exam_round_id AND o.person_id=l.person_id AND o.active)
  AND ((tr.manual_open_override AND (tr.close_date IS NULL OR (now() AT TIME ZONE 'Asia/Bangkok')::date <= tr.close_date))
    OR (tr.schedule_confirmed AND (now() AT TIME ZONE 'Asia/Bangkok')::date BETWEEN tr.open_date AND tr.close_date));
