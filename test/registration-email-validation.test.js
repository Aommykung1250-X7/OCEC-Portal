import assert from 'node:assert/strict';
import test from 'node:test';
import { isRegistrationEmail } from '../shared/registrationEmail.js';
import { examErrors, studentErrors } from '../src/features/applications/registrationErrors.js';

test('registration accepts aliases, school subdomains and mixed case', () => {
  for (const address of ["o'neil+heat@School.AC.TH", "a.b_1@GMAIL.COM", "a@my-school.education"]) {
    assert.equal(isRegistrationEmail(address), true, address);
  }
});

test('registration rejects malformed addresses, unknown suffixes and common typos', () => {
  for (const address of [null, '', 'aomm@gnail.fsd', 'aomm@gmail.fsd', 'aomm@gnail.com',
    'a@@gmail.com', 'a b@gmail.com', '.a@gmail.com', 'a..b@gmail.com', 'a.@gmail.com',
    'a@localhost', 'a@school..ac.th', 'a@-school.com', 'a@school-.com', 'a@my_school.com',
    'a@school.com\n', 'a'.repeat(65) + '@gmail.com', 'a@' + 'b'.repeat(64) + '.com',
    'a@' + ('b'.repeat(62) + '.').repeat(4) + 'com']) {
    assert.equal(isRegistrationEmail(address), false, String(address));
  }
});

test('both contact and online exam fields report an invalid email', () => {
  const student = { email: 'aomm@gnail.fsd', competitionIds: ['bbb'], grades: { bbb: 'G1' } };
  assert.ok(studentErrors(student).email);
  const errors = examErrors(student, [{ id: 'bbb', short: 'BBB', grades: ['G1'] }], {
    format: () => 'Online', examEmail: () => student.email,
  });
  assert.ok(errors.emailbbb);
});
