import { formatGregorianCompetitionYear } from './competitionDisplay.js';

export const states = { confirmed: 'ยืนยันแล้ว', pending: 'รอตรวจสลิป', issue: 'สลิปมีปัญหา', rejected: 'ไม่อนุมัติ' };
export const sources = ['รายบุคคล', 'กลุ่ม'];
export const clearFilters = { status: 'all', exam: 'all', source: 'all', round: 'all', day: null, query: '' };
export const fmt = value => value.toLocaleString('th-TH');
const dayMs = 86400000;
const bangkokOffset = 7 * 3600000;
const dayOf = time => Math.floor((time + bangkokOffset) / dayMs);
const label = full => new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
  day: 'numeric', month: 'short', year: full ? 'numeric' : undefined, timeZone: 'UTC',
});
const shortDate = label(false);
const fullDate = label(true);
const clock = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
export const date = (day, full = false) => Number.isFinite(day)
  ? (full ? fullDate : shortDate).format((dayOf(Date.now()) - day) * dayMs) : '—';

export const reviewFilters = { all: 'ทั้งหมด', pending: 'รอตรวจสอบ', confirmed: states.confirmed, issue: states.issue, rejected: states.rejected };

export function reviewStatus(item) {
  if (item.status === 'rejected') return 'rejected';
  if (item.slipIssue) return 'issue';
  if (item.hasPendingPayment || item.paymentRecords?.some(p => p.status === 'pending')) return 'pending';
  return item.status;
}

export function reportRow(item) {
  const time = Date.parse(item.submitted);
  const competitions = item.competitions || [];
  const numbers = competitions.map(c => c.examNumber).filter(Boolean);
  const code = 'OC-' + item.year + '-' + item.id.toUpperCase();
  const roundType = item.roundType || competitions[0]?.roundType;
  return {
    ...item, code, name: item.candidate,
    number: numbers.join(', ') || item.finalId || item.heatId,
    academicYear: formatGregorianCompetitionYear(item.year),
    source: sources[item.source === 'school' ? 1 : 0],
    round: roundType === 'FINAL_X' ? 'Final X' : item.kind,
    status: reviewStatus(item),
    day: Number.isFinite(time) ? dayOf(Date.now()) - dayOf(time) : null,
    time: Number.isFinite(time) ? clock.format(time) : '',
    search: [code, item.candidate, [item.studentInformation?.thaiFirstName, item.studentInformation?.thaiLastName].filter(Boolean).join(" "),
      item.contactEmail, item.phone, item.studentInformation?.phone, item.batchId, item.groupName,
      item.school, item.heatId, item.finalId, ...numbers].filter(Boolean).join(' ').toLowerCase(),
    original: item,
  };
}

export function matches(row, filters) {
  return ['status', 'round', 'source'].every(k => filters[k] === 'all' || filters[k] === row[k])
    && (filters.exam === 'all' || row.competitions.some(c => c.short === filters.exam))
    && (filters.day === null || filters.day === row.day)
    && row.search.includes(filters.query.trim().toLowerCase());
}
