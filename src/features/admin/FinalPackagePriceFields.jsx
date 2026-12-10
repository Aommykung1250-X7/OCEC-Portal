import { getFinalPackageOptions } from '../../../shared/finalPackages.js';
import { getExamRoundType } from '../../examUtils.js';

export function FinalPackagePriceFields({ exam = null, competitionId, roundType, packagePrices, guestPrice, onChange }) {
  const compId = competitionId || exam?.competitionId;
  const rType = roundType || (exam ? getExamRoundType(exam) : 'FINAL');
  const rawPrices = packagePrices ?? exam?.packagePrices ?? {};
  const rawGuestPrice = guestPrice !== undefined ? guestPrice : (exam?.guestPrice ?? '');
  const options = getFinalPackageOptions(compId, rType);
  const prices = Object.fromEntries(options.map((option) => [
    option.code,
    rawPrices?.[option.code] === undefined || rawPrices?.[option.code] === null ? '' : rawPrices[option.code],
  ]));
  const guestValue = rawGuestPrice === null || rawGuestPrice === undefined ? '' : rawGuestPrice;

  const fields = [
    ...options.map((option) => ({
      code: option.code,
      label: option.label,
      ariaLabel: `ราคาแพ็กเกจ ${option.label}`,
      placeholder: `เช่น ${option.defaultPrice}`,
      value: prices[option.code],
    })),
    {
      code: 'guest',
      label: 'Guest (ราคาต่อผู้ติดตาม 1 คน)',
      ariaLabel: 'ราคา Guest ต่อผู้ติดตาม 1 คน',
      placeholder: 'เช่น 4500',
      value: guestValue,
    },
  ];

  return (
    <fieldset className="final-package-price-fields m-0 mt-1 grid min-w-0 gap-3 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3.5 sm:grid-cols-2">
      <legend className="px-1 text-sm font-semibold text-[#1d39a8]">ราคาแพ็กเกจ · {rType === 'FINAL_X' ? 'Final X' : 'Final'}</legend>
      <p className="col-span-full m-0 text-xs leading-relaxed text-[#5a6782]">
        กรอกอย่างน้อย 1 ราคา · เว้นว่างเพื่อซ่อน · <strong>0</strong> คือฟรี<br />ก่อนเปิดรับสมัคร ให้ตั้งราคา Competition Only, Full Student หรือ Online อย่างน้อย 1 ช่อง
      </p>
      {fields.map((field) => (
        <label key={field.code} className="grid min-w-0 gap-1 text-xs font-semibold text-[#3d4f70]">
          <span>{field.label} (บาท)</span>
          <input
            aria-label={field.ariaLabel}
            className="min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#dce4f5] bg-white px-3 text-base text-[#0f1b44] shadow-none outline-none focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none"
            type="number"
            min="0"
            step="0.01"
            placeholder={field.placeholder}
            value={field.value}
            onChange={(event) => {
              const raw = event.target.value;
              const nextVal = raw === '' ? '' : raw;
              if (field.code === 'guest') {
                onChange({ packagePrices: prices, guestPrice: nextVal });
              } else {
                onChange({ packagePrices: { ...prices, [field.code]: nextVal }, guestPrice: guestValue });
              }
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}
