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

export async function createReviewFixture({ mimeType = 'image/png', source = 'self', roundId = 'bbb-heat-2569', schoolName = 'Review School' } = {}) {
  const suffix = randomBytes(5).toString('hex');
  const firstName = nameFixture(`Review${suffix}`);
  const owner = await pool.query(`INSERT INTO users(google_sub,email,display_name)
    VALUES($1,$2,'Review Owner') RETURNING id`, [`review-${suffix}`, `review-owner-${suffix}@example.test`]);
  const applicant = await pool.query(`INSERT INTO applicants(first_name_en,last_name_en,date_of_birth,school_name,contact_email,contact_phone)
    VALUES($1,'Student','2017-01-01',$2,$3,'0812345678') RETURNING id`, [firstName, schoolName, `review-${suffix}@example.test`]);
  let schoolBatchId = null;
  if (source === 'school') {
    const batch = await pool.query(`INSERT INTO school_batches(coordinator_user_id,coordinator_email,school_name,source,total_satang,status)
      VALUES($1,$2,$3,'manual',75500,'pending') RETURNING id`, [owner.rows[0].id, `review-owner-${suffix}@example.test`, schoolName]);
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

// Two actual pages with a dark rectangle, so a blank canvas cannot pass.
function reviewPdf() {
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents 5 0 R >>';
  const content = '0 g 20 20 160 260 re f';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>', page, page,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let pdf = '%PDF-1.4\n';
  let table = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((value, index) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += `${index + 1} 0 obj\n${value}\nendobj\n`;
  });
  return Buffer.from(pdf + table + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + pdf.length + '\n%%EOF\n');
}
