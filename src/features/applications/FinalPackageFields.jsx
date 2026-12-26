import { useId } from 'react';
import { formatFinalPrice, getAvailableFinalPackageOptions, isConfiguredFinalPrice } from '../../../shared/finalPackages.js';
import { FINAL_SHIRT_SIZES } from '../../../shared/finalShirts.js';
import { Button } from '../../components/ui/index.jsx';

export function FinalPackageFields({
  errors = {},
  competitionId,
  roundType,
  competitionLabel,
  packagePrices,
  guestPrice = null,
  value,
  onChange,
  disabled = false,
  required = true,
  includeApplicantShirtSize = false,
  lockApplicantShirtSize = false,
}) {
  const id = useId();
  function invalid(message, key) {
    return message ? { "aria-invalid": true, "aria-describedby": id + key } : {};
  }
  function hint(message, key) {
    return message && <span className="registration-error" id={id + key} role="alert">{message}</span>;
  }
  const packageError = errors["package"+competitionId];
  const options = getAvailableFinalPackageOptions(competitionId, roundType, packagePrices);
  const guests = value.guests || [];
  const hasGuestOption = isConfiguredFinalPrice(guestPrice);
  const numericGuestPrice = hasGuestOption ? Number(guestPrice) : 0;
  const guestSubtotal = hasGuestOption ? (Math.round(numericGuestPrice * 100) * guests.length) / 100 : 0;

  const sizeOptions = (
    <>
      <option value="">เลือกไซซ์เสื้อ</option>
      {FINAL_SHIRT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
    </>
  );

  function updateGuest(index, key, next) {
    onChange({ ...value, guests: guests.map((guest, i) => (i === index ? { ...guest, [key]: next } : guest)) });
  }

  const inputClass = 'min-h-11 w-full min-w-0 rounded-lg border border-solid border-ocec-border bg-white px-3 text-base text-ocec-ink focus:border-ocec-brand focus:outline-2 focus:outline-offset-2 focus:outline-ocec-brand';

  return (
    <fieldset disabled={disabled} className="final-package-fields col-span-full m-0 grid min-w-0 gap-3 border-0 p-0">
      <legend className="mb-2 text-sm font-semibold text-ocec-brand">
        แพ็กเกจ {competitionLabel} <span className="required-mark">*</span>
      </legend>
      {options.length ? (
        <div className={`grid min-w-0 gap-2 ${options.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          {options.map((option) => {
            const optionPrice = Number(packagePrices[option.code]);
            return (
              <label
                key={option.code}
                className="flex min-h-12 min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-ocec-border bg-white p-3 text-sm has-[:checked]:border-ocec-brand has-[:checked]:bg-ocec-brand-soft"
              >
                <input
                  type="radio"
                  className="mt-1 shrink-0 accent-ocec-brand"
                  name={`${id}-package`}
                  required={required}
                  {...invalid(packageError, "package")}
                  value={option.code}
                  checked={value.packageCode === option.code}
                  onChange={() => onChange({
                    ...value,
                    packageCode: option.code,
                    guests: option.code === 'onsite_ceremony' && hasGuestOption ? guests : [],
                  })}
                />
                <span className="grid min-w-0 gap-1">
                  <strong className="text-ocec-brand">{option.label}</strong>
                  <span className="font-semibold text-ocec-ink">{formatFinalPrice(optionPrice)}</span>
                </span>
              </label>
            );
          })}
        </div>
      ) : (
        <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">
          รอบสอบนี้ยังไม่มีแพ็กเกจที่เปิดให้เลือกสมัคร
        </p>
      )}

      {hint(packageError, "package")}
      {includeApplicantShirtSize ? (
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold text-ocec-brand">
          <span>ไซซ์เสื้อผู้สมัคร {competitionLabel}</span>
          <select
            aria-label={`ไซซ์เสื้อผู้สมัคร ${competitionLabel}`}
            className={inputClass}
            required={required}
            disabled={lockApplicantShirtSize}
            value={value.shirtSize || ''}
            onChange={(event) => onChange({ ...value, shirtSize: event.target.value })}
          >
            {sizeOptions}
          </select>
        </label>
      ) : null}

      {value.packageCode === 'onsite_ceremony' && hasGuestOption ? (
        <div className="final-guest-section grid min-w-0 gap-3 rounded-lg border border-ocec-border bg-ocec-background p-3">
          <div className="grid gap-1">
            <strong className="text-sm text-ocec-brand">Guest / ผู้ติดตามเข้าร่วมพิธี (ไม่บังคับ)</strong>
            <p className="m-0 text-xs leading-relaxed text-ocec-muted">
              เพิ่มได้สูงสุด 4 คนสำหรับรายการนี้ · คนละ {formatFinalPrice(numericGuestPrice)} · รวม {guests.length} คน {guests.length ? formatFinalPrice(guestSubtotal) : '฿0'}
            </p>
          </div>
          {guests.map((guest, index) => (
            <div className="final-guest-row grid min-w-0 gap-2 rounded-lg border border-ocec-border bg-white p-3" key={index}>
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm text-ocec-brand">Guest {index + 1}</strong>
                <Button
                  variant="text"
                  icon="close"
                  ariaLabel={`ลบ Guest ${index + 1}`}
                  onClick={() => onChange({ ...value, guests: guests.filter((_, i) => i !== index) })}
                >
                  ลบ
                </Button>
              </div>
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1 text-xs text-ocec-muted">
                  <span>ชื่อภาษาอังกฤษ Guest {index + 1}</span>
                  <input
                    className={inputClass}
                    {...invalid(errors[competitionId + "-guest-" + index]?.firstName, index + "firstName")}
                    value={guest.firstNameEn || ''}
                    required
                    maxLength={120}
                    onChange={(event) => updateGuest(index, 'firstNameEn', event.target.value)}
                  />
                  {hint(errors[competitionId + "-guest-" + index]?.firstName, index + "firstName")}
                </label>
                <label className="grid min-w-0 gap-1 text-xs text-ocec-muted">
                  <span>นามสกุลภาษาอังกฤษ Guest {index + 1}</span>
                  <input
                    className={inputClass}
                    {...invalid(errors[competitionId + "-guest-" + index]?.lastName, index + "lastName")}
                    value={guest.lastNameEn || ''}
                    required
                    maxLength={120}
                    onChange={(event) => updateGuest(index, 'lastNameEn', event.target.value)}
                  />
                  {hint(errors[competitionId + "-guest-" + index]?.lastName, index + "lastName")}
                </label>
              </div>
              <label className="grid min-w-0 gap-1 text-xs text-ocec-muted">
                <span>ไซซ์เสื้อ Guest {index + 1}</span>
                <select
                  aria-label={`ไซซ์เสื้อ Guest ${index + 1}`}
                  className={inputClass}
                  required
                  {...invalid(errors[competitionId + "-guest-" + index]?.shirtSize, index + "shirtSize")}
                    value={guest.shirtSize || ''}
                  onChange={(event) => updateGuest(index, 'shirtSize', event.target.value)}
                >
                  {sizeOptions}
                </select>
                {hint(errors[competitionId + "-guest-" + index]?.shirtSize, index + "shirtSize")}
                </label>
            </div>
          ))}
          <div>
            <Button
              variant="outline"
              icon="plus"
              disabled={disabled || guests.length >= 4}
              onClick={() => onChange({ ...value, guests: [...guests, { firstNameEn: '', lastNameEn: '', shirtSize: '' }] })}
            >
              เพิ่ม Guest
            </Button>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
