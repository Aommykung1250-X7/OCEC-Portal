import { SlidersHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { compareCompetitionYearsDescending, formatGregorianCompetitionYear, getCompetitionDisplayMeta } from "../../competitionDisplay.js";
import { downloadWorkbook } from "../../excel.js";
import { isCivilDate, getExamRoundType } from "../../examUtils.js";
import { Button, CivilDateInput, Field, Icon, PageHeading } from "../../components/ui/index.jsx";
import { filterSelectablePastPapers, PAST_PAPER_ROUND_TYPES } from "../../../shared/pastPapers.js";
import { AdminYearSelect } from "./AdminYearSelect.jsx";
import { DeliveryHistory, DeliveryResult } from "./DeliveryHistory.jsx";
import {
  buildPastPaperExportRows,
  buildPastPaperPurchaseRecords,
  filterPastPaperRecords,
  formatBangkokDateKey,
  paperRoundLabels,
  REPORT_STATUS_LABELS,
  summarizePastPaperReport,
} from "./pastPaperReport.js";

function fmtMoney(value) {
  const num = Number(value || 0);
  return `฿${num.toLocaleString("th-TH", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function AdminMockPapersPage({
  applications = [],
  competitionCatalog = [],
  examCatalog = [],
  pastPaperCatalog = [],
  pastPaperSaleSettings = [],
  backendEnabled = false,
  getApplicationPhone,
  notify,
}) {
  const [tab, setTab] = useState("mock");
  const [search, setSearch] = useState("");
  const [examFilter, setExamFilter] = useState("all");
  const [registeredExamFilter, setRegisteredExamFilter] = useState("all");
  const [selectedYear, setSelectedYear] = useState("");
  const [roundFilter, setRoundFilter] = useState("all");
  const [paperRoundFilter, setPaperRoundFilter] = useState("all");
  const [paperYearFilter, setPaperYearFilter] = useState("all");
  const [paperIdFilter, setPaperIdFilter] = useState("all");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [showZeroSales, setShowZeroSales] = useState(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const extraFilterCount = [examFilter, paperYearFilter, paperRoundFilter, paperIdFilter, gradeFilter, sourceFilter]
    .filter((value) => value !== "all").length + Number(showZeroSales);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [mockBusy, setMockBusy] = useState(false);
  const [mockMessage, setMockMessage] = useState("");
  const [approvedOnly, setApprovedOnly] = useState(true);
  const statusFilter = approvedOnly ? "approved" : "active";
  const buyersTable = useRef(null);
  const [syncResult, setSyncResult] = useState(null);
  const [historyVersion, setHistoryVersion] = useState(0);

  const applicationYears = useMemo(
    () => applications.map((item) => item.year).filter(Boolean).sort(compareCompetitionYearsDescending),
    [applications],
  );
  const years = useMemo(
    () => [...new Set([...applicationYears, ...examCatalog.map((round) => round.year).filter(Boolean)])]
      .sort(compareCompetitionYearsDescending),
    [applicationYears, examCatalog],
  );
  const yearFilter = selectedYear || applicationYears[0] || years[0] || "all";
  const normalizedYearFilter = yearFilter === "all" ? "all" : (formatGregorianCompetitionYear(yearFilter) || yearFilter);

  const yearApplications = useMemo(
    () => applications.filter((item) => yearFilter === "all"
      || item.year === yearFilter
      || (formatGregorianCompetitionYear(item.year) || item.year) === normalizedYearFilter),
    [applications, yearFilter, normalizedYearFilter],
  );
  const schoolCount = yearApplications.filter((item) => item.source === "school").length;

  // --- Mock Tab (preserved intact) ---
  const eligibleMock = useMemo(
    () => yearApplications.filter((item) => ["confirmed", "pending"].includes(item.status)),
    [yearApplications],
  );
  const entries = useMemo(
    () => eligibleMock.flatMap((application) => (application.competitions || []).map((competition) => ({ application, competition }))),
    [eligibleMock],
  );
  const mockExams = useMemo(
    () => [...new Set(entries.map(({ competition }) => competition.short || competition.name))].filter(Boolean).sort(),
    [entries],
  );
  const selectedEntries = entries.filter(
    ({ competition }) => examFilter === "all" || (competition.short || competition.name) === examFilter,
  );
  const mockGrades = useMemo(
    () => [...new Set(selectedEntries.map(({ competition }) => competition.grade))].filter(Boolean).sort(),
    [selectedEntries],
  );
  const query = search.trim().toLowerCase();
  const matchesSearch = (...fields) => !query || fields.some((value) => value?.toLowerCase().includes(query));
  const applicantRows = useMemo(() => selectedEntries.filter(({ application, competition }) => {
    const day = startDate || endDate ? formatBangkokDateKey(application.submitted) : "";
    return matchesSearch(application.candidate, application.school)
      && (roundFilter === "all" || competition.roundType === roundFilter)
      && (gradeFilter === "all" || competition.grade === gradeFilter)
      && (!isCivilDate(startDate) || day >= startDate)
      && (!isCivilDate(endDate) || day <= endDate);
  }), [selectedEntries, search, roundFilter, gradeFilter, startDate, endDate]);

  // --- Past Papers Tab (Section 15–20 overhaul) ---
  const allPurchaseRecords = useMemo(
    () => buildPastPaperPurchaseRecords(applications, competitionCatalog),
    [applications, competitionCatalog],
  );

  // Records scoped to the selected registration year (for tab badge & dropdown options)
  const yearPurchaseRecords = useMemo(
    () => filterPastPaperRecords(allPurchaseRecords, { registrationYear: yearFilter }),
    [allPurchaseRecords, yearFilter],
  );

  // Dropdown options include all actually-purchased competitions/papers even if not open or archived!
  const paperCompetitionOptions = useMemo(() => {
    const set = new Set(yearPurchaseRecords.map((r) => r.paperCompetitionShort).filter(Boolean));
    for (const comp of competitionCatalog || []) {
      if (comp.short || comp.name) set.add(comp.short || comp.name);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "th"));
  }, [yearPurchaseRecords, competitionCatalog]);

  // Include historical registrations even when their exam has left the catalog.
  const registrationOptions = useMemo(() => {
    const exams = new Map();
    function add(short, round) {
      if (!short || !round) return;
      if (!exams.has(short)) exams.set(short, new Set());
      exams.get(short).add(round);
    }
    for (const exam of examCatalog) {
      if (normalizedYearFilter !== "all" && formatGregorianCompetitionYear(exam.year) !== normalizedYearFilter) continue;
      const competition = competitionCatalog.find((item) => item.id === exam.competitionId);
      add(getCompetitionDisplayMeta(exam, competition).short, getExamRoundType(exam));
    }
    for (const record of yearPurchaseRecords) {
      for (const short of record.registeredCompetitionShorts) add(short, record.registrationRound);
    }
    return exams;
  }, [examCatalog, competitionCatalog, normalizedYearFilter, yearPurchaseRecords]);
  const registeredCompetitionOptions = [...registrationOptions.keys()].sort((a, b) => a.localeCompare(b, "th"));
  const registeredRounds = Object.entries(paperRoundLabels).filter(([round]) =>
    registeredCompetitionOptions.some((short) =>
      (registeredExamFilter === "all" || registeredExamFilter === short) && registrationOptions.get(short).has(round)
    )
  );

  const paperYearOptions = useMemo(
    () => [...new Set(yearPurchaseRecords.map((r) => r.paperYear).filter(Boolean))].sort((a, b) => Number(b) - Number(a)),
    [yearPurchaseRecords],
  );

  const paperGradeOptions = useMemo(() => {
    const set = new Set();
    for (const r of yearPurchaseRecords) {
      for (const g of r.registeredGrades) set.add(g);
    }
    return [...set].sort();
  }, [yearPurchaseRecords]);

  const paperItemOptions = useMemo(() => {
    const map = new Map();
    for (const r of yearPurchaseRecords) {
      if (examFilter !== "all" && r.paperCompetitionShort !== examFilter) continue;
      if (paperRoundFilter !== "all" && r.paperRound !== paperRoundFilter) continue;
      if (paperYearFilter !== "all" && r.paperYear !== paperYearFilter) continue;
      if (!map.has(r.paperId)) {
        const meta = [r.paperCompetitionShort, r.paperRound, r.paperYear].filter(Boolean).join(" · ");
        map.set(r.paperId, {
          id: r.paperId,
          label: meta ? `${r.paperTitle} (${meta})` : r.paperTitle,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label, "th"));
  }, [yearPurchaseRecords, examFilter, paperRoundFilter, paperYearFilter]);

  // Scoped records EXCLUDING status filter -> ensures Approved & Pending KPI cards reflect the exact same filter scope!
  const scopedPapersExcludingStatus = useMemo(
    () => filterPastPaperRecords(allPurchaseRecords, {
      registrationYear: yearFilter,
      registrationRound: roundFilter,
      paperCompetition: examFilter,
      registeredCompetition: registeredExamFilter,
      paperRound: paperRoundFilter,
      paperYear: paperYearFilter,
      paperId: paperIdFilter,
      grade: gradeFilter,
      status: "all",
      source: sourceFilter,
      startDate: isCivilDate(startDate) ? startDate : "",
      endDate: isCivilDate(endDate) ? endDate : "",
      search,
    }),
    [
      allPurchaseRecords,
      yearFilter,
      roundFilter,
      examFilter,
      registeredExamFilter,
      paperRoundFilter,
      paperYearFilter,
      paperIdFilter,
      gradeFilter,
      sourceFilter,
      startDate,
      endDate,
      search,
    ],
  );

  // Current sellable papers in selected (year, round) for currentlyOnSale indicator & optional 0-sale rows
  const sellablePapersForScope = useMemo(() => {
    const yearsToCheck = normalizedYearFilter === "all"
      ? [...new Set((pastPaperSaleSettings || []).map((s) => s.academicYear).filter(Boolean))]
      : [normalizedYearFilter];
    const roundsToCheck = roundFilter === "all" ? ["HEAT", "FINAL", "FINAL_X"] : [roundFilter];
    const seen = new Map();
    for (const yr of yearsToCheck) {
      for (const rt of roundsToCheck) {
        const list = filterSelectablePastPapers(pastPaperCatalog, {
          saleSettings: pastPaperSaleSettings,
          year: yr,
          roundType: rt,
        });
        for (const p of list) {
          if (!seen.has(p.id)) seen.set(p.id, p);
        }
      }
    }
    return [...seen.values()].filter((p) => {
      if (paperRoundFilter !== "all" && p.paperRoundType !== paperRoundFilter) return false;
      if (paperYearFilter !== "all" && String(p.paperYear ?? "") !== paperYearFilter) return false;
      if (paperIdFilter !== "all" && p.id !== paperIdFilter) return false;
      if (examFilter !== "all") {
        const comp = (competitionCatalog || []).find((c) => c.id === p.competitionId);
        const short = comp?.short || comp?.name || String(p.competitionId || "").toUpperCase();
        if (short !== examFilter && p.competitionId !== examFilter) return false;
      }
      return true;
    });
  }, [
    normalizedYearFilter,
    roundFilter,
    pastPaperCatalog,
    pastPaperSaleSettings,
    paperRoundFilter,
    paperYearFilter,
    paperIdFilter,
    examFilter,
    competitionCatalog,
  ]);

  const paperSummary = useMemo(
    () => summarizePastPaperReport(scopedPapersExcludingStatus, {
      statusFilter,
      sellableCatalogPapers: sellablePapersForScope,
      competitionCatalog,
      showZeroSales,
    }),
    [scopedPapersExcludingStatus, statusFilter, sellablePapersForScope, competitionCatalog, showZeroSales],
  );

  const yearApprovedPaperSets = useMemo(
    () => yearPurchaseRecords.filter((r) => r.statusBucket === "approved").reduce((sum, r) => sum + r.quantity, 0),
    [yearPurchaseRecords],
  );

  function filterReset() {
    setMoreFiltersOpen(false);
    setShowZeroSales(false);
    setSearch("");
    setExamFilter("all");
    setRegisteredExamFilter("all");
    setRoundFilter("all");
    setPaperRoundFilter("all");
    setPaperYearFilter("all");
    setPaperIdFilter("all");
    setGradeFilter("all");
    setApprovedOnly(true);
    setSourceFilter("all");
    setStartDate("");
    setEndDate("");
    setMockMessage("");
    setSyncResult(null);
  }

  useLayoutEffect(() => {
    const frame = buyersTable.current;
    if (!frame) return;
    frame.scrollTop = 0;
    const table = frame.querySelector("table");
    const rows = table.tBodies[0].rows;
    if (rows.length <= 10) {
      frame.style.maxHeight = "";
      return;
    }
    // Wrapped names and paper titles can give each row a different height.
    const measure = () => {
      const height = rows[9].getBoundingClientRect().bottom - table.getBoundingClientRect().top;
      frame.style.maxHeight = Math.ceil(height + frame.offsetHeight - frame.clientHeight) + "px";
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, [tab, paperSummary.displayRecords]);

  const syncCandidates = tab === "mock"
    ? applicantRows.filter(({ application }) => !approvedOnly || application.status === "confirmed")
    : paperSummary.displayRecords;
  const syncCount = syncCandidates.length;
  const validPeriod = yearFilter !== "all" && isCivilDate(startDate) && isCivilDate(endDate) && startDate <= endDate;

  useEffect(() => {
    setSyncResult(null);
    setMockMessage("");
  }, [
    tab,
    examFilter,
    registeredExamFilter,
    roundFilter,
    paperRoundFilter,
    paperYearFilter,
    paperIdFilter,
    gradeFilter,
    statusFilter,
    sourceFilter,
    yearFilter,
    startDate,
    endDate,
    search,
    approvedOnly,
  ]);

  async function syncDelivery() {
    if (mockBusy || !validPeriod || !syncCount) return;
    setMockBusy(true);
    setSyncResult(null);
    setMockMessage("");
    try {
      const response = await fetch("/api/admin/mock-sheets/add", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          year: yearFilter,
          kind: tab,
          startDate,
          endDate,
          approvedOnly,
          competition: examFilter === "all" ? undefined : examFilter,
          registeredCompetition: tab === "papers" && registeredExamFilter !== "all" ? registeredExamFilter : undefined,
          round: roundFilter === "all" ? undefined : roundFilter,
          paperRound: tab === "papers" && paperRoundFilter !== "all" ? paperRoundFilter : undefined,
          paperYear: tab === "papers" && paperYearFilter !== "all" ? paperYearFilter : undefined,
          paperId: tab === "papers" && paperIdFilter !== "all" ? paperIdFilter : undefined,
          grade: gradeFilter === "all" ? undefined : gradeFilter,
          source: tab === "papers" && sourceFilter !== "all" ? sourceFilter : undefined,
          search: search.trim() || undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "ซิงค์ไม่สำเร็จ");
      setSyncResult(result);
      setHistoryVersion((value) => value + 1);
    } catch (error) {
      setMockMessage(error.message || "ซิงค์ไม่สำเร็จ ลองเลือกช่วงเดิมอีกครั้ง");
    } finally {
      setMockBusy(false);
    }
  }

  async function exportReport() {
    if (!backendEnabled) {
      notify("โปรดเปิดใช้งาน VITE_BACKEND_ENABLED และเชื่อมต่อฐานข้อมูลก่อนส่งออกรายงาน");
      return;
    }
    const rows = tab === "mock"
      ? [
        ["วันที่สมัคร", "ชื่อ", "อีเมล", "โทรศัพท์", "โรงเรียน", "รายการสอบ", "ระดับชั้น"],
        ...applicantRows.map(({ application, competition }) => [
          formatBangkokDateKey(application.submitted),
          application.candidate,
          application.contactEmail,
          getApplicationPhone ? getApplicationPhone(application) : (application.studentInformation?.phone || ""),
          application.school,
          competition.short || competition.name,
          competition.grade,
        ]),
      ]
      : buildPastPaperExportRows(paperSummary.displayRecords);

    const yearPart = yearFilter === "all" ? "all-years" : formatGregorianCompetitionYear(yearFilter);
    const fileName = `ocec-${tab === "mock" ? "mock" : "past-papers"}-${yearPart}.xlsx`;
    try {
      await downloadWorkbook([{ name: tab === "mock" ? "Mock" : "Past Papers", rows }], fileName);
      notify(`ส่งออกไฟล์เรียบร้อยแล้ว จำนวน ${rows.length - 1} รายการ`);
    } catch (error) {
      notify(error.message || "ไม่สามารถส่งออกรายงานได้");
    }
  }

  const mockBreakdown = useMemo(
    () => Object.entries(applicantRows.reduce((counts, { competition }) => {
      const name = competition.short || competition.name;
      counts[name] = (counts[name] || 0) + 1;
      return counts;
    }, {})),
    [applicantRows],
  );

  return (
    <div className="page-stack admin-mock-page">
      <PageHeading
        title="รายชื่อ Mock และข้อสอบเก่า"
        description="สรุปผู้สมัครตามปีการศึกษาและรายงานยอดขายข้อสอบเก่าแยกตามสถานะและรายการสินค้า"
        action={
          <AdminYearSelect
            years={years}
            value={yearFilter}
            allValue="all"
            disabled={mockBusy}
            onChange={(year) => { setSelectedYear(year); filterReset(); }}
          />
        }
      />

      {tab === "mock" ? (
        <div className="admin-mock-stat-grid">
          {[
            ["ผู้สมัครทั้งหมด", yearApplications.length, "users", "mock-icon-violet"],
            ["สมัครรายบุคคล", yearApplications.length - schoolCount, "user", "mock-icon-individual"],
            ["สมัครแบบกลุ่ม", schoolCount, "users", "mock-icon-pink"],
            ["ชุดข้อสอบเก่าที่อนุมัติแล้ว", yearApprovedPaperSets, "book", "mock-icon-accent"],
          ].map(([label, count, icon, tone]) => (
            <article key={label} className="admin-mock-stat">
              <span className={"admin-mock-stat-icon " + tone}><Icon name={icon} /></span>
              <div><small>{label}</small><strong>{count.toLocaleString("th-TH")}</strong></div>
            </article>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5" data-past-paper-kpis>
          <article className="admin-mock-stat" data-kpi="approved-buyers">
            <span className="admin-mock-stat-icon mock-icon-violet"><Icon name="users" /></span>
            <div>
              <small>ผู้ซื้อที่อนุมัติแล้ว (ใบสมัคร)</small>
              <strong>{paperSummary.approved.buyers.toLocaleString("th-TH")}</strong>
            </div>
          </article>
          <article className="admin-mock-stat" data-kpi="approved-sets">
            <span className="admin-mock-stat-icon mock-icon-individual"><Icon name="book" /></span>
            <div>
              <small>ขายแล้ว / อนุมัติแล้ว (ชุด)</small>
              <strong>{paperSummary.approved.sets.toLocaleString("th-TH")}</strong>
            </div>
          </article>
          <article className="admin-mock-stat" data-kpi="approved-revenue">
            <span className="admin-mock-stat-icon mock-icon-accent"><Icon name="check" /></span>
            <div>
              <small>ยอดขายจริง (บาท)</small>
              <strong>{fmtMoney(paperSummary.approved.revenue)}</strong>
            </div>
          </article>
          <article className="admin-mock-stat" data-kpi="pending-sets">
            <span className="admin-mock-stat-icon mock-icon-pink"><Icon name="clock" /></span>
            <div>
              <small>รอตรวจสอบ (ชุด)</small>
              <strong>{paperSummary.pending.sets.toLocaleString("th-TH")}</strong>
            </div>
          </article>
          <article className="admin-mock-stat" data-kpi="pending-revenue">
            <span className="admin-mock-stat-icon mock-icon-pink"><Icon name="wallet" /></span>
            <div>
              <small>มูลค่ารอตรวจสอบ</small>
              <strong>{fmtMoney(paperSummary.pending.revenue)}</strong>
            </div>
          </article>
        </div>
      )}

      <section className="surface admin-mock-workspace">
        <div inert={mockBusy}>
          <div className="admin-mock-tabs" role="tablist" aria-label="ประเภทข้อมูล">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "mock"}
              className={tab === "mock" ? "admin-mock-tab active" : "admin-mock-tab"}
              onClick={() => { setTab("mock"); filterReset(); }}
            >
              <Icon name="users" size={17} />รายชื่อผู้เข้าสอบ Mock <span>{entries.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "papers"}
              className={tab === "papers" ? "admin-mock-tab active" : "admin-mock-tab"}
              onClick={() => { setTab("papers"); filterReset(); }}
            >
              <Icon name="book" size={17} />รายการซื้อข้อสอบเก่า <span>{yearApprovedPaperSets}</span>
            </button>
          </div>

          <div className="admin-mock-toolbar">
            <label className="admin-mock-search">
              <Icon name="search" size={17} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                maxLength={160}
                placeholder={
                  tab === "papers"
                    ? "ค้นหาชื่อผู้สมัคร โรงเรียน เลขใบสมัคร หรือชื่อข้อสอบเก่า"
                    : "ค้นหาชื่อผู้สมัครหรือโรงเรียน"
                }
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                icon="download"
                disabled={!backendEnabled || !(tab === "mock" ? applicantRows.length : paperSummary.displayRecords.length)}
                onClick={exportReport}
              >
                ส่งออก Excel
              </Button>
            </div>
          </div>

          {tab === "mock" ? (
            <div className="admin-mock-filters mock">
              <label>
                <span>รายการสอบ</span>
                <select aria-label="รายการสอบ" value={examFilter} onChange={(e) => { setExamFilter(e.target.value); setGradeFilter("all"); }}>
                  <option value="all">ทุกรายการสอบ</option>
                  {mockExams.map((exam) => <option key={exam}>{exam}</option>)}
                </select>
              </label>
              <label>
                <span>รอบสอบ</span>
                <select aria-label="รอบสอบ" value={roundFilter} onChange={(e) => setRoundFilter(e.target.value)}>
                  <option value="all">ทุกรอบสอบ</option>
                  {Object.entries(paperRoundLabels).map(([round, label]) => <option key={round} value={round}>{label}</option>)}
                </select>
              </label>
              <label>
                <span>ระดับชั้น</span>
                <select aria-label="ระดับชั้น" value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)}>
                  <option value="all">ทุกระดับชั้น</option>
                  {mockGrades.map((grade) => <option key={grade}>{grade}</option>)}
                </select>
              </label>
              <Field label="วันที่เริ่มต้น"><CivilDateInput calendarOnly className="h-9 w-full rounded-lg border border-[#d7e0ee] bg-white px-2 text-sm" value={startDate} max={isCivilDate(endDate) ? endDate : undefined} onChange={setStartDate} /></Field>
              <Field label="วันที่สิ้นสุด"><CivilDateInput calendarOnly className="h-9 w-full rounded-lg border border-[#d7e0ee] bg-white px-2 text-sm" value={endDate} min={isCivilDate(startDate) ? startDate : undefined} onChange={setEndDate} /></Field>
              <button type="button" className="admin-mock-reset" onClick={filterReset}>ล้างตัวกรอง</button>
            </div>
          ) : (
            <div className="grid gap-3 px-4 pb-3" data-past-paper-filters>
              <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                  <span>รายการสอบที่สมัคร</span>
                  <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="รายการสอบที่สมัคร" value={registeredExamFilter} onChange={(e) => { setRegisteredExamFilter(e.target.value); setRoundFilter("all"); }}>
                    <option value="all">ทุกรายการที่สมัคร</option>
                    {registeredCompetitionOptions.map((exam) => <option key={exam} value={exam}>{exam}</option>)}
                  </select>
                </label>

                <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                  <span>รอบสอบที่สมัคร</span>
                  <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="รอบสอบที่สมัคร" value={roundFilter} onChange={(e) => setRoundFilter(e.target.value)}>
                    <option value="all">ทุกรอบที่สมัคร</option>
                    {registeredRounds.map(([round, label]) => <option key={round} value={round}>{label}</option>)}
                  </select>
                </label>

                <Field label="วันที่เริ่มต้น"><CivilDateInput calendarOnly className="h-9 w-full rounded-lg border border-[#d7e0ee] bg-white px-2 text-sm" value={startDate} max={isCivilDate(endDate) ? endDate : undefined} onChange={setStartDate} /></Field>
                <Field label="วันที่สิ้นสุด"><CivilDateInput calendarOnly className="h-9 w-full rounded-lg border border-[#d7e0ee] bg-white px-2 text-sm" value={endDate} min={isCivilDate(startDate) ? startDate : undefined} onChange={setEndDate} /></Field>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="relative grid size-9 shrink-0 place-items-center rounded-lg border border-[#d7e0ee] bg-white text-[#1d39a8] hover:bg-blue-50 aria-expanded:bg-blue-100"
                    aria-label={extraFilterCount ? `ตัวกรองเพิ่มเติม (${extraFilterCount})` : "ตัวกรองเพิ่มเติม"}
                    title="ตัวกรองเพิ่มเติม"
                    aria-expanded={moreFiltersOpen}
                    aria-controls="paper-extra-filters"
                    onClick={() => setMoreFiltersOpen((open) => !open)}
                  >
                    <SlidersHorizontal size={18} aria-hidden="true" />
                    {extraFilterCount > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-blue-700 px-1 text-xs text-white">{extraFilterCount}</span>}
                  </button>
                  <button type="button" className="admin-mock-reset" onClick={filterReset}>ล้างตัวกรอง</button>
                </div>
              </div>
              <div id="paper-extra-filters" hidden={!moreFiltersOpen}>
                <div className="grid gap-2.5 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                    <span>รายการแข่งขันของข้อสอบเก่า</span>
                    <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="รายการแข่งขันของข้อสอบเก่า" value={examFilter} onChange={(e) => { setExamFilter(e.target.value); setPaperIdFilter("all"); }}>
                      <option value="all">ทุกรายการข้อสอบ</option>
                      {paperCompetitionOptions.map((exam) => <option key={exam} value={exam}>{exam}</option>)}
                    </select>
                  </label>

                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                    <span>ปีของข้อสอบเก่า</span>
                    <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="ปีของข้อสอบเก่า" value={paperYearFilter} onChange={(e) => { setPaperYearFilter(e.target.value); setPaperIdFilter("all"); }}>
                      <option value="all">ทุกปีข้อสอบ</option>
                      {paperYearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </label>

                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                    <span>ประเภทข้อสอบเก่า</span>
                    <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="ประเภทข้อสอบเก่า" value={paperRoundFilter} onChange={(e) => { setPaperRoundFilter(e.target.value); setPaperIdFilter("all"); }}>
                      <option value="all">ทุกประเภทข้อสอบ</option>
                      {PAST_PAPER_ROUND_TYPES.map((rt) => <option key={rt} value={rt}>{rt}</option>)}
                    </select>
                  </label>

                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                    <span>ชุดข้อสอบเก่า</span>
                    <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="ชุดข้อสอบเก่า" value={paperIdFilter} onChange={(e) => setPaperIdFilter(e.target.value)}>
                      <option value="all">ทุกชุดข้อสอบ</option>
                      {paperItemOptions.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </label>

                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                    <span>ระดับชั้น</span>
                    <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="ระดับชั้น" value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)}>
                      <option value="all">ทุกระดับชั้น</option>
                      {paperGradeOptions.map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </label>
                  <label className="grid min-w-0 gap-1 text-xs font-semibold text-[#5a6782]">
                    <span>ช่องทางสมัคร</span>
                    <select className="h-9 w-full min-w-0 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" aria-label="ช่องทางสมัคร" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
                      <option value="all">ทุกช่องทาง</option>
                      <option value="individual">รายบุคคล</option>
                      <option value="school">แบบกลุ่ม</option>
                    </select>
                  </label>
                </div>
                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-[#d7e0ee] bg-[#f8fafe] px-3 text-xs text-[#334155]">
                  <input type="checkbox" className="size-4 accent-[#1d39a8]" checked={showZeroSales} onChange={(e) => setShowZeroSales(e.target.checked)} />
                  <span>แสดงข้อสอบที่เปิดขายแต่ยังไม่มีผู้ซื้อ (0 ชุด)</span>
                </label>
              </div>

            </div>
          )}
        </div>

        <div className="delivery-bar">
          <div>
            <label>
              <input type="checkbox" checked={approvedOnly} disabled={mockBusy} onChange={(e) => setApprovedOnly(e.target.checked)} />{" "}
              ซิงค์เฉพาะใบสมัครที่อนุมัติแล้ว
            </label>
            <small>
              {!validPeriod
                ? "เลือกปีการศึกษาและช่วงวันที่สมัครเพื่อซิงค์"
                : `${approvedOnly ? "" : "รวมใบสมัครรอตรวจและสลิปมีปัญหา · "}${syncCount} รายการก่อนตรวจซ้ำ · เพิ่มเฉพาะแถวใหม่`}
            </small>
          </div>
          <Button icon="sync" disabled={!backendEnabled || !validPeriod || mockBusy || !syncCount} onClick={syncDelivery}>
            {mockBusy ? "กำลังซิงค์…" : "ซิงค์เข้า Google Sheets"}
          </Button>
        </div>

        {mockMessage ? <div className="admin-mock-sheet-result" role="alert">{mockMessage}</div> : null}
        {syncResult ? <div className="admin-mock-sheet-result" role="status"><DeliveryResult result={syncResult} /></div> : null}

        {tab === "papers" ? (
          <>
            {/* Status overview strip showing Approved vs Pending vs Active Orders */}
            <div className="mx-4 my-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#dce4f5] bg-[#f7faff] px-3.5 py-2.5 text-xs text-[#334155]" data-status-overview>
              <span>
                <strong>สรุปตามตัวกรองปัจจุบัน:</strong>{" "}
                อนุมัติแล้ว <strong className="text-emerald-700">{paperSummary.approved.sets} ชุด ({fmtMoney(paperSummary.approved.revenue)})</strong>
                {" · "}
                รอตรวจสอบ <strong className="text-amber-700">{paperSummary.pending.sets} ชุด ({fmtMoney(paperSummary.pending.revenue)})</strong>
                {" · "}
                รวมคำสั่งซื้อที่มีผล <strong>{paperSummary.active.sets} ชุด ({fmtMoney(paperSummary.active.revenue)})</strong>
              </span>
              <span className="font-semibold text-[#1d39a8]">
                กำลังแสดง: {REPORT_STATUS_LABELS[statusFilter]}
              </span>
            </div>

            {/* Breakdown by Paper Competition */}
            <section className="paper-totals" aria-label="ยอดขายข้อสอบเก่าแยกตามรายการแข่งขันของข้อสอบ">
              <h2>ยอดขายแยกตามรายการแข่งขันของข้อสอบ</h2>
              <p>{REPORT_STATUS_LABELS[statusFilter]} · รวม {paperSummary.display.sets.toLocaleString("th-TH")} ชุด · {fmtMoney(paperSummary.display.revenue)}</p>
              <div className="paper-totals-grid">
                {paperSummary.byCompetition.map((group) => (
                  <article key={group.exam} data-paper-comp-summary={group.exam}>
                    <strong>{group.exam}</strong>
                    <span>{group.sets.toLocaleString("th-TH")} ชุด</span>
                    <b>{fmtMoney(group.total)}</b>
                  </article>
                ))}
                {!paperSummary.byCompetition.length ? (
                  <p className="m-0 text-xs text-[#64748b]">ยังไม่มีรายการซื้อข้อสอบเก่าในขอบเขตนี้</p>
                ) : null}
              </div>
            </section>

            {/* Breakdown by Paper ID */}
            <section className="mx-4 my-3 grid gap-2" aria-label="สรุปแยกตามข้อสอบแต่ละชุด" data-by-paper-summary>
              <h3 className="m-0 text-sm font-bold text-[#0f1b44]">สรุปแยกตามข้อสอบแต่ละชุด</h3>
              <div className="overflow-x-auto rounded-xl border border-[#e7ebf4] bg-white">
                <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="bg-[#f8f9fd] text-[11px] font-semibold text-[#5a6782]">
                      <th className="px-3 py-2">ชื่อข้อสอบ</th>
                      <th className="px-3 py-2">รายการสอบ</th>
                      <th className="px-3 py-2">รอบ</th>
                      <th className="px-3 py-2">ปีข้อสอบ</th>
                      <th className="px-3 py-2 text-right">จำนวน (ชุด)</th>
                      <th className="px-3 py-2 text-right">ยอดขาย</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef1f7]">
                    {paperSummary.byPaper.length ? paperSummary.byPaper.map((row) => (
                      <tr key={row.rowKey || row.paperId || row.title} data-by-paper-row={row.paperId}>
                        <td className="px-3 py-2 font-semibold text-[#0f1b44]">
                          {row.title}
                          {row.hasMultiplePrices ? (
                            <small className="ml-1.5 font-normal text-[#5a6782]">
                              ({fmtMoney(row.minUnitPrice)}–{fmtMoney(row.maxUnitPrice)})
                            </small>
                          ) : null}
                        </td>
                        <td className="px-3 py-2">{row.competitionShort}</td>
                        <td className="px-3 py-2">{row.paperRound || "—"}</td>
                        <td className="px-3 py-2 tabular-nums">{row.paperYear || "—"}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-[#0f1b44]">{row.sets.toLocaleString("th-TH")}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-[#1d39a8]">{fmtMoney(row.total)}</td>
                      </tr>
                    )) : (
                      <tr>
                        <td colSpan="6" className="px-3 py-5 text-center text-[#64748b]">ไม่มีรายการข้อสอบเก่าตามตัวกรอง</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : (
          mockBreakdown.length > 0 ? (
            <div className="admin-mock-breakdown">
              <span>จำนวนผู้สมัครตามรายการสอบ</span>
              <div>
                {mockBreakdown.map(([name, count]) => (
                  <span className="admin-mock-breakdown-chip" key={name}><strong>{count}</strong>{name}</span>
                ))}
              </div>
            </div>
          ) : null
        )}

        {tab === "mock" ? (
          <div className="admin-mock-table-wrap">
            <table className="admin-mock-table">
              <thead>
                <tr>
                  <th>วันที่ส่งใบสมัคร</th>
                  <th>ชื่อ</th>
                  <th>อีเมล</th>
                  <th>หมายเลขโทรศัพท์</th>
                  <th>โรงเรียน</th>
                  <th>รายการสอบ</th>
                  <th>ระดับชั้น</th>
                </tr>
              </thead>
              <tbody>
                {applicantRows.map(({ application, competition }) => (
                  <tr key={competition.applicationItemId || `${application.id}-${competition.id}`}>
                    <td>{formatBangkokDateKey(application.submitted) || "—"}</td>
                    <td><strong>{application.candidate}</strong></td>
                    <td>{application.contactEmail || "—"}</td>
                    <td>{application.studentInformation?.phone || "—"}</td>
                    <td>{application.school}</td>
                    <td>{competition.short || competition.name}{competition.roundType ? ` ${competition.roundType}` : ""}</td>
                    <td>{competition.grade || "—"}</td>
                  </tr>
                ))}
                {applicantRows.length === 0 ? (
                  <tr>
                    <td colSpan="7">
                      <div className="admin-mock-empty"><Icon name="search" /><strong>ไม่พบรายชื่อที่ตรงกับตัวกรอง</strong></div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : (
          <div ref={buyersTable} className="admin-mock-table-wrap" data-past-paper-buyers-table role="region" aria-label="รายชื่อผู้ซื้อข้อสอบเก่า" tabIndex={0}>
            <table className="admin-mock-table">
              <thead>
                <tr>
                  <th>วันที่สมัคร / ใบสมัคร</th>
                  <th>ผู้สมัคร / โรงเรียน</th>
                  <th>การสมัครสอบ</th>
                  <th>ข้อสอบเก่าที่ซื้อ</th>
                  <th>จำนวน</th>
                  <th>ราคา / ยอดรวม</th>
                  <th>สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {paperSummary.displayRecords.map((record) => (
                  <tr key={record.key}>
                    <td>
                      <strong>{record.submittedDay || "—"}</strong>
                      <small>{record.applicationId ? record.applicationId.slice(0, 8).toUpperCase() : "—"} · {record.source === "school" ? "แบบกลุ่ม" : "รายบุคคล"}</small>
                    </td>
                    <td>
                      <strong>{record.candidate}</strong>
                      <small>{record.school}{record.grade ? ` · ${record.grade}` : ""}</small>
                      <small>{record.contactEmail}</small>
                    </td>
                    <td>
                      <strong>{record.registeredCompetitionShorts.join(", ") || "—"}</strong>
                      <small>{paperRoundLabels[record.registrationRound] || record.registrationRound} · ปี {record.registrationYear}</small>
                    </td>
                    <td>
                      <strong>{record.paperTitle}</strong>
                      <small>
                        {[record.paperCompetitionShort, record.paperRound, record.paperYear ? `ปี ${record.paperYear}` : ""].filter(Boolean).join(" · ")}
                      </small>
                    </td>
                    <td><span className="admin-mock-quantity">{record.quantity} ชุด</span></td>
                    <td>
                      <strong>{fmtMoney(record.totalPrice)}</strong>
                      {record.quantity > 1 ? <small>{fmtMoney(record.unitPrice)} / ชุด</small> : null}
                    </td>
                    <td>
                      <span className={record.statusBucket === "approved" ? "schedule-open" : "closed-badge"}>
                        {record.statusLabel}
                      </span>
                    </td>
                  </tr>
                ))}
                {paperSummary.displayRecords.length === 0 ? (
                  <tr>
                    <td colSpan="7">
                      <div className="admin-mock-empty"><Icon name="book" /><strong>ไม่มีรายการข้อสอบเก่าที่ตรงกับตัวกรอง</strong></div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}

        <div className="admin-mock-footer">
          <span>
            <Icon name="info" size={15} />
            {tab === "mock"
              ? `${applicantRows.length} รายการสอบตามตัวกรอง · ใบสมัครที่ส่งแล้วและไม่ถูกปฏิเสธ`
              : `${paperSummary.display.buyers} ใบสมัครที่ซื้อ · ${paperSummary.display.sets} ชุด · ยอดรวม ${fmtMoney(paperSummary.display.revenue)} (${REPORT_STATUS_LABELS[statusFilter]})`}
          </span>
        </div>
      </section>

      {backendEnabled && yearFilter !== "all" ? (
        <DeliveryHistory
          key={tab + yearFilter}
          year={yearFilter}
          kind={tab}
          refresh={historyVersion}
          disabled={mockBusy}
          onNext={(start, end) => {
            setStartDate(start);
            setEndDate(end);
            document.querySelector(".admin-mock-filters, [data-past-paper-filters]")?.scrollIntoView({ block: "center" });
          }}
        />
      ) : null}
    </div>
  );
}
