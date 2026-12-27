import assert from 'node:assert/strict';
import test from 'node:test';
import { matchRows } from '../shared/resultMatching.js';

test('เลขสลับกันสองคนหรือชื่อซ้ำต้องไม่เลือกคนแรก และไม่ยืนยันจากชื่ออย่างเดียว', () => {
  const a = { id: 'r1', side: 'roster', line: 2, no: '01', name: 'Ada A', school: 'ABC', grade: 'P4' };
  const kinds = (rows) => matchRows(rows, [{ ...a, id: 'a1', side: 'awards', grade: 'PRIMARY 4', award: 'GOLD' }]).map((c) => c.kind);
  assert.deepEqual(kinds([a]), ['exact']);
  assert.ok(kinds([a, { ...a, id: 'r2', line: 3, no: '02' }]).includes('duplicate'));
});

test('ตรวจจับการสลับเลขสองคนเป็น conflict ไม่ยืนยันอัตโนมัติ', () => {
  const roster = [
    { id: 'r1', side: 'roster', line: 2, no: '001', name: 'Alice One', school: 'Alpha', grade: 'PRIMARY 4' },
    { id: 'r2', side: 'roster', line: 3, no: '002', name: 'Bob Two', school: 'Alpha', grade: 'PRIMARY 4' },
  ];
  const awards = [
    { id: 'a1', side: 'awards', line: 2, no: '001', name: 'Bob Two', school: 'Alpha', grade: 'P4', award: 'GOLD' },
    { id: 'a2', side: 'awards', line: 3, no: '002', name: 'Alice One', school: 'Alpha', grade: 'P4', award: 'SILVER' },
  ];
  const cases = matchRows(roster, awards);
  assert.equal(cases.length, 2);
  assert.ok(cases.every((c) => c.kind === 'conflict'));
  assert.ok(cases.every((c) => c.reasons.some((r) => r.includes('สลับเลข'))));
});

test('เลขต่างกันแต่ชื่อ โรงเรียน และระดับชั้นตรง หรือชื่อคล้ายในโรงเรียนและชั้นเดียวกัน เสนอเป็น suggested ไม่ยืนยันอัตโนมัติ', () => {
  const roster = [
    { id: 'r1', side: 'roster', line: 2, no: '5540001', name: 'ด.ช. Narin Suksawat', school: 'Satit School', grade: 'P5' },
    { id: 'r2', side: 'roster', line: 3, no: '5540002', name: 'Somchai Jaidee', school: 'Beta School', grade: 'P6' },
  ];
  const awards = [
    { id: 'a1', side: 'awards', line: 2, no: '5000099', name: 'Master Narin Suksawat', school: 'Satit School', grade: 'PRIMARY 5', award: 'GOLD' },
    { id: 'a2', side: 'awards', line: 3, no: '5000100', name: 'Somchai Jaydee', school: 'Beta School', grade: 'PRIMARY 6', award: 'BRONZE' },
  ];
  const cases = matchRows(roster, awards);
  assert.deepEqual(cases.map((c) => c.kind), ['suggested', 'suggested']);
  assert.deepEqual(cases[0].rosterIds, ['r1']);
  assert.deepEqual(cases[0].awardIds, ['a1']);
  assert.deepEqual(cases[1].rosterIds, ['r2']);
  assert.deepEqual(cases[1].awardIds, ['a2']);
});

test('พบฝั่งเดียวจัดเป็น unmatched ทั้งสองฝั่งและเรียงปัญหาก่อน exact', () => {
  const roster = [
    { id: 'r1', side: 'roster', line: 2, no: '001', name: 'Exact Kid', school: 'S1', grade: 'P1' },
    { id: 'r2', side: 'roster', line: 3, no: '002', name: 'Roster Only', school: 'S1', grade: 'P1' },
  ];
  const awards = [
    { id: 'a1', side: 'awards', line: 2, no: '001', name: 'Exact Kid', school: 'S1', grade: 'PRIMARY 1', award: 'GOLD' },
    { id: 'a2', side: 'awards', line: 3, no: '999', name: 'Walkin Winner', school: 'S2', grade: 'P2', award: 'SILVER' },
  ];
  const cases = matchRows(roster, awards);
  assert.deepEqual(cases.map((c) => c.kind), ['unmatched', 'unmatched', 'exact']);
});
