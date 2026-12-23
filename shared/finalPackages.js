import { checkEnglishNames } from './englishNames.js';
import { FINAL_SHIRT_SIZES } from './finalShirts.js';

export const FINAL_ONSITE_CENTER = { id: 'center-final-overseas', code: '999', name: 'Onsite', active: false };

export const FINAL_PACKAGE_CODES = Object.freeze(['onsite', 'onsite_ceremony', 'online']);

const packages = {
  onsite: { code: 'onsite', label: 'Competition Only (เฉพาะสอบ)', shortLabel: 'Competition Only', format: 'paper', defaultPrice: 4500 },
  onsite_ceremony: { code: 'onsite_ceremony', label: 'Full Student (สอบและเข้าร่วมรับรางวัล)', shortLabel: 'Full Student', format: 'paper', defaultPrice: 7900 },
  online: { code: 'online', label: 'Online', shortLabel: 'Online', format: 'online', defaultPrice: 4500 },
};

const invalid = (message) => Object.assign(new Error(message), { statusCode: 400 });

export function getFinalPackageOptions(competitionId, roundType) {
  if (roundType !== 'FINAL' && !(roundType === 'FINAL_X' && competitionId === 'bbb')) return [];
  return FINAL_PACKAGE_CODES.map((code) => ({ ...packages[code] }));
}

export function isConfiguredFinalPrice(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  if (!['number', 'string'].includes(typeof value)) return false;
  const number = Number(value);
  const satang = Math.round(number * 100);
  return Number.isFinite(number) && number >= 0 && Number.isSafeInteger(satang) && satang <= 2147483647 && Math.abs(number * 100 - satang) <= 0.00001;
}

export function formatFinalPrice(price) {
  const numeric = Number(price);
  if (Number.isFinite(numeric) && numeric === 0) return 'ฟรี';
  return `฿${numeric.toLocaleString()}`;
}

export function getAvailableFinalPackageOptions(competitionId, roundType, packagePrices) {
  const options = getFinalPackageOptions(competitionId, roundType);
  if (!packagePrices || typeof packagePrices !== 'object' || Array.isArray(packagePrices)) return [];
  return options.filter((option) => Object.hasOwn(packagePrices, option.code) && isConfiguredFinalPrice(packagePrices[option.code]));
}

export function finalPackageMoney(value) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') {
    throw invalid('กรุณาระบุราคาแพ็กเกจให้ถูกต้อง');
  }
  const number = Number(value);
  const satang = Math.round(number * 100);
  if (!Number.isFinite(number) || number < 0 || !Number.isSafeInteger(satang) || satang > 2147483647 || Math.abs(number * 100 - satang) > 0.00001) {
    throw invalid('ราคาแพ็กเกจต้องเป็นจำนวนไม่ติดลบและมีทศนิยมไม่เกิน 2 ตำแหน่ง');
  }
  return satang / 100;
}

export function parseOptionalFinalPrice(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return finalPackageMoney(value);
}

export function normalizeFinalPackagePrices(competitionId, roundType, prices, { allowEmpty = false } = {}) {
  const options = getFinalPackageOptions(competitionId, roundType);
  if (!options.length) throw invalid('รอบสอบนี้ไม่รองรับแพ็กเกจ Final');
  if (prices === null || prices === undefined) {
    if (allowEmpty) return {};
    throw invalid('กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online)');
  }
  if (typeof prices !== 'object' || Array.isArray(prices)) {
    throw invalid('กรุณาระบุราคาแพ็กเกจให้ถูกต้อง');
  }
  const allowedCodes = new Set(options.map((option) => option.code));
  for (const key of Object.keys(prices)) {
    if (!allowedCodes.has(key)) throw invalid(`ไม่รองรับรหัสแพ็กเกจ ${key}`);
  }
  const normalized = {};
  for (const option of options) {
    if (!Object.hasOwn(prices, option.code)) continue;
    const parsed = parseOptionalFinalPrice(prices[option.code]);
    if (parsed !== null) normalized[option.code] = parsed;
  }
  if (!allowEmpty && Object.keys(normalized).length === 0) {
    throw invalid('กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online)');
  }
  return normalized;
}

export function normalizeFinalPackagePricing(
  competitionId,
  roundType,
  { packagePrices, guestPrice } = {},
  { requireAtLeastOne = true, requireStudentPackage = false } = {},
) {
  const normalizedPrices = normalizeFinalPackagePrices(competitionId, roundType, packagePrices ?? {}, { allowEmpty: true });
  const normalizedGuest = parseOptionalFinalPrice(guestPrice);
  const studentCount = Object.keys(normalizedPrices).length;
  const hasGuest = normalizedGuest !== null;
  if (requireAtLeastOne && studentCount === 0 && !hasGuest) {
    throw invalid('กรุณากรอกราคาอย่างน้อย 1 ช่อง (Competition Only, Full Student, Online หรือ Guest)');
  }
  if (requireStudentPackage && studentCount === 0) {
    throw invalid(
      hasGuest
        ? 'มีเฉพาะราคา Guest · กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online) ก่อนเปิดรับสมัคร'
        : 'กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online) ก่อนเปิดรับสมัคร',
    );
  }
  return { packagePrices: normalizedPrices, guestPrice: normalizedGuest };
}

export function hasConfiguredStudentFinalPackage(round) {
  const compId = round?.competitionId || round?.competition_id;
  const rType = round?.roundType || round?.round_type;
  const rawPrices = round?.packagePrices ?? round?.final_package_prices;
  return getAvailableFinalPackageOptions(compId, rType, rawPrices).length > 0;
}

export function hasConfiguredGuestPrice(round) {
  if (round?.guestPrice !== undefined && round?.guestPrice !== null && String(round.guestPrice).trim() !== '') {
    return isConfiguredFinalPrice(round.guestPrice);
  }
  if (round?.final_guest_price_satang !== undefined && round?.final_guest_price_satang !== null) {
    return isConfiguredFinalPrice(Number(round.final_guest_price_satang) / 100);
  }
  return false;
}

export function resolveFinalPackageSelection(round, item) {
  const option = getFinalPackageOptions(round.competitionId, round.roundType).find((entry) => entry.code === item.packageCode);
  if (!option) throw invalid('กรุณาเลือกแพ็กเกจที่เปิดรับสำหรับรายการสอบนี้');
  const prices = normalizeFinalPackagePrices(round.competitionId, round.roundType, round.packagePrices);
  if (!Object.hasOwn(prices, option.code)) {
    throw invalid('แพ็กเกจที่เลือกไม่ได้เปิดรับสมัครในรอบนี้');
  }
  if (item.format !== undefined && item.format !== option.format) {
    throw invalid('รูปแบบการสอบไม่ตรงกับแพ็กเกจที่เลือก');
  }
  if (!FINAL_SHIRT_SIZES.includes(item.shirtSize)) {
    throw invalid('กรุณาเลือกไซซ์เสื้อผู้สมัครจากรายการที่กำหนด');
  }
  const guests = item.guests === undefined ? [] : item.guests;
  if (!Array.isArray(guests) || guests.length > 4 || (guests.length && option.code !== 'onsite_ceremony')) {
    throw invalid('เพิ่ม Guest ได้สูงสุด 4 คน เฉพาะแพ็กเกจ Full Student (สอบและเข้าร่วมรับรางวัล)');
  }
  const guestPrice = parseOptionalFinalPrice(round.guestPrice);
  if (guests.length > 0 && guestPrice === null) {
    throw invalid('รอบสอบนี้ไม่ได้เปิดรับผู้ติดตาม (Guest)');
  }
  const cleanGuests = guests.map((guest) => {
    if (
      !guest
      || typeof guest !== 'object'
      || !['firstNameEn', 'lastNameEn'].every((key) => typeof guest[key] === 'string' && guest[key].trim() && guest[key].trim().length <= 120)
      || !FINAL_SHIRT_SIZES.includes(guest.shirtSize)
    ) {
      throw invalid('กรุณากรอกชื่อ นามสกุลภาษาอังกฤษ และไซซ์เสื้อของ Guest ให้ครบ');
    }
    checkEnglishNames(guest);
    return { firstNameEn: guest.firstNameEn.trim(), lastNameEn: guest.lastNameEn.trim(), shirtSize: guest.shirtSize };
  });
  const basePrice = prices[option.code];
  const guestTotal = cleanGuests.length ? (Math.round(guestPrice * 100) * cleanGuests.length) / 100 : 0;
  const total = finalPackageMoney((Math.round(basePrice * 100) + Math.round(guestTotal * 100)) / 100);
  return {
    code: option.code,
    label: option.label,
    format: option.format,
    basePrice,
    guestPrice,
    guestTotal,
    total,
    shirtSize: item.shirtSize,
    guests: cleanGuests,
  };
}
