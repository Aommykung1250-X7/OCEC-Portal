import { randomUUID } from 'node:crypto';
import { getPool } from './db.js';

export const registrationDraftKey = { type: 'string', maxLength: 220, pattern: '^(heat|final|invite):[a-zA-Z0-9:_-]+$' };

const fieldText = { type: 'string', maxLength: 1000 };
const fieldMap = { type: 'object', maxProperties: 100, additionalProperties: fieldText };
const fieldList = { type: 'array', maxItems: 100, items: fieldText };
const object = (properties) => ({ type: 'object', additionalProperties: false, properties });
const studentFields = {
  ...Object.fromEntries([
    'firstName', 'middleName', 'lastName', 'thaiFirstName', 'thaiLastName', 'gender', 'dateOfBirth',
    'schoolName', 'certificateSchoolName', 'email', 'examEmail', 'address1', 'address2', 'city',
    'province', 'postalCode', 'phone', 'format', 'center',
  ].map((field) => [field, fieldText])),
  examEmailsByCompetition: fieldMap, grades: fieldMap, formats: fieldMap, centersByCompetition: fieldMap,
  competitionIds: fieldList, pastPaperIds: fieldList,
};

export function registrationDraftBody(photoSchema) {
  const photo = { anyOf: [photoSchema, { type: 'null' }] };
  return { ...object({
    revision: { type: ['string', 'null'], format: 'uuid' },
    snapshot: {
      ...object({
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
          applicants: { type: 'array', minItems: 1, maxItems: 100, items: { ...object({ ...studentFields, id: fieldText, certificatePhoto: photo }), required: ['id'] } },
          activeId: fieldText, source: { type: 'string', enum: ['manual', 'excel'] }, marketingConsent: { type: 'boolean' },
        }),
      }),
      required: ['step', 'applicationSource', 'form', 'certificatePhoto', 'finalSelections', 'schoolBatch'],
    },
  }), required: ['revision', 'snapshot'] };
}

export async function loadRegistrationDraft(ownerId, key) {
  const { rows } = await getPool().query(`SELECT revision, snapshot, expires_at AS "expiresAt"
    FROM registration_drafts WHERE owner_id=$1 AND draft_key=$2 AND expires_at > now()`, [ownerId, key]);
  return rows[0] || null;
}

export async function saveRegistrationDraft(ownerId, key, { revision = null, snapshot }) {
  const nextRevision = randomUUID();
  const values = [ownerId, key, nextRevision, JSON.stringify(snapshot)];
  const result = revision
    ? await getPool().query(`UPDATE registration_drafts SET revision=$3, snapshot=$4, expires_at=now()+interval '7 days'
        WHERE owner_id=$1 AND draft_key=$2 AND revision=$5 AND expires_at > now()
        RETURNING revision, expires_at AS "expiresAt"`, [...values, revision])
    : await getPool().query(`INSERT INTO registration_drafts(owner_id, draft_key, revision, snapshot, expires_at)
        VALUES ($1,$2,$3,$4,now()+interval '7 days')
        ON CONFLICT (owner_id, draft_key) DO UPDATE
        SET revision=excluded.revision, snapshot=excluded.snapshot, expires_at=excluded.expires_at
        WHERE registration_drafts.expires_at <= now()
        RETURNING revision, expires_at AS "expiresAt"`, values);
  return result.rows[0] || null;
}

export async function deleteRegistrationDraft(client, ownerId, key) {
  if (!key) return;
  await client.query('DELETE FROM registration_drafts WHERE owner_id=$1 AND draft_key=$2', [ownerId, key]);
}

export async function deleteExpiredRegistrationDrafts() {
  await getPool().query('DELETE FROM registration_drafts WHERE expires_at <= now()');
}
