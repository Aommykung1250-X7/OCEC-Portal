export function registrationCountdown(closeDate, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closeDate || '') || !/^\d{4}-\d{2}-\d{2}$/.test(today || '')) return null;
  const days = (Date.parse(`${closeDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
  if (!Number.isFinite(days)) return null;
  if (days < 0) return 'ปิดรับสมัครแล้ว';
  return days === 0 ? 'สมัครได้วันสุดท้าย' : `เหลือเวลาสมัคร ${days} วัน`;
}

export function toThaiYear(year) {
  const num = Number(year);
  if (!Number.isFinite(num) || num <= 0) return String(year || '2569');
  return String(num < 2400 ? num + 543 : num);
}

export function formatShortThaiDate(date) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  return new Intl.DateTimeFormat('th-TH', { calendar: 'gregory', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00`));
}

export function splitThaiDate(date) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T12:00:00`);
  const day = new Intl.DateTimeFormat('th-TH', { calendar: 'gregory', day: 'numeric' }).format(parsed);
  const monthYear = new Intl.DateTimeFormat('th-TH', { calendar: 'gregory', month: 'long', year: 'numeric' }).format(parsed);
  return { day, monthYear };
}
