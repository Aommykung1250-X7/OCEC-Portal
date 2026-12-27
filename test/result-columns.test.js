import assert from 'node:assert/strict';
import test from 'node:test';
import { mapSheet, suggestColumnMapping } from '../shared/resultColumns.js';

test('หัวคอลัมน์เปลี่ยนลำดับต้องไม่สลับชื่อกับเลข และคงเลขศูนย์นำหน้า', () => {
  const r = mapSheet(
    'roster',
    [
      ['Name', 'ID', 'School', 'Grade', 'Format', 'Center'],
      ['Ada A', '001', 'ABC', 'P4', 'Online', '500'],
    ],
    { no: 'ID', name: 'Name', school: 'School', grade: 'Grade', format: 'Format', center: 'Center' },
    { sheetName: 'Roster' },
  );
  assert.deepEqual(r.errors, []);
  assert.deepEqual([r.rows[0].no, r.rows[0].name, r.rows[0].line], ['001', 'Ada A', 2]);
  assert.equal(r.rows[0].format, 'online');
  assert.equal(r.rows[0].center, '500');
});

test('รองรับชื่อแยกคอลัมน์ firstName + lastName และ middleName', () => {
  const r = mapSheet(
    'awards',
    [
      ['First Name', 'Last Name', 'Candidate No', 'School', 'Grade', 'Award'],
      ['Narin', 'Suksawat', '00501', 'Satit School', 'PRIMARY 5', '  gold award  '],
    ],
    { no: 'Candidate No', firstName: 'First Name', lastName: 'Last Name', school: 'School', grade: 'Grade', award: 'Award' },
    { sheetName: 'Awards' },
  );
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows[0].name, 'Narin Suksawat');
  assert.equal(r.rows[0].no, '00501');
  assert.equal(r.rows[0].award, 'GOLD AWARD');
});

test('ตรวจจับหัวคอลัมน์ซ้ำ ช่องว่าง และเลขสอบที่ Excel แปลงจนเสียความแม่นยำพร้อมตำแหน่งชีต/แถว/คอลัมน์', () => {
  const dup = mapSheet(
    'roster',
    [
      ['ID', 'ID', 'Name', 'School', 'Grade'],
      ['001', '002', 'Ada', 'ABC', 'P4'],
    ],
    { no: 'ID', name: 'Name', school: 'School', grade: 'Grade' },
    { sheetName: 'Sheet1' },
  );
  assert.ok(dup.errors.some((e) => e.includes('Sheet1') && e.includes('คอลัมน์ B')));

  const badNo = mapSheet(
    'awards',
    [
      ['ID', 'Name', 'School', 'Grade', 'Award'],
      [1.2345678901234568e17, 'Ada', 'ABC', 'P4', 'GOLD'],
      ['1.23E+15', 'Ben', 'ABC', 'P4', 'SILVER'],
      ['003', 'Cat', 'ABC', 'P4', ''],
    ],
    { no: 'ID', name: 'Name', school: 'School', grade: 'Grade', award: 'Award' },
    { sheetName: 'Awards' },
  );
  assert.equal(badNo.rows.length, 0);
  assert.equal(badNo.errors.length, 3);
  assert.ok(badNo.errors[0].includes('แถว 2') && badNo.errors[0].includes('คอลัมน์ A'));
  assert.ok(badNo.errors[1].includes('แถว 3') && badNo.errors[1].includes('คอลัมน์ A'));
  assert.ok(badNo.errors[2].includes('แถว 4') && badNo.errors[2].includes('คอลัมน์ E'));
});

test('suggestColumnMapping แนะนำคอลัมน์ภาษาไทยและอังกฤษได้ถูกต้อง', () => {
  const m = suggestColumnMapping('awards', ['เลขประจำตัวสอบ', 'ชื่อ-นามสกุล', 'โรงเรียน', 'ระดับชั้น', 'รางวัล']);
  assert.deepEqual(m, {
    no: 'เลขประจำตัวสอบ',
    name: 'ชื่อ-นามสกุล',
    school: 'โรงเรียน',
    grade: 'ระดับชั้น',
    award: 'รางวัล',
  });
});
