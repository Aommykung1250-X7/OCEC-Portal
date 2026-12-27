// Keep the key format stable for existing application_items. Contacts can be shared.
export const normalizeIdentityText = (value) => String(value || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function registrationIdentity(applicant, roundId) {
  return [
    normalizeIdentityText(applicant.firstNameEn), normalizeIdentityText(applicant.middleNameEn), normalizeIdentityText(applicant.lastNameEn),
    applicant.dateOfBirth, normalizeIdentityText(applicant.schoolName), roundId,
  ].join('\u001f');
}
