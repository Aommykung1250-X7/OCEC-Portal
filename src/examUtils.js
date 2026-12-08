export function getExamRoundType(exam) {
  if (exam.roundType) return exam.roundType;
  const round = String(exam.round || '').toUpperCase();
  if (round.includes('FINAL X') || round.includes('FINAL_X')) return 'FINAL_X';
  if (round.includes('FINAL')) return 'FINAL';
  return 'HEAT';
}

export function formatThaiDate(date) {
  if (!date) return 'ยังไม่กำหนด';
  return new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric', calendar: 'gregory' }).format(new Date(`${date}T12:00:00`));
}

export function isCivilDate(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function formatCivilDateInput(value) {
  if (!isCivilDate(value)) return value || "";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

export function parseCivilDateInput(value) {
  if (isCivilDate(value)) return value;
  const match = /^(\d{2})\/(\d{2})\/([1-9]\d{3})$/.exec(value);
  if (!match) return "";
  const [, day, month, year] = match;
  const formatted = `${year}-${month}-${day}`;
  return isCivilDate(formatted) ? formatted : "";
}
