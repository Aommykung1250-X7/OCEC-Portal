import test from 'node:test';
import assert from 'node:assert/strict';
import * as examUtils from '../src/examUtils.js';
import { formatCompetitionRoundTitle } from '../src/competitionDisplay.js';

test('competition titles use the named round and Gregorian academic year', () => {
  assert.equal(formatCompetitionRoundTitle('BBB', { round: 'Heat Round', year: '2569' }), 'BBB HEAT ROUND 2026');
  assert.equal(formatCompetitionRoundTitle('BBB', { roundType: 'FINAL', year: '2028' }), 'BBB FINAL ROUND 2028');
  assert.equal(formatCompetitionRoundTitle('BBB', { roundType: 'FINAL_X', year: '2028' }), 'BBB FINAL X 2028');
});

test('exam round type recognizes explicit and legacy Final X labels', () => {
  assert.equal(examUtils.getExamRoundType({ roundType: 'FINAL_X' }), 'FINAL_X');
  assert.equal(examUtils.getExamRoundType({ round: 'Final X Round' }), 'FINAL_X');
  assert.equal(examUtils.getExamRoundType({ round: 'FINAL ROUND' }), 'FINAL');
  assert.equal(examUtils.getExamRoundType({ round: 'HEAT ROUND' }), 'HEAT');
});

test('Thai exam date formatting keeps the unspecified and academic-year values', () => {
  assert.equal(examUtils.formatThaiDate(null), 'ยังไม่กำหนด');
  assert.equal(examUtils.formatThaiDate('2026-12-13'), '13 ธันวาคม 2026');
});

test('civil dates round-trip in Gregorian day/month/year format and reject impossible dates', () => {
  assert.equal(examUtils.parseCivilDateInput('29/02/2024'), '2024-02-29');
  assert.equal(examUtils.formatCivilDateInput('2024-02-29'), '29/02/2024');
  assert.equal(examUtils.parseCivilDateInput('2015-06-15'), '2015-06-15');
  assert.equal(examUtils.parseCivilDateInput('29/02/2023'), '');
  assert.equal(examUtils.parseCivilDateInput('31/04/2026'), '');
});
