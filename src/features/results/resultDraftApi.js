import { downloadWorkbook } from '../../excel.js';
import { RESULT_STATUS_LABELS } from '../../../shared/resultColumns.js';
import { isEligibleForNextRound } from '../../../shared/examProgression.js';

export const CHUNK_SIZE = 500;

async function apiJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `คำขอล้มเหลว (${response.status})`);
    Object.assign(error, payload, { status: response.status });
    throw error;
  }
  return payload;
}

export function fetchResultMode(roundId) {
  const qs = roundId ? `?roundId=${encodeURIComponent(roundId)}` : '';
  return apiJson(`/api/admin/result-mode${qs}`);
}

export function fetchLatestDraft(roundId) {
  return apiJson(`/api/admin/result-drafts?roundId=${encodeURIComponent(roundId)}`);
}

export function fetchDraftById(draftId) {
  return apiJson(`/api/admin/result-drafts/${encodeURIComponent(draftId)}`);
}

export function createDraft(payload) {
  return apiJson('/api/admin/result-drafts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function putDraftPart(draftId, side, partIndex, rows) {
  return apiJson(`/api/admin/result-drafts/${encodeURIComponent(draftId)}/parts/${encodeURIComponent(side)}/${partIndex}`, {
    method: 'PUT',
    body: JSON.stringify({ rows }),
  });
}

export function completeDraft(draftId) {
  return apiJson(`/api/admin/result-drafts/${encodeURIComponent(draftId)}/complete`, {
    method: 'POST',
  });
}

export function patchDraft(draftId, payload) {
  return apiJson(`/api/admin/result-drafts/${encodeURIComponent(draftId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchColumnTemplate(competitionId, side) {
  return apiJson(`/api/admin/result-templates/${encodeURIComponent(competitionId)}/${encodeURIComponent(side)}`);
}

export function saveColumnTemplate(competitionId, side, mapping) {
  return apiJson(`/api/admin/result-templates/${encodeURIComponent(competitionId)}/${encodeURIComponent(side)}`, {
    method: 'PUT',
    body: JSON.stringify({ mapping }),
  });
}

export function fetchDraftSummary(draftId) {
  return apiJson(`/api/admin/result-drafts/${encodeURIComponent(draftId)}/summary`);
}

export function publishResultDraft(draftId, payload) {
  return apiJson(`/api/admin/result-drafts/${encodeURIComponent(draftId)}/publish`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchRoundVersions(roundId) {
  return apiJson(`/api/admin/exams/${encodeURIComponent(roundId)}/result-versions`);
}

export function fetchVersionById(versionId) {
  return apiJson(`/api/admin/result-versions/${encodeURIComponent(versionId)}`);
}

export function cloneVersion(versionId) {
  return apiJson(`/api/admin/result-versions/${encodeURIComponent(versionId)}/clone`, {
    method: 'POST',
  });
}

export function fetchRoundOwnerBindings(roundId) {
  return apiJson(`/api/admin/exams/${encodeURIComponent(roundId)}/result-owners`);
}

export function searchOwnerUsers(query = '') {
  const qs = query ? `?q=${encodeURIComponent(query)}` : '';
  return apiJson(`/api/admin/result-owners/users${qs}`);
}

export function bindOwner(payload) {
  return apiJson('/api/admin/result-owners', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function uploadDraftInChunks({
  roundId,
  coverage,
  baseVersionId = null,
  rosterMeta = null,
  awardsMeta = null,
  rosterRows = [],
  awardsRows = [],
  onProgress,
}) {
  const files = {};
  if (rosterMeta) files.roster = { ...rosterMeta, rowCount: rosterRows.length };
  if (awardsMeta) files.awards = { ...awardsMeta, rowCount: awardsRows.length };

  const created = await createDraft({
    roundId,
    coverage,
    ...(baseVersionId ? { baseVersionId } : {}),
    files,
  });
  const draftId = created.draft.id;

  const rosterParts = Math.ceil(rosterRows.length / CHUNK_SIZE);
  const awardsParts = Math.ceil(awardsRows.length / CHUNK_SIZE);
  const totalParts = Math.max(1, rosterParts + awardsParts);
  let completedParts = 0;

  for (let idx = 0; idx < rosterParts; idx += 1) {
    const chunk = rosterRows.slice(idx * CHUNK_SIZE, (idx + 1) * CHUNK_SIZE);
    await putDraftPart(draftId, 'roster', idx, chunk);
    completedParts += 1;
    onProgress?.({ completedParts, totalParts, side: 'roster' });
  }

  for (let idx = 0; idx < awardsParts; idx += 1) {
    const chunk = awardsRows.slice(idx * CHUNK_SIZE, (idx + 1) * CHUNK_SIZE);
    await putDraftPart(draftId, 'awards', idx, chunk);
    completedParts += 1;
    onProgress?.({ completedParts, totalParts, side: 'awards' });
  }

  return completeDraft(draftId);
}

/**
 * Exports checked result rows to `.xlsx` preserving leading zeros (`'001'`) as explicit text cells,
 * and NEVER exporting contact info / PII.
 */
export async function exportCheckedResultsWorkbook({
  entries = [],
  competitionId = '',
  roundType = 'HEAT',
  roundTitle = 'Results',
  year = '',
  versionNumber = null,
}) {
  const headers = [
    'เลขประจำตัวสอบ',
    'ชื่อ-นามสกุล',
    'โรงเรียน',
    'ระดับชั้น',
    'รูปแบบสอบ',
    'ศูนย์สอบ',
    'รางวัล',
    'สถานะ',
    'สิทธิ์รอบถัดไป',
    'รายการพิเศษ',
    'แก้ไขโดยแอดมิน',
  ];

  const rows = [headers];
  const sorted = [...entries]
    .filter((entry) => entry && entry.status !== 'excluded')
    .sort((a, b) => String(a.no || '').localeCompare(String(b.no || ''), 'en', { numeric: true }));

  for (const entry of sorted) {
    const eligible = entry.eligibleForNext !== undefined
      ? Boolean(entry.eligibleForNext)
      : (entry.status === 'awarded' && isEligibleForNextRound(entry.award, competitionId, roundType));
    rows.push([
      String(entry.no || ''),
      String(entry.name || ''),
      String(entry.school || ''),
      String(entry.grade || ''),
      entry.format === 'online' ? 'Online' : entry.format === 'paper' ? 'Paper-Based' : String(entry.format || ''),
      String(entry.center || ''),
      entry.status === 'awarded' ? String(entry.award || '') : '',
      RESULT_STATUS_LABELS[entry.status] || String(entry.status || ''),
      eligible ? 'ผ่านเกณฑ์' : 'ไม่ผ่านเกณฑ์',
      entry.special ? 'ใช่' : '',
      entry.edited ? 'ใช่' : '',
    ]);
  }

  const safeTitle = String(roundTitle || 'results').replace(/[^A-Za-z0-9ก-๙_-]+/g, '-').slice(0, 50);
  const verSuffix = versionNumber ? `-v${versionNumber}` : '-draft';
  const filename = `ocec-results-${safeTitle}${year ? `-${year}` : ''}${verSuffix}.xlsx`;
  await downloadWorkbook([{ name: 'Results', rows }], filename);
}
