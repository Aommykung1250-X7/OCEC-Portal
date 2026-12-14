import { paymentSlipDisplayName, paymentSlipFileName, paymentSlipFileNameBase, paymentSlipYear } from './paymentSlipFiles.js';

const matchingSlips = `
  WITH bounds AS (
    SELECT make_timestamptz($2::integer,1,1,0,0,0,'Asia/Bangkok') AS start_at,
      make_timestamptz($2::integer+1,1,1,0,0,0,'Asia/Bangkok') AS end_at
  )
  SELECT ps.mime_type, false AS "isSchoolBatch", NULL AS "schoolName",
    ap.first_name_en AS "firstNameEn", ap.middle_name_en AS "middleNameEn", ap.last_name_en AS "lastNameEn",
    ap.first_name_th AS "firstNameTh", ap.last_name_th AS "lastNameTh"
  FROM (
    SELECT *, applicant_payment_slip_name_lookup(first_name_en,middle_name_en,last_name_en,first_name_th,last_name_th) AS name_key
    FROM applicants
  ) ap
  JOIN applications a ON a.applicant_id=ap.id
  JOIN payments p ON p.application_id=a.id
  JOIN payment_slips ps ON ps.payment_id=p.id
  CROSS JOIN bounds
  WHERE (ap.name_key=$1 OR ap.name_key IS NULL)
    AND ps.uploaded_at>=bounds.start_at AND ps.uploaded_at<bounds.end_at
  UNION ALL
  SELECT ps.mime_type, true, sb.school_name, NULL, NULL, NULL, NULL, NULL
  FROM (
    SELECT id, school_name, payment_slip_name_lookup(school_name,'','School') AS name_key
    FROM school_batches
  ) sb
  JOIN payments p ON p.school_batch_id=sb.id
  JOIN payment_slips ps ON ps.payment_id=p.id
  CROSS JOIN bounds
  WHERE (sb.name_key=$1 OR sb.name_key IS NULL)
    AND ps.uploaded_at>=bounds.start_at AND ps.uploaded_at<bounds.end_at`;

export async function nextPaymentSlipFileName(client, displayName, mimeType) {
  const baseName = paymentSlipFileNameBase(displayName, mimeType);
  let year = Number(paymentSlipYear(new Date()));
  while (true) {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`payment-slip:${year}:${baseName}`]);
    const { rows: [{ uploadedAt }] } = await client.query('SELECT clock_timestamp() AS "uploadedAt"');
    const lockedYear = Number(paymentSlipYear(uploadedAt));
    if (lockedYear !== year) {
      year = lockedYear;
      continue;
    }

    // Resolve against current owner names so school or applicant edits still apply to earlier slips.
    const existing = await client.query(matchingSlips, [baseName, year]);
    const sequence = existing.rows.reduce((count, row) => {
      try {
        return count + (paymentSlipFileNameBase(paymentSlipDisplayName(row), row.mime_type) === baseName ? 1 : 0);
      } catch {
        return count;
      }
    }, 0);
    return { fileName: paymentSlipFileName(displayName, mimeType, sequence), uploadedAt };
  }
}
