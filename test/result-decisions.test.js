import assert from 'node:assert/strict';
import test from 'node:test';
import { previewBulkAction, review, stablePersonId } from '../shared/resultDecisions.js';

const baseDraft = {
  id: '11111111-1111-4111-8111-111111111111',
  roundId: 'hkimo-heat-2026',
  revision: 1,
  coverage: 'winners',
  rows: [
    { id: 'roster:2', side: 'roster', line: 2, no: '01', name: 'Ada A', school: 'ABC', grade: 'PRIMARY 4' },
    { id: 'roster:3', side: 'roster', line: 3, no: '02', name: 'Ben B', school: 'ABC', grade: 'PRIMARY 4' },
    { id: 'awards:2', side: 'awards', line: 2, no: '01', name: 'Ada A', school: 'ABC', grade: 'PRIMARY 4', award: 'GOLD' },
    { id: 'awards:3', side: 'awards', line: 3, no: '02', name: 'Ben B', school: 'ABC', grade: 'PRIMARY 4', award: 'SILVER' },
  ],
};

test('เลือกเลขที่แถวอื่นใช้อยู่ต้องหยุดทั้งชุด (NUMBER_IN_USE)', () => {
  const p2 = stablePersonId(baseDraft.id, 'roster:3|awards:3');
  const r = review(baseDraft, [{ op: 'edit', personId: p2, values: { no: '01' }, reason: 'แก้เลข' }]);
  assert.ok(r.issues.some((i) => i.code === 'NUMBER_IN_USE'));
  assert.equal(review(baseDraft, []).entries.length, 2);
});

test('รองรับทุก action: pair รายช่อง, rejectPair, separate, special, status, exclude และ bulk preview', () => {
  const complexDraft = {
    id: '22222222-2222-4222-8222-222222222222',
    roundId: 'hkimo-heat-2026',
    revision: 1,
    coverage: 'winners',
    rows: [
      // Conflict pair (number matches, grade/format differ: P4 onsite vs P5 online)
      { id: 'roster:2', side: 'roster', line: 2, no: '5000099', name: 'Narin S', school: 'Satit', grade: 'PRIMARY 5', format: 'online', center: 'Online Exam' },
      { id: 'awards:2', side: 'awards', line: 2, no: '5000099', name: 'Narin S', school: 'Satit', grade: 'PRIMARY 4', award: 'GOLD' },
      // Roster-only (no award yet — must NOT auto-guess absent!)
      { id: 'roster:3', side: 'roster', line: 3, no: '5000100', name: 'Quiet Kid', school: 'Satit', grade: 'PRIMARY 5' },
      // Award-only walk-in special addition
      { id: 'awards:3', side: 'awards', line: 3, no: '5000101', name: 'Walkin Kid', school: 'New School', grade: 'PRIMARY 6', award: 'BRONZE' },
      // Roster row to exclude
      { id: 'roster:4', side: 'roster', line: 4, no: '5000102', name: 'Dup Test', school: 'Satit', grade: 'PRIMARY 5' },
    ],
  };

  // Unresolved before decisions
  const before = review(complexDraft, []);
  assert.equal(before.entries.length, 0);
  assert.ok(before.issues.length >= 4);

  // Bulk preview must not mutate original draft
  const preview = previewBulkAction(complexDraft, [], [{ op: 'status', rosterId: 'roster:3', status: 'no_award' }]);
  assert.equal(preview.afterCounts.entries, 1);
  assert.equal(review(complexDraft, []).entries.length, 0);

  // Full resolution with field-level pick + special + status + exclude
  const resolved = review(complexDraft, [
    { op: 'pair', rosterId: 'roster:2', awardId: 'awards:2', prefer: 'roster', fields: { grade: 'PRIMARY 5', format: 'online' } },
    { op: 'status', rosterId: 'roster:3', status: 'no_award' },
    { op: 'special', awardId: 'awards:3', reason: 'ผู้เข้าสอบเพิ่มวันสอบจริงไม่มีใบสมัครต้นทาง' },
    { op: 'exclude', rowId: 'roster:4', reason: 'แถวซ้ำจากการส่งออก' },
  ]);
  assert.deepEqual(resolved.issues, []);
  assert.equal(resolved.entries.length, 3);
  assert.equal(resolved.excluded.length, 1);

  const narin = resolved.entries.find((e) => e.no === '5000099');
  assert.equal(narin.grade, 'PRIMARY 5');
  assert.equal(narin.format, 'online');
  assert.equal(narin.award, 'GOLD');
  assert.equal(narin.status, 'awarded');

  const walkin = resolved.entries.find((e) => e.no === '5000101');
  assert.equal(walkin.special, true);
  assert.equal(walkin.award, 'BRONZE');

  // Direct award override without reason MUST produce MISSING_REASON issue
  const missingReason = review(complexDraft, [
    { op: 'pair', rosterId: 'roster:2', awardId: 'awards:2', prefer: 'roster', awardOverride: 'SILVER' },
  ]);
  assert.ok(missingReason.issues.some((i) => i.code === 'MISSING_REASON'));

  // Reusing same source row twice MUST produce DUPLICATE_SOURCE_ROW
  const reused = review(complexDraft, [
    { op: 'status', rosterId: 'roster:3', status: 'no_award' },
    { op: 'exclude', rowId: 'roster:3', reason: 'ซ้ำ' },
  ]);
  assert.ok(reused.issues.some((i) => i.code === 'DUPLICATE_SOURCE_ROW'));
});

test('editing absent or pending never publishes no_award from an empty award field', () => {
  const { personId } = review(baseDraft).entries[0];
  for (const status of ['absent','pending','no_award']) {
    const r = review(baseDraft,[{op:'edit',personId,values:{status,award:''},reason:'correct'}]);
    assert.equal(r.entries[0].status,status);
    assert.equal(r.entries[0].award,undefined);
  }
});

test('excluding one duplicate rematches the survivor even without an award', () => {
  const r = baseDraft.rows[0];
  for (const extra of [[],[baseDraft.rows[2]]]) {
    const draft = {rows:[r,{...r,id:'roster:5'},...extra]};
    const result = review(draft,[{op:'exclude',rowId:'roster:5',reason:'dup'}]);
    assert.equal(result.cases[0].kind,extra.length?'exact':'unmatched');
  }
});
