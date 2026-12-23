// Preserve uniqueness of numeric run IDs using letters valid in applicant names.
export const nameFixture = value => value.replace(/[^A-Za-z]/g, c =>
  'Q' + String.fromCharCode(65 + (c.charCodeAt(0) >> 4), 65 + (c.charCodeAt(0) & 15)));
