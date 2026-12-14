import { createHash } from 'node:crypto';
import { getPool } from './db.js';
import { buildCertificatePhotoFileName, certificatePhotoRoundFolder } from './certificatePhotoFiles.js';
import { downloadGoogleDriveFile, generateGoogleDriveFileId, uploadGoogleDriveFile } from './googleWorkspace.js';
import { enqueueIntegrationJob } from './integrationQueue.js';
import { deleteBucketObject, readBucketObject } from './objectBucket.js';

const photoTargetQuery = `SELECT cp.file_name,cp.mime_type,cp.drive_file_id,
    ai.application_id,ai.exam_number,r.year,r.round_type,c.short_name,
    ap.first_name_en,ap.middle_name_en,ap.last_name_en
  FROM certificate_photos cp
  JOIN application_items ai ON ai.id=cp.application_item_id
  JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
  JOIN applications a ON a.id=ai.application_id JOIN applicants ap ON ap.id=a.applicant_id
  WHERE cp.application_item_id=$1 AND cp.staged_upload_id=$2`;
const slipTargetQuery = `SELECT file_name,mime_type,drive_file_id,uploaded_at FROM payment_slips
  WHERE id=$1 AND staged_upload_id=$2`;

function photoName(row) {
  return buildCertificatePhotoFileName({
    applicationId: row.application_id,
    examNumber: row.exam_number,
    firstNameEn: row.first_name_en,
    middleNameEn: row.middle_name_en,
    lastNameEn: row.last_name_en,
    mimeType: row.mime_type,
    existingFileName: row.file_name,
  });
}

function assertExpectedBytes(buffer, upload, location) {
  if (buffer.length !== upload.byte_length || createHash('sha256').update(buffer).digest('hex') !== upload.sha256) {
    throw Object.assign(new Error(`${location} content does not match the committed upload`), { manualReviewRequired: true });
  }
}

async function verifyDriveFile(fileId, upload, signal) {
  try {
    const contents = await downloadGoogleDriveFile(fileId, { signal });
    assertExpectedBytes(contents, upload, 'Google Drive file');
    return true;
  } catch (error) {
    if (error.statusCode === 404) return false;
    throw error;
  }
}

async function allTargetsStored(client, uploadId, jobId = null) {
  const pending = await client.query(`SELECT
    EXISTS(SELECT 1 FROM integration_jobs WHERE kind='drive.transfer_upload' AND payload->>'uploadId'=$1::text
      AND status<>'completed' AND id IS DISTINCT FROM $2::bigint)
    OR EXISTS(SELECT 1 FROM payment_slips WHERE staged_upload_id=$1::text::uuid AND drive_file_id IS NULL)
    OR EXISTS(SELECT 1 FROM certificate_photos WHERE staged_upload_id=$1::text::uuid AND drive_file_id IS NULL) AS pending`,
  [uploadId, jobId]);
  return !pending.rows[0].pending;
}

export async function transferStagedUpload(job, lease) {
  const { uploadId, targetType, targetId } = job.payload;
  const isPhoto = targetType === 'photo';
  if (!uploadId || !targetId || (!isPhoto && targetType !== 'slip')) {
    throw Object.assign(new Error('Drive transfer target is invalid'), { manualReviewRequired: true });
  }
  const targetQuery = isPhoto ? photoTargetQuery : slipTargetQuery;
  const [uploadResult, targetResult] = await Promise.all([
    getPool().query('SELECT * FROM staged_uploads WHERE id=$1 AND consumed_at IS NOT NULL', [uploadId]),
    getPool().query(targetQuery, [targetId, uploadId]),
  ]);
  const upload = uploadResult.rows[0];
  if (!upload || upload.bucket_deleted_at) throw Object.assign(new Error('Committed upload is unavailable for transfer'), { manualReviewRequired: true });
  const target = targetResult.rows[0];

  let fileId = target?.drive_file_id || job.payload.driveCandidateFileId;
  let name;
  if (target) {
    const canAlreadyExist = Boolean(fileId);
    if (!fileId) {
      fileId = await generateGoogleDriveFileId({ signal: lease.signal });
      await lease.commit((client) => client.query(`UPDATE integration_jobs SET
        payload=jsonb_set(payload,'{driveCandidateFileId}',to_jsonb($2::text)),updated_at=now()
        WHERE id=$1`, [job.id, fileId]));
    }
    name = isPhoto ? photoName(target) : target.file_name;
    if (!canAlreadyExist || !await verifyDriveFile(fileId, upload, lease.signal)) {
      const buffer = await readBucketObject(upload.object_key, upload.byte_length);
      assertExpectedBytes(buffer, upload, 'Storage Bucket object');
      await lease.assert();
      try {
        await uploadGoogleDriveFile({
          category: isPhoto ? 'photos' : 'slips',
          folders: isPhoto ? [String(target.year), target.short_name, certificatePhotoRoundFolder(target.round_type)] : [],
          uploadedAt: target.uploaded_at,
          name,
          newFileId: fileId,
          mimeType: upload.mime_type,
          buffer,
          lease,
          appProperties: isPhoto ? { ocecApplicationItemId: targetId } : { ocecPaymentSlipId: targetId },
        });
      } catch (error) {
        if (error.googleStatus !== 409) throw error;
      }
      if (!await verifyDriveFile(fileId, upload, lease.signal)) throw new Error('Google Drive file is not readable yet');
    }
  }

  return async (client) => {
    // Serialize completion for every destination sharing one Bucket upload.
    await client.query('SELECT id FROM staged_uploads WHERE id=$1 FOR UPDATE', [uploadId]);
    let linked = false;
    if (target) {
      if (isPhoto) {
        await client.query('SELECT id FROM application_items WHERE id=$1 FOR UPDATE', [targetId]);
        const updated = await client.query(`UPDATE certificate_photos
          SET drive_file_id=$3,file_name=$4,updated_at=now()
          WHERE application_item_id=$1 AND staged_upload_id=$2 AND (drive_file_id IS NULL OR drive_file_id=$3)`,
        [targetId, uploadId, fileId, name]);
        linked = updated.rowCount > 0;
        if (linked) {
          const fresh = (await client.query(photoTargetQuery, [targetId, uploadId])).rows[0];
          if (photoName(fresh) !== name) {
            await enqueueIntegrationJob(client, 'drive.rename_photo', { applicationItemId: targetId },
              `photo-transfer-rename:${uploadId}:${targetId}`);
          }
        }
      } else {
        const updated = await client.query(`UPDATE payment_slips SET drive_file_id=$3
          WHERE id=$1 AND staged_upload_id=$2 AND (drive_file_id IS NULL OR drive_file_id=$3)`, [targetId, uploadId, fileId]);
        linked = updated.rowCount > 0;
      }
    }
    if (fileId && !linked) {
      await enqueueIntegrationJob(client, 'drive.delete_orphan_upload', { fileId }, `drive-delete-orphan:${fileId}`);
    }
    if (linked) {
      await client.query('UPDATE staged_uploads SET drive_file_id=coalesce(drive_file_id,$2) WHERE id=$1', [uploadId, fileId]);
    }
    if (await allTargetsStored(client, uploadId, job.id)) {
      await enqueueIntegrationJob(client, 'bucket.delete_upload', { uploadId }, `bucket-delete:${uploadId}`);
    }
  };
}

export async function deleteStagedUpload(job, lease) {
  const { uploadId } = job.payload;
  const result = await getPool().query(`SELECT object_key,bucket_deleted_at FROM staged_uploads
    WHERE id=$1 AND consumed_at IS NOT NULL`, [uploadId]);
  const upload = result.rows[0];
  if (!upload || upload.bucket_deleted_at) return;
  if (!await allTargetsStored(getPool(), uploadId)) throw new Error('Drive transfers for this upload are still pending');
  await lease.assert();
  await deleteBucketObject(upload.object_key);
  return (client) => client.query('UPDATE staged_uploads SET bucket_deleted_at=now() WHERE id=$1', [uploadId]);
}
