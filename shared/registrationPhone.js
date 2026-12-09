export const REGISTRATION_PHONE_MAX_LENGTH = 10;
export const REGISTRATION_PHONE_PATTERN = /^[0-9]{8,10}$/;
export const REGISTRATION_PHONE_ERROR = 'กรอกหมายเลขโทรศัพท์เป็นตัวเลข 8–10 หลัก';

export function registrationPhoneDigits(value) {
  return String(value ?? '').replace(/[^0-9]/g, '');
}
