import assert from 'node:assert/strict';
import test from 'node:test';
import { getApplicationResultState } from '../src/application-results.js';

const application = {
  id: 'application-1',
  year: '2569',
  kind: 'Heat',
  competitions: [
    { id: 'bbb', applicationItemId: 'item-bbb', roundType: 'HEAT', examDate: '2026-10-10', short: 'BBB' },
    { id: 'hkico', applicationItemId: 'item-hkico', roundType: 'HEAT', examDate: '2026-10-12', short: 'HKICO' },
  ],
};

function result(applicationItemId, competitionId) {
  return { applicationId: application.id, applicationItemId, competitionId, roundType: 'HEAT', year: '2569', award: 'GOLD AWARD' };
}

test('Heat cards wait for a result after each item exam date and announce once all results are published', () => {
  const partial = getApplicationResultState(application, [result('item-bbb', 'bbb')], '2026-10-13');
  assert.equal(partial.status, 'waiting');
  assert.deepEqual(partial.items.map(({ status }) => status), ['published', 'waiting']);

  const complete = getApplicationResultState(application, [result('item-bbb', 'bbb'), result('item-hkico', 'hkico')], '2026-10-13');
  assert.equal(complete.status, 'published');
  assert.deepEqual(complete.items.map(({ status }) => status), ['published', 'published']);
});

test('Heat result rows are matched by application item, not only competition', () => {
  const sameCompetitionItems = {
    ...application,
    competitions: [
      { id: 'bbb', applicationItemId: 'item-bbb-1', roundType: 'HEAT', examDate: '2026-10-10' },
      { id: 'bbb', applicationItemId: 'item-bbb-2', roundType: 'HEAT', examDate: '2026-10-10' },
    ],
  };
  const state = getApplicationResultState(sameCompetitionItems, [result('item-bbb-1', 'bbb')], '2026-10-13');
  assert.deepEqual(state.items.map(({ status }) => status), ['published', 'waiting']);
});

test('cards keep the application status before the exam date and ignore other applications results', () => {
  const beforeExam = getApplicationResultState(application, [], '2026-10-10');
  assert.equal(beforeExam.status, 'before-exam');

  const otherApplicationResult = { ...result('item-bbb', 'bbb'), applicationId: 'other-application' };
  const waiting = getApplicationResultState(application, [otherApplicationResult], '2026-10-13');
  assert.equal(waiting.items[0].status, 'waiting');
});

test('public rounds enable lookup per confirmed individual item without inferring an outcome', () => {
  const app = { ...application, source: 'self', status: 'confirmed',
    competitions: application.competitions.map(item => ({ ...item, roundId: item.id + '-heat' })) };
  const state = (changes = {}, ids = ['bbb-heat', 'hkico-final']) =>
    getApplicationResultState({ ...app, ...changes }, [], '2026-10-13', new Set(ids));
  assert.deepEqual(state().items.map(item => item.status), ['published', 'waiting']);
  assert.equal(state().items[0].result, null);
  assert.equal(state({}, ['bbb-heat','hkico-heat']).status, 'published');
  assert.equal(state({source:'school'}).items[0].status, 'waiting');
  assert.equal(state({status:'pending'}).items[0].status, 'waiting');
});

test('FINAL cards link only to their own publicly searchable round', () => {
  const app = {kind:'Final', source:'self', status:'confirmed', competitions:[{id:'bbb', roundId:'bbb-final', roundType:'FINAL'}]};
  assert.equal(getApplicationResultState(app, [], '', new Set(['bbb-heat'])), null);
  const state = getApplicationResultState(app, [], '', new Set(['bbb-final']));
  assert.equal(state.status, 'published');
  assert.equal(state.items[0].canLookup, true);
});
