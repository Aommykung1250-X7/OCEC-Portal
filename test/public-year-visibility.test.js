import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandAcademicYearValues,
  normalizeAcademicYear,
  normalizePublicVisibilityInput,
  normalizePublicYears,
} from '../server/publicVisibility.js';
import { openEditRoundOptions } from '../shared/competitionDisplay.js';

test('normalizeAcademicYear converts Buddhist and Gregorian 4-digit years and rejects invalid inputs', () => {
  assert.equal(normalizeAcademicYear('2026'), '2026');
  assert.equal(normalizeAcademicYear('2569'), '2026');
  assert.equal(normalizeAcademicYear(' 2570 '), '2027');
  assert.equal(normalizeAcademicYear(2025), '2025');
  assert.equal(normalizeAcademicYear(''), null);
  assert.equal(normalizeAcademicYear('26'), null);
  assert.equal(normalizeAcademicYear('2026a'), null);
  assert.equal(normalizeAcademicYear('9999'), null);
  assert.equal(normalizeAcademicYear(null), null);
});

test('normalizePublicYears deduplicates, converts BE to CE, sorts descending, preserves empty arrays, and rejects bad values', () => {
  assert.equal(normalizePublicYears(undefined), undefined);
  assert.equal(normalizePublicYears(null), null);
  assert.deepEqual(normalizePublicYears([]), []);
  assert.deepEqual(normalizePublicYears(['2568', '2026', '2569', '2025', '2027']), ['2027', '2026', '2025']);
  assert.throws(() => normalizePublicYears('2026', 'resultsYears'), (err) => err.statusCode === 400);
  assert.throws(() => normalizePublicYears(['2026', 'bad'], 'statusYears'), (err) => err.statusCode === 400);
});

test('expandAcademicYearValues returns both Gregorian and Buddhist representations', () => {
  assert.deepEqual(expandAcademicYearValues([]), []);
  assert.deepEqual(expandAcademicYearValues(['2026']).sort(), ['2026', '2569']);
  assert.deepEqual(expandAcademicYearValues(['2568', '2026']).sort(), ['2025', '2026', '2568', '2569']);
});

test('normalizePublicVisibilityInput validates partial and full payloads', () => {
  assert.equal(normalizePublicVisibilityInput(undefined), undefined);
  assert.equal(normalizePublicVisibilityInput({}), undefined);
  assert.deepEqual(normalizePublicVisibilityInput({ resultsYears: ['2569'], statusYears: [] }), {
    hasResults: true,
    hasStatus: true,
    resultsYears: ['2026'],
    statusYears: [],
  });
  assert.deepEqual(normalizePublicVisibilityInput({ statusYears: ['2027', '2026'] }), {
    hasResults: false,
    hasStatus: true,
    resultsYears: undefined,
    statusYears: ['2027', '2026'],
  });
  assert.throws(() => normalizePublicVisibilityInput('bad'), (err) => err.statusCode === 400);
  assert.throws(() => normalizePublicVisibilityInput([]), (err) => err.statusCode === 400);
});

test('openEditRoundOptions filters by visibleYears when supplied while remaining backwards-compatible when omitted', () => {
  const competitions = [{ id: 'bbb', short: 'BBB', active: true }, { id: 'timo', short: 'TIMO', active: true }];
  const exams = [
    { id: 'bbb-2025', competitionId: 'bbb', roundType: 'HEAT', year: '2568', isOpen: true, active: true },
    { id: 'bbb-2026', competitionId: 'bbb', roundType: 'HEAT', year: '2569', isOpen: true, active: true },
    { id: 'timo-2027', competitionId: 'timo', roundType: 'HEAT', year: '2027', isOpen: true, active: true },
  ];
  assert.deepEqual(openEditRoundOptions(exams, competitions).map((r) => r.id), ['timo-2027', 'bbb-2026', 'bbb-2025']);
  assert.deepEqual(openEditRoundOptions(exams, competitions, ['2026']).map((r) => r.id), ['bbb-2026']);
  assert.deepEqual(openEditRoundOptions(exams, competitions, ['2027', '2568']).map((r) => r.id), ['timo-2027', 'bbb-2025']);
  assert.deepEqual(openEditRoundOptions(exams, competitions, []).map((r) => r.id), []);
});
