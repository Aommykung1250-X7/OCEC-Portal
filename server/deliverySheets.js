import { getPool } from './db.js';
import { getPastPaperCompetitionId } from '../shared/pastPapers.js';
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
  if (matches(legacy)) return { idColumn: 'H', legacy };
  throw new Error('Unexpected delivery sheet headers');
}

// Move whole columns so manual formatting, validation, notes and statuses travel with the cells.
// Keep obsolete columns hidden after the ID for recovery. Never rebuild or sort existing rows.
export function migrateDeliveryTab(kind, sheetId, legacy, names = []) {
  const requests = [];
  const columns = [...legacy];
  const range = (startIndex, endIndex = startIndex + 1) => ({ sheetId, dimension: 'COLUMNS', startIndex, endIndex });
  columns[0] = 'วันที่';
  if (kind === 'papers') {
    requests.push({ insertDimension: { range: range(2), inheritFromBefore: true } });
    columns.splice(2, 0, 'นามสกุล');
    for (const { rowIndex, first, last } of names) {
      requests.push({ updateCells: { start: { sheetId, rowIndex, columnIndex: 1 },
        rows: [{ values: [textCell(first), textCell(last)] }], fields: 'userEnteredValue' } });
    }
  }
  const headers = layouts[kind];
  headers.forEach((label, i) => {
    const source = columns.indexOf(label);
    if (source !== i) {
      requests.push({ moveDimension: { source: range(source), destinationIndex: i } });
      columns.splice(i, 0, ...columns.splice(source, 1));
    }
    requests.push({ updateDimensionProperties: { range: range(i), properties: columnProperties(label), fields: 'pixelSize,hiddenByUser' } });
  });
  requests.push({ updateDimensionProperties: { range: range(headers.length, columns.length),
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

export async function selectDeliveries({ year, competition, grade, round, startDate, endDate, kind, search = '', paper, approvedOnly }) {
  const db = getPool();
  const { rows } = await db.query(`SELECT a.id, ai.id AS item, c.id AS competition_id, c.short_name AS exam,
    r.round_type, g.label AS grade, ap.contact_email, ap.contact_phone, ap.school_name,
    concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,'')) AS given_name, ap.last_name_en,
    concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,''),ap.last_name_en) AS name,
    to_char(a.submitted_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD') AS day
    FROM applications a JOIN application_items ai ON ai.application_id=a.id
    JOIN applicants ap ON ap.id=a.applicant_id JOIN grade_catalog g ON g.id=ai.grade_id
    JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
    WHERE a.deleted_at IS NULL AND r.year=$1
      AND (a.status='approved' OR (NOT $4::boolean AND a.status IN ('pending','slip_issue')))
      AND (a.submitted_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN $2 AND $3
    ORDER BY a.submitted_at, ai.id`, [year, startDate, endDate, approvedOnly === true]);
  let candidates = rows.map(row => ({ ...row, key: row.item }));
  if (kind === 'papers' && rows.length) {
    const byApplication = new Map();
    for (const row of rows) {
      if (!byApplication.has(row.id)) byApplication.set(row.id, []);
      byApplication.get(row.id).push(row);
    }
    const catalog = (await db.query('SELECT id,short_name AS short FROM competitions')).rows;
    const purchases = await db.query(`SELECT p.application_id, pp.id, pp.title, pp.detail, pp.group_name, pp.competition_id,
      p.price_satang / 100.0 AS price FROM application_past_papers p JOIN past_papers pp ON pp.id=p.past_paper_id
      WHERE p.application_id=ANY($1::uuid[]) ORDER BY p.application_id, pp.id`, [[...byApplication.keys()]]);
    candidates = purchases.rows.map(purchase => {
      const items = byApplication.get(purchase.application_id);
      const id = getPastPaperCompetitionId(purchase, catalog);
      const item = id ? items.find(entry => entry.competition_id === id) : items.length === 1 ? items[0] : null;
      const target = catalog.find(entry => entry.id === id);
      return { ...(item || items[0]), exam: target?.short || item?.exam, competition_id: id || item?.competition_id,
        key: purchase.application_id + ':' + purchase.id, paper: purchase.title + ' — ' + purchase.detail, price: purchase.price };
    }).sort((a,b) => a.day.localeCompare(b.day));
  }
  const query = search.trim().toLowerCase();
  return candidates.filter(row => (!competition || row.exam === competition) && (!grade || row.grade === grade)
    && (!round || row.round_type === round) && (!paper || row.paper === paper)
    && (!query || [row.name, row.school_name, ...(kind === 'papers' ? [row.paper,row.exam] : [])]
      .some(value => value?.toLowerCase().includes(query))));
}

export async function deliveryHistory(year, kind) {
  const result = await getPool().query(`SELECT l.id, l.created_at AS "createdAt", u.display_name AS actor, l.after_data AS result
    FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_user_id
    WHERE l.entity_type='delivery_sheet' AND l.entity_id=$1 AND l.action=$2
    ORDER BY l.created_at DESC,l.id DESC LIMIT 50`, [year, kind]);
  return result.rows;
}
