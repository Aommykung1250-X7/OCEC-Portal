import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatFinalPrice,
  getAvailableFinalPackageOptions,
  getFinalPackageOptions,
  normalizeFinalPackagePrices,
  normalizeFinalPackagePricing,
  resolveFinalPackageSelection,
} from '../shared/finalPackages.js';

test('Final package matrices distinguish TIMO, other competitions and BBB Final X', () => {
  for (const id of ['timo', 'hkimo', 'hkiso', 'hkico', 'bbb']) {
    assert.deepEqual(getFinalPackageOptions(id, 'FINAL').map((p) => p.code), ['onsite', 'onsite_ceremony', 'online']);
  }
  assert.deepEqual(getFinalPackageOptions('bbb', 'FINAL_X').map((p) => p.code), ['onsite', 'onsite_ceremony', 'online']);
  assert.deepEqual(getFinalPackageOptions('timo', 'FINAL_X'), []);
  assert.deepEqual(getFinalPackageOptions('bbb', 'HEAT'), []);
});

test('package and Guest prices are round-configurable and legacy format prices are not used', () => {
  const round = { competitionId: 'timo', roundType: 'FINAL', packagePrices: { onsite: 4500, onsite_ceremony: 7900 }, guestPrice: 4500, prices: { paperBased: 1, onlineExam: 2 } };
  const guest = { firstNameEn: 'Parent', lastNameEn: 'Smith', shirtSize: '5XL' };
  const selected = resolveFinalPackageSelection(round, { packageCode: 'onsite_ceremony', shirtSize: 'SS', guests: [guest, guest] });
  assert.equal(selected.total, 16900);
  assert.equal(selected.basePrice, 7900);
  assert.equal(selected.guestTotal, 9000);
  assert.equal(selected.format, 'paper');
  assert.equal(resolveFinalPackageSelection({ ...round, packagePrices: { onsite: 5000, onsite_ceremony: 8200 }, guestPrice: 4600 }, { packageCode: 'onsite_ceremony', shirtSize: 'M', guests: [guest] }).total, 12800);
  assert.throws(() => resolveFinalPackageSelection({ ...round, packagePrices: null }, { packageCode: 'onsite', shirtSize: 'M', guests: [] }));
});

test('validates required package, size and at most four complete ceremony Guests', () => {
  const round = { competitionId: 'bbb', roundType: 'FINAL_X', packagePrices: { onsite_ceremony: 7900, online: 4500 }, guestPrice: 4500 };
  const guest = { firstNameEn: 'Anne-Marie', lastNameEn: "O'Neil", shirtSize: '2XL' };
  for (const count of [0, 1, 4]) assert.equal(resolveFinalPackageSelection(round, { packageCode: 'onsite_ceremony', shirtSize: 'L', guests: Array(count).fill(guest) }).total, 7900 + 4500 * count);
  for (const item of [
    { shirtSize: 'L' },
    { packageCode: 'onsite_ceremony' },
    { packageCode: 'onsite_ceremony', shirtSize: 'XXL' },
    { packageCode: 'online', shirtSize: 'L', guests: [guest] },
    { packageCode: 'onsite', shirtSize: 'L' },
    { packageCode: 'onsite_ceremony', shirtSize: 'L', guests: Array(5).fill(guest) },
    ...[{ ...guest, firstNameEn: ' ' }, { ...guest, lastNameEn: '' }, { ...guest, shirtSize: 'bad' }, null].map((g) => ({ packageCode: 'onsite_ceremony', shirtSize: 'L', guests: [g] })),
  ]) {
    assert.throws(() => resolveFinalPackageSelection(round, item));
  }
});

test('catalog package prices accept only allowed codes and finite non-negative money', () => {
  assert.deepEqual(normalizeFinalPackagePrices('timo', 'FINAL', { onsite: 4500, onsite_ceremony: 7900 }), { onsite: 4500, onsite_ceremony: 7900 });
  assert.deepEqual(normalizeFinalPackagePrices('bbb', 'FINAL', { onsite: 0, onsite_ceremony: '', online: null }), { onsite: 0 });
  assert.deepEqual(normalizeFinalPackagePrices('bbb', 'FINAL', { onsite: 1234.56 }), { onsite: 1234.56 });
  for (const prices of [
    { onsite: -1, onsite_ceremony: 7900 },
    { onsite: 4500, onsite_ceremony: NaN },
    { onsite: 10.123 },
    { unknown_code: 4500 },
    {},
    { onsite: '', onsite_ceremony: '', online: '' },
  ]) {
    assert.throws(() => normalizeFinalPackagePrices('timo', 'FINAL', prices));
  }
});

test('unified Final/Final X pricing enforces at-least-one rule, 0=free, Guest-only drafts vs opening, and hides unconfigured options', () => {
  // All 4 blank -> rejected
  assert.throws(() => normalizeFinalPackagePricing('bbb', 'FINAL', { packagePrices: {}, guestPrice: null }, { requireAtLeastOne: true, requireStudentPackage: false }));
  assert.throws(() => normalizeFinalPackagePricing('bbb', 'FINAL', { packagePrices: { onsite: '', onsite_ceremony: '', online: '' }, guestPrice: '' }, { requireAtLeastOne: true, requireStudentPackage: false }));

  // Guest-only allowed for draft, blocked for opening
  const guestOnly = normalizeFinalPackagePricing('bbb', 'FINAL', { packagePrices: {}, guestPrice: 4500 }, { requireAtLeastOne: true, requireStudentPackage: false });
  assert.deepEqual(guestOnly, { packagePrices: {}, guestPrice: 4500 });
  assert.throws(() => normalizeFinalPackagePricing('bbb', 'FINAL', { packagePrices: {}, guestPrice: 4500 }, { requireAtLeastOne: true, requireStudentPackage: true }), /Guest/);

  // Single package Competition Only (free = 0)
  const freeOnly = normalizeFinalPackagePricing('hkiso', 'FINAL', { packagePrices: { onsite: 0 }, guestPrice: '' }, { requireAtLeastOne: true, requireStudentPackage: true });
  assert.deepEqual(freeOnly, { packagePrices: { onsite: 0 }, guestPrice: null });
  assert.deepEqual(getAvailableFinalPackageOptions('hkiso', 'FINAL', freeOnly.packagePrices).map((o) => o.code), ['onsite']);
  assert.equal(formatFinalPrice(0), 'ฟรี');
  assert.equal(formatFinalPrice(4500), '฿4,500');

  // Resolve free Competition Only -> total 0; unconfigured Online -> throws
  const freeRes = resolveFinalPackageSelection({ competitionId: 'hkiso', roundType: 'FINAL', ...freeOnly }, { packageCode: 'onsite', shirtSize: 'M', guests: [] });
  assert.equal(freeRes.total, 0);
  assert.equal(freeRes.guestPrice, null);
  assert.throws(() => resolveFinalPackageSelection({ competitionId: 'hkiso', roundType: 'FINAL', ...freeOnly }, { packageCode: 'online', shirtSize: 'M', guests: [] }));

  // Full Student without Guest price -> 0 guests ok, 1 guest rejected
  const fullNoGuest = { competitionId: 'bbb', roundType: 'FINAL_X', packagePrices: { onsite_ceremony: 7900 }, guestPrice: null };
  assert.equal(resolveFinalPackageSelection(fullNoGuest, { packageCode: 'onsite_ceremony', shirtSize: 'L', guests: [] }).total, 7900);
  assert.throws(() => resolveFinalPackageSelection(fullNoGuest, { packageCode: 'onsite_ceremony', shirtSize: 'L', guests: [{ firstNameEn: 'A', lastNameEn: 'B', shirtSize: 'M' }] }), /Guest/);

  // Full Student with Guest = 0 (free Guest)
  const fullFreeGuest = { competitionId: 'bbb', roundType: 'FINAL', packagePrices: { onsite_ceremony: 7900 }, guestPrice: 0 };
  const withFreeGuest = resolveFinalPackageSelection(fullFreeGuest, { packageCode: 'onsite_ceremony', shirtSize: 'L', guests: [{ firstNameEn: 'A', lastNameEn: 'B', shirtSize: 'M' }] });
  assert.equal(withFreeGuest.guestTotal, 0);
  assert.equal(withFreeGuest.total, 7900);
});
