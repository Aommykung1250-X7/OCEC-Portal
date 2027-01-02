import { reviewPdf } from '../uploadFixtures.js';
import { nameFixture } from '../nameFixture.js';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { decryptQueuedEmailText } from '../../server/integrationQueue.js';

let pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function clearMockHeatRegistrationDrafts() {
  await pool.query(`DELETE FROM registration_drafts d USING users u
    WHERE d.owner_id = u.id AND u.google_sub IN ('ocec-test-candidate', 'ocec-test-coordinator')
      AND d.draft_key LIKE 'heat:%'`);
}

export async function completeMockSubmissionEmails(applicationIds) {
  const result = await pool.query(
    "UPDATE integration_jobs SET status='completed', completed_at=now() WHERE kind='gmail.send' AND dedupe_key=ANY($1::text[])",
    [applicationIds.map((id) => `application-submitted:${id}`)],
  );
  return result.rowCount;
}

export async function withExamDates(changes, run) {
  const rows = await pool.query('SELECT id, exam_date FROM exam_rounds WHERE round_type=$1', ['HEAT']);
  try {
    for (const row of rows.rows) {
      const nextDate = Object.hasOwn(changes, row.id) ? changes[row.id] : Object.hasOwn(changes, 'all') ? changes.all : row.exam_date;
      await pool.query('UPDATE exam_rounds SET exam_date=$1 WHERE id=$2', [nextDate, row.id]);
    }
    return await run();
  } finally {
    for (const row of rows.rows) await pool.query('UPDATE exam_rounds SET exam_date=$1 WHERE id=$2', [row.exam_date, row.id]);
  }
}

export async function withHeatYear(year, run) {
  const rows = await pool.query("SELECT id,year FROM exam_rounds WHERE round_type='HEAT'");
  try {
    for (const row of rows.rows) await pool.query('UPDATE exam_rounds SET year=$1 WHERE id=$2', [year, row.id]);
    return await run();
  } finally {
    for (const row of rows.rows) await pool.query('UPDATE exam_rounds SET year=$1 WHERE id=$2', [row.year, row.id]);
  }
}

export async function withRoundEditWindow(roundId, offsetDays, run) {
  const previous = await pool.query('SELECT edit_close_date FROM exam_rounds WHERE id=$1', [roundId]);
  try {
    await pool.query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date + $2::int WHERE id=$1", [roundId, offsetDays]);
    return await run();
  } finally {
    if (previous.rowCount) {
      await pool.query('UPDATE exam_rounds SET edit_close_date=$2 WHERE id=$1', [roundId, previous.rows[0].edit_close_date]);
    }
  }
}

export async function approveApplicationFixture(applicationId) {
  await pool.query("UPDATE applications SET status='approved', approved_at=now() WHERE id=$1", [applicationId]);
  await pool.query("UPDATE payments SET status='confirmed', confirmed_at=now() WHERE application_id=$1", [applicationId]);
}

export async function rejectApplicationFixture(applicationId, reason) {
  await pool.query("UPDATE applications SET status='rejected', review_note=$2 WHERE id=$1", [applicationId, reason]);
}

export async function closeFixtures() {
  await pool.end();
  // Playwright reuses its single worker across spec files. The next file needs a fresh pool.
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
}

export async function createReviewFixture({ ownerId, mimeType = 'image/png', source = 'self', roundId = 'bbb-heat-2569', schoolName = 'Review School' } = {}) {
  const suffix = randomBytes(5).toString('hex');
  const firstName = nameFixture(`Review${suffix}`);
  const owner = ownerId ? await pool.query('SELECT id,email FROM users WHERE id=$1', [ownerId]) : await pool.query(`INSERT INTO users(google_sub,email,display_name)
    VALUES($1,$2,'Review Owner') RETURNING id,email`, [`review-${suffix}`, `review-owner-${suffix}@example.test`]);
  const applicant = await pool.query(`INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
    VALUES($1,'Student','2017-01-01',$2,$3,'0812345678') RETURNING id`, [firstName, schoolName, `review-${suffix}@example.test`]);
  let schoolBatchId = null;
  if (source === 'school') {
    const batch = await pool.query(`INSERT INTO school_batches(coordinator_user_id,coordinator_email,school_name,source,total_satang,status)
      VALUES($1,$2,$3,'manual',75500,'pending') RETURNING id`, [owner.rows[0].id, owner.rows[0].email, schoolName]);
    schoolBatchId = batch.rows[0].id;
  }
  const application = await pool.query(`INSERT INTO applications(applicant_id,owner_user_id,school_batch_id,source,status,registration_total_satang,submitted_at)
    VALUES($1,$2,$3,$4,'pending',75500,now()) RETURNING id`, [applicant.rows[0].id, owner.rows[0].id, schoolBatchId, source]);
  const grade = await pool.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'");
  const center = await pool.query("SELECT id FROM exam_centers WHERE code='554'");
  await pool.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key)
    VALUES($1,$2,$3,'paper',$4,75500,'{}',$5)`, [application.rows[0].id, roundId, grade.rows[0].id, center.rows[0].id, `review-${suffix}`]);
  const payment = await pool.query(`INSERT INTO payments(application_id,expected_satang,status) VALUES($1,75500,'pending') RETURNING id`, [application.rows[0].id]);
  const isPdf = mimeType === 'application/pdf';
  const fileName = isPdf ? 'review.pdf' : 'review.png';
  const contentBytes = isPdf
    ? reviewPdf()
    : Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const slip = await pool.query(`INSERT INTO payment_slips(payment_id,file_name,mime_type,content_bytes,version) VALUES($1,$2,$3,$4,1) RETURNING id,version`, [payment.rows[0].id, fileName, mimeType, contentBytes]);
  return { id: application.rows[0].id, name: `${firstName} Student`, firstName, schoolName, email: `review-${suffix}@example.test`, paymentId: payment.rows[0].id, slipId: slip.rows[0].id, slipVersion: slip.rows[0].version };
}

export async function createPastPaperFixture() {
  const fixture = await createReviewFixture();
  const paper = (await pool.query('SELECT id,title,detail,price_satang FROM past_papers WHERE active=true ORDER BY id LIMIT 1')).rows[0];
  await pool.query(`INSERT INTO application_past_papers(application_id,past_paper_id,price_satang,snapshot)
    VALUES($1,$2,$3,$4)`, [fixture.id, paper.id, paper.price_satang, { title: paper.title, detail: paper.detail, price: paper.price_satang / 100 }]);
  return { ...fixture, paperTitle: paper.title };
}

export async function createSchoolFinalFixture({
  middleName = '',
  templatePublicationOptOut = null,
  includeDecoyFinalRound = false,
  examNumber = null,
  award = '1ST AWARD',
  eligibleForFinal = true,
  published = true,
  finalOpenOffsetDays = -1,
  finalCloseOffsetDays = 1,
  finalManuallyClosed = false,
  finalGrades = ['PRIMARY 1'],
} = {}) {
  const suffix = randomBytes(5).toString('hex');
  const firstName = nameFixture(`Browser${suffix}`);
  const lastName = 'Student';
  const name = [firstName, middleName, lastName].filter(Boolean).join(' ');
  const roundId = `bbb-final-browser-${suffix}`;
  const assignedExamNumber = examNumber || `0${suffix.slice(0, 7)}`;
  const coordinator = await pool.query(`INSERT INTO users(google_sub,email,display_name)
    VALUES($1,$2,'Browser Coordinator') RETURNING id`, [`coordinator-${suffix}`, `coordinator-${suffix}@example.test`]);
  const batch = await pool.query(`INSERT INTO school_batches(coordinator_user_id,coordinator_email,school_name,source,total_satang,status)
    VALUES($1,$2,'Browser School','manual',75500,'approved') RETURNING id`, [coordinator.rows[0].id, `coordinator-${suffix}@example.test`]);
  const applicant = await pool.query(`INSERT INTO applicants(first_name_en,last_name_en,middle_name_en,date_of_birth,school_name,contact_email,contact_phone)
    VALUES($1,$2,$4,'2017-01-01','Browser School',$3,'0812345678') RETURNING id`, [firstName, lastName, `child-${suffix}@example.test`, middleName]);
  const application = await pool.query(`INSERT INTO applications(applicant_id,owner_user_id,school_batch_id,source,status,registration_total_satang,template_publication_opt_out)
    VALUES($1,$2,$3,'school','approved',75500,$4) RETURNING id`, [applicant.rows[0].id, coordinator.rows[0].id, batch.rows[0].id,templatePublicationOptOut]);
  const grade = await pool.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'");
  const center = await pool.query("SELECT id,name FROM exam_centers WHERE code='554'");
  const decoyCenter = includeDecoyFinalRound ? await pool.query("SELECT id,name FROM exam_centers WHERE code='555'") : null;
  const item = await pool.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,fee_satang,snapshot,duplicate_key,exam_number)
    VALUES($1,'bbb-heat-2569',$2,'paper',$3,75500,'{}',$4,$5) RETURNING id`, [application.rows[0].id, grade.rows[0].id, center.rows[0].id, `browser-${suffix}`, assignedExamNumber]);
  const isOpen = !finalManuallyClosed && finalOpenOffsetDays <= 0 && finalCloseOffsetDays >= 0;
  await pool.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,exam_date,is_open,active,final_manually_closed,venue_name)
    VALUES($1,'bbb','Big Bay Bei (BBB)','2569','FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date+$2::int,(now() AT TIME ZONE 'Asia/Bangkok')::date+$3::int,(now() AT TIME ZONE 'Asia/Bangkok')::date+20,$4,true,$5,'Onsite')`,
  [roundId, finalOpenOffsetDays, finalCloseOffsetDays, isOpen, finalManuallyClosed]);
  await pool.query('UPDATE exam_rounds SET paper_price_satang=120000 WHERE id=$1', [roundId]);
  const targetGradeRows = await pool.query('SELECT id,label FROM grade_catalog WHERE label=ANY($1::text[])', [finalGrades]);
  for (const targetGrade of targetGradeRows.rows) {
    await pool.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [roundId, targetGrade.id]);
  }
  await pool.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2)', [roundId, center.rows[0].id]);
  let decoyRoundId = '';
  if (includeDecoyFinalRound) {
    decoyRoundId = `${roundId}-decoy`;
    const decoyGrade = await pool.query("SELECT id FROM grade_catalog WHERE label='SECONDARY 1'");
    await pool.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,exam_date,is_open,active,paper_price_satang)
      VALUES($1,'bbb','ZZZ Decoy Final','2569','FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+21,true,true,180000)`, [decoyRoundId]);
    await pool.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [decoyRoundId, decoyGrade.rows[0].id]);
    await pool.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2)', [decoyRoundId, decoyCenter.rows[0].id]);
  }
  await pool.query(`INSERT INTO results(application_item_id,award,eligible_for_final,published_at)
    VALUES($1,$2,$3,$4)`, [item.rows[0].id, award, eligibleForFinal, published ? new Date() : null]);
  if (eligibleForFinal) {
    await pool.query('INSERT INTO final_invitations(heat_application_item_id,final_exam_round_id) VALUES($1,$2)', [item.rows[0].id, roundId]);
  }
  return {
    name, firstName, lastName, roundId, decoyRoundId, examNumber: assignedExamNumber,
    heatApplicationId: application.rows[0].id, heatApplicationItemId: item.rows[0].id,
    coordinatorId: coordinator.rows[0].id, gradeId: grade.rows[0].id,
    centerId: center.rows[0].id, centerName: center.rows[0].name,
    decoyCenterName: decoyCenter?.rows[0]?.name || '', contactEmail: `child-${suffix}@example.test`,
  };
}

export async function finalClaimState(heatApplicationId) {
  const result = await pool.query(`SELECT a.id,a.owner_user_id,fi.claimed_application_id,fg.claimed_at
    FROM applications a JOIN final_invitations fi ON fi.claimed_application_id=a.id
    LEFT JOIN final_verification_grants fg ON fg.final_invitation_id=fi.id
    WHERE a.source_heat_application_id=$1`, [heatApplicationId]);
  return result.rows;
}

export async function makeHeatSelfOwned(heatApplicationId) {
  const owner = await pool.query("SELECT id FROM users WHERE google_sub='ocec-test-candidate'");
  if (!owner.rowCount) throw new Error('Sign in as the candidate before converting the fixture');
  await pool.query("UPDATE applications SET source='self',school_batch_id=NULL,owner_user_id=$2 WHERE id=$1", [heatApplicationId, owner.rows[0].id]);
  return owner.rows[0].id;
}

export async function replacementTokenFor(email) {
  const result = await pool.query("SELECT payload FROM integration_jobs WHERE kind='gmail.send' AND payload->>'to'=$1 ORDER BY id DESC LIMIT 1", [email]);
  if (!result.rowCount) throw new Error('Replacement email was not queued');
  const body = decryptQueuedEmailText(result.rows[0].payload.encryptedText);
  const link = body.match(/https?:\/\/\S*slip-replacement\?token=\S+/)?.[0];
  if (!link) throw new Error('Replacement email has no token URL');
  return new URL(link).searchParams.get('token');
}

export async function snapshotCatalogState() {
  const client = await pool.connect();
  try {
    const [
      competitions,
      examCenters,
      examRounds,
      examRoundGrades,
      examRoundCenters,
      paymentAccounts,
      pastPapers,
      pastPaperSaleSettings,
      pastPaperSaleItems,
      publicVisibility,
    ] = await Promise.all([
      client.query('SELECT id, short_name, name, subject, active, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids FROM competitions ORDER BY id'),
      client.query('SELECT id, code, name, active FROM exam_centers ORDER BY id'),
      client.query(`SELECT id, competition_id, title, year, round_type,
        open_date::text AS open_date, close_date::text AS close_date, edit_close_date::text AS edit_close_date,
        exam_date::text AS exam_date, exam_start_time::text AS exam_start_time, exam_end_time::text AS exam_end_time,
        is_open, accent, paper_price_satang, online_price_satang, description, active,
        final_confirm_close_date::text AS final_confirm_close_date, final_manually_closed, logo_data_url,
        final_package_prices, final_guest_price_satang, schedule_confirmed, manual_open_override,
        venue_name, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids
        FROM exam_rounds ORDER BY id`),
      client.query('SELECT exam_round_id, grade_id FROM exam_round_grades ORDER BY exam_round_id, grade_id'),
      client.query('SELECT exam_round_id, center_id FROM exam_round_centers ORDER BY exam_round_id, center_id'),
      client.query('SELECT id, bank_name, account_name, account_number, category, show_in_form, active, show_in_heat_form, show_in_final_form FROM payment_accounts ORDER BY id'),
      client.query('SELECT id, competition_id, group_name, title, detail, price_satang, active, archived, paper_round_type, paper_year, needs_review FROM past_papers ORDER BY id'),
      client.query('SELECT id, academic_year, registration_round_type FROM past_paper_sale_settings ORDER BY id'),
      client.query('SELECT sale_setting_id, past_paper_id FROM past_paper_sale_items ORDER BY sale_setting_id, past_paper_id'),
      client.query('SELECT results_years, status_years, final_years FROM public_visibility_settings WHERE singleton=true'),
    ]);
    return {
      competitions: competitions.rows,
      examCenters: examCenters.rows,
      examRounds: examRounds.rows,
      examRoundGrades: examRoundGrades.rows,
      examRoundCenters: examRoundCenters.rows,
      paymentAccounts: paymentAccounts.rows,
      pastPapers: pastPapers.rows,
      pastPaperSaleSettings: pastPaperSaleSettings.rows,
      pastPaperSaleItems: pastPaperSaleItems.rows,
      publicVisibility: publicVisibility.rows[0] || null,
    };
  } finally {
    client.release();
  }
}

export async function restoreCatalogState(snapshot) {
  if (!snapshot) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const row of snapshot.competitions) {
      await client.query(
        `INSERT INTO competitions(id, short_name, name, subject, active, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids)
         VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           short_name=EXCLUDED.short_name, name=EXCLUDED.name, subject=EXCLUDED.subject, active=EXCLUDED.active,
           past_papers_configured=EXCLUDED.past_papers_configured,
           selected_past_paper_ids=EXCLUDED.selected_past_paper_ids,
           excluded_past_paper_ids=EXCLUDED.excluded_past_paper_ids`,
        [
          row.id, row.short_name, row.name, row.subject, row.active,
          row.past_papers_configured,
          row.selected_past_paper_ids == null ? null : JSON.stringify(row.selected_past_paper_ids),
          JSON.stringify(row.excluded_past_paper_ids ?? []),
        ],
      );
    }

    for (const row of snapshot.examCenters) {
      await client.query(
        `INSERT INTO exam_centers(id, code, name, active)
         VALUES($1,$2,$3,$4)
         ON CONFLICT (id) DO UPDATE SET code=EXCLUDED.code, name=EXCLUDED.name, active=EXCLUDED.active`,
        [row.id, row.code, row.name, row.active],
      );
    }

    const snapshotRoundIds = snapshot.examRounds.map((row) => row.id);
    const extraRounds = await client.query(
      'SELECT id FROM exam_rounds WHERE NOT (id = ANY($1::text[]))',
      [snapshotRoundIds],
    );
    for (const { id } of extraRounds.rows) {
      await client.query(
        `UPDATE applications a
         SET deleted_at=COALESCE(a.deleted_at, now()), delete_reason=COALESCE(a.delete_reason, 'e2e_cleanup')
         WHERE EXISTS (SELECT 1 FROM application_items ai WHERE ai.application_id=a.id AND ai.exam_round_id=$1)`,
        [id],
      );
      const refs = await client.query(
        `SELECT (
           EXISTS(SELECT 1 FROM application_items WHERE exam_round_id=$1)
           OR EXISTS(SELECT 1 FROM application_item_exam_number_history WHERE exam_round_id=$1)
           OR EXISTS(SELECT 1 FROM final_id_import_batches WHERE exam_round_id=$1)
           OR EXISTS(SELECT 1 FROM final_invitations WHERE final_exam_round_id=$1)
           OR EXISTS(SELECT 1 FROM result_import_batches WHERE exam_round_id=$1)
         ) AS referenced`,
        [id],
      );
      if (refs.rows[0].referenced) {
        await client.query(
          'UPDATE exam_rounds SET active=false, is_open=false, final_manually_closed=true, manual_open_override=false WHERE id=$1',
          [id],
        );
      } else {
        await client.query('DELETE FROM exam_rounds WHERE id=$1', [id]);
      }
    }

    for (const row of snapshot.examRounds) {
      await client.query(
        `INSERT INTO exam_rounds(
           id, competition_id, title, year, round_type,
           open_date, close_date, edit_close_date, exam_date, exam_start_time, exam_end_time,
           is_open, accent, paper_price_satang, online_price_satang, description, active,
           final_confirm_close_date, final_manually_closed, logo_data_url,
           final_package_prices, final_guest_price_satang, schedule_confirmed, manual_open_override,
           venue_name, past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids
         )
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22,$23,$24,$25,$26,$27::jsonb,$28::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           competition_id=EXCLUDED.competition_id, title=EXCLUDED.title, year=EXCLUDED.year, round_type=EXCLUDED.round_type,
           open_date=EXCLUDED.open_date, close_date=EXCLUDED.close_date, edit_close_date=EXCLUDED.edit_close_date,
           exam_date=EXCLUDED.exam_date, exam_start_time=EXCLUDED.exam_start_time, exam_end_time=EXCLUDED.exam_end_time,
           is_open=EXCLUDED.is_open, accent=EXCLUDED.accent, paper_price_satang=EXCLUDED.paper_price_satang,
           online_price_satang=EXCLUDED.online_price_satang, description=EXCLUDED.description, active=EXCLUDED.active,
           final_confirm_close_date=EXCLUDED.final_confirm_close_date, final_manually_closed=EXCLUDED.final_manually_closed,
           logo_data_url=EXCLUDED.logo_data_url, final_package_prices=EXCLUDED.final_package_prices,
           final_guest_price_satang=EXCLUDED.final_guest_price_satang, schedule_confirmed=EXCLUDED.schedule_confirmed,
           manual_open_override=EXCLUDED.manual_open_override, venue_name=EXCLUDED.venue_name,
           past_papers_configured=EXCLUDED.past_papers_configured,
           selected_past_paper_ids=EXCLUDED.selected_past_paper_ids,
           excluded_past_paper_ids=EXCLUDED.excluded_past_paper_ids`,
        [
          row.id, row.competition_id, row.title, row.year, row.round_type,
          row.open_date, row.close_date, row.edit_close_date, row.exam_date, row.exam_start_time, row.exam_end_time,
          row.is_open, row.accent, row.paper_price_satang, row.online_price_satang, row.description, row.active,
          row.final_confirm_close_date, row.final_manually_closed, row.logo_data_url,
          row.final_package_prices == null ? null : JSON.stringify(row.final_package_prices),
          row.final_guest_price_satang, row.schedule_confirmed, row.manual_open_override,
          row.venue_name, row.past_papers_configured,
          row.selected_past_paper_ids == null ? null : JSON.stringify(row.selected_past_paper_ids),
          JSON.stringify(row.excluded_past_paper_ids ?? []),
        ],
      );
    }
    if (snapshotRoundIds.length) {
      await client.query('DELETE FROM exam_round_grades WHERE exam_round_id = ANY($1::text[])', [snapshotRoundIds]);
      await client.query('DELETE FROM exam_round_centers WHERE exam_round_id = ANY($1::text[])', [snapshotRoundIds]);
    }
    for (const row of snapshot.examRoundGrades) {
      await client.query('INSERT INTO exam_round_grades(exam_round_id, grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [row.exam_round_id, row.grade_id]);
    }
    for (const row of snapshot.examRoundCenters) {
      await client.query('INSERT INTO exam_round_centers(exam_round_id, center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [row.exam_round_id, row.center_id]);
    }

    const snapshotCenterIds = snapshot.examCenters.map((row) => row.id);
    await client.query(
      `DELETE FROM exam_centers ec
       WHERE NOT (ec.id = ANY($1::text[]))
         AND NOT EXISTS (SELECT 1 FROM application_items ai WHERE ai.center_id = ec.id)
         AND NOT EXISTS (SELECT 1 FROM application_item_exam_number_history h WHERE h.center_id = ec.id)
         AND NOT EXISTS (SELECT 1 FROM exam_round_centers rc WHERE rc.center_id = ec.id)`,
      [snapshotCenterIds],
    );

    const snapshotAccountIds = snapshot.paymentAccounts.map((row) => row.id);
    for (const row of snapshot.paymentAccounts) {
      await client.query(
        `INSERT INTO payment_accounts(id, bank_name, account_name, account_number, category, show_in_form, active, show_in_heat_form, show_in_final_form)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           bank_name=EXCLUDED.bank_name, account_name=EXCLUDED.account_name, account_number=EXCLUDED.account_number,
           category=EXCLUDED.category, show_in_form=EXCLUDED.show_in_form, active=EXCLUDED.active,
           show_in_heat_form=EXCLUDED.show_in_heat_form, show_in_final_form=EXCLUDED.show_in_final_form`,
        [row.id, row.bank_name, row.account_name, row.account_number, row.category, row.show_in_form, row.active, row.show_in_heat_form, row.show_in_final_form],
      );
    }
    await client.query(
      `DELETE FROM payment_accounts pa
       WHERE NOT (pa.id = ANY($1::text[]))
         AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.payment_account_id = pa.id)`,
      [snapshotAccountIds],
    );
    await client.query(
      `UPDATE payment_accounts SET active=false, show_in_form=false, show_in_heat_form=false, show_in_final_form=false
       WHERE NOT (id = ANY($1::text[]))`,
      [snapshotAccountIds],
    );

    await client.query('DELETE FROM past_paper_sale_items');
    await client.query('DELETE FROM past_paper_sale_settings');
    const snapshotPaperIds = snapshot.pastPapers.map((row) => row.id);
    for (const row of snapshot.pastPapers) {
      await client.query(
        `INSERT INTO past_papers(id, competition_id, group_name, title, detail, price_satang, active, archived, paper_round_type, paper_year, needs_review)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           competition_id=EXCLUDED.competition_id, group_name=EXCLUDED.group_name, title=EXCLUDED.title,
           detail=EXCLUDED.detail, price_satang=EXCLUDED.price_satang, active=EXCLUDED.active,
           archived=EXCLUDED.archived, paper_round_type=EXCLUDED.paper_round_type,
           paper_year=EXCLUDED.paper_year, needs_review=EXCLUDED.needs_review`,
        [row.id, row.competition_id, row.group_name, row.title, row.detail, row.price_satang, row.active, row.archived, row.paper_round_type, row.paper_year, row.needs_review],
      );
    }
    await client.query(
      `DELETE FROM past_papers pp
       WHERE NOT (pp.id = ANY($1::text[]))
         AND NOT EXISTS (SELECT 1 FROM application_past_papers ap WHERE ap.past_paper_id = pp.id)`,
      [snapshotPaperIds],
    );
    await client.query(
      'UPDATE past_papers SET active=false, archived=true WHERE NOT (id = ANY($1::text[]))',
      [snapshotPaperIds],
    );
    for (const row of snapshot.pastPaperSaleSettings) {
      await client.query(
        'INSERT INTO past_paper_sale_settings(id, academic_year, registration_round_type) VALUES($1,$2,$3)',
        [row.id, row.academic_year, row.registration_round_type],
      );
    }
    for (const row of snapshot.pastPaperSaleItems) {
      await client.query(
        'INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [row.sale_setting_id, row.past_paper_id],
      );
    }

    if (snapshot.publicVisibility) {
      await client.query(
        `INSERT INTO public_visibility_settings(singleton, results_years, status_years, final_years)
         VALUES(true, $1::text[], $2::text[], $3::text[])
         ON CONFLICT (singleton) DO UPDATE SET
           results_years=EXCLUDED.results_years, status_years=EXCLUDED.status_years, final_years=EXCLUDED.final_years, updated_at=now()`,
        [snapshot.publicVisibility.results_years, snapshot.publicVisibility.status_years, snapshot.publicVisibility.final_years],
      );
    } else {
      await client.query('DELETE FROM public_visibility_settings WHERE singleton=true');
    }

    await client.query('INSERT INTO catalog_revisions(singleton, revision) VALUES(true, 1) ON CONFLICT (singleton) DO NOTHING');
    await client.query('UPDATE catalog_revisions SET revision=revision+1, updated_at=now() WHERE singleton=true');

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function snapshotGoogleWorkspaceConnection() {
  const result = await pool.query('SELECT * FROM google_workspace_connection WHERE singleton=true');
  return result.rows[0] || null;
}

export async function restoreGoogleWorkspaceConnection(snapshot) {
  if (!snapshot) return;
  await pool.query(
    `INSERT INTO google_workspace_connection(
       singleton, account_email, encrypted_refresh_token, granted_scopes, connected_by,
       drive_root_folder_id, slip_root_folder_id, certificate_photo_root_folder_id,
       spreadsheet_root_folder_id, delivery_root_folder_id, connected_at, updated_at
     )
     VALUES(true, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
     ON CONFLICT (singleton) DO UPDATE SET
       account_email=EXCLUDED.account_email,
       encrypted_refresh_token=EXCLUDED.encrypted_refresh_token,
       granted_scopes=EXCLUDED.granted_scopes,
       connected_by=EXCLUDED.connected_by,
       drive_root_folder_id=EXCLUDED.drive_root_folder_id,
       slip_root_folder_id=EXCLUDED.slip_root_folder_id,
       certificate_photo_root_folder_id=EXCLUDED.certificate_photo_root_folder_id,
       spreadsheet_root_folder_id=EXCLUDED.spreadsheet_root_folder_id,
       delivery_root_folder_id=EXCLUDED.delivery_root_folder_id,
       connected_at=EXCLUDED.connected_at,
       updated_at=now()`,
    [
      snapshot.account_email,
      snapshot.encrypted_refresh_token,
      snapshot.granted_scopes,
      snapshot.connected_by,
      snapshot.drive_root_folder_id,
      snapshot.slip_root_folder_id,
      snapshot.certificate_photo_root_folder_id,
      snapshot.spreadsheet_root_folder_id,
      snapshot.delivery_root_folder_id,
      snapshot.connected_at,
    ],
  );
}
