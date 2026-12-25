import { getPool } from './db.js';
import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';

const rounds = { HEAT: 'HEAT', FINAL: 'FINAL', FINAL_X: 'FINAL X' };
const statuses = ['รอส่ง', 'ส่งแล้ว', 'อีเมลมีปัญหา', 'อื่น ๆ'];
const textCell = value => ({ userEnteredValue: { stringValue: String(value ?? '') } });

const layouts = {
  mock: ['วันที่', 'ชื่อ', 'ระดับชั้น', 'อีเมล', 'สถานะ', 'หมายเหตุ', 'Delivery ID'],
  papers: ['วันที่', 'ชื่อ', 'นามสกุล', 'ระดับชั้น', 'ข้อสอบเก่า', 'อีเมล', 'เบอร์โทร', 'สถานะ', 'หมายเหตุ', 'Delivery ID'],
};
const widths = { 'วันที่': 125, 'ชื่อ': 210, 'นามสกุล': 170, 'ระดับชั้น': 125, 'ข้อสอบเก่า': 300,
  'อีเมล': 230, 'เบอร์โทร': 130, 'สถานะ': 150, 'หมายเหตุ': 250 };
const columnProperties = label => ({ hiddenByUser: label === 'Delivery ID', pixelSize: widths[label] || 180 });

export function deliveryLayout(kind, headers) {
  const current = layouts[kind];
  const legacy = ['วันที่สมัคร', 'ชื่อ', 'อีเมล', 'เบอร์โทร', 'รายการสอบ', 'ระดับชั้น', 'สถานะ', 'Delivery ID',
    ...(kind === 'papers' ? ['ข้อสอบเก่า', 'ราคา (บาท)'] : []), 'หมายเหตุ'];
  const matches = expected => expected.every((label, i) => headers?.[i] === label);
  if (matches(current)) return { idColumn: String.fromCharCode(64 + current.length) };
  if (kind === 'papers') {
    const combined = current.filter(label => label !== 'นามสกุล');
    if (matches(combined)) return { idColumn: 'I', legacy: combined };
  }
  if (matches(legacy)) return { idColumn: 'H', legacy };
  throw new Error('Unexpected delivery sheet headers');
}

// Move whole columns so manual formatting, validation, notes and statuses travel with the cells.
// Keep obsolete columns hidden after the ID for recovery. Never rebuild or sort existing rows.
export function migrateDeliveryTab(kind, sheetId, legacy, names = []) {
  const requests = [];
  const range = (startIndex, endIndex = startIndex + 1) => ({ sheetId, dimension: 'COLUMNS', startIndex, endIndex });
  if (kind === 'papers') {
    if (legacy) requests.push({ insertDimension: { range: range(2), inheritFromBefore: true } });
    for (const { rowIndex, first, last } of names) {
      requests.push({ updateCells: { start: { sheetId, rowIndex, columnIndex: 1 },
        rows: [{ values: [textCell(first), textCell(last)] }], fields: 'userEnteredValue' } });
    }
  }
  if (!legacy) return requests;
  const columns = [...legacy];
  columns[0] = 'วันที่';
  if (kind === 'papers') columns.splice(2, 0, 'นามสกุล');
  const headers = layouts[kind];
  headers.forEach((label, i) => {
    const source = columns.indexOf(label);
    if (source !== i) {
      requests.push({ moveDimension: { source: range(source), destinationIndex: i } });
      columns.splice(i, 0, ...columns.splice(source, 1));
    }
    requests.push({ updateDimensionProperties: { range: range(i), properties: columnProperties(label), fields: 'pixelSize,hiddenByUser' } });
  });
  if (columns.length > headers.length) requests.push({ updateDimensionProperties: { range: range(headers.length, columns.length),
    properties: { hiddenByUser: true }, fields: 'hiddenByUser' } });
  requests.push({ updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 },
    rows: [{ values: headers.map(textCell) }], fields: 'userEnteredValue' } });
  return requests;
}

export function deliveryWorkbook(year, exam, kind) {
  const headers = layouts[kind];
  const title = `${exam} - ${kind === 'mock' ? 'Mock' : 'Past Papers'} ${formatGregorianCompetitionYear(year) || year}`;
  return {
    properties: { title },
    sheets: Object.values(rounds).map((name, sheetId) => ({
      properties: { sheetId, title: name, gridProperties: { frozenRowCount: 1, columnCount: headers.length, rowCount: 1000 } },
      basicFilter: { range: { sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: headers.length } },
      data: [{
        columnMetadata: headers.map(columnProperties),
        rowData: [{ values: headers.map(label => ({ ...textCell(label), userEnteredFormat: {
          backgroundColor: { red: 0.12, green: 0.32, blue: 0.8 },
          textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
        } })) }],
      }],
    })),
  };
}

export function deliveryRow(row) {
  const cells = (row.paper != null
    ? [row.day, row.given_name, row.last_name_en, row.grade, row.paper, row.contact_email, row.contact_phone]
    : [row.day, row.name, row.grade, row.contact_email]).map(textCell);
  cells.push({ ...textCell('รอส่ง'), dataValidation: {
    condition: { type: 'ONE_OF_LIST', values: statuses.map(userEnteredValue => ({ userEnteredValue })) },
    strict: true, showCustomUi: true,
  } }, textCell(''), textCell(row.key));
  return { values: cells };
}

export async function selectDeliveries({
  year,
  competition,
  registeredCompetition,
  grade,
  round,
  paperRound,
  paperYear,
  paperId,
  startDate,
  endDate,
  kind,
  search = '',
  paper,
  approvedOnly,
  statusFilter,
  source,
}) {
  const db = getPool();
  const normalizedYear = formatGregorianCompetitionYear(year) || String(year || '');
  const { rows } = await db.query(`SELECT a.id, a.source, a.status AS application_status, ai.id AS item, c.id AS competition_id, c.short_name AS exam,
    r.round_type, r.year AS academic_year, g.label AS grade, ap.contact_email, ap.contact_phone, ap.school_name,
    concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,'')) AS given_name, ap.last_name_en,
    concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS name,
    to_char(a.submitted_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD') AS day
    FROM applications a JOIN application_items ai ON ai.application_id=a.id
    JOIN applicants ap ON ap.id=a.applicant_id JOIN grade_catalog g ON g.id=ai.grade_id
    JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
    WHERE a.deleted_at IS NULL
      AND (r.year=$1 OR (CASE WHEN r.year ~ '^[0-9]{4}$' AND r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END)=$5)
      AND (a.status='approved' OR (NOT $4::boolean AND a.status IN ('pending','slip_issue')))
      AND (a.submitted_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN $2 AND $3
    ORDER BY a.submitted_at, ai.id`, [year, startDate, endDate, approvedOnly === true, normalizedYear]);
  let candidates = rows.map(row => ({ ...row, key: row.item }));
  if (kind === 'papers' && rows.length) {
    const byApplication = new Map();
    for (const row of rows) {
      if (!byApplication.has(row.id)) byApplication.set(row.id, []);
      byApplication.get(row.id).push(row);
    }
    const catalog = (await db.query('SELECT id, short_name AS short FROM competitions')).rows;
    const compShortById = new Map(catalog.map((c) => [c.id, c.short]));
    const purchases = await db.query(
      `SELECT p.application_id, p.past_paper_id AS id,
              COALESCE(NULLIF(btrim(p.title_snapshot), ''), NULLIF(btrim(p.snapshot->>'title'), ''), pp.title) AS title,
              COALESCE(NULLIF(btrim(p.snapshot->>'detail'), ''), pp.detail, '') AS detail,
              COALESCE(NULLIF(btrim(p.competition_id_snapshot), ''), NULLIF(btrim(p.snapshot->>'competitionId'), ''), pp.competition_id) AS competition_id,
              COALESCE(NULLIF(btrim(p.competition_short_snapshot), ''), NULLIF(btrim(p.snapshot->>'competitionShort'), ''), c.short_name) AS competition_short,
              COALESCE(p.paper_year_snapshot, pp.paper_year) AS paper_year,
              COALESCE(p.paper_round_type_snapshot, pp.paper_round_type) AS paper_round_type,
              COALESCE(p.quantity, 1) AS quantity,
              COALESCE(p.unit_price_satang, p.price_satang) / 100.0 AS unit_price,
              COALESCE(p.total_satang, p.price_satang) / 100.0 AS price
       FROM application_past_papers p
       LEFT JOIN past_papers pp ON pp.id = p.past_paper_id
       LEFT JOIN competitions c ON c.id = COALESCE(NULLIF(btrim(p.competition_id_snapshot), ''), pp.competition_id)
       WHERE p.application_id = ANY($1::uuid[])
       ORDER BY p.application_id, p.past_paper_id`,
      [[...byApplication.keys()]],
    );
    candidates = purchases.rows.map(purchase => {
      const items = byApplication.get(purchase.application_id);
      const paperCompId = purchase.competition_id || null;
      const matchedItem = paperCompId ? items.find(entry => entry.competition_id === paperCompId) : null;
      const baseItem = matchedItem || items[0];
      const paperExamShort = purchase.competition_short || compShortById.get(paperCompId) || baseItem?.exam || 'ไม่ระบุรายการสอบ';
      const displayPaper = purchase.detail ? `${purchase.title} — ${purchase.detail}` : purchase.title;
      return {
        ...baseItem,
        registered_exams: [...new Set(items.map((entry) => entry.exam))],
        registered_grades: [...new Set(items.map((entry) => entry.grade))],
        exam: paperExamShort,
        competition_id: paperCompId || baseItem?.competition_id,
        paper_id: purchase.id,
        paper_title: purchase.title,
        paper_year: purchase.paper_year != null ? Number(purchase.paper_year) : null,
        paper_round_type: purchase.paper_round_type || null,
        quantity: Number(purchase.quantity || 1),
        unit_price: Number(purchase.unit_price || 0),
        key: `${purchase.application_id}:${purchase.id}`,
        paper: displayPaper,
        price: Number(purchase.price || 0),
      };
    }).sort((a, b) => a.day.localeCompare(b.day));
  }
  const query = search.trim().toLowerCase();
  return candidates.filter(row => {
    if (competition && row.exam !== competition) return false;
    if (registeredCompetition && !(row.registered_exams || [row.exam]).includes(registeredCompetition)) return false;
    if (grade && !(row.registered_grades || [row.grade]).includes(grade)) return false;
    if (round && row.round_type !== round) return false;
    if (paperRound && row.paper_round_type !== paperRound) return false;
    if (paperYear && String(row.paper_year ?? '') !== String(paperYear)) return false;
    if (paperId && row.paper_id !== paperId) return false;
    if (paper && row.paper !== paper && row.paper_title !== paper) return false;
    if (source && source !== 'all') {
      const isSchool = row.source === 'school';
      if (source === 'school' && !isSchool) return false;
      if (source === 'individual' && isSchool) return false;
    }
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'approved' && row.application_status !== 'approved') return false;
      if (statusFilter === 'pending' && !['pending', 'slip_issue'].includes(row.application_status)) return false;
    }
    if (query) {
      const fields = [row.name, row.school_name, row.id, ...(kind === 'papers' ? [row.paper, row.paper_title, row.exam] : [])];
      if (!fields.some(value => String(value || '').toLowerCase().includes(query))) return false;
    }
    return true;
  });
}

export async function deliveryHistory(year, kind) {
  const result = await getPool().query(`SELECT l.id, l.created_at AS "createdAt", u.display_name AS actor, l.after_data AS result
    FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_user_id
    WHERE l.entity_type='delivery_sheet' AND l.entity_id=$1 AND l.action=$2
    ORDER BY l.created_at DESC,l.id DESC LIMIT 50`, [year, kind]);
  return result.rows;
}
