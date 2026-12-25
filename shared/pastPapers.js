import { formatGregorianCompetitionYear } from "./competitionDisplay.js";

export const PAST_PAPER_ROUND_TYPES = Object.freeze(["HEAT", "FINAL"]);

export const PAST_PAPER_ROUND_LABELS = Object.freeze({
  HEAT: "HEAT",
  FINAL: "FINAL",
});

export const REGISTRATION_SALE_ROUND_TYPES = Object.freeze(["HEAT", "FINAL"]);

export const COMPETITION_PAST_PAPER_GROUP_TITLES = Object.freeze({
  bbb: "Big Bay Bei Past Papers",
  timo: "TIMO Past Papers",
  hkimo: "HKIMO Past Papers",
  hkiso: "HKISO Past Papers",
  hkico: "HKICO Past Papers",
});

const CANONICAL_COMPETITION_ORDER = ["bbb", "hkiso", "hkico", "timo", "hkimo"];

/**
 * Normalize a registration academic year to a 4-digit Gregorian string (e.g. "2569" -> "2026", "2027" -> "2027").
 */
export function normalizeSaleAcademicYear(value) {
  const raw = String(value ?? "").trim();
  if (!/^\d{4}$/.test(raw)) return "";
  const gregorian = formatGregorianCompetitionYear(raw);
  return /^\d{4}$/.test(gregorian) ? gregorian : "";
}

/**
 * Normalize a paper's own round type. Catalog strictly supports HEAT and FINAL.
 */
export function normalizePaperRoundType(value) {
  const upper = String(value ?? "").trim().toUpperCase();
  return upper === "HEAT" || upper === "FINAL" ? upper : "";
}

/**
 * Normalize a registration round type for central sale settings.
 * FINAL_X is preserved cleanly: if an explicit FINAL_X setting exists it is used;
 * otherwise FINAL_X reads from FINAL of the same academic year.
 * HEAT and FINAL NEVER fall back to each other or to other years.
 */
export function normalizeRegistrationRoundType(value) {
  const upper = String(value ?? "").trim().toUpperCase().replace(/\s+/g, "_");
  if (upper === "HEAT") return "HEAT";
  if (upper === "FINAL") return "FINAL";
  if (upper === "FINAL_X" || upper === "FINAL-X") return "FINAL_X";
  return "";
}

/**
 * Parse a 4-digit Gregorian paper academic year (e.g. 2025, 2026, 2027).
 */
export function normalizePaperYear(value) {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value).trim();
  if (!/^\d{4}$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2399) return null;
  return parsed;
}

/**
 * Parse a Baht price string/number with at most 2 decimal places into integer satang.
 * Returns null if invalid.
 */
export function parsePriceToSatang(value) {
  if (value === null || value === undefined || value === "") return null;
  const raw = typeof value === "number" ? String(value) : String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const satang = Math.round(amount * 100);
  if (!Number.isSafeInteger(satang) || satang < 0) return null;
  return satang;
}

/**
 * Structured competition ID lookup ONLY. Never guesses from paper title or group name at runtime.
 */
export function getPastPaperCompetitionId(paper) {
  if (!paper) return null;
  const explicitId = String(paper.competitionId ?? paper.competition_id ?? "").trim().toLowerCase();
  return explicitId || null;
}

export function derivePastPaperGroupName(competitionId, competitionCatalog = []) {
  const id = String(competitionId || "").trim().toLowerCase();
  if (!id) return "Past Papers";
  if (COMPETITION_PAST_PAPER_GROUP_TITLES[id]) return COMPETITION_PAST_PAPER_GROUP_TITLES[id];
  const comp = (competitionCatalog || []).find((entry) => String(entry?.id || "").trim().toLowerCase() === id);
  const label = String(comp?.short || comp?.short_name || comp?.name || id.toUpperCase()).trim();
  return `${label} Past Papers`;
}

export function getCompetitionLabel(competitionId, competitionCatalog = []) {
  const id = String(competitionId || "").trim().toLowerCase();
  if (!id) return "ไม่ระบุรายการสอบ";
  const comp = (competitionCatalog || []).find((entry) => String(entry?.id || "").trim().toLowerCase() === id);
  return String(comp?.short || comp?.short_name || comp?.name || id.toUpperCase()).trim();
}

export function getCompetitionDisplayName(competitionId, competitionCatalog = []) {
  const id = String(competitionId || "").trim().toLowerCase();
  if (!id) return "ไม่ระบุรายการสอบ";
  const comp = (competitionCatalog || []).find((entry) => String(entry?.id || "").trim().toLowerCase() === id);
  return String(comp?.name || comp?.short || comp?.short_name || id.toUpperCase()).trim();
}

export function makeSaleSettingKey(academicYear, registrationRoundType) {
  const year = normalizeSaleAcademicYear(academicYear);
  const round = normalizeRegistrationRoundType(registrationRoundType);
  if (!year || !round) return "";
  return `${year}::${round}`;
}

/**
 * Normalize saleSettings (array of entries or plain object map) into a Map<key, entry>.
 */
export function indexPastPaperSaleSettings(saleSettings = []) {
  const map = new Map();
  if (saleSettings instanceof Map) {
    for (const [key, entry] of saleSettings.entries()) {
      if (key && entry) map.set(key, entry);
    }
    return map;
  }
  const entries = Array.isArray(saleSettings)
    ? saleSettings
    : saleSettings && typeof saleSettings === "object"
      ? Object.values(saleSettings)
      : [];
  for (const entry of entries) {
    if (!entry) continue;
    const academicYear = normalizeSaleAcademicYear(entry.academicYear ?? entry.academic_year);
    const registrationRoundType = normalizeRegistrationRoundType(entry.registrationRoundType ?? entry.registration_round_type ?? entry.roundType);
    if (!academicYear || !registrationRoundType) continue;
    const paperIds = Array.isArray(entry.paperIds ?? entry.pastPaperIds)
      ? [...new Set((entry.paperIds ?? entry.pastPaperIds).map((id) => String(id || "").trim()).filter(Boolean))]
      : [];
    const key = `${academicYear}::${registrationRoundType}`;
    map.set(key, {
      id: entry.id || null,
      academicYear,
      registrationRoundType,
      paperIds,
      configured: true,
      updatedAt: entry.updatedAt ?? entry.updated_at ?? null,
      updatedBy: entry.updatedBy ?? entry.updated_by ?? null,
    });
  }
  return map;
}

/**
 * Resolve central past paper sale allowlist for a specific (academicYear, registrationRoundType).
 * STRICT EXPLICIT ALLOWLIST:
 * - No fallback to all papers.
 * - No fallback across years.
 * - No fallback between HEAT and FINAL.
 * - FINAL_X checks (year, FINAL_X) first, then (year, FINAL) so Final X preserves Final-round past paper sales.
 */
export function resolvePastPaperSaleSetting(saleSettings = [], { year = "", roundType = "HEAT" } = {}) {
  const academicYear = normalizeSaleAcademicYear(year);
  const registrationRoundType = normalizeRegistrationRoundType(roundType);
  if (!academicYear || !registrationRoundType) {
    return {
      configured: false,
      academicYear,
      registrationRoundType,
      paperIds: [],
      updatedAt: null,
      updatedBy: null,
    };
  }
  const indexed = indexPastPaperSaleSettings(saleSettings);
  const exact = indexed.get(`${academicYear}::${registrationRoundType}`);
  if (exact) return exact;
  if (registrationRoundType === "FINAL_X") {
    const finalSetting = indexed.get(`${academicYear}::FINAL`);
    if (finalSetting) {
      return { ...finalSetting, resolvedFrom: "FINAL" };
    }
  }
  return {
    configured: false,
    academicYear,
    registrationRoundType,
    paperIds: [],
    updatedAt: null,
    updatedBy: null,
  };
}

export function isPastPaperActiveInCatalog(paper) {
  return Boolean(paper && paper.active !== false && paper.archived !== true);
}

/**
 * Authoritative shared guardrail: a past paper is eligible to be placed on sale or purchased
 * ONLY when it is active, not archived, not flagged needs_review, and has complete valid
 * structured metadata (competitionId, paperRoundType in HEAT/FINAL, 4-digit Gregorian paperYear).
 */
export function isPastPaperCompleteForSale(paper) {
  if (!isPastPaperActiveInCatalog(paper)) return false;
  if (paper.needsReview === true || paper.needs_review === true) return false;
  const competitionId = getPastPaperCompetitionId(paper);
  const paperRoundType = normalizePaperRoundType(paper.paperRoundType ?? paper.paper_round_type);
  const paperYear = normalizePaperYear(paper.paperYear ?? paper.paper_year);
  return Boolean(competitionId && paperRoundType && paperYear);
}

/**
 * Check whether a single past paper is sellable under the central explicit allowlist.
 */
export function isPastPaperSelectable(paper, options = {}) {
  if (!isPastPaperCompleteForSale(paper)) return false;
  const setting = resolvePastPaperSaleSetting(options.saleSettings ?? options.pastPaperSaleSettings ?? [], {
    year: options.year,
    roundType: options.roundType || "HEAT",
  });
  if (!setting.configured || !setting.paperIds.length) return false;
  return setting.paperIds.includes(paper.id);
}

/**
 * Return ONLY active, non-archived, complete (non-needs_review) catalog papers that are
 * explicitly enabled in saleSettings for the given (year, roundType).
 */
export function filterSelectablePastPapers(pastPaperCatalog = [], options = {}) {
  const setting = resolvePastPaperSaleSetting(options.saleSettings ?? options.pastPaperSaleSettings ?? [], {
    year: options.year,
    roundType: options.roundType || "HEAT",
  });
  if (!setting.configured || !setting.paperIds.length) return [];
  const allowed = new Set(setting.paperIds);
  return (pastPaperCatalog || []).filter((paper) => isPastPaperCompleteForSale(paper) && allowed.has(paper.id));
}

export function comparePastPapersNewestFirst(left, right) {
  const yearDiff = Number(right?.paperYear ?? right?.paper_year ?? 0) - Number(left?.paperYear ?? left?.paper_year ?? 0);
  if (yearDiff !== 0) return yearDiff;
  const roundRank = (value) => (value === "HEAT" ? 0 : value === "FINAL" ? 1 : 2);
  const roundDiff = roundRank(left?.paperRoundType ?? left?.paper_round_type) - roundRank(right?.paperRoundType ?? right?.paper_round_type);
  if (roundDiff !== 0) return roundDiff;
  return String(left?.title || left?.name || "").localeCompare(String(right?.title || right?.name || ""), "th");
}

export function compareCompetitionIds(leftId, rightId, competitionCatalog = []) {
  const a = String(leftId || "").trim().toLowerCase();
  const b = String(rightId || "").trim().toLowerCase();
  const ai = CANONICAL_COMPETITION_ORDER.indexOf(a);
  const bi = CANONICAL_COMPETITION_ORDER.indexOf(b);
  if (ai >= 0 || bi >= 0) {
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
  }
  return getCompetitionLabel(a, competitionCatalog).localeCompare(getCompetitionLabel(b, competitionCatalog), "th");
}

/**
 * Group sellable past papers by competition, ordered canonically with newest paperYear first inside each group.
 */
export function groupSellablePastPapers(papers = [], competitionCatalog = []) {
  const groups = new Map();
  for (const paper of papers || []) {
    if (!paper) continue;
    const compId = getPastPaperCompetitionId(paper) || "other";
    if (!groups.has(compId)) {
      const comp = (competitionCatalog || []).find((entry) => String(entry?.id || "").trim().toLowerCase() === compId);
      groups.set(compId, {
        id: compId,
        competitionId: compId === "other" ? null : compId,
        short: comp?.short || comp?.short_name || (compId === "other" ? "อื่นๆ" : compId.toUpperCase()),
        title: comp?.name || comp?.short || (compId === "other" ? "ข้อสอบเก่าอื่นๆ" : compId.toUpperCase()),
        items: [],
      });
    }
    groups.get(compId).items.push({
      id: paper.id,
      competitionId: paper.competitionId ?? paper.competition_id ?? null,
      paperRoundType: paper.paperRoundType ?? paper.paper_round_type ?? null,
      paperYear: paper.paperYear ?? paper.paper_year ?? null,
      title: paper.title || paper.name || "",
      detail: paper.detail || "",
      price: Number(paper.price ?? (Number(paper.price_satang || 0) / 100)),
      active: paper.active !== false,
      archived: Boolean(paper.archived),
    });
  }
  return [...groups.values()]
    .map((group) => ({ ...group, items: [...group.items].sort(comparePastPapersNewestFirst) }))
    .sort((a, b) => compareCompetitionIds(a.id, b.id, competitionCatalog));
}

/**
 * Validate the catalog form payload (shared between frontend and backend).
 */
export function validatePastPaperFormInput(input = {}, competitionCatalog = []) {
  const errors = {};
  const competitionId = String(input.competitionId || "").trim().toLowerCase();
  const validComp = (competitionCatalog || []).find((c) => String(c?.id || "").trim().toLowerCase() === competitionId);
  if (!competitionId || !validComp) {
    errors.competitionId = "กรุณาเลือกรายการสอบ";
  }

  const paperRoundType = normalizePaperRoundType(input.paperRoundType ?? input.roundType);
  if (!paperRoundType) {
    errors.paperRoundType = "กรุณาเลือกรอบสอบ (HEAT หรือ FINAL)";
  }

  const rawYear = String(input.paperYear ?? input.academicYear ?? "").trim();
  const paperYear = normalizePaperYear(rawYear);
  if (!paperYear) {
    errors.paperYear = "กรุณากรอกปีการศึกษา ค.ศ. 4 หลัก เช่น 2025, 2026";
  }

  const title = String(input.title || "").trim();
  if (!title) {
    errors.title = "กรุณากรอกชื่อข้อสอบ";
  } else if (title.length > 255) {
    errors.title = "ชื่อข้อสอบต้องไม่เกิน 255 ตัวอักษร";
  }

  const detail = String(input.detail ?? "").trim();
  if (detail.length > 255) errors.detail = "คำอธิบายใต้ชื่อต้องไม่เกิน 255 ตัวอักษร";

  const priceSatang = parsePriceToSatang(input.price);
  if (priceSatang === null) {
    errors.price = "กรุณากรอกราคาเป็นตัวเลขตั้งแต่ 0 ขึ้นไป (ทศนิยมไม่เกิน 2 ตำแหน่ง)";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalized: {
      competitionId,
      paperRoundType,
      paperYear,
      title,
      detail,
      priceSatang,
      price: priceSatang === null ? 0 : priceSatang / 100,
    },
  };
}
