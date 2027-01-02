import writeExcelFile from 'write-excel-file/node';
import { fields, presets, RESULT_ROSTER } from '../shared/reportFields.js';
import { reportRow, matches, clearFilters, states } from '../shared/adminRows.js';
import { listAllApplications } from './applications.js';
import { getPool } from './db.js';

const dateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok',
  dateStyle: 'short',
  timeStyle: 'short',
});
const timestamp = (value) => (value ? dateTime.format(new Date(value)).replaceAll('-', '/') + ' น.' : '');
const bad = (message) => Object.assign(new Error(message), { statusCode: 400 });
const allowed = new Set(['columns', 'mode', 'name', 'filters', 'split', 'awardsOnly', 'format', 'wait']);
const text = (s) => typeof s === 'string' && s.length <= 200;
export function validateReport(o) {
  if (
    !o ||
    !Array.isArray(o.columns) ||
    !o.columns.length ||
    o.columns.length > Object.keys(fields).length ||
    o.columns.some((c) => !text(c) || !Object.hasOwn(fields, c)) ||
    new Set(o.columns).size !== o.columns.length ||
    !['item', 'application', 'paper'].includes(o.mode) ||
    !['xlsx', 'csv'].includes(o.format) ||
    Object.keys(o).some((k) => !allowed.has(k)) ||
    !text(o.name) ||
    !o.name.trim() ||
    ['split', 'awardsOnly', 'wait'].some((k) => o[k] != null && typeof o[k] !== 'boolean')
  )
    throw bad('รูปแบบรายงานไม่ถูกต้อง');
  const f = o.filters || {};
  if (
    typeof f !== 'object' ||
    Array.isArray(f) ||
    Object.entries(f).some(([k, v]) =>
      k === 'day'
        ? v != null && !Number.isInteger(v)
        : !['source', 'status', 'exam', 'round', 'query', 'year', 'start', 'end'].includes(k) || !text(v),
    )
  )
    throw bad('ตัวกรองไม่ถูกต้อง');
  if (f.start && f.end && f.start > f.end) throw bad('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');
  if (o.split && o.mode === 'application') throw bad('เลือกแยกแถวตามรายการสอบก่อนแยกแท็บ');
  return o;
}

export function buildRows(applications, options, awards = new Map()) {
  const f = { ...clearFilters, ...options.filters };
  const rows = [];
  const payments = new Set();
  for (const app of applications) {
    const r = reportRow(app);
    const day = timestamp(app.submitted).slice(0, 10).replaceAll('/', '-');
    if (
      (f.year && r.academicYear !== f.year) ||
      (f.start && day < f.start) ||
      (f.end && day > f.end) ||
      !matches(r, { ...f, round: 'all' })
    )
      continue;
    const items = app.competitions.filter(
      (c) =>
        (options.name !== RESULT_ROSTER || (r.status === 'confirmed' && String(c.examNumber || '').trim())) &&
        (f.exam === 'all' || c.short === f.exam) &&
        (f.round === 'all' || c.roundType.replace('_', ' ') === f.round.toUpperCase()) &&
        (!options.awardsOnly || awards.has(c.applicationItemId)),
    );
    if (!items.length) continue;
    const allPapers = Array.isArray(app.pastPapers) ? app.pastPapers : [];
    const registeredCompIds = new Set(items.map((c) => c.id));
    const parts =
      options.mode === 'application'
        ? [{ items, papers: allPapers }]
        : options.mode === 'paper'
          ? allPapers.map((p) => {
              const matchedItem = items.find((c) => c.id === p.competitionId);
              return {
                items: matchedItem ? [matchedItem] : items.slice(0, 1),
                papers: [p],
              };
            })
          : items.map((c, itemIdx) => ({
              items: [c],
              papers: allPapers.filter((p) => {
                if (p.competitionId && registeredCompIds.has(p.competitionId)) {
                  return p.competitionId === c.id;
                }
                // Cross-competition or uncategorized past papers appear once on the first item
                // so they are never silently dropped and never duplicated across items.
                return itemIdx === 0;
              }),
            }));
    for (const [idx, part] of parts.entries()) {
      const join = (fn) =>
        part.items
          .map(fn)
          .filter((x) => x != null && x !== '')
          .join(', ');
      const info = app.studentInformation;
      const key = app.paymentId || app.batchId || app.id;
      const values = {
        first: info.firstName,
        last: info.lastName,
        middle: info.middleName,
        full: app.candidate,
        thaiFirst: info.thaiFirstName,
        thaiLast: info.thaiLastName,
        birth: info.dateOfBirth,
        school: app.school,
        email: app.contactEmail,
        phone: info.phone,
        templatePublicationOptOut: app.templatePublicationOptOut == null
          ? 'ไม่มีข้อมูล'
          : app.templatePublicationOptOut ? 'งดเผยแพร่' : 'ไม่ได้เลือก',
        address: [info.address1, info.address2, info.subdistrict, info.city, info.province, info.postalCode]
          .filter(Boolean)
          .join(', '),
        submitted: timestamp(app.submitted),
        approved: timestamp(app.approvedAt),
        id: app.id,
        code: r.code,
        group: app.groupName,
        issue: app.slipIssue,
        status: app.status === 'confirmed' ? 'อนุมัติ' : states[r.status],
        source: app.source === 'school' ? 'สมัครแบบกลุ่ม' : 'สมัครรายบุคคล',
        year: r.academicYear,
        exam: join((c) => c.short),
        round: join((c) => c.roundType.replace('_', ' ')),
        grade: join((c) => c.grade),
        mode: join((c) => c.format),
        center: join((c) => c.center),
        online: join((c) => c.examEmail),
        itemId: join((c) => c.applicationItemId),
        number: join((c) => c.examNumber),
        finalNumber: join((c) => (c.roundType !== 'HEAT' ? c.examNumber : '')),
        shirt: join((c) => c.shirtSize),
        guests: part.items.reduce((n, c) => n + (c.guests?.length || 0), 0),
        award: join((c) => awards.get(c.applicationItemId)),
        papers: part.papers.map((p) => p.name).join('\n'),
        fee:
          options.mode === 'paper' && parts.slice(0, idx).some((p) => p.items[0] === part.items[0])
            ? ''
            : part.items.reduce((n, c) => n + Math.round(c.fee * 100), 0) / 100,
        paperTotal: idx ? '' : app.pastPapersTotal,
        total: idx ? '' : app.totalPayment,
        paymentId: app.paymentId,
        expected: payments.has(key) ? '' : app.expectedPayment,
        payment:
          { confirmed: 'ยืนยันชำระเงิน', pending: 'รอตรวจสอบ', slip_issue: 'สลิปมีปัญหา' }[app.paymentStatus] ||
          'ยังไม่ชำระ',
      };
      payments.add(key);
      rows.push({
        tab: [values.exam, values.round, values.year].join(' '),
        cells: options.columns.map((k) => values[k] ?? ''),
      });
    }
  }
  return rows;
}

function csvCell(value) {
  const raw = String(value);
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export async function reportFile(rows, options) {
  const headers = options.columns.map((c) => fields[c]);
  if (options.format === 'csv')
    return Buffer.from(
      '\ufeff' + [headers, ...rows.map((r) => r.cells)].map((row) => row.map(csvCell).join(',')).join('\r\n'),
    );
  const sheets = new Map();
  const names = new Set();
  for (const { tab, cells } of rows) {
    const key = options.split ? tab : 'รายงาน';
    if (!sheets.has(key)) {
      const base =
        key
          .replace(/[\\/?*\[\]:']/g, ' ')
          .trim()
          .slice(0, 26) || 'รายงาน';
      let sheet = base;
      for (let i = 2; names.has(sheet.toLowerCase()); i++) sheet = base + ' ' + i;
      names.add(sheet.toLowerCase());
      sheets.set(key, {
        sheet,
        stickyRowsCount: 1,
        columns: headers.map((h) => ({ width: h === fields.itemId ? 42 : Math.max(22, h.length + 6) })),
        data: [
          headers.map((value) => ({ value, fontWeight: 'bold', color: '#FFFFFF', backgroundColor: '#193D80' })),
        ],
      });
    }
    sheets.get(key).data.push(cells);
  }
  return writeExcelFile([...sheets.values()]).toBuffer();
}

export function registerReports(app, guards) {
  app.get('/api/admin/reports', guards, async (req) => {
    const templates = await getPool().query(
      'SELECT settings FROM report_templates WHERE owner_id=$1 ORDER BY name',
      [req.user.id],
    );
    const history = await getPool()
      .query(`SELECT e.id,e.settings,e.row_count,e.created_at,u.display_name FROM report_exports e
      LEFT JOIN users u ON u.id=e.actor_id ORDER BY e.id DESC LIMIT 50`);
    return { templates: templates.rows.map((r) => r.settings), history: history.rows };
  });
  const path = '/api/admin/reports/templates';
  const conflict = (reply) => reply.code(409).send({ error: 'รูปแบบนี้ถูกแก้ไขหรือลบแล้ว กรุณาเปิดรายการใหม่อีกครั้ง' });
  function validateRevision(req) {
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(req.params.id) ||
        !Number.isInteger(req.body?.revision) || req.body.revision < 1) throw bad('ข้อมูลรูปแบบไม่ถูกต้อง');
  }
  app.get(path, guards, async () => {
    const { rows } = await getPool().query('SELECT id, name, columns, revision FROM shared_report_templates ORDER BY name');
    return { templates: rows };
  });
  async function saveTemplate(req, reply) {
    const id = req.params.id;
    if (id) validateRevision(req);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const columns = req.body?.columns;
    if (!name || name.length > 70 || Object.hasOwn(presets, name) || name === 'กำหนดเอง')
      throw bad('กรุณาใช้ชื่อรูปแบบใหม่ที่ไม่ซ้ำกับรูปแบบมาตรฐาน');
    validateReport({ name, columns, mode: 'item', format: 'xlsx' });
    try {
      const { rows } = id
        ? await getPool().query(
            'UPDATE shared_report_templates SET name=$1, columns=$2, revision=revision+1 WHERE id=$3 AND revision=$4 RETURNING *',
            [name, columns, id, req.body.revision])
        : await getPool().query('INSERT INTO shared_report_templates(name, columns) VALUES ($1,$2) RETURNING *', [name, columns]);
      return rows[0] || conflict(reply);
    } catch (error) {
      if (error.code === '23505') return reply.code(409).send({ error: 'ทีมมีรูปแบบชื่อนี้แล้ว กรุณาใช้ชื่ออื่น' });
      throw error;
    }
  }
  app.post(path, guards, saveTemplate);
  app.put(path + '/:id', guards, saveTemplate);
  app.delete(path + '/:id', guards, async (req, reply) => {
    validateRevision(req);
    const { rowCount } = await getPool().query('DELETE FROM shared_report_templates WHERE id=$1 AND revision=$2', [req.params.id, req.body.revision]);
    return rowCount ? { deleted: true } : conflict(reply);
  });
  app.post('/api/admin/reports/:action', guards, async (req, reply) => {
    const options = validateReport(req.body);
    const preview = req.params.action === 'preview';
    if (!preview && req.params.action !== 'download') throw bad('ไม่พบรายงาน');
    const {
      rows: [queue],
    } = await getPool().query(`SELECT count(*)::int AS pending,
      count(*) FILTER(WHERE kind='school')::int AS groups FROM registration_queue WHERE status IN ('processing','pending')`);
    if (!preview && options.wait && queue.pending)
      return reply.code(409).send({ error: 'ยังมีคำขอรอดำเนินการ', queue });
    const applications = await listAllApplications();
    const awards = new Map();
    if (options.awardsOnly || options.columns.includes('award')) {
      const [published, versioned] = await Promise.all([
        getPool().query(
          `SELECT res.application_item_id, res.award
           FROM results res
           JOIN application_items ai ON ai.id = res.application_item_id
           WHERE res.published_at IS NOT NULL AND res.award <> ''
             AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = ai.exam_round_id)`,
        ),
        getPool().query(
          `SELECT ro.application_item_id, e.award
           FROM result_heads h
           JOIN result_entries e ON e.version_id = h.current_version_id
           JOIN result_owners ro ON ro.exam_round_id = h.exam_round_id AND ro.person_id = e.person_id AND ro.active = true
           WHERE ro.application_item_id IS NOT NULL AND e.status = 'awarded' AND e.award <> ''`,
        ),
      ]);
      for (const r of published.rows) awards.set(r.application_item_id, r.award);
      for (const r of versioned.rows) awards.set(r.application_item_id, r.award);
    }
    const rows = buildRows(applications, options, awards);
    if (preview)
      return { total: rows.length, queue, sample: rows.slice(0, 8).map((r) => r.cells), asOf: new Date() };
    if (!rows.length) throw bad('ไม่พบข้อมูลตามตัวกรอง');
    const file = await reportFile(rows, options);
    await getPool().query('INSERT INTO report_exports(actor_id,settings,row_count) VALUES($1,$2,$3)', [
      req.user.id,
      { ...options, filters: { ...options.filters, query: options.filters?.query ? 'ค้นหาเฉพาะราย' : '' } },
      rows.length,
    ]);
    return reply
      .header('Content-Disposition', 'attachment; filename="OCEC-report.' + options.format + '"')
      .type(
        options.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      .send(file);
  });
}
