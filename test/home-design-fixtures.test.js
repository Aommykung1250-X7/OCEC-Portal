import test from 'node:test';
import assert from 'node:assert/strict';
import { computeRoundLifecycle } from '../shared/roundLifecycle.js';
import { createHomeDemoApplications, createDemoResultWorkflows, demoRegistrationSchedule } from '../src/features/home/homeDesignFixtures.js';

test('preview registration remains open across calendar boundaries', () => {
  for (const today of ['2026-12-25', '2027-01-01', '2028-02-29']) {
    const round = { roundType: 'HEAT', ...demoRegistrationSchedule(today) };
    assert.equal(computeRoundLifecycle(round, { today }).isOpen, true);
    assert.ok(round.editCloseDate >= today && round.editCloseDate < round.examDate);
  }
});

test('preview HKICO status, edit and public result refer to one applicant', () => {
  const exam = { id: 'hkico-heat-2569', competitionId: 'hkico', roundType: 'HEAT', ...demoRegistrationSchedule('2026-12-25') };
  const apps = createHomeDemoApplications({ email: 'demo@example.test' }, [exam]);
  const application = apps.find(app => app.candidate === 'Mali Example');
  assert.equal(application.status, 'confirmed');
  assert.equal(application.canEdit, true);
  assert.equal(application.editDeadline, exam.editCloseDate);
  assert.equal(application.phoneLast4, '2468');
  const results = createDemoResultWorkflows(apps)[exam.id];
  assert.ok(results.published);
  assert.equal(results.rows.find(row => row.applicationId === application.id).candidateNo, '010004');
});
