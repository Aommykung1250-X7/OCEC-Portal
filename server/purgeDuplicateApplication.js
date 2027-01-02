import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { notifyApplicationSubmitted } from './applicationReviewEvents.js';
import { enqueueIntegrationJob } from './integrationQueue.js';
import { sheetIdentityDigest } from './applicationSheetLayout.js';

function conflict(message) {
  throw Object.assign(new Error(message), { statusCode: 409 });
}

// Called only inside the locked Heat duplicate check. Keep the shared payment
// and its files when at least one other member still owns the batch.
export async function purgeDuplicateApplication(client, id, numberingRoundId) {
  const { rows: [app] } = await client.query(`SELECT a.applicant_id,a.school_batch_id,ap.first_name_en,
    ap.last_name_en,ap.contact_email,ap.contact_phone FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
    WHERE a.id=$1`, [id]);
  const batch = app.school_batch_id;
  let lastMember = false;
  if (batch) {
    await client.query('SELECT id FROM school_batches WHERE id=$1 FOR UPDATE', [batch]);
    lastMember = !(await client.query('SELECT 1 FROM applications WHERE school_batch_id=$1 AND id<>$2 LIMIT 1', [batch,id])).rowCount;
  }
  // A manual Sheets sync can run outside the job queue. Don't delete an
  // application while its row is being written but has not been tracked yet.
  const { rows: years } = await client.query(`SELECT DISTINCT r.year FROM application_items ai
    JOIN exam_rounds r ON r.id=ai.exam_round_id WHERE ai.application_id=$1`, [id]);
  for (const { year } of years) {
    const key = 'ocec-google-sheet-year-' + formatGregorianCompetitionYear(year);
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired', [key]);
    if (!lock.acquired) conflict('กำลังซิงก์ Google Sheets กรุณาลองลบอีกครั้งเมื่อซิงก์เสร็จ');
  }
  const { rows: items } = await client.query(`SELECT ai.id, ai.exam_round_id, c.short_name, g.label,
      t.sheet_id,t.title,s.drive_file_id,s.academic_year,tracked.spreadsheet_row
    FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id JOIN grade_catalog g ON g.id=ai.grade_id
    LEFT JOIN google_workspace_sheet_rows tracked ON tracked.application_item_id=ai.id
    LEFT JOIN google_workspace_sheet_tabs t ON t.exam_round_id=ai.exam_round_id
    LEFT JOIN google_workspace_spreadsheets s ON s.academic_year=t.academic_year
    WHERE ai.application_id=$1 FOR UPDATE OF ai`, [id]);
  const ids = items.map(item => item.id);
  const linked = await client.query(`SELECT 1 FROM applications WHERE source_heat_application_id=$1
    UNION ALL SELECT 1 FROM results WHERE application_item_id=ANY($2)
    UNION ALL SELECT 1 FROM final_invitations WHERE heat_application_item_id=ANY($2) AND claimed_application_id IS NOT NULL
    UNION ALL SELECT 1 FROM result_owners WHERE active=true AND (application_id=$1 OR application_item_id=ANY($2))
    UNION ALL SELECT 1 FROM result_school_links WHERE item_id=ANY($2)
    UNION ALL SELECT 1 FROM result_rights WHERE claimed_application_id=$1 OR claimed_item_id=ANY($2)`, [id,ids]);
  if (linked.rowCount) conflict('ใบสมัครนี้มีผลสอบหรือใช้สิทธิ์รอบถัดไปแล้ว กรุณาตรวจสอบรายการที่เชื่อมโยงก่อนลบ');

  const { rows: payments } = await client.query('SELECT id FROM payments WHERE application_id=$1 OR school_batch_id=$2 FOR UPDATE',
    [id, lastMember ? batch : null]);
  const paymentIds = payments.map(row => row.id);
  const jobs = await client.query(`SELECT id,status FROM integration_jobs WHERE
    (kind='gmail.send' AND split_part(dedupe_key,':',2)=ANY($1::text[]))
    OR (kind IN ('sheets.sync_item','drive.rename_photo') AND payload->>'applicationItemId'=ANY($2::text[])) FOR UPDATE`,
    [[id,...paymentIds],ids]);
  if (jobs.rows.some(job => job.status === 'running')) conflict('ระบบกำลังซิงก์ใบสมัครนี้ กรุณาลองลบอีกครั้งเมื่อซิงก์เสร็จ');
  await client.query('DELETE FROM integration_jobs WHERE id=ANY($1::bigint[])', [jobs.rows.map(job => job.id)]);

  let sheetRows = 0;
  for (const item of items) {
    // Sheets may have committed a write before local row tracking was saved.
    // Search by item metadata even when the local row number is missing.
    if (!item.spreadsheet_row && !item.drive_file_id) continue;
    if (!item.drive_file_id) conflict('ไม่พบแท็บ Google Sheets ของใบสมัครนี้ กรุณาตรวจสอบการเชื่อมต่อ');
    const payload = {
      numberingRoundId,
      deleteRow: true, untracked: !item.spreadsheet_row, applicationItemId: item.id, examRoundId: item.exam_round_id,
      sheetId: item.sheet_id, sheetTitle: item.title, spreadsheetId: item.drive_file_id, academicYear: item.academic_year,
      identityDigest: sheetIdentityDigest([item.short_name, item.label, app.first_name_en, app.last_name_en, app.contact_email, app.contact_phone]),
    };
    await client.query(`INSERT INTO deferred_heat_sheet_deletions(application_item_id,numbering_round_id,payload)
      VALUES($1,$2,$3)`, [item.id, numberingRoundId, payload]);
    sheetRows++;
  }

  await client.query(`INSERT INTO retired_heat_numbers(exam_round_id,center_id,exam_number)
    SELECT exam_round_id,center_id,exam_number FROM application_items WHERE application_id=$1 AND exam_number IS NOT NULL
    UNION SELECT exam_round_id,center_id,exam_number FROM application_item_exam_number_history WHERE application_id=$1
    ON CONFLICT DO NOTHING`, [id]);
  const files = await client.query(`WITH photos AS (DELETE FROM certificate_photos WHERE application_item_id=ANY($1)
      RETURNING drive_file_id,staged_upload_id), slips AS (DELETE FROM payment_slips WHERE payment_id=ANY($2)
      RETURNING drive_file_id,staged_upload_id)
    SELECT * FROM photos UNION SELECT * FROM slips`, [ids,paymentIds]);
  for (const file of files.rows) {
    const fileId = file.drive_file_id;
    const uploadId = file.staged_upload_id;
    if (fileId) {
      const shared = await client.query('SELECT 1 FROM certificate_photos WHERE drive_file_id=$1 UNION ALL SELECT 1 FROM payment_slips WHERE drive_file_id=$1', [fileId]);
      if (!shared.rowCount) await enqueueIntegrationJob(client, 'drive.delete_orphan_upload', {fileId}, 'drive-delete-orphan:' + fileId);
    }
    if (uploadId) {
      const detached = await client.query(`UPDATE staged_uploads SET file_name='removed', registration_draft_key=NULL,
          expires_at=least(expires_at, now()-interval '6 minutes')
        WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM certificate_photos WHERE staged_upload_id=$1)
          AND NOT EXISTS (SELECT 1 FROM payment_slips WHERE staged_upload_id=$1) RETURNING id`, [uploadId]);
      if (detached.rowCount) {
        await client.query('DELETE FROM registration_queue_files WHERE upload_id=$1', [uploadId]);
        await enqueueIntegrationJob(client, 'bucket.delete_upload', {uploadId}, 'bucket-delete:' + uploadId);
      }
    }
  }
  await client.query('DELETE FROM slip_replacement_tokens WHERE payment_id=ANY($1)', [paymentIds]);
  await client.query('DELETE FROM payments WHERE id=ANY($1)', [paymentIds]);
  await client.query('DELETE FROM registration_invite_links WHERE used_application_id=$1 OR source_application_item_id=ANY($2)', [id,ids]);
  await client.query('UPDATE oauth_attempts SET final_verification_grant_id=NULL WHERE final_verification_grant_id IN (SELECT id FROM final_verification_grants WHERE heat_application_id=$1)', [id]);
  await client.query('DELETE FROM final_verification_grants WHERE heat_application_id=$1', [id]);
  await client.query('DELETE FROM final_invitations WHERE heat_application_item_id=ANY($1)', [ids]);
  await client.query('UPDATE final_invitations SET claimed_application_id=NULL WHERE claimed_application_id=$1', [id]);
  await client.query('DELETE FROM result_import_rows WHERE application_item_id=ANY($1)', [ids]);
  await client.query('DELETE FROM final_id_import_rows WHERE application_item_id=ANY($1)', [ids]);
  await client.query('DELETE FROM audit_logs WHERE entity_id=ANY($1::text[])', [[id,...ids,...paymentIds]]);
  await client.query('DELETE FROM applications WHERE id=$1', [id]);
  await client.query('DELETE FROM applicants WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM applications WHERE applicant_id=$1)', [app.applicant_id]);

  if (batch && !lastMember) {
    const { rows: [remaining] } = await client.query(`UPDATE school_batches SET total_satang=(
      SELECT coalesce(sum(total_satang),0) FROM applications WHERE school_batch_id=$1 AND deleted_at IS NULL)
      WHERE id=$1 RETURNING total_satang`, [batch]);
    const total = remaining.total_satang / 100;
    await client.query(`UPDATE registration_queue SET result=jsonb_set(jsonb_set(result,'{batch,applicationIds}',
      (result#>'{batch,applicationIds}')-$1::text),'{batch,total}',to_jsonb($3::numeric)) WHERE result#>>'{batch,id}'=$2`, [id,batch,total]);
    await client.query(`UPDATE application_submission_receipts SET response=jsonb_set(jsonb_set(response,'{applicationIds}',
      (response->'applicationIds')-$1::text),'{total}',to_jsonb($3::numeric)) WHERE response->>'id'=$2`, [id,batch,total]);
    await client.query(`UPDATE audit_logs SET after_data=jsonb_set(after_data,'{applicationIds}',(after_data->'applicationIds')-$1::text)
      WHERE entity_id=$2 AND entity_type='school_batch' AND after_data ? 'applicationIds'`, [id,batch]);
  } else {
    if (lastMember) {
      await client.query('DELETE FROM school_batches WHERE id=$1', [batch]);
      await client.query("DELETE FROM audit_logs WHERE entity_type='school_batch' AND entity_id=$1", [batch]);
    }
    await client.query("DELETE FROM registration_queue WHERE result#>>'{application,id}'=$1 OR result#>>'{batch,id}'=$2", [id,batch]);
    await client.query("DELETE FROM application_submission_receipts WHERE response->>'id'=ANY($1) OR response->>'paymentId'=ANY($2)", [[id,batch],paymentIds]);
  }
  await notifyApplicationSubmitted(client);
  return { deleted: true, sheetRows };
}

// Move all rows into the worker queue in the same transaction as numbering.
// An aborted transaction restores the deferred rows and exposes no jobs.
export async function releaseHeatSheetDeletions(client, roundId) {
  const result = await client.query(`WITH ready AS (
    DELETE FROM deferred_heat_sheet_deletions WHERE numbering_round_id=$1
    RETURNING application_item_id,payload,created_at
  )
  INSERT INTO integration_jobs(kind,payload,dedupe_key)
    SELECT 'sheets.clear_row',payload,'sheets-delete:' || application_item_id::text
    FROM ready ORDER BY created_at,application_item_id`, [roundId]);
  return result.rowCount;
}
