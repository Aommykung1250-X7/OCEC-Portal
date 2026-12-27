import { canonicalGradeForLabel } from './competitionGrades.js';

export const MAX_RESULT_ROWS = 20000;

export const RESULT_STATUS_LABELS = Object.freeze({
  awarded: 'ได้รับรางวัล',
  no_award: 'ไม่ได้รับรางวัล',
  absent: 'ขาดสอบ',
  pending: 'รอผล',
});

const STATUS_TOKEN_MAP = new Map([
  ['ABSENT', 'absent'],
  ['ขาดสอบ', 'absent'],
  ['NO SHOW', 'absent'],
  ['DNS', 'absent'],
  ['NO AWARD', 'no_award'],
  ['NO_AWARD', 'no_award'],
  ['NONE', 'no_award'],
  ['ไม่ได้รับรางวัล', 'no_award'],
  ['PENDING', 'pending'],
  ['รอผล', 'pending'],
  ['TBD', 'pending'],
]);

const HEADER_ALIASES = Object.freeze({
  itemId: ['รหัสรายการสมัคร','application item id','reference id'],
  no: ['candidate no', 'candidate no.', 'exam no', 'exam no.', 'exam number', 'student id', 'id', 'เลขประจำตัวสอบ', 'เลขสอบ', 'รหัสผู้เข้าสอบ'],
  name: ['candidate name', 'full name', 'student name', 'name', 'ชื่อ-นามสกุล', 'ชื่อสกุล', 'ชื่อผู้เข้าสอบ', 'ชื่อผู้สมัคร'],
  firstName: ['first name', 'firstname', 'first name (en)', 'english first name', 'ชื่อ', 'ชื่อจริง', 'ชื่อ (อังกฤษ)'],
  middleName: ['middle name', 'middlename', 'middle name (en)', 'ชื่อกลาง'],
  lastName: ['last name', 'lastname', 'surname', 'last name (en)', 'english last name', 'นามสกุล', 'นามสกุล (อังกฤษ)'],
  school: ['school name', 'school', 'โรงเรียน', 'สถาบัน'],
  grade: ['grade', 'level', 'class', 'ระดับชั้น', 'ชั้น'],
  award: ['award', 'prize', 'medal', 'result', 'รางวัล', 'ผลรางวัล'],
  format: ['format', 'exam format', 'mode', 'รูปแบบการสอบ', 'รูปแบบสอบ'],
  center: ['center', 'exam center', 'venue', 'ศูนย์สอบ', 'สนามสอบ'],
});

export function columnLetter(index) {
  let n = Number(index) + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

export function cleanCellText(value) {
  if (value === null || value === undefined) return '';
  return String(value).normalize('NFKC').replace(/\u0E4D\u0E32/g, '\u0E33').replace(/\s+/g, ' ').trim();
}

export function isCorruptedExamNumberCell(raw) {
  if (raw === null || raw === undefined || raw === '') return false;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return true;
    if (!Number.isInteger(raw)) return true;
    if (!Number.isSafeInteger(raw)) return true;
    if (Math.abs(raw) >= 1e15) return true;
    return false;
  }
  const text = cleanCellText(raw);
  if (/^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i.test(text)) return true;
  if (/^\d+\.\d+$/.test(text)) return true;
  return false;
}

export function normalizeExamNumberCell(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return String(raw);
  return cleanCellText(raw);
}

export function parseAwardStatusToken(raw) {
  const cleaned = cleanCellText(raw);
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  return STATUS_TOKEN_MAP.get(upper) || STATUS_TOKEN_MAP.get(cleaned) || null;
}

export function normalizeAwardCell(raw) {
  const cleaned = cleanCellText(raw);
  if (!cleaned) return '';
  const statusToken = parseAwardStatusToken(cleaned);
  if (statusToken) return statusToken;
  return cleaned.toUpperCase();
}

export function normalizeFormatCell(raw) {
  const cleaned = cleanCellText(raw);
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (lower.includes('online') || lower.includes('ออนไลน์')) return 'online';
  if (lower.includes('paper') || lower.includes('onsite') || lower.includes('กระดาษ') || lower.includes('ศูนย์สอบ')) return 'paper';
  return cleaned;
}

export function suggestColumnMapping(side, headers = []) {
  const mapping = {};
  const normalizedHeaders = headers.map((h) => ({ raw: cleanCellText(h), key: cleanCellText(h).toLowerCase() }));
  const fields = side === 'awards'
    ? ['no', 'name', 'firstName', 'middleName', 'lastName', 'school', 'grade', 'award', 'format', 'center']
    : ['no', 'name', 'firstName', 'middleName', 'lastName', 'school', 'grade', 'format', 'center', 'itemId'];

  for (const field of fields) {
    const aliases = (HEADER_ALIASES[field] || []).map((a) => cleanCellText(a).toLowerCase());
    const exact = normalizedHeaders.find((h) => h.raw && aliases.includes(h.key));
    if (exact) mapping[field] = exact.raw;
  }
  if (mapping.name) {
    delete mapping.firstName;
    delete mapping.middleName;
    delete mapping.lastName;
  }
  return mapping;
}

function formatError(sheetName, line, colIndex, message) {
  const loc = [sheetName ? `ชีต ${sheetName}` : '', line ? `แถว ${line}` : '', colIndex >= 0 ? `คอลัมน์ ${columnLetter(colIndex)}` : '']
    .filter(Boolean)
    .join(' ');
  return loc ? `[${loc}] ${message}` : message;
}

export function mapSheet(side, cells, mapping = {}, options = {}) {
  if (side !== 'roster' && side !== 'awards') {
    return { rows: [], errors: ['ชนิดไฟล์ต้องเป็น roster หรือ awards'], errorDetails: [], headers: [], preview: [] };
  }
  const sheetName = cleanCellText(options.sheetName || '');
  const errors = [];
  const errorDetails = [];
  const addError = (line, colIndex, field, message) => {
    const formatted = formatError(sheetName, line, colIndex, message);
    errors.push(formatted);
    errorDetails.push({ sheet: sheetName, line, column: colIndex >= 0 ? columnLetter(colIndex) : '', field, message });
  };

  if (!Array.isArray(cells) || cells.length === 0) {
    addError(1, -1, 'file', 'ไฟล์ว่าง ไม่มีข้อมูลหัวตาราง');
    return { rows: [], errors, errorDetails, headers: [], preview: [] };
  }

  const rawHeaders = Array.isArray(cells[0]) ? cells[0] : [];
  const headers = rawHeaders.map(cleanCellText);
  const headerIndex = new Map();
  const duplicateHeaders = new Set();

  headers.forEach((h, idx) => {
    if (!h) return;
    const key = h.toLowerCase();
    if (headerIndex.has(key)) {
      duplicateHeaders.add(key);
      addError(1, idx, 'header', `พบชื่อหัวคอลัมน์ซ้ำ "${h}"`);
    } else {
      headerIndex.set(key, idx);
    }
  });

  const resolveColumn = (field, required = false) => {
    const mappedName = cleanCellText(mapping?.[field] || '');
    if (!mappedName) {
      if (required) addError(1, -1, field, `ยังไม่ได้จับคู่คอลัมน์ที่จำเป็น: ${field}`);
      return -1;
    }
    const key = mappedName.toLowerCase();
    if (duplicateHeaders.has(key)) {
      addError(1, headerIndex.get(key) ?? -1, field, `คอลัมน์ "${mappedName}" มีชื่อซ้ำในหัวตาราง กรุณาแก้ไขชื่อคอลัมน์ก่อนนำเข้า`);
      return -1;
    }
    if (!headerIndex.has(key)) {
      addError(1, -1, field, `ไม่พบคอลัมน์ "${mappedName}" ในหัวตาราง`);
      return -1;
    }
    return headerIndex.get(key);
  };

  const noCol = resolveColumn('no', true);
  const useSplitName = !cleanCellText(mapping?.name || '') && (cleanCellText(mapping?.firstName || '') || cleanCellText(mapping?.lastName || ''));
  const nameCol = useSplitName ? -1 : resolveColumn('name', true);
  const firstNameCol = useSplitName ? resolveColumn('firstName', true) : -1;
  const middleNameCol = useSplitName ? resolveColumn('middleName', false) : -1;
  const lastNameCol = useSplitName ? resolveColumn('lastName', true) : -1;
  const schoolCol = resolveColumn('school', true);
  const gradeCol = resolveColumn('grade', true);
  const awardCol = side === 'awards' ? resolveColumn('award', true) : -1;
  const formatCol = resolveColumn('format', false);
  const itemCol = side === 'roster' ? resolveColumn('itemId', false) : -1;
  const centerCol = resolveColumn('center', false);

  const preview = cells.slice(1, 6).map((row) => (Array.isArray(row) ? row.map(cleanCellText) : []));
  if (errors.length) {
    return { rows: [], errors, errorDetails, headers, preview };
  }

  const rows = [];
  for (let i = 1; i < cells.length; i += 1) {
    const rawRow = Array.isArray(cells[i]) ? cells[i] : [];
    const line = i + 1;
    const hasAnyValue = rawRow.some((cell) => cleanCellText(cell) !== '');
    if (!hasAnyValue) continue;

    if (rows.length >= MAX_RESULT_ROWS) {
      addError(line, -1, 'file', `จำนวนแถวข้อมูลเกินขีดจำกัดสูงสุด ${MAX_RESULT_ROWS.toLocaleString('en-US')} แถวต่อไฟล์`);
      break;
    }

    const rawNo = rawRow[noCol];
    if (isCorruptedExamNumberCell(rawNo)) {
      addError(line, noCol, 'no', `เลขประจำตัวสอบ "${String(rawNo)}" ถูก Excel แปลงเป็นตัวเลขทศนิยมหรือสัญกรณ์วิทยาศาสตร์จนเสียความแม่นยำ กรุณาจัดรูปแบบคอลัมน์เป็นข้อความ (Text)`);
      continue;
    }
    const no = normalizeExamNumberCell(rawNo);
    const name = useSplitName
      ? [
          cleanCellText(rawRow[firstNameCol]),
          middleNameCol >= 0 ? cleanCellText(rawRow[middleNameCol]) : '',
          cleanCellText(rawRow[lastNameCol]),
        ].filter(Boolean).join(' ')
      : cleanCellText(rawRow[nameCol]);
    const school = cleanCellText(rawRow[schoolCol]);
    const rawGrade = cleanCellText(rawRow[gradeCol]);
    const grade = canonicalGradeForLabel(rawGrade)?.label || rawGrade;
    const format = formatCol >= 0 ? normalizeFormatCell(rawRow[formatCol]) : '';
    const center = centerCol >= 0 ? cleanCellText(rawRow[centerCol]) : '';
    const rawAward = awardCol >= 0 ? rawRow[awardCol] : '';
    const award = awardCol >= 0 ? normalizeAwardCell(rawAward) : '';

    let rowValid = true;
    if (!no) {
      addError(line, noCol, 'no', 'เลขประจำตัวสอบว่าง');
      rowValid = false;
    }
    if (!name) {
      addError(line, useSplitName ? firstNameCol : nameCol, 'name', 'ชื่อผู้เข้าสอบว่าง');
      rowValid = false;
    }
    if (!school) {
      addError(line, schoolCol, 'school', 'ชื่อโรงเรียนว่าง');
      rowValid = false;
    }
    if (!grade) {
      addError(line, gradeCol, 'grade', 'ระดับชั้นว่าง');
      rowValid = false;
    }
    if (side === 'awards' && !award) {
      addError(line, awardCol, 'award', 'คอลัมน์รางวัลหรือสถานะว่าง');
      rowValid = false;
    }

    if (!rowValid) continue;

    const entry = {
      id: `${side}:${line}`,
      side,
      line,
      no,
      name,
      school,
      grade,
    };
    if (format) entry.format = format;
    if (itemCol >= 0 && cleanCellText(rawRow[itemCol])) entry.itemId = cleanCellText(rawRow[itemCol]);
    if (center) entry.center = center;
    if (side === 'awards') entry.award = award;
    rows.push(entry);
  }

  if (rows.length === 0 && errors.length === 0) {
    addError(2, -1, 'file', 'ไม่พบแถวข้อมูลในชีตที่เลือก');
  }

  return { rows, errors, errorDetails, headers, preview };
}
