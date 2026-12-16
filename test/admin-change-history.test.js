import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatChangeHistoryChange,
  formatChangeHistoryDateTime,
} from '../src/features/admin/changeHistoryUtils.js';

test('formatChangeHistoryDateTime formats ISO timestamps in Asia/Bangkok as DD/MM/YYYY HH:mm น.', () => {
  assert.equal(
    formatChangeHistoryDateTime('2026-12-16T09:19:33.249846+00:00'),
    '16/12/2026 16:19 น.',
  );
  assert.equal(
    formatChangeHistoryDateTime('2026-12-15T17:00:00.000Z'),
    '16/12/2026 00:00 น.',
  );
  assert.equal(
    formatChangeHistoryDateTime('16/12/2026 16:19 น.'),
    '16/12/2026 16:19 น.',
  );
  assert.equal(formatChangeHistoryDateTime(''), '');
});

test('formatChangeHistoryChange diffs single changed address field and ignores empty address2 differences', () => {
  const result = formatChangeHistoryChange({
    label: 'ที่อยู่',
    oldValue: '{"city":"Pathum Wan","address1":"100 QA Road","address2":"","province":"Bangkok","postalCode":"10330"}',
    newValue: '{"address1":"100 QA Road","city":"Pathum Wan","province":"Bangkok","postalCode":"12345"}',
  });

  assert.deepEqual(result, {
    label: 'ที่อยู่',
    beforeItems: ['รหัสไปรษณีย์ 10330'],
    afterItems: ['รหัสไปรษณีย์ 12345'],
  });
});

test('formatChangeHistoryChange diffs multiple changed address fields in consistent order', () => {
  const result = formatChangeHistoryChange({
    label: 'ที่อยู่',
    oldValue: JSON.stringify({
      address1: '100 QA Road',
      city: 'Pathum Wan',
      province: 'กรุงเทพ',
      postalCode: '10310',
    }),
    newValue: JSON.stringify({
      address1: '100 QA Road',
      city: 'Pathum Wan',
      province: 'อุตรดิตถ์',
      postalCode: '12345',
    }),
  });

  assert.deepEqual(result, {
    label: 'ที่อยู่',
    beforeItems: ['จังหวัด กรุงเทพ', 'รหัสไปรษณีย์ 10310'],
    afterItems: ['จังหวัด อุตรดิตถ์', 'รหัสไปรษณีย์ 12345'],
  });
});

test('formatChangeHistoryChange handles added or cleared address sub-fields and suppresses no-op diffs', () => {
  const added = formatChangeHistoryChange({
    label: 'ที่อยู่',
    oldValue: '{"address1":"100 QA Road"}',
    newValue: '{"address1":"100 QA Road","address2":"อาคาร A"}',
  });
  assert.deepEqual(added, {
    label: 'ที่อยู่',
    beforeItems: ['ที่อยู่เพิ่มเติม —'],
    afterItems: ['ที่อยู่เพิ่มเติม อาคาร A'],
  });

  const noop = formatChangeHistoryChange({
    label: 'ที่อยู่',
    oldValue: '{"city":"Pathum Wan","address2":""}',
    newValue: '{"city":"Pathum Wan"}',
  });
  assert.equal(noop, null);
});

test('formatChangeHistoryChange diffs exam detail fields and falls back cleanly for scalar changes', () => {
  const examDiff = formatChangeHistoryChange({
    label: 'ASMO · รายละเอียดสอบ',
    oldValue: 'Grade 5 · Paper-Based · Bangkok · 800 บาท',
    newValue: 'Grade 6 · Paper-Based · Chiang Mai · 800 บาท',
  });
  assert.deepEqual(examDiff, {
    label: 'ASMO · รายละเอียดสอบ',
    beforeItems: ['ระดับชั้น Grade 5', 'ศูนย์สอบ Bangkok'],
    afterItems: ['ระดับชั้น Grade 6', 'ศูนย์สอบ Chiang Mai'],
  });

  const scalarDiff = formatChangeHistoryChange({
    label: 'ชื่อภาษาอังกฤษ',
    oldValue: 'Alice',
    newValue: 'Alicia',
  });
  assert.deepEqual(scalarDiff, {
    label: 'ชื่อภาษาอังกฤษ',
    beforeItems: ['Alice'],
    afterItems: ['Alicia'],
  });
});
