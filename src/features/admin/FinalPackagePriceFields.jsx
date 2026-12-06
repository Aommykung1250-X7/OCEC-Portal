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

  return (
    <fieldset className="final-package-price-fields m-0 mt-1 grid min-w-0 gap-3 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3.5 sm:grid-cols-2">
      <legend className="px-1 text-sm font-semibold text-[#1d39a8]">ราคาแพ็กเกจ · {rType === 'FINAL_X' ? 'Final X' : 'Final'}</legend>
      {[
        ...options.map((option) => ({ code: option.code, label: `ราคาแพ็กเกจ ${option.label}`, value: prices[option.code], placeholder: String(option.defaultPrice) })),
        { code: 'guest', label: 'ราคา Guest ต่อคน', value: guestValue, placeholder: '4500' },
      ].map((field) => (
        <label key={field.code} className="grid min-w-0 gap-1 text-xs font-semibold text-[#3d4f70]">
          <span>{field.label} (บาท)</span>
          <input
            aria-label={field.label}
            className="min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#dce4f5] bg-white px-3 text-base text-[#0f1b44] shadow-none outline-none focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none"
            type="number"
            min="0"
            step="0.01"
            placeholder={field.placeholder}
            value={field.value}
            onChange={(event) => {
              const raw = event.target.value;
              const parsed = raw === '' ? '' : Number(raw);
              if (field.code === 'guest') {
                onChange({ packagePrices: prices, guestPrice: parsed });
              } else {
                onChange({ packagePrices: { ...prices, [field.code]: parsed }, guestPrice: guestValue });
              }
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}
