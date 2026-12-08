import { hasConfiguredGuestPrice, hasConfiguredStudentFinalPackage } from './finalPackages.js';

export const ACADEMIC_YEAR_PATTERN = /^[1-9][0-9]{3}$/;

export const ROUND_STATUS_LABELS = Object.freeze({
  draft: 'ร่าง',
  waiting_source_results: 'รอประกาศผลรอบต้นทาง',
  scheduled: 'ตั้งเวลาแล้ว',
  open: 'กำลังเปิดรับ',
  closed: 'ปิดรับแล้ว',
});

export function getBangkokTodayISO(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function normalizeRoundType(round) {
  const raw = typeof round === 'string'
    ? round
    : (round?.roundType || round?.round_type || round?.round || '');
  const upper = String(raw || '').trim().toUpperCase().replace(/\s+/g, '_');
  if (upper === 'FINAL_X' || upper === 'FINALX') return 'FINAL_X';
  if (upper === 'FINAL' || upper === 'FINAL_ROUND') return 'FINAL';
  return 'HEAT';
}

export function getExpectedYearlyRoundTypes(competitionId) {
  return String(competitionId || '').trim().toLowerCase() === 'bbb'
    ? ['HEAT', 'FINAL', 'FINAL_X']
    : ['HEAT', 'FINAL'];
}

export function getSourceRoundTypeFor(roundType) {
  const normalized = normalizeRoundType(roundType);
  if (normalized === 'FINAL_X') return 'FINAL';
  if (normalized === 'FINAL') return 'HEAT';
  return null;
}

function isIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isNonNegativeNumber(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
}

export function getRoundConfigBlockers(round) {
  const roundType = normalizeRoundType(round);
  const blockers = [];
  const openDate = isIsoDate(round?.openDate) ? round.openDate : '';
  const closeDate = isIsoDate(round?.closeDate) ? round.closeDate : '';
  const examDate = isIsoDate(round?.examDate) ? round.examDate : '';

  if (!openDate || !closeDate) {
    blockers.push('กำหนดวันเปิด–ปิดรับสมัครให้ครบ');
  } else if (openDate > closeDate) {
    blockers.push('วันเปิดรับสมัครต้องไม่เกินวันปิดรับสมัคร');
  }
  if (!examDate) {
    blockers.push('กำหนดวันสอบ');
  }

  if (roundType === 'HEAT') {
    const centerIds = Array.isArray(round?.centerIds) ? round.centerIds.filter(Boolean) : [];
    if (!centerIds.length) blockers.push('เลือกศูนย์สอบอย่างน้อย 1 ศูนย์');
    const paper = round?.prices?.paperBased;
    const online = round?.prices?.onlineExam;
    if (!isNonNegativeNumber(paper) || !isNonNegativeNumber(online)) {
      blockers.push('กรอกราคาค่าสมัครให้ครบ');
    }
  } else {
    const venueName = String(round?.venueName ?? round?.venue_name ?? '').trim();
    if (!venueName) blockers.push('กรอกชื่อสถานที่จัดสอบ');
    const hasStudentPackage = hasConfiguredStudentFinalPackage(round);
    if (!hasStudentPackage) {
      blockers.push(
        hasConfiguredGuestPrice(round)
          ? 'มีเฉพาะราคา Guest · กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online) ก่อนเปิดรับสมัคร'
          : 'กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online)',
      );
    }
  }
  return blockers;
}

export function computeRoundLifecycle(round, options = {}) {
  const today = options.today || getBangkokTodayISO();
  const roundType = normalizeRoundType(round);
  const openDate = isIsoDate(round?.openDate) ? round.openDate : '';
  const closeDate = isIsoDate(round?.closeDate) ? round.closeDate : '';
  const manuallyClosed = Boolean(round?.finalManuallyClosed ?? round?.final_manually_closed);
  const scheduleConfirmed = round?.scheduleConfirmed !== undefined
    ? Boolean(round.scheduleConfirmed)
    : round?.schedule_confirmed !== undefined
      ? Boolean(round.schedule_confirmed)
      : Boolean(openDate && closeDate);
  const manualOpenOverride = Boolean(round?.manualOpenOverride ?? round?.manual_open_override);
  const sourceRoundType = getSourceRoundTypeFor(roundType);
  const sourceResultsPublished = sourceRoundType === null
    ? true
    : round?.sourceResultsPublished !== undefined
      ? Boolean(round.sourceResultsPublished)
      : round?.source_results_published !== undefined
        ? Boolean(round.source_results_published)
        : true;

  const configBlockers = getRoundConfigBlockers(round);
  const hasExplicitFinalPricingField = roundType !== 'HEAT' && round && (Object.hasOwn(round, 'packagePrices') || Object.hasOwn(round, 'final_package_prices'));
  const missingFinalStudentPackage = hasExplicitFinalPricingField && !hasConfiguredStudentFinalPackage(round);
  const sourceBlocker = sourceRoundType && !sourceResultsPublished
    ? (sourceRoundType === 'FINAL' ? 'รอประกาศผล Final' : 'รอประกาศผล Heat')
    : '';
  const blockers = [...(sourceBlocker ? [sourceBlocker] : []), ...configBlockers];

  let status;
  let reason;
  let nextStep = '';

  if (manuallyClosed) {
    status = 'closed';
    reason = 'ปิดรับสมัครโดยผู้ดูแลระบบ';
    nextStep = 'ใช้คำสั่ง “เปิดรับสมัครต่อ” หรือ “สร้างลิงก์สมัครชั่วคราว” หากต้องการรับสมัครเพิ่มเติม';
  } else if ((!scheduleConfirmed && !manualOpenOverride) || missingFinalStudentPackage) {
    status = 'draft';
    if (blockers.length) {
      reason = `ฉบับร่าง · ${blockers[0]}`;
      nextStep = blockers.join(' · ');
    } else {
      reason = 'ฉบับร่าง · ยังไม่ได้ยืนยันกำหนดการ';
      nextStep = 'กด “ยืนยันกำหนดการ” หรือ “เปิดรับตอนนี้” เมื่อพร้อมเปิดรับสมัคร';
    }
  } else if (sourceBlocker) {
    status = 'waiting_source_results';
    reason = `${sourceBlocker} ของรายการและปีเดียวกันก่อนเปิดรับสมัคร`;
    nextStep = `ประกาศผลรอบ ${sourceRoundType === 'FINAL' ? 'Final' : 'Heat'} ก่อนเปิดรับสมัคร`;
  } else if (closeDate && today > closeDate) {
    status = 'closed';
    reason = 'ปิดรับสมัครตามกำหนดการแล้ว';
    nextStep = 'ใช้คำสั่ง “เปิดรับสมัครต่อ” หรือ “สร้างลิงก์สมัครชั่วคราว” หากต้องการรับสมัครเพิ่มเติม';
  } else if (manualOpenOverride) {
    status = 'open';
    reason = openDate && today < openDate
      ? 'เปิดรับสมัครก่อนกำหนดโดยผู้ดูแลระบบ'
      : 'กำลังเปิดรับสมัคร';
    nextStep = '';
  } else if (openDate && closeDate && today >= openDate && today <= closeDate) {
    status = 'open';
    reason = 'กำลังเปิดรับสมัครตามกำหนดการ';
    nextStep = '';
  } else if (openDate && today < openDate) {
    status = 'scheduled';
    reason = `ตั้งเวลาเปิดรับอัตโนมัติวันที่ ${openDate}`;
    nextStep = 'กด “เปิดรับตอนนี้” หากต้องการเปิดก่อนกำหนด';
  } else {
    status = 'draft';
    reason = blockers[0] || 'ยังไม่ได้กำหนดวันเปิด–ปิดรับสมัคร';
    nextStep = blockers.join(' · ');
  }

  const isOpen = status === 'open';
  const hasScheduleDates = Boolean(openDate && closeDate && openDate <= closeDate);

  return {
    status,
    label: ROUND_STATUS_LABELS[status] || status,
    reason,
    nextStep,
    blockers,
    configBlockers,
    sourceBlocker,
    isOpen,
    canApplyPublic: isOpen,
    scheduleConfirmed,
    manualOpenOverride,
    manuallyClosed,
    sourceResultsPublished,
    canConfirmSchedule: configBlockers.length === 0 && hasScheduleDates && status !== 'open',
    canOpenNow: status !== 'open' && status !== 'closed' && configBlockers.length === 0 && !sourceBlocker,
    canCloseNow: status === 'open',
    canReopen: status === 'closed' && !sourceBlocker,
    canCreateTempLink: status === 'closed' && !sourceBlocker,
    canGenerateHeatIds: roundType === 'HEAT' && status === 'closed',
  };
}
