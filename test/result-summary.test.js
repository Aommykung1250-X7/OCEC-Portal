import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../shared/resultSummary.js';

function makeBulkAcceptanceDraft() {
  const rows = [];
  const decisions = [];
  let line = 2;
  const addAwarded = (count, award) => {
    for (let i = 0; i < count; i += 1) {
      const no = String(line).padStart(5, '0');
      const rId = `roster:${line}`;
      const aId = `awards:${line}`;
      rows.push({ id: rId, side: 'roster', line, no, name: `Student ${line}`, school: 'Test School', grade: 'PRIMARY 4' });
      rows.push({ id: aId, side: 'awards', line, no, name: `Student ${line}`, school: 'Test School', grade: 'PRIMARY 4', award });
      line += 1;
    }
  };
  addAwarded(150, 'GOLD');
  addAwarded(250, 'SILVER');
  addAwarded(350, 'BRONZE');
  addAwarded(200, 'MERIT');

  // 250 no_award + 50 absent = 1250 real people total
  for (let i = 0; i < 250; i += 1) {
    const no = String(line).padStart(5, '0');
    const rId = `roster:${line}`;
    rows.push({ id: rId, side: 'roster', line, no, name: `NoAward ${line}`, school: 'Test School', grade: 'PRIMARY 4' });
    decisions.push({ op: 'status', rosterId: rId, status: 'no_award' });
    line += 1;
  }
  for (let i = 0; i < 50; i += 1) {
    const no = String(line).padStart(5, '0');
    const rId = `roster:${line}`;
    rows.push({ id: rId, side: 'roster', line, no, name: `Absent ${line}`, school: 'Test School', grade: 'PRIMARY 4' });
    decisions.push({ op: 'status', rosterId: rId, status: 'absent' });
    line += 1;
  }
  // Plus 3 pending + 2 excluded -> MUST NOT be counted in total (1250) or eligible (750)!
  for (let i = 0; i < 3; i += 1) {
    const no = String(line).padStart(5, '0');
    const rId = `roster:${line}`;
    rows.push({ id: rId, side: 'roster', line, no, name: `Pending ${line}`, school: 'Test School', grade: 'PRIMARY 4' });
    decisions.push({ op: 'status', rosterId: rId, status: 'pending' });
    line += 1;
  }
  for (let i = 0; i < 2; i += 1) {
    const no = String(line).padStart(5, '0');
    const rId = `roster:${line}`;
    rows.push({ id: rId, side: 'roster', line, no, name: `Excluded ${line}`, school: 'Test School', grade: 'PRIMARY 4' });
    decisions.push({ op: 'exclude', rowId: rId, reason: 'ข้อมูลซ้ำ' });
    line += 1;
  }

  return {
    id: '33333333-3333-4333-8333-333333333333',
    roundId: 'hkimo-heat-2026',
    revision: 1,
    coverage: 'winners',
    rows,
    decisions,
  };
}

test('ยอดผู้ได้รางวัลต้องไม่นับคนรอผลหรือถูกตัดออก และตรงตามตัวอย่างตรวจรับ 1,250 คน / ผ่าน 750 คน', () => {
  const draft = makeBulkAcceptanceDraft();
  const s = summarize(draft, null, { competitionId: 'hkimo', roundType: 'HEAT' });
  assert.deepEqual(s.issues, []);
  assert.deepEqual([s.counts.total, s.counts.eligible, s.counts.absent], [1250, 750, 50]);
  assert.equal(s.counts.awarded, 950);
  assert.equal(s.counts.noAward, 250);
  assert.equal(s.counts.pending, 3);
  assert.equal(s.counts.excluded, 2);
  assert.equal(s.counts.sourceRosterRows, 1255);
  assert.equal(s.counts.sourceAwardRows, 950);
  assert.equal(s.counts.byAward.GOLD, 150);
  assert.equal(s.counts.byAward.SILVER, 250);
  assert.equal(s.counts.byAward.BRONZE, 350);
  assert.equal(s.counts.byAward.MERIT, 200);
});

test('เปรียบเทียบความแตกต่างระหว่างเวอร์ชัน (added / removed / changed) และ FINAL_X ไม่มีสิทธิ์ต่อ', () => {
  const prev = {
    entries: [
      { personId: 'p1', no: '001', name: 'Ada', school: 'S1', grade: 'PRIMARY 4', award: 'GOLD', status: 'awarded', eligibleForNext: true },
      { personId: 'p2', no: '002', name: 'Ben', school: 'S1', grade: 'PRIMARY 4', award: 'SILVER', status: 'awarded', eligibleForNext: true },
    ],
  };
  const nextDraft = {
    id: '44444444-4444-4444-8444-444444444444',
    clonedEntries: [
      { personId: 'p1', no: '001', name: 'Ada', school: 'S1', grade: 'PRIMARY 5', award: 'GOLD', status: 'awarded' },
      { personId: 'p3', no: '003', name: 'Cat', school: 'S2', grade: 'PRIMARY 5', award: 'GOLD', status: 'awarded' },
    ],
    decisions: [],
  };
  const s = summarize(nextDraft, prev, { competitionId: 'bbb', roundType: 'FINAL' });
  assert.equal(s.changes.added.length, 1);
  assert.equal(s.changes.added[0].personId, 'p3');
  assert.equal(s.changes.removed.length, 1);
  assert.equal(s.changes.removed[0].personId, 'p2');
  assert.equal(s.changes.changed.length, 1);
  assert.deepEqual(s.changes.changed[0].diff.grade, { before: 'PRIMARY 4', after: 'PRIMARY 5' });
  assert.equal(s.counts.eligible, 2);

  // Terminal round BBB FINAL_X -> eligible MUST be 0!
  const term = summarize(nextDraft, null, { competitionId: 'bbb', roundType: 'FINAL_X' });
  assert.equal(term.counts.eligible, 0);
});
