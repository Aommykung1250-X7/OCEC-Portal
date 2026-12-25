import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryWorkbook, deliveryRow, deliveryLayout, migrateDeliveryTab } from '../server/deliverySheets.js';

const applicant = { day: '2026-12-18', name: 'Ann May Van Lee', given_name: 'Ann May', last_name_en: 'Van Lee',
  grade: 'PRIMARY 1', contact_email: 'qa@example.test', contact_phone: '0123456789', key: 'id' };
const values = row => row.values.map(cell => cell.userEnteredValue.stringValue);

for (const kind of ['mock','papers']) {
  const papers = kind === 'papers';
  const expected = papers
    ? ['วันที่','ชื่อ','นามสกุล','ระดับชั้น','ข้อสอบเก่า','อีเมล','เบอร์โทร','สถานะ','หมายเหตุ']
    : ['วันที่','ชื่อ','ระดับชั้น','อีเมล','สถานะ','หมายเหตุ'];
  const row = deliveryRow(papers ? { ...applicant, paper: 'Paper A' } : applicant);
  test(kind + ' visible headers, name fields, status and hidden key agree across rounds', () => {
    for (const sheet of deliveryWorkbook('2096','HKIMO',kind).sheets) {
      const data = sheet.data[0];
      const headers = values(data.rowData[0]);
      assert.deepEqual(headers.filter((_, i) => !data.columnMetadata[i].hiddenByUser), expected);
      assert.equal(deliveryLayout(kind, headers).idColumn, papers ? 'J' : 'G');
      assert.equal(row.values[expected.indexOf('สถานะ')].dataValidation.strict, true);
      assert.deepEqual(values(row), [applicant.day, ...(papers ? ['Ann May','Van Lee'] : [applicant.name]),
        applicant.grade, ...(papers ? ['Paper A'] : []), applicant.contact_email, ...(papers ? ['0123456789'] : []),
        'รอส่ง', '', 'id']);
    }
  });

  test(kind + ' upgrade moves existing cells and retains annotations and identity', () => {
    const header = ['วันที่สมัคร','ชื่อ','อีเมล','เบอร์โทร','รายการสอบ','ระดับชั้น','สถานะ','Delivery ID',
      ...(papers ? ['ข้อสอบเก่า','ราคา (บาท)'] : []),'หมายเหตุ'];
    const status = { color: 'green', dropdown: true, value: 'ส่งแล้ว' };
    const note = { color: 'green', value: 'ติดตาม' };
    const data = [applicant.day,applicant.name,applicant.contact_email,applicant.contact_phone,'HKIMO HEAT',applicant.grade,
      status,'id',...(papers ? ['Paper A',250] : []),note];
    const layout = deliveryLayout(kind, header);
    assert.equal(layout.idColumn, 'H');
    const hidden = [];
    for (const op of migrateDeliveryTab(kind, 0, layout.legacy, [{ rowIndex: 1, first: 'Ann May', last: 'Van Lee' }])) {
      if (op.insertDimension) data.splice(op.insertDimension.range.startIndex, 0, '');
      if (op.moveDimension) data.splice(op.moveDimension.destinationIndex,0,...data.splice(op.moveDimension.source.startIndex,1));
      if (op.updateCells) {
        const { start, rows } = op.updateCells;
        const cells = values(rows[0]);
        (start.rowIndex ? data : header).splice(start.columnIndex,cells.length,...cells);
      }
      if (op.updateDimensionProperties) {
        const { range, properties } = op.updateDimensionProperties;
        for (let i=range.startIndex; i<range.endIndex; i++) hidden[i] = properties.hiddenByUser;
      }
    }
    assert.deepEqual(header.slice(0,expected.length), expected);
    assert.deepEqual(data.filter((_,i) => !hidden[i]), [...values(row).slice(0,-3),status,note]);
    assert.equal(data[expected.length], 'id');
    assert.equal(deliveryLayout(kind,header).legacy, undefined);
    assert.throws(() => deliveryLayout(kind, ['custom']), /Unexpected/);
  });
}

test('combined-name past-paper layout inserts C without moving the delivery status or losing the hidden ID', () => {
  const header = ['วันที่', 'ชื่อ', 'ระดับชั้น', 'ข้อสอบเก่า', 'อีเมล', 'เบอร์โทร', 'สถานะ', 'หมายเหตุ', 'Delivery ID'];
  const layout = deliveryLayout('papers', header);
  assert.equal(layout.idColumn, 'I');
  const ops = migrateDeliveryTab('papers', 1, layout.legacy, [{ rowIndex: 1, first: 'Ann May', last: 'Van Lee' }]);
  assert.equal(ops[0].insertDimension.range.startIndex, 2);
  assert.deepEqual(values(ops[1].updateCells.rows[0]), ['Ann May', 'Van Lee']);
  assert.equal(ops.some(op => op.moveDimension), false);
  const upgraded = values(ops.at(-1).updateCells.rows[0]);
  assert.deepEqual(upgraded, [...header.slice(0, 2), 'นามสกุล', ...header.slice(2)]);
  assert.equal(deliveryLayout('papers', upgraded).idColumn, 'J');
});
