import {
  FINAL_PACKAGE_CODES,
  getFinalPackageOptions,
  normalizeFinalPackagePricing,
  resolveFinalPackageSelection,
} from '../shared/finalPackages.js';

function legacyDefaultPackagePrices(competitionId, roundType) {
  if (competitionId === 'timo' && roundType === 'FINAL') {
    return { onsite: 4500, onsite_ceremony: 7900 };
  }
  return { onsite_ceremony: 7900, online: 4500 };
}

export function finalPackageCatalogFields(round) {
  const options = getFinalPackageOptions(round.competition_id, round.round_type);
  if (!options.length) return {};
  const rawPrices = round.final_package_prices;
  const rawGuest = round.final_guest_price_satang;
  const hasExplicitPricing = rawPrices != null || rawGuest != null;
  const isUnconfirmedDraft = round.schedule_confirmed === false;

  if (hasExplicitPricing) {
    const packagePrices = {};
    if (rawPrices && typeof rawPrices === 'object' && !Array.isArray(rawPrices)) {
      for (const code of FINAL_PACKAGE_CODES) {
        if (Object.hasOwn(rawPrices, code) && rawPrices[code] !== null && rawPrices[code] !== undefined) {
          packagePrices[code] = Number(rawPrices[code]) / 100;
        }
      }
    }
    return {
      packagePrices,
      guestPrice: rawGuest == null ? null : Number(rawGuest) / 100,
    };
  }

  if (isUnconfirmedDraft) {
    return { packagePrices: {}, guestPrice: null };
  }

  // Fallback only for legacy confirmed rows created without explicit final_package_prices/final_guest_price_satang
  return {
    packagePrices: legacyDefaultPackagePrices(round.competition_id, round.round_type),
    guestPrice: 4500,
  };
}

export function finalPackagePriceColumns(
  competitionId,
  roundType,
  input,
  { existing = null, requireAtLeastOne = true, requireStudentPackage = false } = {},
) {
  const options = getFinalPackageOptions(competitionId, roundType);
  if (!options.length) return { hasPricingUpdate: false };

  const hasPkgInput = Object.hasOwn(input || {}, 'packagePrices') && input.packagePrices !== undefined;
  const hasGuestInput = Object.hasOwn(input || {}, 'guestPrice') && input.guestPrice !== undefined;
  if (!hasPkgInput && !hasGuestInput) return { hasPricingUpdate: false };

  const mergedPrices = hasPkgInput ? input.packagePrices : (existing?.packagePrices ?? {});
  const mergedGuest = hasGuestInput ? input.guestPrice : (existing?.guestPrice ?? null);
  const normalized = normalizeFinalPackagePricing(
    competitionId,
    roundType,
    { packagePrices: mergedPrices, guestPrice: mergedGuest },
    { requireAtLeastOne, requireStudentPackage },
  );

  const packagePricesSatang = Object.fromEntries(
    Object.entries(normalized.packagePrices).map(([code, value]) => [code, Math.round(value * 100)]),
  );
  const guestPriceSatang = normalized.guestPrice === null ? null : Math.round(normalized.guestPrice * 100);

  return {
    hasPricingUpdate: true,
    packagePrices: packagePricesSatang,
    guestPrice: guestPriceSatang,
    normalized,
  };
}

export function resolveStoredFinalSelection(round, item) {
  return resolveFinalPackageSelection(
    { competitionId: round.competition_id, roundType: round.round_type, ...finalPackageCatalogFields(round) },
    item,
  );
}
