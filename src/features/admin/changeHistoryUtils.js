const ADDRESS_FIELD_ORDER = ['address1', 'address2', 'subdistrict', 'city', 'province', 'postalCode'];

const ADDRESS_FIELD_LABELS = {
  address1: 'บ้านเลขที่ / ถนน',
  address2: 'ที่อยู่เพิ่มเติม',
  subdistrict: 'ตำบล / แขวง',
  city: 'เขต / อำเภอ',
  province: 'จังหวัด',
  postalCode: 'รหัสไปรษณีย์',
};

const EXAM_DETAIL_FIELDS = [
  ['grade', 'ระดับชั้น'],
  ['format', 'รูปแบบการสอบ'],
  ['center', 'ศูนย์สอบ'],
  ['email', 'อีเมลเข้าสอบ'],
  ['fee', 'ค่าสมัคร'],
];

const historyDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok',
  calendar: 'gregory',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatChangeHistoryDateTime(value) {
  if (value == null || value === '') return '';
  const normalized = value instanceof Date
    ? value
    : new Date(String(value).trim().replace(/(\.\d{3})\d+/, '$1'));
  if (!Number.isFinite(normalized.getTime())) return String(value);
  const parts = Object.fromEntries(
    historyDateTimeFormatter
      .formatToParts(normalized)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute} น.`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseJsonObject(value) {
  if (isPlainObject(value)) return value;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isEmptyChangeValue(value) {
  if (value == null) return true;
  const text = String(value).trim();
  return !text || text === '—' || text === '-';
}

function diffObjectFields(oldObj, newObj) {
  const keys = [
    ...ADDRESS_FIELD_ORDER.filter((key) => key in oldObj || key in newObj),
    ...Object.keys(oldObj).filter((key) => !ADDRESS_FIELD_ORDER.includes(key)),
    ...Object.keys(newObj).filter((key) => !ADDRESS_FIELD_ORDER.includes(key) && !(key in oldObj)),
  ];
  const beforeItems = [];
  const afterItems = [];
  for (const key of keys) {
    const before = String(oldObj[key] ?? '').trim();
    const after = String(newObj[key] ?? '').trim();
    if (before === after) continue;
    const fieldLabel = ADDRESS_FIELD_LABELS[key] || key;
    beforeItems.push(`${fieldLabel} ${before || '—'}`);
    afterItems.push(`${fieldLabel} ${after || '—'}`);
  }
  return { beforeItems, afterItems };
}

function parseExamDetailValue(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split(' · ').map((part) => part.trim());
  if (parts.length !== 4 && parts.length !== 5) return null;
  if (parts[1] !== 'Online Exam' && parts[1] !== 'Paper-Based') return null;
  const feePart = parts[parts.length - 1];
  if (!feePart.endsWith(' บาท')) return null;
  if (parts.length === 5 && !parts[3].startsWith('อีเมล ')) return null;
  return {
    grade: parts[0],
    format: parts[1],
    center: parts[2],
    email: parts.length === 5 ? parts[3].slice('อีเมล '.length).trim() : '',
    fee: feePart,
  };
}

function diffExamDetailChange(oldValue, newValue) {
  const oldDetail = parseExamDetailValue(oldValue);
  const newDetail = parseExamDetailValue(newValue);
  if (!oldDetail || !newDetail) return null;
  const beforeItems = [];
  const afterItems = [];
  for (const [key, fieldLabel] of EXAM_DETAIL_FIELDS) {
    if (oldDetail[key] === newDetail[key]) continue;
    beforeItems.push(`${fieldLabel} ${oldDetail[key] || '—'}`);
    afterItems.push(`${fieldLabel} ${newDetail[key] || '—'}`);
  }
  if (!beforeItems.length) return null;
  return { beforeItems, afterItems };
}

export function formatChangeHistoryChange(change) {
  if (!change || typeof change !== 'object') return null;
  const label = String(change.label || '').trim() || 'รายละเอียด';
  const oldObj = parseJsonObject(change.oldValue);
  const newObj = parseJsonObject(change.newValue);

  if ((oldObj || newObj) && (oldObj || isEmptyChangeValue(change.oldValue)) && (newObj || isEmptyChangeValue(change.newValue))) {
    const diff = diffObjectFields(oldObj || {}, newObj || {});
    if (!diff.beforeItems.length) return null;
    return { label, ...diff };
  }

  if (label.endsWith('· รายละเอียดสอบ')) {
    const detailDiff = diffExamDetailChange(change.oldValue, change.newValue);
    if (detailDiff) return { label, ...detailDiff };
  }

  const before = String(change.oldValue ?? '').trim() || '—';
  const after = String(change.newValue ?? '').trim() || '—';
  return {
    label,
    beforeItems: [before],
    afterItems: [after],
  };
}
