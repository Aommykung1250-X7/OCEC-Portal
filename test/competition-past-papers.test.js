import assert from "node:assert/strict";
import test from "node:test";
import {
  filterSelectablePastPapers,
  getInitialSelectedPastPaperIds,
  getMatchingPastPapersForCompetition,
  getPastPaperCompetitionId,
  hasWholeWordToken,
  isPastPaperSelectable,
  resolveCompetitionPastPaperConfig,
} from "../shared/pastPapers.js";
import { groupPastPaperCatalog } from "../src/features/applications/formUtils.js";

test("hasWholeWordToken matches competition short names on word boundaries without false substrings", () => {
  assert.equal(hasWholeWordToken("TIMO Past Papers - 2026", "TIMO"), true);
  assert.equal(hasWholeWordToken("HKIMO Past Papers - 2026", "TIMO"), false);
  assert.equal(hasWholeWordToken("HKIMO Past Papers - 2026", "HKIMO"), true);
  assert.equal(hasWholeWordToken("ข้อสอบเก่า TIMO รอบคัดเลือก", "TIMO"), true);
});

test("getPastPaperCompetitionId prefers competitionId and falls back to whole-word short name matching", () => {
  const competitions = [
    { id: "timo", short: "TIMO", name: "TIMO" },
    { id: "hkimo", short: "HKIMO", name: "HKIMO" },
    { id: "bbb", short: "BBB", name: "Big Bay Bei (BBB)" },
  ];

  assert.equal(
    getPastPaperCompetitionId({ id: "p1", competitionId: "timo", group: "Custom", title: "Random Pack" }, competitions),
    "timo",
  );
  assert.equal(
    getPastPaperCompetitionId({ id: "p2", competitionId: null, group: "อื่นๆ", title: "TIMO Past Papers - 2026" }, competitions),
    "timo",
  );
  assert.equal(
    getPastPaperCompetitionId({ id: "p3", competitionId: null, group: "HKIMO Past Papers", title: "Qualifier 2026" }, competitions),
    "hkimo",
  );
  assert.equal(
    getPastPaperCompetitionId({ id: "p4", competitionId: "bbb", group: "Big Bay Bei Past Papers", title: "TIMO Past Papers - 2026" }, competitions),
    "timo",
  );
  assert.equal(
    getPastPaperCompetitionId({ id: "p5", competitionId: null, group: "Other Papers", title: "TIMOTHY Special Pack" }, competitions),
    null,
  );
});

test("first setup checks all matching past papers; after save it remembers checked, unchecked, and surfaces newly added items", () => {
  const competitions = [{ id: "timo", short: "TIMO", name: "TIMO" }];
  const catalog = [
    { id: "timo-2025", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2025", price: 250, active: true },
    { id: "timo-2026", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2026", price: 300, active: true },
    { id: "bbb-2026", competitionId: "bbb", group: "Big Bay Bei Past Papers", title: "Qualifier Round 2026", price: 250, active: true },
  ];

  const timoOnly = getMatchingPastPapersForCompetition(catalog, "timo", competitions);
  assert.deepEqual(timoOnly.map((p) => p.id), ["timo-2025", "timo-2026"]);

  // First setup: unconfigured -> all matching selected
  const initialConfig = resolveCompetitionPastPaperConfig("timo", { examCatalog: [], competitionCatalog: competitions });
  assert.deepEqual(getInitialSelectedPastPaperIds(timoOnly, initialConfig), ["timo-2025", "timo-2026"]);

  // After admin unchecks timo-2025 and saves, then adds timo-2027 to Form Options
  const updatedCompetitions = [
    {
      id: "timo",
      short: "TIMO",
      name: "TIMO",
      pastPapersConfigured: true,
      selectedPastPaperIds: ["timo-2026"],
      excludedPastPaperIds: ["timo-2025"],
    },
  ];
  const updatedCatalog = [
    ...catalog,
    { id: "timo-2027", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2027", price: 350, active: true },
  ];
  const timoWithNew = getMatchingPastPapersForCompetition(updatedCatalog, "timo", updatedCompetitions);
  const savedConfig = resolveCompetitionPastPaperConfig("timo", { examCatalog: [], competitionCatalog: updatedCompetitions });

  assert.deepEqual(timoWithNew.map((p) => p.id), ["timo-2025", "timo-2026", "timo-2027"]);
  assert.deepEqual(getInitialSelectedPastPaperIds(timoWithNew, savedConfig), ["timo-2026"]);
});

test("filterSelectablePastPapers and groupPastPaperCatalog show only saved selected papers for configured competitions", () => {
  const competitionCatalog = [
    {
      id: "timo",
      short: "TIMO",
      name: "TIMO",
      pastPapersConfigured: true,
      selectedPastPaperIds: ["timo-2026"],
      excludedPastPaperIds: ["timo-2025"],
    },
  ];
  const examCatalog = [
    { id: "timo-heat-2026", competitionId: "timo", year: "2026", pastPapersConfigured: true, selectedPastPaperIds: ["timo-2026"], excludedPastPaperIds: ["timo-2025"] },
    { id: "bbb-heat-2569", competitionId: "bbb", year: "2569", pastPapersConfigured: false },
  ];
  const pastPapers = [
    { id: "timo-2025", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2025", price: 250, active: true },
    { id: "timo-2026", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2026", price: 300, active: true },
    { id: "timo-2027", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2027", price: 350, active: true },
    { id: "bbb-2026", competitionId: "bbb", group: "Big Bay Bei Past Papers", title: "Qualifier Round 2026", price: 250, active: true },
  ];

  assert.equal(isPastPaperSelectable(pastPapers[0], { examCatalog, competitionCatalog, year: "2026" }), false);
  assert.equal(isPastPaperSelectable(pastPapers[1], { examCatalog, competitionCatalog, year: "2026" }), true);
  assert.equal(isPastPaperSelectable(pastPapers[2], { examCatalog, competitionCatalog, year: "2026" }), false);
  assert.equal(isPastPaperSelectable(pastPapers[3], { examCatalog, competitionCatalog, year: "2026" }), true);

  const filtered = filterSelectablePastPapers(pastPapers, { examCatalog, competitionCatalog, year: "2026" });
  assert.deepEqual(filtered.map((p) => p.id), ["timo-2026", "bbb-2026"]);

  const grouped = groupPastPaperCatalog(pastPapers, { examCatalog, competitionCatalog, year: "2026" });
  assert.deepEqual(grouped.flatMap((g) => g.items.map((i) => i.id)), ["timo-2026", "bbb-2026"]);
});

test("HEAT and FINAL rounds of the same competition and year maintain independent past paper selections", () => {
  const competitionCatalog = [{ id: "timo", short: "TIMO", name: "TIMO" }];
  const examCatalog = [
    {
      id: "timo-heat-2026",
      competitionId: "timo",
      year: "2026",
      roundType: "HEAT",
      pastPapersConfigured: true,
      selectedPastPaperIds: ["timo-2026"],
      excludedPastPaperIds: ["timo-2025"],
    },
    {
      id: "timo-final-2026",
      competitionId: "timo",
      year: "2026",
      roundType: "FINAL",
      pastPapersConfigured: true,
      selectedPastPaperIds: ["timo-2025"],
      excludedPastPaperIds: ["timo-2026"],
    },
  ];
  const pastPapers = [
    { id: "timo-2025", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2025", price: 250, active: true },
    { id: "timo-2026", competitionId: "timo", group: "TIMO Past Papers", title: "TIMO Past Papers - 2026", price: 300, active: true },
  ];

  const heatConfig = resolveCompetitionPastPaperConfig("timo", { examCatalog, competitionCatalog, year: "2026", roundType: "HEAT" });
  const finalConfig = resolveCompetitionPastPaperConfig("timo", { examCatalog, competitionCatalog, year: "2026", roundType: "FINAL" });
  assert.deepEqual(heatConfig.selectedPastPaperIds, ["timo-2026"]);
  assert.deepEqual(finalConfig.selectedPastPaperIds, ["timo-2025"]);

  const heatSelectable = filterSelectablePastPapers(pastPapers, { examCatalog, competitionCatalog, year: "2026", roundType: "HEAT" });
  const finalSelectable = filterSelectablePastPapers(pastPapers, { examCatalog, competitionCatalog, year: "2026", roundType: "FINAL" });
  assert.deepEqual(heatSelectable.map((p) => p.id), ["timo-2026"]);
  assert.deepEqual(finalSelectable.map((p) => p.id), ["timo-2025"]);
});
