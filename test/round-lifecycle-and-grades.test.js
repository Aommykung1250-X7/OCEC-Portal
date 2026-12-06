import assert from 'node:assert/strict';
import test from 'node:test';
import { getCompetitionGradeLabels, normalizeGradeKey } from '../shared/competitionGrades.js';
import { computeRoundLifecycle, getExpectedYearlyRoundTypes } from '../shared/roundLifecycle.js';
import { buildCertificatePhotoFileName, certificatePhotoRoundFolder } from '../server/certificatePhotoFiles.js';
import { normalizePaymentAccounts } from '../server/catalog.js';

test('competition grade sets match exact specifications for BBB, TIMO, HKIMO, HKISO, and HKICO', () => {
  const standard = [
    'PRIMARY 1', 'PRIMARY 2', 'PRIMARY 3', 'PRIMARY 4', 'PRIMARY 5', 'PRIMARY 6',
    'SECONDARY 1', 'SECONDARY 2', 'SECONDARY 3', 'SENIOR SECONDARY',
  ];
  assert.deepEqual(getCompetitionGradeLabels('bbb'), standard);
  assert.deepEqual(getCompetitionGradeLabels('timo'), standard);
  assert.deepEqual(getCompetitionGradeLabels('hkimo'), standard);
  assert.deepEqual(getCompetitionGradeLabels('hkiso'), standard.slice(1));
  assert.deepEqual(getCompetitionGradeLabels('hkico'), [
    'PRIMARY 2 - Scratch',
    'PRIMARY 3 - Scratch',
    'PRIMARY 4 - Scratch',
    'PRIMARY 5 - Blockly',
    'PRIMARY 6 - Blockly',
    'SECONDARY 1 - Blockly',
    'SECONDARY 2 - Python',
    'SECONDARY 3 - Python',
    'SENIOR SECONDARY - Python',
  ]);
  assert.equal(normalizeGradeKey('Primary 2 — Scratch'), normalizeGradeKey('PRIMARY 2 - Scratch'));
  assert.equal(normalizeGradeKey('Primary 1'), normalizeGradeKey('PRIMARY 1'));
});

test('yearly round types include Heat + Final for all competitions and Final X only for BBB', () => {
  assert.deepEqual(getExpectedYearlyRoundTypes('bbb'), ['HEAT', 'FINAL', 'FINAL_X']);
  for (const id of ['timo', 'hkimo', 'hkiso', 'hkico']) {
    assert.deepEqual(getExpectedYearlyRoundTypes(id), ['HEAT', 'FINAL']);
  }
});

test('round lifecycle handles draft, scheduled, waiting_source_results, open, manual open/close, and Bangkok dates', () => {
  const baseHeat = {
    competitionId: 'bbb',
    year: '2026',
    roundType: 'HEAT',
    openDate: '2026-10-01',
    closeDate: '2026-10-31',
    examDate: '2026-11-15',
    centerIds: ['center-554'],
    prices: { paperBased: 755, onlineExam: 655 },
  };

  // Unconfirmed draft never opens even inside dates
  const draft = computeRoundLifecycle({ ...baseHeat, scheduleConfirmed: false }, { today: '2026-10-15' });
  assert.equal(draft.status, 'draft');
  assert.equal(draft.label, 'ร่าง');
  assert.equal(draft.isOpen, false);

  // Confirmed schedule before openDate -> scheduled
  const scheduled = computeRoundLifecycle({ ...baseHeat, scheduleConfirmed: true }, { today: '2026-09-20' });
  assert.equal(scheduled.status, 'scheduled');
  assert.equal(scheduled.label, 'ตั้งเวลาแล้ว');
  assert.equal(scheduled.isOpen, false);
  assert.equal(scheduled.canOpenNow, true);

  // Manual open override opens before openDate
  const earlyOpen = computeRoundLifecycle({ ...baseHeat, scheduleConfirmed: true, manualOpenOverride: true }, { today: '2026-09-20' });
  assert.equal(earlyOpen.status, 'open');
  assert.equal(earlyOpen.isOpen, true);

  // Confirmed schedule inside window -> open
  const open = computeRoundLifecycle({ ...baseHeat, scheduleConfirmed: true }, { today: '2026-10-15' });
  assert.equal(open.status, 'open');
  assert.equal(open.label, 'กำลังเปิดรับ');
  assert.equal(open.canCloseNow, true);

  // Manual close persists even inside window
  const manualClosed = computeRoundLifecycle({ ...baseHeat, scheduleConfirmed: true, finalManuallyClosed: true }, { today: '2026-10-15' });
  assert.equal(manualClosed.status, 'closed');
  assert.equal(manualClosed.label, 'ปิดรับแล้ว');
  assert.equal(manualClosed.isOpen, false);
  assert.equal(manualClosed.canReopen, true);
  assert.equal(manualClosed.canCreateTempLink, true);
  assert.equal(manualClosed.canGenerateHeatIds, true);

  // Past closeDate -> closed
  const pastClose = computeRoundLifecycle({ ...baseHeat, scheduleConfirmed: true }, { today: '2026-11-01' });
  assert.equal(pastClose.status, 'closed');
  assert.equal(pastClose.canGenerateHeatIds, true);

  // Final waiting for Heat results
  const finalWaiting = computeRoundLifecycle({
    competitionId: 'bbb',
    year: '2026',
    roundType: 'FINAL',
    openDate: '2026-12-01',
    closeDate: '2026-12-20',
    examDate: '2027-01-10',
    venueName: 'Bangkok Hall',
    packagePrices: { onsite_ceremony: 7900, online: 4500 },
    guestPrice: 4500,
    scheduleConfirmed: true,
    sourceResultsPublished: false,
  }, { today: '2026-12-05' });
  assert.equal(finalWaiting.status, 'waiting_source_results');
  assert.equal(finalWaiting.label, 'รอประกาศผลรอบต้นทาง');
  assert.equal(finalWaiting.isOpen, false);
  assert.equal(finalWaiting.canOpenNow, false);
  assert.match(finalWaiting.reason, /รอประกาศผล Heat/);

  // Draft Final stays draft even if source results published
  const finalDraftPublished = computeRoundLifecycle({
    competitionId: 'bbb',
    year: '2026',
    roundType: 'FINAL',
    openDate: '2026-12-01',
    closeDate: '2026-12-20',
    examDate: '2027-01-10',
    venueName: '',
    packagePrices: {},
    guestPrice: null,
    scheduleConfirmed: false,
    sourceResultsPublished: true,
  }, { today: '2026-12-05' });
  assert.equal(finalDraftPublished.status, 'draft');
  assert.equal(finalDraftPublished.isOpen, false);
  assert.ok(finalDraftPublished.configBlockers.includes('กรอกชื่อสถานที่จัดสอบ'));
  assert.ok(finalDraftPublished.configBlockers.some((msg) => msg.includes('ตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร')));

  // Guest-only draft Final cannot open and shows clear reason
  const guestOnlyFinal = computeRoundLifecycle({
    competitionId: 'bbb',
    year: '2026',
    roundType: 'FINAL',
    openDate: '2026-12-01',
    closeDate: '2026-12-20',
    examDate: '2027-01-10',
    venueName: 'Bangkok Hall',
    packagePrices: {},
    guestPrice: 4500,
    scheduleConfirmed: true,
    sourceResultsPublished: true,
  }, { today: '2026-12-05' });
  assert.equal(guestOnlyFinal.status, 'draft');
  assert.equal(guestOnlyFinal.isOpen, false);
  assert.equal(guestOnlyFinal.canConfirmSchedule, false);
  assert.equal(guestOnlyFinal.canOpenNow, false);
  assert.ok(guestOnlyFinal.configBlockers.some((msg) => msg.includes('มีเฉพาะราคา Guest')));
});

test('payment account catalog enforces independent Heat and Final / Final X active account selections', () => {
  const accA = { id: 'a', bankName: 'KBank', accountName: 'OCEC A', accountNumber: '111-1-11111-1', category: 'president', active: true };
  const accB = { id: 'b', bankName: 'SCB', accountName: 'OCEC B', accountNumber: '222-2-22222-2', category: 'other', active: true };

  // Two different accounts: A for Heat, B for Final
  const split = normalizePaymentAccounts([
    { ...accA, showInHeatForm: true, showInFinalForm: false },
    { ...accB, showInHeatForm: false, showInFinalForm: true },
  ]);
  assert.equal(split[0].showInHeatForm, true);
  assert.equal(split[0].showInFinalForm, false);
  assert.equal(split[1].showInHeatForm, false);
  assert.equal(split[1].showInFinalForm, true);

  // Same account for both groups
  const shared = normalizePaymentAccounts([
    { ...accA, showInHeatForm: true, showInFinalForm: true },
    { ...accB, showInHeatForm: false, showInFinalForm: false },
  ]);
  assert.equal(shared[0].showInHeatForm, true);
  assert.equal(shared[0].showInFinalForm, true);

  // Missing Final group -> rejected
  assert.throws(() => normalizePaymentAccounts([
    { ...accA, showInHeatForm: true, showInFinalForm: false },
    { ...accB, showInHeatForm: false, showInFinalForm: false },
  ]), /Final/);

  // Two Heat accounts -> rejected
  assert.throws(() => normalizePaymentAccounts([
    { ...accA, showInHeatForm: true, showInFinalForm: true },
    { ...accB, showInHeatForm: true, showInFinalForm: false },
  ]), /Heat/);
});

test('certificate photo filenames use unique APP reference before exam number and exam number once assigned, preserving extension', () => {
  const preName = buildCertificatePhotoFileName({
    applicationId: 'a7f3c912-1111-4222-8333-444455556666',
    examNumber: '',
    firstNameEn: 'Nicha',
    lastNameEn: 'Srisawat',
    mimeType: 'image/jpeg',
  });
  assert.equal(preName, 'APP-A7F3C912_Nicha_Srisawat.jpg');

  const postName = buildCertificatePhotoFileName({
    applicationId: 'a7f3c912-1111-4222-8333-444455556666',
    examNumber: '5540001',
    firstNameEn: 'Nicha',
    lastNameEn: 'Srisawat',
    mimeType: 'image/png',
  });
  assert.equal(postName, '5540001_Nicha_Srisawat.png');

  assert.equal(certificatePhotoRoundFolder('HEAT'), 'Heat');
  assert.equal(certificatePhotoRoundFolder('FINAL'), 'Final');
  assert.equal(certificatePhotoRoundFolder('FINAL_X'), 'Final X');
});
