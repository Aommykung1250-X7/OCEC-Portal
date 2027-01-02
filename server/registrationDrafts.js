import { randomUUID } from 'node:crypto';
import { getPool, transaction } from './db.js';
import { prepareStagedFile } from './stagedUploads.js';
import { readBucketObject } from './objectBucket.js';

export const registrationDraftKey = { type: 'string', maxLength: 220, pattern: '^(heat|final|invite):[a-zA-Z0-9:_-]+$' };

const fieldText = { type: 'string', maxLength: 1000 };
const fieldMap = { type: 'object', maxProperties: 100, additionalProperties: fieldText };
const fieldList = { type: 'array', maxItems: 100, items: fieldText };
const object = (properties) => ({ type: 'object', additionalProperties: false, properties });
const studentFields = {
  ...Object.fromEntries([
    'firstName', 'middleName', 'lastName', 'thaiFirstName', 'thaiLastName', 'gender', 'dateOfBirth',
    'schoolName', 'certificateSchoolName', 'email', 'examEmail', 'address1', 'address2', 'subdistrict', 'city',
    'province', 'postalCode', 'phone', 'format', 'center',
  ].map((field) => [field, fieldText])),
  examEmailsByCompetition: fieldMap, grades: fieldMap, formats: fieldMap, centersByCompetition: fieldMap,
  templatePublicationOptOut: { type: 'boolean' },
  declinedPapers: { type: "boolean" }, competitionIds: fieldList, pastPaperIds: fieldList,
};

export function registrationDraftBody(photoSchema, schoolPhotoSchema = photoSchema) {
  const photo = { anyOf: [photoSchema, { type: 'null' }] };
  const schoolPhoto = { anyOf: [schoolPhotoSchema, { type: 'null' }] };
  return { ...object({
    revision: { type: ['string', 'null'], format: 'uuid' },
    snapshot: {
      ...object({
        paperPrices: fieldMap,
        step: { type: 'integer', minimum: 0, maximum: 4 },
        applicationSource: { type: 'string', enum: ['', 'self', 'school'] },
        form: object({ ...studentFields, source: { type: 'string', enum: ['self', 'guest'] }, marketingConsent: { type: 'boolean' } }),
        certificatePhoto: photo,
        finalSelections: {
          type: 'object', maxProperties: 20, additionalProperties: object({
            packageCode: fieldText, shirtSize: fieldText, guests: {
              type: 'array', maxItems: 100, items: object({ firstNameEn: fieldText, lastNameEn: fieldText, shirtSize: fieldText }),
            },
          }),
        },
        schoolBatch: object({
          groupName: { type: 'string', maxLength: 120 },
          applicants: { type: 'array', minItems: 1, maxItems: 100, items: { ...object({ ...studentFields, resumeStep: { type: "integer", minimum: 1, maximum: 3 }, editing: { type: "boolean" }, id: fieldText, certificatePhoto: schoolPhoto }), required: ['id'] } },
          checkout: { type: "boolean" }, activeId: fieldText, source: { type: 'string', enum: ['manual', 'excel'] }, marketingConsent: { type: 'boolean' },
        }),
      }),
      required: ['step', 'applicationSource', 'form', 'certificatePhoto', 'finalSelections', 'schoolBatch'],
    },
  }), required: ['revision', 'snapshot'] };
}

function unavailablePhoto(statusCode = 404) {
  return Object.assign(new Error('ไม่พบรูปนักเรียนในฉบับร่างนี้ กรุณาแนบรูปใหม่'), { statusCode });
}

export async function pinSchoolDraftPhoto(ownerId, key, uploadId) {
  const photo = await prepareStagedFile({ ownerId, uploadId, kind: 'photo', draftKey: key });
  const { rowCount } = await getPool().query(`UPDATE staged_uploads SET registration_draft_key=$3,
      expires_at=greatest(expires_at,now()+interval '7 days')
    WHERE id=$1 AND owner_scope=$2 AND kind='photo' AND purpose='registration'
      AND prepared_at IS NOT NULL AND consumed_at IS NULL AND expires_at>now()
      AND (registration_draft_key IS NULL OR registration_draft_key=$3)`, [uploadId, photo.ownerScope, key]);
  if (!rowCount) throw unavailablePhoto();
  return { uploadId, fileName: photo.fileName, mimeType: photo.mimeType };
}

export async function readSchoolDraftPhoto(ownerId, key, uploadId) {
  const { rows: [photo] } = await getPool().query(`SELECT object_key, byte_length, mime_type FROM staged_uploads
    WHERE id=$1 AND owner_scope=$2 AND registration_draft_key=$3 AND consumed_at IS NULL AND expires_at>now()`,
  [uploadId, `user:${ownerId}`, key]);
  if (!photo) throw unavailablePhoto();
  return { mimeType: photo.mime_type, bytes: await readBucketObject(photo.object_key, photo.byte_length) };
}

export async function loadRegistrationDraft(ownerId, key) {
  const { rows } = await getPool().query(`SELECT revision, snapshot, expires_at AS "expiresAt"
    FROM registration_drafts WHERE owner_id=$1 AND draft_key=$2 AND expires_at > now()`, [ownerId, key]);
  return rows[0] || null;
}

export async function saveRegistrationDraft(ownerId, key, { revision = null, snapshot }) {
  const nextRevision = randomUUID();
  const values = [ownerId, key, nextRevision, JSON.stringify(snapshot)];
  const uploadIds = (snapshot.schoolBatch.applicants || [])
    .map((applicant) => applicant.certificatePhoto?.uploadId).filter(Boolean);
  if (new Set(uploadIds).size !== uploadIds.length) throw unavailablePhoto(400);
  return transaction(async (client) => {
    const result = revision
      ? await client.query(`UPDATE registration_drafts SET revision=$3, snapshot=$4, expires_at=now()+interval '7 days'
        WHERE owner_id=$1 AND draft_key=$2 AND revision=$5 AND expires_at > now()
        RETURNING revision, expires_at AS "expiresAt"`, [...values, revision])
      : await client.query(`INSERT INTO registration_drafts(owner_id, draft_key, revision, snapshot, expires_at)
        VALUES ($1,$2,$3,$4,now()+interval '7 days')
        ON CONFLICT (owner_id, draft_key) DO UPDATE
        SET revision=excluded.revision, snapshot=excluded.snapshot, expires_at=excluded.expires_at
        WHERE registration_drafts.expires_at <= now()
        RETURNING revision, expires_at AS "expiresAt"`, values);
    const draft = result.rows[0] || null;
    if (draft && uploadIds.length) {
      const { rowCount } = await client.query(`UPDATE staged_uploads SET expires_at=greatest(expires_at,$4)
        WHERE id=ANY($1::uuid[]) AND owner_scope=$2 AND registration_draft_key=$3
          AND consumed_at IS NULL AND expires_at>now()`, [uploadIds, `user:${ownerId}`, key, draft.expiresAt]);
      if (rowCount !== uploadIds.length) throw unavailablePhoto(400);
    }
    return draft;
  });
}

export async function deleteRegistrationDraft(client, ownerId, key) {
  if (!key) return;
  await client.query('DELETE FROM registration_drafts WHERE owner_id=$1 AND draft_key=$2', [ownerId, key]);
}

export async function deleteExpiredRegistrationDrafts() {
  await getPool().query('DELETE FROM registration_drafts WHERE expires_at <= now()');
}
