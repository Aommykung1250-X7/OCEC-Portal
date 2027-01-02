import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTab, inspectTab } from '../server/sheetChecks.js';
import { APPLICATION_HEADERS, writeApplicationSheetRow } from '../server/applicationSheetLayout.js';
import { buildRows, validateReport, reportFile } from '../server/reports.js';
import read from 'read-excel-file/node';

test('audit uses row identity after sorting and blocks duplicates, untagged data and changed identity', async () => {
  const cells = ['today', 'approved', 'A', 'B'];
  const check = (values, locations) => compareTab([{ id: 'a', cells }], [[], ...values], locations)[0].state;
  const loc = { id: 'a', index: 2 };
  assert.equal(check([[], [...cells, 'staff notes']], [loc]), 'matched');
  assert.equal(check([[], ['today', 'pending', 'A', 'B']], [loc]), 'outdated');
  assert.equal(check([[], ['today', 'approved', 'Other', 'B']], [loc]), 'conflict');
  assert.equal(check([cells, cells], [loc, { ...loc, index: 1 }]), 'conflict');
  assert.equal(check([cells, cells], [loc]), 'conflict');
  assert.equal(check([cells], []), 'conflict');
  assert.equal(check([], []), 'missing');
  const result = await inspectTab(
    { drive_file_id: 'drive', title: 'A', sheet_id: 2 },
    [{ id: 'a', cells }],
    async () => ({ sheets: [{ properties: { title: 'A', sheetId: 3 } }] }),
  );
  assert.equal(result[0].state, 'conflict');
});
test('repair targets the specific metadata ID, never a stale row number or columns after Y', async () => {
  const request = async (url, opt) => {
    if (url.includes('?fields=')) return { sheets: [{ properties: { title: 'T', sheetId: 1 } }] };
    if (url.endsWith(':search'))
      return {
        matchedDeveloperMetadata: [
          { developerMetadata: { metadataId: 23, location: { dimensionRange: { sheetId: 1, startIndex: 4 } } } },
        ],
      };
    if (!opt) return { values: [APPLICATION_HEADERS] };
    assert.ok(url.endsWith(':batchUpdateByDataFilter'));
    const [update] = JSON.parse(opt.body).data;
    assert.equal(update.dataFilter.developerMetadataLookup.metadataId, 23);
    assert.equal(update.values[0].length, 25);
    return { totalUpdatedRows: 1 };
  };
  assert.equal(
    (await writeApplicationSheetRow(request, 'id', 'T', 'a', Array(25).fill('x'), true)).outcome,
    'updated',
  );
});
test('group totals, paper line items and Bangkok day cutoffs', () => {
  const app = {
    submitted: '2026-12-31T17:01Z',
    paymentId: 'same',
    source: 'school',
    status: 'confirmed',
    year: '2026',
    expectedPayment: 2400,
    totalPayment: 1200,
    pastPapersTotal: 200,
    studentInformation: {},
    competitions: [{ id: 'c', short: 'BBB', roundType: 'HEAT', fee: 1000 }],
    pastPapers: [
      { name: 'one', competitionId: 'c' },
      { name: 'two', competitionId: 'c' },
    ],
  };
  const apps = ['a', 'b'].map((id) => ({ ...app, id }));
  const config = {
    mode: 'paper',
    columns: ['papers', 'fee', 'total', 'expected'],
    filters: { start: '2027-01-01', source: 'กลุ่ม' },
  };
  assert.deepEqual(
    buildRows(apps, config).map((r) => r.cells),
    [
      ['one', 1000, 1200, 2400],
      ['two', '', '', ''],
      ['one', 1000, 1200, ''],
      ['two', '', '', ''],
    ],
  );
  assert.equal(buildRows(apps, { ...config, filters: { end: '2026-12-31' } }).length, 0);
});
test('only valid columns are exported, CSV escapes formulas and Excel separates rounds', async () => {
  const options = { columns: ['first'], format: 'csv', mode: 'item', name: 'test' };
  for (const columns of [['first', 'first'], ['__proto__'], []])
    assert.throws(() => validateReport({ ...options, columns }));
  const rows = [
    { tab: 'BBB HEAT', cells: ['=1+1'] },
    { tab: 'BBB FINAL', cells: ['Bob'] },
  ];
  assert.match((await reportFile(rows, options)).toString(), /"'=1\+1"/);
  const workbook = await read(await reportFile(rows, { ...options, format: 'xlsx', split: true }));
  assert.equal(workbook.length, 2);
  assert.deepEqual(
    workbook.map((s) => s.data[1]),
    rows.map((r) => r.cells),
  );
});

test('cross-competition past papers are preserved across application, paper, and item report modes without duplication', () => {
  const crossApp = {
    id: 'cross-app-1',
    submitted: '2027-01-15T05:00Z',
    source: 'school',
    status: 'confirmed',
    year: '2027',
    expectedPayment: 1000,
    totalPayment: 1000,
    pastPapersTotal: 500,
    studentInformation: { firstName: 'Student', lastName: 'B' },
    competitions: [{ id: 'bbb', short: 'BBB', roundType: 'HEAT', fee: 500 }],
    pastPapers: [
      { id: 'bbb-2026', name: 'BBB 2026', competitionId: 'bbb' },
      { id: 'hkico-2025', name: 'HKICO 2025', competitionId: 'hkico' },
    ],
  };

  const paperRows = buildRows([crossApp], { mode: 'paper', columns: ['papers'], filters: {} });
  assert.deepEqual(paperRows.map((r) => r.cells[0]), ['BBB 2026', 'HKICO 2025']);

  const appRows = buildRows([crossApp], { mode: 'application', columns: ['papers'], filters: {} });
  assert.equal(appRows.length, 1);
  assert.equal(appRows[0].cells[0], 'BBB 2026\nHKICO 2025');
});

test('publication opt-out is per applicant and remains distinct from consent and legacy blanks in Excel and CSV', async () => {
  const apps = [true, false, null].map((choice, i) => ({
    id: String(i), submitted: '2026-12-31T04:00Z', year: '2026', status: 'confirmed',
    source: i === 2 ? 'self' : 'school', batchId: i === 2 ? null : 'group',
    templatePublicationOptOut: choice, marketingConsent: true, studentInformation: {},
    competitions: [{ id: 'bbb', short: 'BBB', roundType: 'HEAT' }],
    pastPapers: [{ name: 'set', competitionId: 'bbb' }],
  }));
  const expected = [['การเผยแพร่เทมเพลตแสดงความยินดี'], ['งดเผยแพร่'], ['ไม่ได้เลือก'], ['ไม่มีข้อมูล']];
  for (const mode of ['application', 'item', 'paper']) {
    const opts = validateReport({ columns: ['templatePublicationOptOut'], mode, format: 'xlsx', name: 'photo' });
    const rows = buildRows(apps, opts);
    const [sheet] = await read(await reportFile(rows, opts));
    assert.deepEqual(sheet.data, expected);
    const csv = (await reportFile(rows, { ...opts, format: 'csv' })).toString().trim();
    assert.equal(csv, expected.map(([value]) => '"' + value + '"').join('\r\n'));
  }
});

test('results roster preset roundtrips approved numbered entries with no personal contacts',async()=>{
  const {presets,RESULT_ROSTER}=await import('../shared/reportFields.js');
  const {mapSheet,suggestColumnMapping}=await import('../shared/resultColumns.js');
  const options={...presets[RESULT_ROSTER],name:RESULT_ROSTER,format:'xlsx'};
  const itemId='e6f54a81-8430-4bc7-bf3d-924495880ad9';
  const item={short:'BBB',roundType:'HEAT',examNumber:'001',grade:'P4',format:'online',applicationItemId:itemId};
  const app={id:'a',year:'2027',status:'confirmed',studentInformation:{},school:'ABC',candidate:'Ada A',competitions:[item,{...item,examNumber:''}]};
  const rows=buildRows([app,{...app,status:'pending'}],options);
  assert.equal(rows.length,1);
  const [sheet]=await read(await reportFile(rows,options));
  const mapped=mapSheet('roster',sheet.data,suggestColumnMapping('roster',sheet.data[0]));
  assert.deepEqual(mapped.errors,[]);
  assert.deepEqual(sheet.data[0], ['เลขประจำตัวสอบ', 'ชื่อผู้สมัคร', 'โรงเรียน', 'ระดับชั้น']);
  assert.equal(mapped.rows[0].itemId,undefined);
  const oldSheet = sheet.data.map((row,i) => [...row, i ? itemId : 'รหัสรายการสมัคร']);
  const mapping = suggestColumnMapping('roster',oldSheet[0]);
  assert.ok(!mapping.itemId);
  assert.equal(mapSheet('roster',oldSheet,{...mapping,itemId:'รหัสรายการสมัคร'}).rows[0].itemId,undefined);
  assert.equal(mapped.rows[0].no,'001');
  assert.ok(!options.columns.includes('phone') && !options.columns.includes('email'));
});
