import { formatGregorianCompetitionYear } from '../../competitionDisplay.js';
import { getApplicationRoundType } from '../applications/applicationUtils.js';

export const paperRoundLabels = { HEAT: 'HEAT', FINAL: 'FINAL', FINAL_X: 'FINAL X' };

export const REPORT_STATUS_LABELS = {
  approved: 'อนุมัติแล้ว (ขายแล้ว)',
  pending: 'รอตรวจสอบ',
  active: 'ทั้งหมดที่มีผล (อนุมัติ + รอตรวจ)',
};

export function formatBangkokDateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function normalizeReportStatusBucket(application) {
  const status = String(application?.status || '').trim().toLowerCase();
  if (status === 'confirmed' || status === 'approved') return 'approved';
  if (status === 'pending' || status === 'slip_issue') return 'pending';
  return 'excluded';
}

export function applicationStatusThaiLabel(application) {
  const bucket = normalizeReportStatusBucket(application);
  if (bucket === 'approved') return 'อนุมัติแล้ว';
  if (bucket === 'pending') return application?.slipIssue ? 'สลิปมีปัญหา (รอตรวจสอบ)' : 'รอตรวจสอบ';
  return 'ไม่อนุมัติ / ยกเลิก';
}

/**
 * Build per-applicant past paper purchase records strictly from application.pastPapers.
 * - Never multiplies by registered exam items (zero Cartesian duplication).
 * - Preserves all 4 temporal/round dimensions separately.
 * - Uses immutable snapshot fields recorded at purchase time.
 * - Allows cross-competition purchases without requiring the applicant to register for that exam.
 */
export function buildPastPaperPurchaseRecords(applications = [], competitionCatalog = []) {
  const compById = new Map(
    (competitionCatalog || []).map((item) => [
      String(item.id || '').trim().toLowerCase(),
      item.short || item.name || String(item.id || '').toUpperCase(),
    ]),
  );
  const seenKeys = new Set();
  const records = [];

  for (const application of applications || []) {
    if (!application) continue;
    const statusBucket = normalizeReportStatusBucket(application);
    if (statusBucket === 'excluded') continue;

    const appId = String(application.id || '');
    const competitions = Array.isArray(application.competitions) ? application.competitions : [];
    const registrationYear = formatGregorianCompetitionYear(application.year) || String(application.year || '');
    const registrationRound = getApplicationRoundType(application) || 'HEAT';
    const registeredCompetitions = competitions.map((item) => ({
      id: String(item.id || '').trim().toLowerCase(),
      short: item.short || item.name || String(item.id || '').toUpperCase(),
      grade: item.grade || '',
      roundType: item.roundType || registrationRound,
    }));
    const registeredCompetitionShorts = [...new Set(registeredCompetitions.map((item) => item.short).filter(Boolean))];
    const registeredGrades = [...new Set(registeredCompetitions.map((item) => item.grade).filter(Boolean))];
    const primaryGrade = registeredGrades.join(', ') || '';
    const submittedDay = formatBangkokDateKey(application.submitted);
    const source = application.source === 'school' ? 'school' : 'individual';

    for (const paper of application.pastPapers || []) {
      if (!paper) continue;
      const paperId = String(paper.id || '').trim();
      const stableKey = `${appId}::${paperId}`;
      if (appId && paperId && seenKeys.has(stableKey)) continue;
      if (appId && paperId) seenKeys.add(stableKey);

      const paperCompId = String(paper.competitionId ?? paper.competition_id ?? '').trim().toLowerCase() || null;
      const paperCompShort = String(
        paper.competitionShort
        || paper.competition_short
        || (paperCompId ? compById.get(paperCompId) : '')
        || (paperCompId ? paperCompId.toUpperCase() : '')
        || 'ไม่ระบุรายการสอบ',
      ).trim();

      const paperTitle = String(paper.title || paper.name || '').trim();
      const paperYear = paper.paperYear != null && paper.paperYear !== '' ? String(paper.paperYear) : '';
      const paperRound = String(paper.paperRoundType ?? paper.paper_round_type ?? '').trim().toUpperCase() || '';
      const quantity = Math.max(1, Number(paper.quantity || 1));
      const unitPriceSatang = Math.round(Number(paper.unitPrice ?? paper.fee ?? 0) * 100);
      const totalPriceSatang = paper.totalPrice != null
        ? Math.round(Number(paper.totalPrice) * 100)
        : unitPriceSatang * quantity;

      records.push({
        key: stableKey,
        application,
        applicationId: appId,
        candidate: application.candidate || '',
        contactEmail: application.contactEmail || '',
        school: application.school || '',
        grade: primaryGrade,
        registeredGrades,
        registrationYear,
        rawRegistrationYear: String(application.year || ''),
        registrationRound,
        registeredCompetitions,
        registeredCompetitionShorts,
        paper,
        paperId,
        paperCompetitionId: paperCompId,
        paperCompetitionShort: paperCompShort,
        paperTitle,
        paperDetail: String(paper.detail || '').trim(),
        paperYear,
        paperRound,
        quantity,
        unitPriceSatang,
        unitPrice: unitPriceSatang / 100,
        totalPriceSatang,
        totalPrice: totalPriceSatang / 100,
        statusBucket,
        statusLabel: applicationStatusThaiLabel(application),
        source,
        submittedDay,
        submittedAt: application.submitted || '',
        // Legacy aliases for backward compatibility with callers inspecting .exam / .round
        exam: paperCompShort,
        round: registrationRound,
      });
    }
  }

  return records;
}

/**
 * Filter purchase records with independent filters across all 4 temporal/round dimensions
 * plus separate registered-competition vs paper-competition filters.
 */
export function filterPastPaperRecords(records = [], filters = {}) {
  const {
    registrationYear = 'all',
    registrationRound = 'all',
    paperCompetition = 'all',
    registeredCompetition = 'all',
    paperRound = 'all',
    paperYear = 'all',
    paperId = 'all',
    grade = 'all',
    status = 'all',
    source = 'all',
    startDate = '',
    endDate = '',
    search = '',
  } = filters || {};

  const normRegYear = registrationYear && registrationYear !== 'all'
    ? (formatGregorianCompetitionYear(registrationYear) || String(registrationYear))
    : 'all';
  const normPaperYear = paperYear && paperYear !== 'all' ? String(paperYear).trim() : 'all';
  const query = String(search || '').trim().toLowerCase();

  return (records || []).filter((record) => {
    if (normRegYear !== 'all' && record.registrationYear !== normRegYear) return false;
    if (registrationRound !== 'all' && record.registrationRound !== registrationRound) return false;
    if (paperCompetition !== 'all' && record.paperCompetitionShort !== paperCompetition && record.paperCompetitionId !== paperCompetition) return false;
    if (registeredCompetition !== 'all'
      && !record.registeredCompetitionShorts.includes(registeredCompetition)
      && !record.registeredCompetitions.some((c) => c.id === registeredCompetition)) {
      return false;
    }
    if (paperRound !== 'all' && record.paperRound !== paperRound) return false;
    if (normPaperYear !== 'all' && record.paperYear !== normPaperYear) return false;
    if (paperId !== 'all' && record.paperId !== paperId) return false;
    if (grade !== 'all' && !record.registeredGrades.includes(grade)) return false;
    if (source !== 'all' && record.source !== source) return false;
    if (status === 'approved' && record.statusBucket !== 'approved') return false;
    if (status === 'pending' && record.statusBucket !== 'pending') return false;
    if (startDate && (!record.submittedDay || record.submittedDay < startDate)) return false;
    if (endDate && (!record.submittedDay || record.submittedDay > endDate)) return false;
    if (query) {
      const haystacks = [
        record.candidate,
        record.school,
        record.applicationId,
        record.contactEmail,
        record.paperTitle,
        record.paperCompetitionShort,
        ...record.registeredCompetitionShorts,
      ];
      if (!haystacks.some((val) => String(val || '').toLowerCase().includes(query))) return false;
    }
    return true;
  });
}

function aggregateMetrics(records = []) {
  const buyerIds = new Set();
  let sets = 0;
  let revenueSatang = 0;
  for (const record of records) {
    if (record.applicationId) buyerIds.add(record.applicationId);
    sets += Number(record.quantity || 1);
    revenueSatang += Number(record.totalPriceSatang || 0);
  }
  return {
    buyers: buyerIds.size,
    sets,
    revenueSatang,
    revenue: revenueSatang / 100,
  };
}

/**
 * Summarize filtered past paper records with:
 * - Separate approved (actual sales) vs pending vs active totals computed on the SAME non-status scope.
 * - Breakdown by paper competition (supports optional 0-sale sellable competitions without hiding archived history).
 * - Breakdown by paper ID (never merges different IDs with same title; sums actual historical purchase prices).
 */
export function summarizePastPaperReport(
  scopedRecordsExcludingStatus = [],
  {
    statusFilter = 'approved',
    sellableCatalogPapers = [],
    competitionCatalog = [],
    showZeroSales = false,
  } = {},
) {
  const approvedRecords = scopedRecordsExcludingStatus.filter((r) => r.statusBucket === 'approved');
  const pendingRecords = scopedRecordsExcludingStatus.filter((r) => r.statusBucket === 'pending');
  const activeRecords = scopedRecordsExcludingStatus;
  const displayRecords = statusFilter === 'approved'
    ? approvedRecords
    : statusFilter === 'pending'
      ? pendingRecords
      : activeRecords;

  const approved = aggregateMetrics(approvedRecords);
  const pending = aggregateMetrics(pendingRecords);
  const active = aggregateMetrics(activeRecords);
  const display = aggregateMetrics(displayRecords);

  const compById = new Map(
    (competitionCatalog || []).map((c) => [String(c.id || '').trim().toLowerCase(), c.short || c.name || String(c.id || '').toUpperCase()]),
  );

  // Build sellable catalog lookup independently of showZeroSales so currentlyOnSale is always accurate.
  const sellablePaperIdSet = new Set(
    (sellableCatalogPapers || []).map((paper) => String(paper?.id || '').trim()).filter(Boolean),
  );

  // 1. Aggregate actual purchases strictly from Purchase Snapshots FIRST.
  //    - Never overwrites historical title/competition/round/year/price with current catalog data.
  //    - Groups by (paperId, competition, round, year, title) so:
  //        * Same Paper ID with price change only merges into 1 row summing actual historical prices.
  //        * Same Paper ID whose metadata (competition/round/year/title) changed between purchases
  //          splits cleanly into separate snapshot rows with unique rowKey (zero duplicate React keys).
  //        * Different Paper IDs with the same title NEVER merge.
  const paperMap = new Map();
  const purchasedPaperIds = new Set();
  const purchasedCompMap = new Map();

  for (const record of displayRecords) {
    const compShort = record.paperCompetitionShort || 'ไม่ระบุรายการสอบ';
    if (!purchasedCompMap.has(compShort)) {
      purchasedCompMap.set(compShort, {
        exam: compShort,
        competitionId: record.paperCompetitionId,
        sets: 0,
        totalSatang: 0,
        total: 0,
        buyersSet: new Set(),
      });
    }
    const compEntry = purchasedCompMap.get(compShort);
    compEntry.sets += record.quantity;
    compEntry.totalSatang += record.totalPriceSatang;
    compEntry.total = compEntry.totalSatang / 100;
    if (record.applicationId) compEntry.buyersSet.add(record.applicationId);

    const normalizedPaperId = String(record.paperId || '').trim();
    if (normalizedPaperId) purchasedPaperIds.add(normalizedPaperId);
    const snapshotKey = [
      normalizedPaperId || 'legacy',
      String(record.paperCompetitionId || compShort).trim().toLowerCase(),
      String(record.paperRound || '').trim().toUpperCase(),
      String(record.paperYear || '').trim(),
      String(record.paperTitle || '').trim(),
    ].join('::');

    if (!paperMap.has(snapshotKey)) {
      paperMap.set(snapshotKey, {
        rowKey: snapshotKey,
        paperId: normalizedPaperId,
        title: record.paperTitle,
        competitionId: record.paperCompetitionId,
        competitionShort: compShort,
        paperRound: record.paperRound,
        paperYear: record.paperYear,
        sets: 0,
        totalSatang: 0,
        total: 0,
        minUnitPriceSatang: null,
        maxUnitPriceSatang: null,
        buyersSet: new Set(),
        currentlyOnSale: Boolean(normalizedPaperId && sellablePaperIdSet.has(normalizedPaperId)),
      });
    }
    const entry = paperMap.get(snapshotKey);
    entry.sets += record.quantity;
    entry.totalSatang += record.totalPriceSatang;
    entry.total = entry.totalSatang / 100;
    entry.minUnitPriceSatang = entry.minUnitPriceSatang == null
      ? record.unitPriceSatang
      : Math.min(entry.minUnitPriceSatang, record.unitPriceSatang);
    entry.maxUnitPriceSatang = entry.maxUnitPriceSatang == null
      ? record.unitPriceSatang
      : Math.max(entry.maxUnitPriceSatang, record.unitPriceSatang);
    if (record.applicationId) entry.buyersSet.add(record.applicationId);
  }

  // 2. When showZeroSales=true, ONLY append sellable catalog papers that have ZERO purchases
  //    in displayRecords — NEVER mutate or re-categorize already-purchased snapshot rows.
  if (showZeroSales) {
    for (const paper of sellableCatalogPapers || []) {
      const id = String(paper?.id || '').trim();
      if (!id || purchasedPaperIds.has(id)) continue;
      const compId = String(paper.competitionId || '').trim().toLowerCase();
      const compShort = compById.get(compId) || (compId ? compId.toUpperCase() : 'ไม่ระบุรายการสอบ');
      if (!purchasedCompMap.has(compShort)) {
        purchasedCompMap.set(compShort, {
          exam: compShort,
          competitionId: compId || null,
          sets: 0,
          totalSatang: 0,
          total: 0,
          buyersSet: new Set(),
        });
      }
      const zeroKey = `${id}::zero-sale`;
      if (!paperMap.has(zeroKey)) {
        paperMap.set(zeroKey, {
          rowKey: zeroKey,
          paperId: id,
          title: paper.title || paper.name || '',
          competitionId: compId || null,
          competitionShort: compShort,
          paperRound: paper.paperRoundType || '',
          paperYear: paper.paperYear != null ? String(paper.paperYear) : '',
          sets: 0,
          totalSatang: 0,
          total: 0,
          minUnitPriceSatang: null,
          maxUnitPriceSatang: null,
          buyersSet: new Set(),
          currentlyOnSale: true,
        });
      }
    }
  }

  const byCompetition = [...purchasedCompMap.values()]
    .map(({ buyersSet, ...rest }) => ({ ...rest, buyers: buyersSet.size }))
    .sort((a, b) => b.sets - a.sets || a.exam.localeCompare(b.exam, 'th'));

  const byPaper = [...paperMap.values()]
    .map(({ buyersSet, minUnitPriceSatang, maxUnitPriceSatang, ...rest }) => ({
      ...rest,
      buyers: buyersSet.size,
      minUnitPrice: minUnitPriceSatang == null ? null : minUnitPriceSatang / 100,
      maxUnitPrice: maxUnitPriceSatang == null ? null : maxUnitPriceSatang / 100,
      hasMultiplePrices: minUnitPriceSatang != null && maxUnitPriceSatang != null && minUnitPriceSatang !== maxUnitPriceSatang,
    }))
    .sort((a, b) => b.sets - a.sets || Number(b.paperYear || 0) - Number(a.paperYear || 0) || a.title.localeCompare(b.title, 'th'));

  return {
    displayRecords,
    approved,
    pending,
    active,
    display,
    byCompetition,
    byPaper,
  };
}

export const PAST_PAPER_EXPORT_HEADERS = [
  'Application ID',
  'Candidate Name',
  'Email',
  'School',
  'Grade',
  'Registration Year',
  'Registration Round',
  'Registered Competitions',
  'Past Paper ID',
  'Past Paper Competition',
  'Past Paper Name',
  'Past Paper Year',
  'Past Paper Round',
  'Quantity',
  'Unit Price',
  'Total Price',
  'Application Status',
  'Submitted Date',
];

export function buildPastPaperExportRows(records = []) {
  return [
    PAST_PAPER_EXPORT_HEADERS,
    ...(records || []).map((record) => [
      record.applicationId,
      record.candidate,
      record.contactEmail,
      record.school,
      record.grade || '—',
      record.registrationYear || '',
      paperRoundLabels[record.registrationRound] || record.registrationRound,
      record.registeredCompetitionShorts.join(', '),
      record.paperId,
      record.paperCompetitionShort,
      record.paperTitle,
      record.paperYear || '',
      record.paperRound || '',
      record.quantity,
      record.unitPrice,
      record.totalPrice,
      record.statusLabel,
      record.submittedDay || '',
    ]),
  ];
}

// Legacy compatibility exports kept in case any helper imports them directly
export function pastPaperReport(applications, competitionCatalog, examCatalog, year) {
  const allRecords = buildPastPaperPurchaseRecords(applications, competitionCatalog);
  const filtered = filterPastPaperRecords(allRecords, { registrationYear: year });
  const exams = [...new Set(filtered.map((row) => row.paperCompetitionShort))].filter(Boolean).sort();
  return { rows: filtered, exams };
}

export function summarizePapers(rows, exams = []) {
  const totals = new Map(exams.map((exam) => [exam, { exam, sets: 0, total: 0 }]));
  for (const row of rows || []) {
    const exam = row.paperCompetitionShort || row.exam || 'ไม่ระบุรายการสอบ';
    if (!totals.has(exam)) totals.set(exam, { exam, sets: 0, total: 0 });
    const group = totals.get(exam);
    group.sets += Number(row.quantity || 1);
    group.total += Number(row.totalPrice ?? (Number(row.quantity || 1) * Number(row.paper?.fee || 0)));
  }
  return [...totals.values()];
}
