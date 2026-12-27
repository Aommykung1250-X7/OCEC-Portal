import assert from 'node:assert/strict';
import test from 'node:test';
import { readWorkbook } from '../src/excel.js';
import readExcelFile from 'read-excel-file/node';
import { FORM_SCHOOLS } from '../src/schoolCatalog.js';
import { parseSchoolWorkbook, schoolTemplateBytes } from '../src/schoolBatchWorkbook.js';

const catalog = {
  year: 2026,
  competitions: [{ id: 'bbb', short: 'BBB', grades: ['G1'], centerIds: ['center-554'] }],
  examCatalog: [{ id: 'bbb-heat', competitionId: 'bbb', year: 2026, roundType: 'HEAT', centerIds: ['center-554'] }],
  centerCatalog: [
    { id: 'center-500', code: '500', name: 'Online : Home Base', active: true },
    { id: 'center-554', code: '554', name: 'Bangkok', active: true },
  ],
  pastPaperCatalog: [{ id: 'paper-1', title: 'Past Paper', active: true }],
};
const headers = [
  'ENGLISH FIRST NAME', 'ENGLISH LAST NAME', 'THAI FIRST NAME', 'THAI LAST NAME', 'GENDER',
  'DATE OF BIRTH (YYYY-MM-DD)', 'SCHOOL NAME', 'EMAIL', 'PHONE', 'ADDRESS LINE 1',
  'DISTRICT / CITY', 'PROVINCE', 'POSTAL CODE',
  'สมัคร BBB [bbb]', 'ระดับชั้น BBB [bbb]', 'รูปแบบสอบ BBB [bbb]',
  'อีเมลเข้าสอบ BBB [bbb]', 'ศูนย์สอบ BBB [bbb]', 'ข้อสอบเก่า Past Paper [paper-1]',
];
const valid = [
  'Ada', 'Lovelace', 'เอด้า', 'เลิฟเลซ', 'Female', '2017-01-01', 'Bangkok Patana School',
  'ada@example.com', '0812345678', '1 Main Road', 'Bangkok', 'Bangkok', '10110',
  'สมัคร', 'G1', 'Paper-Based', '', '554', 'ซื้อ',
];

async function parse(...rows) {
  const csv = [headers, ...rows].map((cells) => cells.join(',')).join('\n');
  const file = { name: 'registration.csv', type: 'text/csv', size: Buffer.byteLength(csv), text: async () => csv, arrayBuffer: async () => Buffer.from(csv) };
  return parseSchoolWorkbook(await readWorkbook(file), catalog);
}

test('school import previews applicant, selected exam, center, and past paper', async () => {
  const result = await parse(valid);
  assert.deepEqual(result.issues, []);
  assert.equal(result.applicants.length, 1);
  assert.equal(result.applicants[0].rowId, 'row-2');
  assert.deepEqual(result.applicants[0].competitionIds, ['bbb']);
  assert.deepEqual(result.applicants[0].grades, { bbb: 'G1' });
  assert.deepEqual(result.applicants[0].pastPaperIds, ['paper-1']);
  assert.equal(result.applicants[0].centerId, 'center-554');
});

test('UAT-115/125 flags each repeated registration by original row, allowing shared contacts and names', async () => {
  const sameName = valid.map((value, index) => index === 5 ? '2018-01-01' : value);
  const otherSchool = valid.map((value, index) => index === 6 ? 'Another School' : value);
  const differentContact = valid.map((value, index) => index === 7 ? 'another@example.test' : value);
  const result = await parse(valid, sameName, otherSchool, valid, differentContact);
  assert.deepEqual(result.issues.map(({ row, field }) => [row, field]), [[5, 'BBB'], [6, 'BBB']]);
  for (const issue of result.issues) assert.match(issue.message, /ซ้ำกับแถวที่ 2/);
});

test('school import identifies invalid fields on the correct row without silently accepting them', async () => {
  const invalid = [...valid];
  invalid[7] = 'invalid-email';
  invalid[8] = '08123456789';
  invalid[14] = 'G9';
  invalid[18] = 'maybe';
  const result = await parse(invalid);
  assert.ok(result.issues.some(({ row, field }) => row === 2 && field === 'EMAIL'));
  assert.ok(result.issues.some(({ row, field }) => row === 2 && field === 'PHONE'));
  assert.ok(result.issues.some(({ row, field }) => row === 2 && field.includes('ระดับชั้น')));
  assert.ok(result.issues.some(({ row, field }) => row === 2 && field.includes('ข้อสอบเก่า')));
});

test('online school import assigns home base center and requires a valid exam email', async () => {
  const online = [...valid];
  online[15] = 'Online Exam';
  online[16] = 'exam@example.com';
  online[17] = '';
  online[18] = 'ไม่ซื้อ';
  const accepted = await parse(online);
  assert.deepEqual(accepted.issues, []);
  assert.equal(accepted.applicants[0].format, 'Online');
  assert.deepEqual(accepted.applicants[0].examEmailsByCompetition, { bbb: 'exam@example.com' });

  online[16] = 'bad-email';
  const rejected = await parse(online);
  assert.ok(rejected.issues.some(({ field }) => field.includes('อีเมลเข้าสอบ')));
});

test('paper school import rejects a center that is not offered for the selected exam', async () => {
  const wrongCenter = [...valid];
  wrongCenter[17] = '500';
  wrongCenter[18] = 'ไม่ซื้อ';
  const result = await parse(wrongCenter);
  assert.ok(result.issues.some(({ field, message }) => field.includes('ศูนย์สอบ') && /ไม่ได้เปิด/.test(message)));
});

test('Excel school dropdown lists the whole master in order and covers all 100 students', async () => {
  const bytes = Buffer.from(schoolTemplateBytes(catalog));
  const [{ data }] = await readExcelFile(bytes);
  assert.deepEqual(data[2].slice(10, 13), ['สมัคร BBB', 'ระดับชั้น BBB', 'อีเมลเข้าสอบ BBB']);
  assert.deepEqual(data[103].slice(10, 13), Array(3).fill('OCEC-EXAM:bbb'));
  const start = data.findIndex(row => row.includes('SCHOOL OPTIONS'));
  assert.ok(start > 0);
  const column = data[start].indexOf('SCHOOL OPTIONS');
  const names = data.slice(start + 1).map(row => row[column]);
  assert.equal(names[0], 'Other');
  assert.equal(new Set(names).size, 334);
  assert.deepEqual(names, FORM_SCHOOLS);
  const xml = bytes.toString('utf8');
  assert.match(xml, /sqref="G4:G103"><formula1>\$([A-Z]+)\$107:\$\1\$440<\/formula1>/);
});

test('import distinguishes a listed school, a custom name, and incomplete Other', async () => {
  const readSchool = name => parse(valid.map((value, i) => i === 6 ? name : value));
  const listed = await readSchool('Yuwapat Elementary School');
  assert.equal(listed.applicants[0].schoolName, 'Yuwapat Elementary School');
  const custom = await readSchool('New School QA');
  assert.equal(custom.applicants[0].schoolName, 'Other');
  assert.equal(custom.applicants[0].certificateSchoolName, 'New School QA');
  assert.ok((await readSchool('Other')).issues.some(issue => issue.message.includes('Other')));
});

test('Excel template and import use central sellable past papers, allow cross-competition purchases, and validate closed/duplicate/zero-paper cases', async () => {
  const multiCatalog = {
    year: 2027,
    roundType: 'HEAT',
    competitions: [
      { id: 'bbb', short: 'BBB', grades: ['G1', 'G2'], centerIds: ['center-554'] },
      { id: 'hkiso', short: 'HKISO', grades: ['G1', 'G2'], centerIds: ['center-554'] },
    ],
    competitionCatalog: [
      { id: 'bbb', short: 'BBB', name: 'Big Bay Bei' },
      { id: 'hkiso', short: 'HKISO', name: 'HKISO' },
      { id: 'hkico', short: 'HKICO', name: 'HKICO' },
    ],
    examCatalog: [
      { id: 'bbb-heat-2027', competitionId: 'bbb', year: 2027, roundType: 'HEAT', centerIds: ['center-554'] },
      { id: 'hkiso-heat-2027', competitionId: 'hkiso', year: 2027, roundType: 'HEAT', centerIds: ['center-554'] },
    ],
    centerCatalog: [
      { id: 'center-500', code: '500', name: 'Online : Home Base', active: true },
      { id: 'center-554', code: '554', name: 'Bangkok', active: true },
    ],
    pastPaperCatalog: [
      { id: 'bbb-2026', competitionId: 'bbb', paperRoundType: 'HEAT', paperYear: 2026, title: 'BBB 2026', price: 250, active: true, archived: false },
      { id: 'hkico-2025', competitionId: 'hkico', paperRoundType: 'HEAT', paperYear: 2025, title: 'HKICO 2025', price: 250, active: true, archived: false },
      { id: 'not-for-sale', competitionId: 'bbb', paperRoundType: 'FINAL', paperYear: 2025, title: 'Closed Paper', price: 350, active: true, archived: false },
    ],
    pastPaperSaleSettings: [
      { academicYear: '2027', registrationRoundType: 'HEAT', paperIds: ['bbb-2026', 'hkico-2025'] },
    ],
  };

  // 1. Template includes only sellable papers (including HKICO whose exam is NOT open), excludes not-for-sale
  const bytes = Buffer.from(schoolTemplateBytes(multiCatalog));
  const [{ data }] = await readExcelFile(bytes);
  const templateHeaders = data[2].map((cell) => String(cell || ''));
  assert.ok(templateHeaders.some((h) => h.includes('BBB 2026 (250 บาท)')));
  assert.ok(templateHeaders.some((h) => h.includes('HKICO 2025 (250 บาท)')));
  assert.ok(!templateHeaders.some((h) => h.includes('Closed Paper')));

  // 2. Template with 0 sellable papers generates cleanly without past-paper columns
  const zeroBytes = Buffer.from(schoolTemplateBytes({ ...multiCatalog, pastPaperSaleSettings: [{ academicYear: '2027', registrationRoundType: 'HEAT', paperIds: [] }] }));
  const [{ data: zeroData }] = await readExcelFile(zeroBytes);
  assert.ok(!zeroData[2].some((cell) => String(cell || '').includes('ข้อสอบเก่า')));

  // 3. Cross-competition import: registers BBB only, buys BBB-2026 + HKICO-2025 -> valid!
  const crossHeaders = [
    ...headers.slice(0, 18),
    'ข้อสอบเก่า BBB 2026 [bbb-2026]',
    'ข้อสอบเก่า HKICO 2025 [hkico-2025]',
  ];
  const crossRow = [...valid.slice(0, 18), 'ซื้อ', 'ซื้อ'];
  const csvCross = [crossHeaders, crossRow].map((cells) => cells.join(',')).join('\n');
  const crossRes = await parseSchoolWorkbook(await readWorkbook({ name: 'cross.csv', type: 'text/csv', size: csvCross.length, text: async () => csvCross, arrayBuffer: async () => Buffer.from(csvCross) }), multiCatalog);
  assert.deepEqual(crossRes.issues, []);
  assert.deepEqual(crossRes.applicants[0].pastPaperIds, ['bbb-2026', 'hkico-2025']);

  // 4. Buying a paper that was closed after template download fails with sheet/row/cell/field error
  const closedHeaders = [...headers.slice(0, 18), 'ข้อสอบเก่า Closed Paper [not-for-sale]'];
  const closedRow = [...valid.slice(0, 18), 'ซื้อ'];
  const csvClosed = [closedHeaders, closedRow].map((cells) => cells.join(',')).join('\n');
  const closedRes = await parseSchoolWorkbook(await readWorkbook({ name: 'closed.csv', type: 'text/csv', size: csvClosed.length, text: async () => csvClosed, arrayBuffer: async () => Buffer.from(csvClosed) }), multiCatalog);
  assert.ok(closedRes.issues.some((i) => i.row === 2 && i.cell && i.sheet && /ไม่ได้เปิดขาย/.test(i.message)));

  // 5. Duplicate past paper columns selected for the same applicant fails with row/cell error
  const dupHeaders = [...headers.slice(0, 18), 'ข้อสอบเก่า BBB 2026 [bbb-2026]', 'ข้อสอบเก่า BBB 2026 Copy [bbb-2026]'];
  const dupRow = [...valid.slice(0, 18), 'ซื้อ', 'ซื้อ'];
  const csvDup = [dupHeaders, dupRow].map((cells) => cells.join(',')).join('\n');
  const dupRes = await parseSchoolWorkbook(await readWorkbook({ name: 'dup.csv', type: 'text/csv', size: csvDup.length, text: async () => csvDup, arrayBuffer: async () => Buffer.from(csvDup) }), multiCatalog);
  assert.ok(dupRes.issues.some((i) => i.row === 2 && i.cell && /ซ้ำ/.test(i.message)));
});

test('generated template maps duplicate titles by column, checks prices and infers formats per selected exam', async () => {
  const config = {
    ...catalog,
    competitions: [...catalog.competitions, { id: 'timo', short: 'TIMO', grades: ['G1'] }],
    pastPaperCatalog: ['first', 'second'].map(id => ({ id, title: 'Example', price: 250, active: true })),
  };
  const bytes = Buffer.from(schoolTemplateBytes(config));
  const [{ data }] = await readExcelFile(bytes);
  assert.deepEqual(data[2].slice(10, 18), [
    'สมัคร BBB', 'ระดับชั้น BBB', 'อีเมลเข้าสอบ BBB',
    'สมัคร TIMO', 'ระดับชั้น TIMO', 'อีเมลเข้าสอบ TIMO',
    'Example (250 บาท)', 'Example (250 บาท)',
  ]);
  for (const col of 'EGKLNOQR') assert.ok(bytes.includes('sqref="' + col + '4:' + col + '103"'));
  data[7] = [...valid.slice(0, 7), '', valid[7], valid[8], 'สมัคร', 'G1', 'exam@example.test', 'สมัคร', 'G1', '', 'ไม่ซื้อ', 'ซื้อ'];
  async function parseTemplate() {
    const csv = data.map(row => row.slice(0, 18).join(',')).join('\n');
    return parseSchoolWorkbook(await readWorkbook({ name: 'registration.csv', text: async () => csv, arrayBuffer: async () => Buffer.from(csv) }), config);
  }
  const result = await parseTemplate();
  assert.deepEqual(result.issues, []);
  const [student] = result.applicants;
  assert.deepEqual(student.formats, { bbb: 'Online', timo: 'Paper-Based' });
  assert.equal(student.centersByCompetition.timo, '');
  assert.equal(student.phone, '0812345678');
  assert.deepEqual(student.pastPaperIds, ['second']);
  config.pastPaperCatalog[1].price++;
  data[7][0] = 'Ada1';
  data[7][12] = 'invalid';
  const { issues } = await parseTemplate();
  for (const field of ['ENGLISH FIRST NAME', 'อีเมลเข้าสอบ BBB', 'Example (250 บาท)']) {
    assert.ok(issues.some(issue => issue.row === 8 && issue.field === field));
  }
});

test('legacy workbook reports conflicting online email and paper selection', async () => {
  const row = [...valid];
  row[16] = 'wrong@example.test';
  assert.ok((await parse(row)).issues.some(issue => issue.field === headers[16]));
});
