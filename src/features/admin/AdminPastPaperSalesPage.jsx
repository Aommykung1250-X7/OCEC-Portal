import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Check, Copy, Eye, Info, Search, X } from "lucide-react";
import { useConfirm } from "../../ConfirmDialog.jsx";
import { formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { getExamRoundType } from "../../examUtils.js";
import { Button, PageHeading } from "../../components/ui/index.jsx";
import {
  compareCompetitionIds,
  comparePastPapersNewestFirst,
  getCompetitionDisplayName,
  getCompetitionLabel,
  isPastPaperCompleteForSale,
  normalizeSaleAcademicYear,
  PAST_PAPER_ROUND_TYPES,
  resolvePastPaperSaleSetting,
} from "../../../shared/pastPapers.js";

const CONTROL_CLASS =
  "min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#d7e0ee] bg-white px-2.5 text-sm text-[#0f1b44] shadow-none outline-none transition-colors placeholder:text-[#94a3b8] hover:border-[#b9c8e3] focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none sm:h-9 sm:min-h-0 sm:text-xs";

function formatBaht(amount) {
  const value = Number(amount || 0);
  return `฿${value.toLocaleString("th-TH", {
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function GroupCheckbox({ checked, indeterminate, disabled, onChange, label }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate && !checked);
  }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="size-4 shrink-0 accent-[#1d39a8]"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      aria-label={label}
    />
  );
}

export function AdminPastPaperSalesPage({
  examCatalog = [],
  competitionCatalog = [],
  pastPaperCatalog = [],
  pastPaperSaleSettings = [],
  catalogRevision = 1,
  backendEnabled = false,
  onCatalogSynced,
  onReloadCatalog,
  notify,
}) {
  const confirmAction = useConfirm();
  const currentGregorianYear = String(new Date().getFullYear());

  // Build available registration years: existing exam years + sale setting years + current & next year for advance setup
  const availableYears = useMemo(() => {
    const years = new Set([
      currentGregorianYear,
      String(Number(currentGregorianYear) + 1),
    ]);
    for (const exam of examCatalog || []) {
      const y = normalizeSaleAcademicYear(exam.year);
      if (y) years.add(y);
    }
    for (const setting of pastPaperSaleSettings || []) {
      const y = normalizeSaleAcademicYear(setting.academicYear);
      if (y) years.add(y);
    }
    return [...years].sort((a, b) => Number(b) - Number(a));
  }, [examCatalog, pastPaperSaleSettings, currentGregorianYear]);

  const [selectedYear, setSelectedYear] = useState(() => availableYears[0] || currentGregorianYear);
  const [selectedRound, setSelectedRound] = useState("HEAT"); // "HEAT" | "FINAL"

  // Filters (default paperRoundFilter matches selectedRound, switchable to "all" or cross-round)
  const [search, setSearch] = useState("");
  const [compFilter, setCompFilter] = useState("all");
  const [paperYearFilter, setPaperYearFilter] = useState("all");
  const [paperRoundFilter, setPaperRoundFilter] = useState("HEAT");
  const [selectedOnly, setSelectedOnly] = useState(false);

  // Draft selection & persistence state
  const activeCatalogPapers = useMemo(
    () => (pastPaperCatalog || []).filter((paper) => paper && paper.active !== false && !paper.archived),
    [pastPaperCatalog],
  );
  const sellablePaperIdSet = useMemo(
    () => new Set(activeCatalogPapers.filter((p) => isPastPaperCompleteForSale(p)).map((p) => p.id)),
    [activeCatalogPapers],
  );
  const needsReviewCount = useMemo(
    () => activeCatalogPapers.filter((p) => !isPastPaperCompleteForSale(p)).length,
    [activeCatalogPapers],
  );

  const savedSetting = useMemo(
    () => resolvePastPaperSaleSetting(pastPaperSaleSettings, { year: selectedYear, roundType: selectedRound }),
    [pastPaperSaleSettings, selectedYear, selectedRound],
  );
  const savedSelectedIds = useMemo(
    () => (savedSetting.paperIds || []).filter((id) => sellablePaperIdSet.has(id)),
    [savedSetting, sellablePaperIdSet],
  );

  const [draftIds, setDraftIds] = useState(() => savedSelectedIds);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveSuccess, setSaveSuccess] = useState("");

  // Copy from previous year modal
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copySourceYear, setCopySourceYear] = useState("");
  const [copyPreview, setCopyPreview] = useState(null);
  const [copyLoading, setCopyLoading] = useState(false);
  const [copyError, setCopyError] = useState("");

  // Sync draft when target scope or server saved state changes
  const savedSignature = useMemo(() => [...savedSelectedIds].sort().join("|"), [savedSelectedIds]);
  useEffect(() => {
    setDraftIds(savedSelectedIds);
    setSaveError("");
    setSaveSuccess("");
  }, [selectedYear, selectedRound, savedSignature]);

  const draftSet = useMemo(() => new Set(draftIds), [draftIds]);
  const isDirty = useMemo(() => {
    const currentSig = [...draftIds].sort().join("|");
    return currentSig !== savedSignature;
  }, [draftIds, savedSignature]);

  // Warn before browser refresh/close if unsaved changes exist
  useEffect(() => {
    if (!isDirty) return undefined;
    const handler = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  // Informational strip: open competitions for selected (year, round)
  const openCompetitionsInScope = useMemo(() => {
    const shorts = new Set();
    for (const exam of examCatalog || []) {
      const y = normalizeSaleAcademicYear(exam.year);
      if (y !== selectedYear) continue;
      const rt = getExamRoundType(exam);
      const matchesRound = selectedRound === "HEAT" ? rt === "HEAT" : (rt === "FINAL" || rt === "FINAL_X");
      if (!matchesRound) continue;
      const isOpen = exam.lifecycle ? exam.lifecycle.isOpen : Boolean(exam.isOpen);
      if (isOpen) {
        shorts.add(getCompetitionLabel(exam.competitionId, competitionCatalog));
      }
    }
    return [...shorts];
  }, [examCatalog, selectedYear, selectedRound, competitionCatalog]);

  const paperYearOptions = useMemo(() => {
    return [...new Set(activeCatalogPapers.map((p) => (p.paperYear != null ? String(p.paperYear) : "")).filter(Boolean))]
      .sort((a, b) => Number(b) - Number(a));
  }, [activeCatalogPapers]);

  const hasActiveFilters = Boolean(
    search.trim()
    || compFilter !== "all"
    || paperYearFilter !== "all"
    || paperRoundFilter !== "all"
    || selectedOnly,
  );

  const visiblePapers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeCatalogPapers
      .filter((paper) => {
        if (selectedOnly && !draftSet.has(paper.id)) return false;
        if (compFilter !== "all" && (paper.competitionId || "") !== compFilter) return false;
        if (paperYearFilter !== "all" && String(paper.paperYear ?? "") !== paperYearFilter) return false;
        if (paperRoundFilter !== "all" && (paper.paperRoundType || "") !== paperRoundFilter) return false;
        if (q) {
          const compLabel = getCompetitionLabel(paper.competitionId, competitionCatalog).toLowerCase();
          const hay = `${paper.title || ""} ${paper.detail || ""} ${compLabel} ${paper.paperYear || ""} ${paper.paperRoundType || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort(comparePastPapersNewestFirst);
  }, [activeCatalogPapers, selectedOnly, draftSet, compFilter, paperYearFilter, paperRoundFilter, search, competitionCatalog]);

  const groupedVisiblePapers = useMemo(() => {
    const groups = new Map();
    for (const paper of visiblePapers) {
      const compId = String(paper.competitionId || "other").trim().toLowerCase();
      if (!groups.has(compId)) {
        groups.set(compId, {
          id: compId,
          short: compId === "other" ? "อื่นๆ" : getCompetitionLabel(compId, competitionCatalog),
          name: compId === "other" ? "ข้อสอบเก่าอื่นๆ" : getCompetitionDisplayName(compId, competitionCatalog),
          items: [],
        });
      }
      groups.get(compId).items.push(paper);
    }
    return [...groups.values()].sort((a, b) => compareCompetitionIds(a.id, b.id, competitionCatalog));
  }, [visiblePapers, competitionCatalog]);

  const hiddenSelectedCount = useMemo(() => {
    const visibleIds = new Set(visiblePapers.map((p) => p.id));
    return draftIds.filter((id) => !visibleIds.has(id)).length;
  }, [draftIds, visiblePapers]);

  async function confirmDiscardIfDirty(actionDescription) {
    if (!isDirty) return true;
    return confirmAction({
      title: "มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก",
      message: `คุณแก้ไขรายการข้อสอบเก่าของ ${selectedYear} ${selectedRound} ไว้แต่ยังไม่ได้บันทึก ต้องการละทิ้งการเปลี่ยนแปลงและ${actionDescription}หรือไม่?`,
      confirmLabel: "ละทิ้งและดำเนินการต่อ",
      tone: "danger",
    });
  }

  async function handleYearChange(nextYear) {
    if (nextYear === selectedYear) return;
    if (!(await confirmDiscardIfDirty(`เปลี่ยนเป็นปี ${nextYear}`))) return;
    setSelectedYear(nextYear);
    setSelectedOnly(false);
  }

  async function handleRoundChange(nextRound) {
    if (nextRound === selectedRound) return;
    if (!(await confirmDiscardIfDirty(`เปลี่ยนเป็นรอบ ${nextRound}`))) return;
    setSelectedRound(nextRound);
    setPaperRoundFilter(nextRound);
    setSelectedOnly(false);
  }

  function togglePaper(paperId) {
    if (!sellablePaperIdSet.has(paperId)) return;
    setDraftIds((current) => (
      current.includes(paperId) ? current.filter((id) => id !== paperId) : [...current, paperId]
    ));
    setSaveError("");
    setSaveSuccess("");
  }

  function toggleGroup(groupItems) {
    const ids = groupItems.filter((p) => isPastPaperCompleteForSale(p)).map((p) => p.id);
    if (!ids.length) return;
    const allChecked = ids.every((id) => draftSet.has(id));
    setDraftIds((current) => {
      const next = new Set(current);
      if (allChecked) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return [...next];
    });
    setSaveError("");
    setSaveSuccess("");
  }

  function selectVisible() {
    setDraftIds((current) => {
      const next = new Set(current);
      visiblePapers.forEach((p) => {
        if (isPastPaperCompleteForSale(p)) next.add(p.id);
      });
      return [...next];
    });
    setSaveError("");
    setSaveSuccess("");
  }

  function deselectVisible() {
    const visibleIds = new Set(visiblePapers.map((p) => p.id));
    setDraftIds((current) => current.filter((id) => !visibleIds.has(id)));
    setSaveError("");
    setSaveSuccess("");
  }

  function clearAllSelections() {
    setDraftIds([]);
    setSaveError("");
    setSaveSuccess("");
  }

  function resetDraft() {
    setDraftIds(savedSelectedIds);
    setSaveError("");
    setSaveSuccess("");
  }

  async function handleSave() {
    if (saving) return;
    setSaveError("");
    setSaveSuccess("");
    setSaving(true);
    try {
      if (!backendEnabled) {
        setSaveSuccess(`บันทึกการตั้งค่าการขายข้อสอบเก่าของ ${selectedYear} ${selectedRound} แล้ว (${draftIds.length} ชุด)`);
        notify?.("บันทึกการตั้งค่าการขายข้อสอบเก่าแล้ว");
        return;
      }
      const response = await fetch("/api/admin/past-paper-sales", {
        method: "PUT",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "If-Match": `"catalog-rev-${catalogRevision}"`,
        },
        body: JSON.stringify({
          academicYear: selectedYear,
          registrationRoundType: selectedRound,
          paperIds: draftIds,
          expectedRevision: catalogRevision,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || "บันทึกการตั้งค่าการขายข้อสอบเก่าไม่สำเร็จ");
      }
      if (result.catalog) onCatalogSynced?.(result.catalog);
      setSaveSuccess(`บันทึกการตั้งค่าการขายข้อสอบเก่าของปี ${selectedYear} รอบ ${selectedRound} เรียบร้อยแล้ว (${draftIds.length} ชุด)`);
      notify?.(`บันทึกการตั้งค่าการขายข้อสอบเก่า ${selectedYear} ${selectedRound} แล้ว`);
    } catch (error) {
      setSaveError(error?.message || "บันทึกการตั้งค่าการขายข้อสอบเก่าไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  // Copy from previous year
  const copyableSourceYears = useMemo(() => {
    const candidates = availableYears.filter((y) => y !== selectedYear);
    const prevYear = String(Number(selectedYear) - 1);
    if (!candidates.includes(prevYear) && /^\d{4}$/.test(prevYear)) {
      candidates.push(prevYear);
    }
    return candidates.sort((a, b) => Number(b) - Number(a));
  }, [availableYears, selectedYear]);

  async function loadCopyPreview(sourceYear) {
    setCopySourceYear(sourceYear);
    setCopyPreview(null);
    setCopyError("");
    if (!sourceYear) return;
    if (!backendEnabled) {
      const sourceSetting = resolvePastPaperSaleSetting(pastPaperSaleSettings, { year: sourceYear, roundType: selectedRound });
      const copyablePapers = activeCatalogPapers.filter((p) => sourceSetting.paperIds.includes(p.id));
      setCopyPreview({
        sourceAcademicYear: sourceYear,
        targetAcademicYear: selectedYear,
        registrationRoundType: selectedRound,
        sourceConfigured: sourceSetting.configured,
        copyablePaperIds: copyablePapers.map((p) => p.id),
        copyablePapers,
        skippedArchivedPapers: [],
      });
      return;
    }
    setCopyLoading(true);
    try {
      const response = await fetch("/api/admin/past-paper-sales/copy-preview", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceAcademicYear: sourceYear,
          targetAcademicYear: selectedYear,
          registrationRoundType: selectedRound,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "ไม่สามารถโหลดข้อมูลจากปีต้นทางได้");
      setCopyPreview(data);
    } catch (error) {
      setCopyError(error?.message || "ไม่สามารถโหลดข้อมูลจากปีต้นทางได้");
    } finally {
      setCopyLoading(false);
    }
  }

  function openCopyModal() {
    const defaultSource = String(Number(selectedYear) - 1);
    const initialSource = copyableSourceYears.includes(defaultSource) ? defaultSource : (copyableSourceYears[0] || "");
    setCopyModalOpen(true);
    void loadCopyPreview(initialSource);
  }

  async function applyCopyPreview() {
    if (!copyPreview?.sourceConfigured) return;
    if (draftIds.length > 0) {
      const confirmed = await confirmAction({
        title: "แทนที่รายการที่เลือกไว้ปัจจุบัน?",
        message: `การคัดลอกจาก ${copyPreview.sourceAcademicYear} ${selectedRound} (${copyPreview.copyablePaperIds.length} ชุด) จะแทนที่รายการที่เลือกไว้ของ ${selectedYear} ${selectedRound} (${draftIds.length} ชุด) ในหน้านี้ — กรุณากด “บันทึกการตั้งค่า” เพื่อยืนยันลงฐานข้อมูล`,
        confirmLabel: "คัดลอกมาแทนที่",
      });
      if (!confirmed) return;
    }
    setDraftIds(copyPreview.copyablePaperIds || []);
    setCopyModalOpen(false);
    setSaveSuccess("");
    setSaveError("");
    notify?.(`คัดลอกรายการจาก ${copyPreview.sourceAcademicYear} ${selectedRound} จำนวน ${(copyPreview.copyablePaperIds || []).length} ชุดแล้ว · กด “บันทึกการตั้งค่า” เพื่อยืนยัน`);
  }

  return (
    <div className="page-stack" data-past-paper-sales-page>
      <PageHeading
        title="ตั้งค่าการขายข้อสอบเก่า"
        description="กำหนดรายการข้อสอบเก่าที่เปิดขายแยกตามปีการศึกษาที่เปิดรับสมัครและรอบสมัครสอบ (Explicit Allowlist)"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={openCopyModal} disabled={saving}>
              <Copy size={15} aria-hidden="true" />
              คัดลอกการตั้งค่าจากปีก่อน
            </Button>
          </div>
        }
      />

      {/* Top Scope Selector: Registration Year + HEAT / FINAL Tabs + Open Competitions Info */}
      <section className="surface grid min-w-0 gap-4 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-xs font-semibold text-[#334155]">
              <span>ปีการศึกษาที่เปิดรับสมัคร</span>
              <select
                className={`${CONTROL_CLASS} min-w-[140px]`}
                aria-label="ปีการศึกษาที่เปิดรับสมัคร"
                value={selectedYear}
                disabled={saving}
                onChange={(e) => void handleYearChange(e.target.value)}
              >
                {availableYears.map((year) => (
                  <option key={year} value={year}>ปี {year}</option>
                ))}
              </select>
            </label>

            <div className="inline-flex rounded-xl border border-[#d7e0ee] bg-[#f4f7fc] p-1" role="tablist" aria-label="รอบสมัครสอบ">
              {["HEAT", "FINAL"].map((round) => {
                const active = selectedRound === round;
                return (
                  <button
                    key={round}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={saving}
                    onClick={() => void handleRoundChange(round)}
                    className={`min-h-9 rounded-lg px-4 text-xs font-bold transition-colors ${
                      active
                        ? "bg-[#1d39a8] text-white shadow-sm"
                        : "text-[#485772] hover:bg-white/70"
                    }`}
                  >
                    {round}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#c9d8f5] bg-[#eef3fc] px-3 py-1.5 text-xs font-bold text-[#1d39a8]" data-selected-total-badge>
              เลือกแล้ว {draftIds.length} ชุด
            </span>
            {savedSetting.configured ? (
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                ตั้งค่าแล้ว
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                ยังไม่ตั้งค่า (ยังไม่เปิดขาย)
              </span>
            )}
          </div>
        </div>

        {/* Informational banner of currently open competitions in (selectedYear, selectedRound) */}
        <div className="flex flex-wrap items-start gap-2.5 rounded-xl border border-[#dce4f5] bg-[#f7faff] px-3.5 py-2.5 text-xs text-[#334155]">
          <Info size={16} className="mt-0.5 shrink-0 text-[#1d39a8]" aria-hidden="true" />
          <div className="grid gap-0.5">
            <strong className="font-semibold text-[#0f1b44]">
              รายการสอบที่กำลังเปิดรับสมัคร ({selectedYear} · {selectedRound}):{" "}
              <span className="text-[#1d39a8]">
                {openCompetitionsInScope.length ? openCompetitionsInScope.join(" / ") : "ยังไม่มีรายการเปิดรับสมัคร (สามารถตั้งค่าล่วงหน้าได้)"}
              </span>
            </strong>
            <span className="text-[11px] text-[#5a6782]">
              ข้อมูลประกอบเท่านั้น · ผู้สมัครสามารถซื้อข้อสอบเก่าที่เปิดขายในหน้านี้ได้ทุกรายการแม้ไม่ได้สมัครสอบรายการนั้น
              {selectedRound === "FINAL" ? " · การตั้งค่ารอบ FINAL ใช้ร่วมกับรอบ Final X ของปีเดียวกันด้วย" : ""}
            </span>
          </div>
        </div>

        {/* Tools & Filters */}
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <label className="relative flex min-w-0 items-center lg:col-span-2">
            <Search size={14} className="pointer-events-none absolute left-2.5 text-[#7a879b]" aria-hidden="true" />
            <input
              className={`${CONTROL_CLASS} pl-8`}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อข้อสอบเก่า…"
              aria-label="ค้นหาข้อสอบเก่า"
            />
          </label>
          <select className={CONTROL_CLASS} aria-label="กรองรายการสอบ" value={compFilter} onChange={(e) => setCompFilter(e.target.value)}>
            <option value="all">ทุกรายการสอบ</option>
            {competitionCatalog.map((comp) => (
              <option key={comp.id} value={comp.id}>{comp.short || comp.name}</option>
            ))}
          </select>
          <select className={CONTROL_CLASS} aria-label="กรองปีของข้อสอบเก่า" value={paperYearFilter} onChange={(e) => setPaperYearFilter(e.target.value)}>
            <option value="all">ทุกปีข้อสอบ</option>
            {paperYearOptions.map((y) => (
              <option key={y} value={y}>ปีข้อสอบ {y}</option>
            ))}
          </select>
          <select className={CONTROL_CLASS} aria-label="กรองประเภทข้อสอบ" value={paperRoundFilter} onChange={(e) => setPaperRoundFilter(e.target.value)}>
            <option value="all">ประเภทข้อสอบ: ทั้งหมด</option>
            {PAST_PAPER_ROUND_TYPES.map((rt) => (
              <option key={rt} value={rt}>ประเภทข้อสอบ: {rt}</option>
            ))}
          </select>
        </div>

        {/* Bulk & View Selected Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eef1f7] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={selectedOnly ? "primary" : "outline"}
              className="min-h-9 px-3 text-xs"
              onClick={() => setSelectedOnly((v) => !v)}
            >
              <Eye size={14} aria-hidden="true" />
              ดูเฉพาะที่เลือก ({draftIds.length})
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-9 px-3 text-xs"
              disabled={!visiblePapers.length || saving}
              onClick={selectVisible}
            >
              {hasActiveFilters ? `เลือกทั้งหมดที่กรองอยู่ (${visiblePapers.length})` : `เลือกทั้งหมดในคลัง (${visiblePapers.length})`}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-9 px-3 text-xs"
              disabled={!visiblePapers.length || saving}
              onClick={deselectVisible}
            >
              {hasActiveFilters ? "ยกเลิกเฉพาะที่กรองอยู่" : "ยกเลิกทั้งหมด"}
            </Button>
            {hasActiveFilters && draftIds.length > 0 ? (
              <Button
                type="button"
                variant="text"
                className="min-h-9 px-2.5 text-xs text-red-700"
                disabled={saving}
                onClick={clearAllSelections}
              >
                ล้างที่เลือกทั้งหมด ({draftIds.length})
              </Button>
            ) : null}
          </div>

          {needsReviewCount > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900" role="status">
              <strong>มีข้อสอบเก่า {needsReviewCount} รายการที่ข้อมูลยังไม่ครบหรือรอตรวจสอบ (needs_review)</strong> — รายการเหล่านี้จะยังไม่สามารถเลือกเปิดขายได้จนกว่าจะแก้ไขรายการสอบ รอบสอบ และปีการศึกษาให้ครบที่หน้า “ข้อมูลตัวเลือกในแบบฟอร์ม”
            </div>
          ) : null}

          {hiddenSelectedCount > 0 ? (
            <span className="text-xs font-medium text-[#1d39a8]">
              มีอีก {hiddenSelectedCount} ชุดที่เลือกไว้แต่ถูกซ่อนอยู่ตามตัวกรองปัจจุบัน
            </span>
          ) : null}
        </div>
      </section>

      {/* Grouped Past Papers Checklist */}
      {groupedVisiblePapers.length ? (
        <div className="grid gap-3">
          {groupedVisiblePapers.map((group) => {
            const eligibleInGroup = group.items.filter((p) => isPastPaperCompleteForSale(p));
            const selectedInGroup = eligibleInGroup.filter((p) => draftSet.has(p.id)).length;
            const allChecked = eligibleInGroup.length > 0 && selectedInGroup === eligibleInGroup.length;
            const indeterminate = selectedInGroup > 0 && selectedInGroup < eligibleInGroup.length;
            return (
              <section
                key={group.id}
                data-sale-group={group.id}
                className="surface min-w-0 overflow-hidden rounded-2xl border border-[#e2e8f4] bg-white"
              >
                <div className="flex items-center justify-between gap-3 border-b border-[#eef1f7] bg-[#f8fafe] px-4 py-3">
                  <label className="flex min-w-0 cursor-pointer items-center gap-2.5">
                    <GroupCheckbox
                      checked={allChecked}
                      indeterminate={indeterminate}
                      disabled={saving || eligibleInGroup.length === 0}
                      onChange={() => toggleGroup(group.items)}
                      label={`เลือกทั้งหมดในกลุ่ม ${group.name}`}
                    />
                    <strong className="truncate text-sm font-bold text-[#0f1b44]">{group.name}</strong>
                  </label>
                  <span className="shrink-0 rounded-full bg-[#eef3fc] px-2.5 py-0.5 text-xs font-bold tabular-nums text-[#1d39a8]">
                    {selectedInGroup}/{eligibleInGroup.length}
                  </span>
                </div>
                <div className="divide-y divide-[#eef1f7]">
                  {group.items.map((paper) => {
                    const eligible = isPastPaperCompleteForSale(paper);
                    const checked = eligible && draftSet.has(paper.id);
                    return (
                      <label
                        key={paper.id}
                        data-sale-paper={paper.id}
                        className={`flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2.5 transition-colors ${
                          !eligible
                            ? "cursor-not-allowed bg-[#fafbfe] opacity-70"
                            : checked
                              ? "cursor-pointer bg-[#f4f7fe]"
                              : "cursor-pointer hover:bg-[#fafbfe]"
                        }`}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-3">
                          <input
                            type="checkbox"
                            className="size-4 shrink-0 accent-[#1d39a8]"
                            checked={checked}
                            disabled={saving || !eligible}
                            onChange={() => togglePaper(paper.id)}
                          />
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <strong className="break-words text-sm font-semibold text-[#0f1b44]">{paper.title}</strong>
                            {paper.detail && <small className="basis-full text-xs text-slate-500 [overflow-wrap:anywhere]">{paper.detail}</small>}
                            {!eligible ? (
                              <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                ต้องตรวจสอบข้อมูลก่อนเปิดขาย
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-full bg-[#eef3fc] px-2 py-0.5 font-semibold text-[#1d39a8]">
                            {paper.paperRoundType || "—"}
                          </span>
                          <span className="tabular-nums text-[#5a6782]">{paper.paperYear || "—"}</span>
                          <strong className="min-w-[60px] text-right tabular-nums text-[#1d39a8]">
                            {formatBaht(paper.price)}
                          </strong>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <section className="surface grid justify-items-center gap-2 rounded-2xl border border-dashed border-[#c9d8f5] bg-white p-8 text-center">
          <BookOpen size={24} className="text-[#1d39a8]" aria-hidden="true" />
          <strong className="text-sm font-bold text-[#0f1b44]">ไม่พบข้อสอบเก่าตามตัวกรองปัจจุบัน</strong>
          <p className="m-0 max-w-md text-xs text-[#5a6782]">
            {activeCatalogPapers.length === 0
              ? "ยังไม่มีข้อสอบเก่าในคลัง · สามารถเพิ่มข้อสอบเก่าได้ที่หน้า “ข้อมูลตัวเลือกในแบบฟอร์ม”"
              : "ลองเปลี่ยนตัวกรองประเภทข้อสอบเป็น “ทั้งหมด” หรือล้างคำค้นหา"}
          </p>
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="outline"
              className="mt-1 min-h-9 text-xs"
              onClick={() => {
                setSearch("");
                setCompFilter("all");
                setPaperYearFilter("all");
                setPaperRoundFilter("all");
                setSelectedOnly(false);
              }}
            >
              แสดงข้อสอบเก่าทั้งหมดในคลัง
            </Button>
          ) : null}
        </section>
      )}

      {/* Feedback & Sticky Save Bar */}
      {saveError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800" role="alert">
          <span>{saveError}</span>
          {onReloadCatalog ? (
            <Button type="button" variant="outline" className="min-h-8 text-xs" onClick={onReloadCatalog}>โหลดข้อมูลล่าสุด</Button>
          ) : null}
        </div>
      ) : null}
      {saveSuccess ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800" role="status">
          {saveSuccess}
        </div>
      ) : null}

      <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d7e0ee] bg-white/95 px-4 py-3 shadow-lg backdrop-blur">
        <div className="grid gap-0.5 text-xs">
          <strong className="text-[#0f1b44]">
            ปี {selectedYear} · รอบ {selectedRound} · เลือกเปิดขาย {draftIds.length} ชุด
          </strong>
          <span className="text-[#5a6782]">
            {isDirty
              ? "มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก"
              : savedSetting.configured
                ? (draftIds.length === 0 ? "บันทึกแล้ว (ไม่เปิดขายข้อสอบเก่าในรอบนี้)" : "บันทึกการตั้งค่าแล้ว")
                : "ยังไม่ได้บันทึกการตั้งค่า (ผู้สมัครจะยังไม่เห็นข้อสอบเก่าจนกว่าจะบันทึก)"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={saving || !isDirty} onClick={resetDraft}>
            ยกเลิก
          </Button>
          <Button type="button" disabled={saving} onClick={handleSave}>
            <Check size={15} aria-hidden="true" />
            {saving ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}
          </Button>
        </div>
      </div>

      {/* Copy from Previous Year Modal */}
      {copyModalOpen ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="คัดลอกการตั้งค่าจากปีก่อน"
          onClick={(event) => {
            if (event.target === event.currentTarget && !copyLoading) setCopyModalOpen(false);
          }}
        >
          <div className="grid w-full max-w-lg gap-4 rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#eef1f7] pb-3">
              <div>
                <h3 className="m-0 text-base font-bold text-[#0f1b44]">คัดลอกการตั้งค่าจากปีก่อน</h3>
                <p className="m-0 mt-1 text-xs text-[#5a6782]">
                  ปลายทาง: ปี {selectedYear} · รอบ {selectedRound} (ข้อมูลปีต้นทางจะไม่ถูกแก้ไข)
                </p>
              </div>
              <button
                type="button"
                className="grid size-8 place-items-center rounded-lg text-[#5a6782] hover:bg-[#f1f5f9]"
                aria-label="ปิดหน้าต่าง"
                onClick={() => setCopyModalOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <label className="grid gap-1 text-xs font-semibold text-[#334155]">
              <span>เลือกปีต้นทาง (รอบ {selectedRound})</span>
              <select
                className={CONTROL_CLASS}
                value={copySourceYear}
                disabled={copyLoading}
                onChange={(e) => void loadCopyPreview(e.target.value)}
              >
                {copyableSourceYears.map((y) => (
                  <option key={y} value={y}>ปี {y} ({selectedRound})</option>
                ))}
              </select>
            </label>

            {copyLoading ? (
              <p className="m-0 py-4 text-center text-xs text-[#5a6782]">กำลังโหลดรายการจากปี {copySourceYear}…</p>
            ) : copyError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" role="alert">
                {copyError}
              </div>
            ) : copyPreview ? (
              copyPreview.sourceConfigured ? (
                <div className="grid gap-3">
                  <div className="rounded-xl border border-[#dce4f5] bg-[#f7faff] p-3 text-xs">
                    <strong className="block text-[#0f1b44]">
                      รายการที่พร้อมคัดลอก: {copyPreview.copyablePapers.length} ชุด
                    </strong>
                    {copyPreview.copyablePapers.length ? (
                      <ul className="m-0 mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-4 text-[#334155]">
                        {copyPreview.copyablePapers.map((p) => (
                          <li key={p.id}>
                            {p.title} ({p.paperRoundType || "—"} {p.paperYear || ""}) · {formatBaht(p.price)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="m-0 mt-1 text-[#5a6782]">ไม่มีข้อสอบที่ยังใช้งานอยู่ในการตั้งค่าปีนี้</p>
                    )}
                  </div>
                  {copyPreview.skippedArchivedPapers?.length > 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      <strong>ข้ามข้อสอบที่ถูก Archive / ปิดใช้งานแล้ว {copyPreview.skippedArchivedPapers.length} ชุด:</strong>
                      <ul className="m-0 mt-1 list-disc pl-4">
                        {copyPreview.skippedArchivedPapers.map((p) => (
                          <li key={p.id}>{p.title}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="m-0 rounded-xl border border-dashed border-[#d7e0ee] bg-[#fafbfe] p-4 text-center text-xs text-[#5a6782]">
                  ปี {copyPreview.sourceAcademicYear} รอบ {selectedRound} ยังไม่มีการตั้งค่าการขายข้อสอบเก่า
                </p>
              )
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t border-[#eef1f7] pt-3">
              <Button type="button" variant="outline" onClick={() => setCopyModalOpen(false)}>ยกเลิก</Button>
              <Button
                type="button"
                disabled={copyLoading || !copyPreview?.sourceConfigured}
                onClick={applyCopyPreview}
              >
                นำรายการมาใช้ (ก่อนบันทึก)
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
