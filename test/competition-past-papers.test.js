import assert from "node:assert/strict";
import test from "node:test";
import {
  filterSelectablePastPapers,
  getPastPaperCompetitionId,
  groupSellablePastPapers,
  isPastPaperSelectable,
  normalizePaperRoundType,
  normalizePaperYear,
  normalizeRegistrationRoundType,
  normalizeSaleAcademicYear,
  parsePriceToSatang,
  resolvePastPaperSaleSetting,
  validatePastPaperFormInput,
} from "../shared/pastPapers.js";
import { groupPastPaperCatalog } from "../src/features/applications/formUtils.js";
import {
  PAST_PAPER_EXPORT_HEADERS,
  buildPastPaperExportRows,
  buildPastPaperPurchaseRecords,
  filterPastPaperRecords,
  summarizePastPaperReport,
} from "../src/features/admin/pastPaperReport.js";

const COMPETITIONS = [
  { id: "bbb", short: "BBB", name: "Big Bay Bei" },
  { id: "hkiso", short: "HKISO", name: "HKISO" },
  { id: "hkico", short: "HKICO", name: "HKICO" },
  { id: "timo", short: "TIMO", name: "TIMO" },
];

test("validatePastPaperFormInput enforces the catalog rules strictly", () => {
  const valid = validatePastPaperFormInput(
    { competitionId: "bbb", paperRoundType: "HEAT", paperYear: "2026", title: "  BBB Past Paper 2026  ", price: "250.50" },
    COMPETITIONS,
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized.competitionId, "bbb");
  assert.equal(valid.normalized.paperRoundType, "HEAT");
  assert.equal(valid.normalized.paperYear, 2026);
  assert.equal(valid.normalized.title, "BBB Past Paper 2026");
  assert.equal(valid.normalized.priceSatang, 25050);
  assert.equal(valid.normalized.detail, "");
  const subtitle = (detail) => validatePastPaperFormInput({ ...valid.normalized, detail }, COMPETITIONS);
  assert.equal(subtitle("  English PDF  ").normalized.detail, "English PDF");
  assert.equal(subtitle("a".repeat(255)).valid, true);
  assert.ok(subtitle("a".repeat(256)).errors.detail);

  // Rejects FINAL_X as paper round type
  const finalX = validatePastPaperFormInput(
    { competitionId: "bbb", paperRoundType: "FINAL_X", paperYear: "2026", title: "BBB Final X", price: "350" },
    COMPETITIONS,
  );
  assert.equal(finalX.valid, false);
  assert.ok(finalX.errors.paperRoundType);

  // Rejects whitespace-only title, non-4-digit year, negative price, >2 decimals, unknown competition
  const bad = validatePastPaperFormInput(
    { competitionId: "unknown", paperRoundType: "HEAT", paperYear: "26", title: "   ", price: "-10.555" },
    COMPETITIONS,
  );
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.competitionId);
  assert.ok(bad.errors.paperYear);
  assert.ok(bad.errors.title);
  assert.ok(bad.errors.price);

  const tooManyDecimals = validatePastPaperFormInput(
    { competitionId: "bbb", paperRoundType: "FINAL", paperYear: 2025, title: "BBB Final 2025", price: "100.123" },
    COMPETITIONS,
  );
  assert.equal(tooManyDecimals.valid, false);
  assert.ok(tooManyDecimals.errors.price);

  // Allows zero price (free paper) and 2 decimals
  assert.equal(parsePriceToSatang("0"), 0);
  assert.equal(parsePriceToSatang("250.75"), 25075);
  assert.equal(parsePriceToSatang("-1"), null);
  assert.equal(parsePriceToSatang("abc"), null);
  assert.equal(normalizePaperRoundType("heat"), "HEAT");
  assert.equal(normalizePaperRoundType("FINAL_X"), "");
  assert.equal(normalizeRegistrationRoundType("Final X"), "FINAL_X");
  assert.equal(normalizeSaleAcademicYear("2569"), "2026");
  assert.equal(normalizePaperYear("2026"), 2026);
  assert.equal(normalizePaperYear("2569"), null);
});

test("getPastPaperCompetitionId reads structured competitionId only without runtime name guessing", () => {
  assert.equal(getPastPaperCompetitionId({ id: "p1", competitionId: "bbb", title: "TIMO Past Papers - 2026" }), "bbb");
  assert.equal(getPastPaperCompetitionId({ id: "p2", competitionId: null, title: "TIMO Past Papers - 2026" }), null);
});

test("strict explicit allowlist: no fallback to all papers, no cross-year or HEAT/FINAL fallback, FINAL_X falls back to same-year FINAL", () => {
  const catalog = [
    { id: "bbb-h-2025", competitionId: "bbb", paperRoundType: "HEAT", paperYear: 2025, title: "BBB 2025", price: 250, active: true, archived: false },
    { id: "bbb-h-2026", competitionId: "bbb", paperRoundType: "HEAT", paperYear: 2026, title: "BBB 2026", price: 250, active: true, archived: false },
    { id: "hkico-h-2025", competitionId: "hkico", paperRoundType: "HEAT", paperYear: 2025, title: "HKICO 2025", price: 250, active: true, archived: false },
    { id: "bbb-f-2026", competitionId: "bbb", paperRoundType: "FINAL", paperYear: 2026, title: "BBB Final 2026", price: 350, active: true, archived: false },
    { id: "archived-p", competitionId: "bbb", paperRoundType: "HEAT", paperYear: 2024, title: "Archived", price: 200, active: false, archived: true },
  ];
  const saleSettings = [
    { academicYear: "2027", registrationRoundType: "HEAT", paperIds: ["bbb-h-2026", "hkico-h-2025", "archived-p"] },
    { academicYear: "2027", registrationRoundType: "FINAL", paperIds: ["bbb-f-2026"] },
    { academicYear: "2028", registrationRoundType: "HEAT", paperIds: [] },
  ];

  // 2027 HEAT -> only enabled & active non-archived papers (cross-competition HKICO included)
  const heat2027 = filterSelectablePastPapers(catalog, { saleSettings, year: "2027", roundType: "HEAT" });
  assert.deepEqual(heat2027.map((p) => p.id), ["bbb-h-2026", "hkico-h-2025"]);

  // 2027 FINAL -> only FINAL papers, never inherits HEAT
  const final2027 = filterSelectablePastPapers(catalog, { saleSettings, year: "2027", roundType: "FINAL" });
  assert.deepEqual(final2027.map((p) => p.id), ["bbb-f-2026"]);

  // 2027 FINAL_X -> falls back to same-year FINAL if FINAL_X not explicitly configured
  const finalX2027 = filterSelectablePastPapers(catalog, { saleSettings, year: "2027", roundType: "FINAL_X" });
  assert.deepEqual(finalX2027.map((p) => p.id), ["bbb-f-2026"]);

  // 2028 HEAT explicitly saved empty -> 0 papers (no fallback to 2027)
  assert.deepEqual(filterSelectablePastPapers(catalog, { saleSettings, year: "2028", roundType: "HEAT" }), []);
  assert.equal(resolvePastPaperSaleSetting(saleSettings, { year: "2028", roundType: "HEAT" }).configured, true);

  // Unconfigured year 2029 -> 0 papers (no fallback to all papers)
  assert.deepEqual(filterSelectablePastPapers(catalog, { saleSettings, year: "2029", roundType: "HEAT" }), []);
  assert.equal(resolvePastPaperSaleSetting(saleSettings, { year: "2029", roundType: "HEAT" }).configured, false);

  // Newly added paper in catalog is NEVER auto-selectable until added to saleSettings
  const newPaper = { id: "timo-h-2026", competitionId: "timo", paperRoundType: "HEAT", paperYear: 2026, title: "TIMO 2026", price: 250, active: true, archived: false };
  assert.equal(isPastPaperSelectable(newPaper, { saleSettings, year: "2027", roundType: "HEAT" }), false);

  // Cross-round paper enabled in 2027 HEAT is allowed when explicitly selected
  const crossRoundSettings = [
    { academicYear: "2027", registrationRoundType: "HEAT", paperIds: ["bbb-h-2025", "bbb-h-2026", "bbb-f-2026"] },
  ];
  const grouped = groupPastPaperCatalog(catalog, {
    saleSettings: crossRoundSettings,
    competitionCatalog: COMPETITIONS,
    year: "2027",
    roundType: "HEAT",
  });
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].id, "bbb");
  // Newest paperYear first (2026 before 2025)
  assert.deepEqual(grouped[0].items.map((i) => i.paperYear), [2026, 2026, 2025]);
  assert.equal(groupSellablePastPapers([], COMPETITIONS).length, 0);
});

test("pastPaperReport counts strictly per applicant without Cartesian multiplication, preserves historical prices, separates statuses, and groups by Paper ID", () => {
  const applications = [
    // Applicant A: registered BBB + HKISO (2 exams!), bought BBB-2026 (250) + HKISO-2025 (250), APPROVED
    {
      id: "app-a",
      status: "confirmed",
      source: "school",
      batchId: "batch-1",
      year: "2027",
      round: "Heat Round",
      submitted: "2027-01-10T03:00:00Z",
      candidate: "Student A",
      school: "School AA",
      contactEmail: "a@test.com",
      competitions: [
        { id: "bbb", short: "BBB", grade: "PRIMARY 1", roundType: "HEAT", fee: 500 },
        { id: "hkiso", short: "HKISO", grade: "PRIMARY 2", roundType: "HEAT", fee: 500 },
      ],
      pastPapers: [
        { id: "bbb-h-2026", title: "BBB 2026", competitionId: "bbb", competitionShort: "BBB", paperYear: 2026, paperRoundType: "HEAT", quantity: 1, unitPrice: 250, totalPrice: 250, fee: 250 },
        { id: "hkiso-h-2025", title: "HKISO 2025", competitionId: "hkiso", competitionShort: "HKISO", paperYear: 2025, paperRoundType: "HEAT", quantity: 1, unitPrice: 250, totalPrice: 250, fee: 250 },
      ],
    },
    // Applicant B: registered BBB only, bought BBB-2026 (300 - after price change!) + HKICO-2025 (250, cross-competition!), APPROVED
    {
      id: "app-b",
      status: "confirmed",
      source: "school",
      batchId: "batch-1",
      year: "2027",
      round: "Heat Round",
      submitted: "2027-01-11T03:00:00Z",
      candidate: "Student B",
      school: "School BB",
      contactEmail: "b@test.com",
      competitions: [{ id: "bbb", short: "BBB", grade: "PRIMARY 2", roundType: "HEAT", fee: 500 }],
      pastPapers: [
        { id: "bbb-h-2026", title: "BBB 2026", competitionId: "bbb", competitionShort: "BBB", paperYear: 2026, paperRoundType: "HEAT", quantity: 1, unitPrice: 300, totalPrice: 300, fee: 300 },
        { id: "hkico-h-2025", title: "HKICO 2025", competitionId: "hkico", competitionShort: "HKICO", paperYear: 2025, paperRoundType: "HEAT", quantity: 1, unitPrice: 250, totalPrice: 250, fee: 250 },
      ],
    },
    // Applicant C: PENDING, bought a DIFFERENT paper ID that happens to have the same title "BBB 2026"
    {
      id: "app-c",
      status: "pending",
      source: "self",
      year: "2027",
      round: "Heat Round",
      submitted: "2027-01-12T03:00:00Z",
      candidate: "Student C",
      school: "School CC",
      contactEmail: "c@test.com",
      competitions: [{ id: "bbb", short: "BBB", grade: "PRIMARY 3", roundType: "HEAT", fee: 500 }],
      pastPapers: [
        { id: "bbb-h-2026-v2", title: "BBB 2026", competitionId: "bbb", competitionShort: "BBB", paperYear: 2026, paperRoundType: "HEAT", quantity: 1, unitPrice: 250, totalPrice: 250, fee: 250 },
      ],
    },
    // Applicant D: REJECTED — must NEVER be counted in approved/pending/active
    {
      id: "app-d",
      status: "rejected",
      source: "self",
      year: "2027",
      round: "Heat Round",
      submitted: "2027-01-13T03:00:00Z",
      candidate: "Student D",
      school: "School DD",
      contactEmail: "d@test.com",
      competitions: [{ id: "bbb", short: "BBB", grade: "PRIMARY 1", roundType: "HEAT", fee: 500 }],
      pastPapers: [
        { id: "bbb-h-2026", title: "BBB 2026", competitionId: "bbb", competitionShort: "BBB", paperYear: 2026, paperRoundType: "HEAT", quantity: 1, unitPrice: 250, totalPrice: 250, fee: 250 },
      ],
    },
  ];

  const sellableCatalogPapers = [
    { id: "timo-h-2026", competitionId: "timo", paperRoundType: "HEAT", paperYear: 2026, title: "TIMO 2026 (0 Sales)", price: 250, active: true, archived: false },
  ];

  const allRecords = buildPastPaperPurchaseRecords(applications, COMPETITIONS);
  // 2 (A) + 2 (B) + 1 (C) = 5 records (D is rejected and excluded immediately!); A's 2 competitions do NOT multiply A's 2 papers into 4!
  assert.equal(allRecords.length, 5);

  // Default status filter = approved -> A + B = 4 sets, 2 buyers, revenue = 250 + 250 + 300 + 250 = 1050 (uses snapshot prices!)
  const approvedSummary = summarizePastPaperReport(allRecords, {
    statusFilter: "approved",
    sellableCatalogPapers,
    competitionCatalog: COMPETITIONS,
    showZeroSales: false,
  });
  assert.equal(approvedSummary.display.buyers, 2);
  assert.equal(approvedSummary.display.sets, 4);
  assert.equal(approvedSummary.display.revenue, 1050);
  // Status breakdown on same scope
  assert.equal(approvedSummary.approved.sets, 4);
  assert.equal(approvedSummary.approved.revenue, 1050);
  assert.equal(approvedSummary.pending.sets, 1);
  assert.equal(approvedSummary.pending.revenue, 250);
  assert.equal(approvedSummary.active.sets, 5);
  assert.equal(approvedSummary.active.revenue, 1300);

  // Historical price change check: BBB-2026 sold at 250 + 300 = 550, hasMultiplePrices=true, snapshot title preserved!
  const bbb2026Row = approvedSummary.byPaper.find((r) => r.paperId === "bbb-h-2026");
  assert.equal(bbb2026Row.sets, 2);
  assert.equal(bbb2026Row.total, 550);
  assert.equal(bbb2026Row.title, "BBB 2026");
  assert.equal(bbb2026Row.hasMultiplePrices, true);

  // Active status separates bbb-h-2026 and bbb-h-2026-v2 even though both have title "BBB 2026"
  const activeSummary = summarizePastPaperReport(allRecords, {
    statusFilter: "active",
    sellableCatalogPapers,
    competitionCatalog: COMPETITIONS,
    showZeroSales: true,
  });
  assert.equal(activeSummary.byPaper.filter((r) => r.title === "BBB 2026").length, 2);
  // showZeroSales includes TIMO 2026 (0 sales) AND keeps archived HKISO 2025 with 1 sale
  assert.equal(activeSummary.byPaper.find((r) => r.paperId === "timo-h-2026")?.sets, 0);
  assert.equal(activeSummary.byPaper.find((r) => r.paperId === "hkiso-h-2025")?.sets, 1);

  // Separate filter: registeredCompetition='bbb' + paperCompetition='hkico' -> returns only B's HKICO-2025!
  const crossFiltered = filterPastPaperRecords(allRecords, {
    status: "approved",
    registeredCompetition: "bbb",
    paperCompetition: "hkico",
    registrationYear: "2027",
    registrationRound: "HEAT",
    paperYear: "2025",
    paperRound: "HEAT",
  });
  assert.equal(crossFiltered.length, 1);
  assert.equal(crossFiltered[0].applicationId, "app-b");
  assert.equal(crossFiltered[0].paperId, "hkico-h-2025");

  // Export produces header row + 4 data rows, each with 18 columns
  const exportRows = buildPastPaperExportRows(approvedSummary.displayRecords);
  assert.equal(exportRows.length, 5);
  assert.equal(exportRows[0].length, 18);
  assert.deepEqual(exportRows[0], PAST_PAPER_EXPORT_HEADERS);
  assert.equal(exportRows[1][10], "BBB 2026");
});

test("Issue 3 Regression: historical report stays immutable across rename/competition/year/round/price edits, multi-snapshot Paper IDs, showZeroSales toggle, archive, and same-title distinct IDs", () => {
  const makeApp = (id, paperSnapshot) => ({
    id,
    status: "confirmed",
    source: "self",
    year: "2027",
    round: "Heat Round",
    submitted: "2027-02-01T03:00:00Z",
    candidate: `Student ${id}`,
    school: "Test School",
    contactEmail: `${id}@test.com`,
    competitions: [{ id: "bbb", short: "BBB", grade: "PRIMARY 1", roundType: "HEAT", fee: 500 }],
    pastPapers: [paperSnapshot],
  });

  // Scenario from Re-review:
  // Buyer 1 bought Paper ID 1 when it was (BBB-2025, BBB, HEAT, 2025, 250).
  // Later Paper ID 1 was edited in catalog to (TIMO-FINAL-2026, TIMO, FINAL, 2026, 350).
  const appBeforeEdit = makeApp("buyer-1", {
    id: "paper-1",
    title: "BBB-2025",
    competitionId: "bbb",
    competitionShort: "BBB",
    paperRoundType: "HEAT",
    paperYear: 2025,
    quantity: 1,
    unitPrice: 250,
    totalPrice: 250,
  });
  const sellableAfterEdit = [
    {
      id: "paper-1",
      title: "TIMO-FINAL-2026",
      competitionId: "timo",
      paperRoundType: "FINAL",
      paperYear: 2026,
      price: 350,
      active: true,
      archived: false,
    },
    {
      id: "paper-zero",
      title: "HKISO-2026 Zero Sales",
      competitionId: "hkiso",
      paperRoundType: "HEAT",
      paperYear: 2026,
      price: 250,
      active: true,
      archived: false,
    },
  ];

  const recordsSingle = buildPastPaperPurchaseRecords([appBeforeEdit], COMPETITIONS);

  // Toggling showZeroSales false vs true MUST NOT mutate BBB-2025 into TIMO-FINAL-2026!
  const offSummary = summarizePastPaperReport(recordsSingle, {
    statusFilter: "approved",
    sellableCatalogPapers: sellableAfterEdit,
    competitionCatalog: COMPETITIONS,
    showZeroSales: false,
  });
  const onSummary = summarizePastPaperReport(recordsSingle, {
    statusFilter: "approved",
    sellableCatalogPapers: sellableAfterEdit,
    competitionCatalog: COMPETITIONS,
    showZeroSales: true,
  });

  // 1-4 & 7: Snapshot title, competition, round, year, sets, total are identical whether showZeroSales is off or on
  const offRow = offSummary.byPaper.find((r) => r.paperId === "paper-1");
  const onRow = onSummary.byPaper.find((r) => r.paperId === "paper-1");
  for (const row of [offRow, onRow]) {
    assert.equal(row.title, "BBB-2025");
    assert.equal(row.competitionShort, "BBB");
    assert.equal(row.paperRound, "HEAT");
    assert.equal(row.paperYear, "2025");
    assert.equal(row.sets, 1);
    assert.equal(row.total, 250);
    // currentlyOnSale is accurate regardless of showZeroSales!
    assert.equal(row.currentlyOnSale, true);
  }
  // Competition breakdown stays BBB = 1 set / 250 (NOT mutated to TIMO!)
  assert.equal(offSummary.byCompetition.find((c) => c.exam === "BBB")?.sets, 1);
  assert.equal(onSummary.byCompetition.find((c) => c.exam === "BBB")?.sets, 1);
  assert.equal(onSummary.byCompetition.find((c) => c.exam === "TIMO"), undefined);
  // Zero-sale paper appears ONLY when showZeroSales=true
  assert.equal(offSummary.byPaper.find((r) => r.paperId === "paper-zero"), undefined);
  assert.equal(onSummary.byPaper.find((r) => r.paperId === "paper-zero")?.sets, 0);
  assert.equal(onSummary.byCompetition.find((c) => c.exam === "HKISO")?.sets, 0);

  // 5 & 6: Same Paper ID bought twice:
  //   - buyer-1 & buyer-1b: same metadata, different price (250 vs 300) -> merged into 2 sets, 550, hasMultiplePrices=true
  //   - buyer-2: same Paper ID AFTER metadata edited to (TIMO-FINAL-2026, TIMO, FINAL, 2026, 350) -> separate snapshot row with unique rowKey!
  //   - buyer-3: DIFFERENT Paper ID ("paper-2") with IDENTICAL title "BBB-2025" -> NEVER merged with paper-1!
  const appPriceChanged = makeApp("buyer-1b", {
    id: "paper-1",
    title: "BBB-2025",
    competitionId: "bbb",
    competitionShort: "BBB",
    paperRoundType: "HEAT",
    paperYear: 2025,
    quantity: 1,
    unitPrice: 300,
    totalPrice: 300,
  });
  const appAfterEdit = makeApp("buyer-2", {
    id: "paper-1",
    title: "TIMO-FINAL-2026",
    competitionId: "timo",
    competitionShort: "TIMO",
    paperRoundType: "FINAL",
    paperYear: 2026,
    quantity: 1,
    unitPrice: 350,
    totalPrice: 350,
  });
  const appSameTitleOtherId = makeApp("buyer-3", {
    id: "paper-2",
    title: "BBB-2025",
    competitionId: "bbb",
    competitionShort: "BBB",
    paperRoundType: "HEAT",
    paperYear: 2025,
    quantity: 1,
    unitPrice: 250,
    totalPrice: 250,
  });

  const multiRecords = buildPastPaperPurchaseRecords(
    [appBeforeEdit, appPriceChanged, appAfterEdit, appSameTitleOtherId],
    COMPETITIONS,
  );
  // 8: Archived paper-2 (not in sellableAfterEdit) keeps historical sales with currentlyOnSale=false
  const multiSummary = summarizePastPaperReport(multiRecords, {
    statusFilter: "approved",
    sellableCatalogPapers: sellableAfterEdit,
    competitionCatalog: COMPETITIONS,
    showZeroSales: true,
  });

  // Unique rowKeys guaranteed (no duplicate React keys!)
  const rowKeys = multiSummary.byPaper.map((r) => r.rowKey);
  assert.equal(new Set(rowKeys).size, rowKeys.length);

  const paper1Old = multiSummary.byPaper.find((r) => r.paperId === "paper-1" && r.title === "BBB-2025");
  const paper1New = multiSummary.byPaper.find((r) => r.paperId === "paper-1" && r.title === "TIMO-FINAL-2026");
  const paper2Archived = multiSummary.byPaper.find((r) => r.paperId === "paper-2");
  assert.equal(paper1Old.sets, 2);
  assert.equal(paper1Old.total, 550);
  assert.equal(paper1Old.hasMultiplePrices, true);
  assert.equal(paper1Old.currentlyOnSale, true);

  assert.equal(paper1New.sets, 1);
  assert.equal(paper1New.total, 350);
  assert.equal(paper1New.competitionShort, "TIMO");
  assert.equal(paper1New.paperRound, "FINAL");
  assert.equal(paper1New.paperYear, "2026");

  assert.equal(paper2Archived.sets, 1);
  assert.equal(paper2Archived.total, 250);
  assert.equal(paper2Archived.currentlyOnSale, false);
});
