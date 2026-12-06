const MIME_EXTENSIONS = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

export function extensionForPhotoMimeType(mimeType, existingFileName = '') {
  const normalizedMime = String(mimeType || '').trim().toLowerCase();
  if (MIME_EXTENSIONS[normalizedMime]) return MIME_EXTENSIONS[normalizedMime];
  const match = String(existingFileName || '').trim().toLowerCase().match(/\.(jpe?g|png|webp)$/);
  if (match) return match[1] === 'jpeg' ? 'jpg' : match[1];
  return 'jpg';
}

export function sanitizePhotoNameToken(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');
}

export function applicationPhotoReference(applicationId) {
  const cleaned = String(applicationId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const shortCode = cleaned.slice(0, 8) || 'UNKNOWN';
  return `APP-${shortCode}`;
}

export function buildCertificatePhotoFileName({
  applicationId = '',
  examNumber = '',
  firstNameEn = '',
  middleNameEn = '',
  lastNameEn = '',
  mimeType = 'image/jpeg',
  existingFileName = '',
}) {
  const ext = extensionForPhotoMimeType(mimeType, existingFileName);
  const nameParts = [firstNameEn, middleNameEn, lastNameEn]
    .map(sanitizePhotoNameToken)
    .filter(Boolean);
  const cleanExamNumber = sanitizePhotoNameToken(examNumber);
  const prefix = cleanExamNumber || applicationPhotoReference(applicationId);
  const stem = [prefix, ...nameParts].filter(Boolean).join('_') || prefix;
  return `${stem}.${ext}`;
}

export function certificatePhotoRoundFolder(roundType) {
  const upper = String(roundType || 'HEAT').trim().toUpperCase();
  if (upper === 'FINAL_X') return 'Final X';
  if (upper === 'FINAL') return 'Final';
  return 'Heat';
}
