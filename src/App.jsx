import { RegistrationReceiptPage } from './features/applications/RegistrationReceiptPage.jsx';
import { compareCompetitionYearsDescending, formatGregorianCompetitionYear } from "./competitionDisplay.js";
import { FinalPackageFields } from './features/applications/FinalPackageFields.jsx';
import { FINAL_ONSITE_CENTER,getFinalPackageOptions,resolveFinalPackageSelection } from '../shared/finalPackages.js';
import { nextExamRoundType } from '../shared/examProgression.js';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_CENTER_CATALOG, ONLINE_CENTER_CODE, getCommonCenters, isOnlineCenter } from "./centers.js";
import { downloadWorkbook, readWorkbook, worksheetRows } from "./excel.js";
import { getApplicationHeatResultState } from "./application-results.js";
import { getApplicationExamRound, getFormCompetitions } from "./applicationCatalog.js";
import { forgetRegistrationUploads, postQueuedRegistration, prepareFileSubmission } from "./stagedFileSubmission.js";
import { useConfirm } from "./ConfirmDialog.jsx";
import { NotFoundPage } from "./SystemPages.jsx";
import { ADMIN_PORTAL_PATH, isAdminPortalPath, pageLabels, routeFromLocation, routeUrlFor } from "./routes.js";
import { BrandMark, Button, CivilDateInput, Field, Icon, PageHeading, StatusBadge } from "./components/ui/index.jsx";
import { getExamRoundType, isCivilDate } from "./examUtils.js";
import { PublicPortalLayout, SIGNED_OUT_NOTICE } from "./components/public/PublicPortalLayout.jsx";
import { LandingPage } from "./features/home/LandingPage.jsx";
import { createHomeDemoApplications, createDemoResultWorkflows } from "./features/home/homeDesignFixtures.js";
import { ApplicationDetailPage, ApplicationsPage, EditApplicationPage, SchoolApplicationGroupPage } from "./features/applications/ApplicationPages.jsx";
import { AdminLoginPage, AdminShell, HomePage } from "./features/admin/AdminShell.jsx";
import { AdminHomePage } from "./features/admin/AdminHomePage.jsx";
import { AdminReviewPage } from "./features/admin/AdminReviewPage.jsx";
import { AdminRoundPage } from "./features/admin/AdminRoundPage.jsx";
import { DEFAULT_COMPETITION_CATALOG } from "./features/admin/adminCatalogDefaults.js";
import { getApplicationsForResultTarget } from "./features/admin/adminUtils.js";
import { ApplicationFormPage } from "./features/applications/ApplicationFormPage.jsx";
import { ApplicantProfileFields } from "./features/applications/FormFields.jsx";
import { CompetitionFormatPicker, PaymentAccountCards } from "./features/applications/FormOptions.jsx";
import { DEMO_PAST_PAPERS, DEFAULT_GRADE_CATALOG, FORM_COMPETITIONS } from "./features/applications/formCatalog.js";
import { getCompetitionExamEmailValue, getCompetitionExamPrice, getSlipMimeType, readFileAsDataUrl } from "./features/applications/formUtils.js";
import { EditMethodPage, EditVerifyPage, StatusLookupPage } from "./features/applications/StatusPages.jsx";
import { PublicResultsPage } from "./features/results/ResultsPages.jsx";
import {
  EXAM_ROUND_LABELS,
  getActiveExamYear,
  getApplicationCenterSummary,
  getApplicationCompetitionCenter,
  getApplicationCompetitionExamEmail,
  getApplicationCompetitionFormat,
  getApplicationEditDeadline,
  getApplicationFormatSummary,
  getApplicationPhone,
  getApplicantEditValues,
  getBangkokTodayISO,
  getEligibleFinalRounds,
  getApplicationRoundType,
  resultTargetLabel,
  isApplicationEditable,
  isFinalConfirmationWindowOpen,
  isFinalEligibleAward,
  isWithinRegistrationWindow,
  normalizeExamFormat,
  normalizeAwardLabel,
} from "./features/applications/applicationUtils.js";

const BACKEND_ENABLED = import.meta.env.VITE_BACKEND_ENABLED === "true";

const DEFAULT_PAYMENT_ACCOUNTS = [
  { id: "ocec-main-account", bankName: "Kasikorn Bank", accountName: "บจก. โอซีอีซี (ไทยแลนด์)", accountNumber: "219-3-78805-2", category: "president", showInForm: true, showInHeatForm: true, showInFinalForm: true, active: true },
];


const RESULT_AWARDS = ["GOLD AWARD", "SILVER AWARD", "BRONZE AWARD", "MERIT AWARD", "PARTICIPATION"];
const DEMO_COMPETITION_ROUNDS = [
  { competitionId: "bbb", title: "Big Bay Bei (BBB)", roundType: "HEAT", accent: "coral", examStartTime: "11:15", examEndTime: "12:30" },
  { competitionId: "hkiso", title: "HKISO", roundType: "HEAT", accent: "violet", examStartTime: "09:45", examEndTime: "10:45" },
  { competitionId: "hkico", title: "HKICO", roundType: "HEAT", accent: "pink", examStartTime: "08:30", examEndTime: "09:30" },
  { competitionId: "timo", title: "TIMO", roundType: "HEAT", isOpen: false },
  { competitionId: "hkimo", title: "HKIMO", roundType: "FINAL", isOpen: false },
];
const ROUND_SCHEDULES = {
  HEAT: { openDate: "2026-10-01", closeDate: "2026-11-30", examDate: "2026-12-13", editCloseDate: "2026-11-30" },
};
const demoExamCatalog = DEMO_COMPETITION_ROUNDS.map(({ isOpen = true, ...competition }) => ({
  id: `${competition.competitionId}-${competition.roundType.toLowerCase().replaceAll("_", "-")}-2569`,
  competitionId: competition.competitionId,
  title: competition.title,
  year: "2569",
  roundType: competition.roundType,
  round: EXAM_ROUND_LABELS[competition.roundType],
  ...(isOpen ? ROUND_SCHEDULES[competition.roundType] : {}),
  examStartTime: competition.examStartTime,
  examEndTime: competition.examEndTime,
  isOpen,
  accent: competition.accent,
  ...(isOpen ? { prices: { paperBased: 755, onlineExam: 655 } } : {}),
  description: `${competition.title} · ${EXAM_ROUND_LABELS[competition.roundType]} · ปีการศึกษา 2026`,
}));

function millisecondsUntilBangkokMidnight() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const nextMidnightUtc = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 1) - 7 * 60 * 60 * 1000;
  return Math.max(1000, nextMidnightUtc - Date.now() + 100);
}



async function parseAdminWorkbook(file, includeAward = false) {
  const workbook = await readWorkbook(file);
  const sheet = worksheetRows(workbook, workbook.SheetNames[0]);
  const normalizeHeader = (value) => String(value || "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9\u0E00-\u0E7F]+/gu, "");
  const aliases = {
    candidateNo: ["candidateno", "candidatenumber", "examnumber", "examno", "เลขประจำตัว", "เลขสอบ"],
    grade: ["grade", "ระดับชั้น", "ชั้น"],
    schoolName: ["schoolname", "school", "โรงเรียน"],
    candidateName: ["candidatename", "name", "studentname", "ชื่อผู้สมัคร", "ชื่อ"],
    award: ["award", "รางวัล"],
  };
  const required = includeAward ? ["candidateNo", "grade", "schoolName", "candidateName", "award"] : ["candidateNo", "schoolName", "candidateName"];
  const fields = includeAward || aliases.grade.some((alias) => sheet.slice(0, 30).some((row) => row.map(normalizeHeader).includes(normalizeHeader(alias)))) ? [...required, ...(required.includes("grade") ? [] : ["grade"])] : required;
  const headerIndex = sheet.slice(0, 30).findIndex((row) => {
    const values = row.map(normalizeHeader);
    return required.filter((key) => aliases[key].some((alias) => values.includes(normalizeHeader(alias)))).length === required.length;
  });
  if (headerIndex < 0) throw new Error(`ไม่พบหัวคอลัมน์ ${includeAward ? "CANDIDATE NO, GRADE, SCHOOL NAME, CANDIDATE NAME และ AWARD" : "CANDIDATE NO, GRADE, SCHOOL NAME และ CANDIDATE NAME"}`);
  const headers = sheet[headerIndex].map(normalizeHeader);
  const indexes = Object.fromEntries(fields.map((key) => [key, headers.findIndex((header) => aliases[key].some((alias) => header === normalizeHeader(alias)))]));
  const rows = sheet.slice(headerIndex + 1).map((row) => Object.fromEntries(fields.map((key) => [key, String(row[indexes[key]] ?? "").trim()]))).filter((row) => Object.values(row).some(Boolean));
  if (!rows.length) throw new Error("ไฟล์ไม่มีแถวข้อมูลผู้สมัคร");
  return rows;
}

function getFinalRegistrationCatalog(examCatalog, applications, publishedHeatResults, today = getBangkokTodayISO()) {
  const eligibleFinalIds = new Set();
  const qualifiedFinalIds = new Set();
  const finalsByCompetitionYear = new Map();
  (examCatalog || []).filter((exam) => ["FINAL", "FINAL_X"].includes(getExamRoundType(exam))).forEach((exam) => {
    const key = `${exam.competitionId}::${exam.year}::${getExamRoundType(exam)}`;
    finalsByCompetitionYear.set(key, [...(finalsByCompetitionYear.get(key) || []), exam]);
  });
  const applicationsById = new Map((applications || []).map((application) => [application.id, application]));
  const heatResultKeys = new Set();
  (publishedHeatResults || []).forEach((result) => {
    const key = `${result.competitionId}::${result.year}::${nextExamRoundType(result.competitionId, result.roundType || "HEAT")}`;
    heatResultKeys.add(key);
    if (!isFinalEligibleAward(result.award, result.competitionId, result.roundType || "HEAT")) return;
    const application = applicationsById.get(result.applicationId);
    if (!application || getApplicationRoundType(application) !== (result.roundType || "HEAT") || String(application?.year) !== String(result.year)
      || !(application.competitions || []).some((competition) => competition.id === result.competitionId)) return;
    (finalsByCompetitionYear.get(key) || []).forEach((exam) => {
      qualifiedFinalIds.add(exam.id);
      if (!exam.finalManuallyClosed && isWithinRegistrationWindow(exam, today)) eligibleFinalIds.add(exam.id);
    });
  });
  return (examCatalog || []).map((exam) => {
    if (exam?.lifecycle && typeof exam.lifecycle.isOpen === "boolean") {
      return { ...exam, isOpen: exam.lifecycle.isOpen };
    }
    if (!["FINAL", "FINAL_X"].includes(getExamRoundType(exam))) return { ...exam, isOpen: !exam.finalManuallyClosed && isWithinRegistrationWindow(exam, today) };
    const hasHeatResults = heatResultKeys.has(`${exam.competitionId}::${exam.year}::${getExamRoundType(exam)}`);
    let status = "waiting-results";
    if (exam.finalManuallyClosed) status = "closed-manual";
    else if (exam.openDate && today < exam.openDate) status = "not-open-yet";
    else if (!exam.closeDate || today > exam.closeDate) status = "closed-deadline";
    else if (eligibleFinalIds.has(exam.id)) status = "open";
    else if (hasHeatResults || qualifiedFinalIds.has(exam.id)) status = "no-eligible-applicants";
    return { ...exam, isOpen: status === "open", finalRegistrationStatus: status };
  });
}

const demoGoogleProfile = {
  name: "Nicha Srisawat",
  email: "nicha.student@example.com",
  picture: "/demo-google-avatar.svg",
};

function SlipReplacementPage() {
  const tokenParams = new URLSearchParams(window.location.search);
  const token = tokenParams.get("token") || tokenParams.get("slipReplacement") || "";
  const [linkStatus, setLinkStatus] = useState("loading");
  const [details, setDetails] = useState(null);
  const slipSelection = useRef(0);
  const slipAttempt = useRef(null);
  const [slipFile, setSlipFile] = useState(null);
  const [fileError, setFileError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState(false);

  useEffect(() => {
    if (!token || !BACKEND_ENABLED) { setLinkStatus("invalid"); return; }
    let active = true;
    fetch("/api/slip-replacements/validate", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }),
    }).then(async (response) => {
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถใช้ลิงก์นี้ได้หรือหมดอายุแล้ว");
      if (active) { setDetails(result); setLinkStatus("valid"); }
    }).catch((reason) => { if (active) { setError(reason.message || "ไม่สามารถใช้ลิงก์นี้ได้หรือหมดอายุแล้ว"); setLinkStatus("invalid"); } });
    return () => { active = false; };
  }, [token]);

  async function selectSlip(file) {
    if (!file) return;
    const selection = ++slipSelection.current;
    setSlipFile(null);
    setFileError(""); setError("");
    const mimeType = getSlipMimeType(file);
    if (!mimeType) { setFileError("รองรับไฟล์ JPG, PNG หรือ PDF เท่านั้น"); return; }
    if (file.size > 10 * 1024 * 1024) { setFileError("ไฟล์มีขนาดเกิน 10 MB"); return; }
    try {
      const dataBase64 = await readFileAsDataUrl(file);
      if (selection === slipSelection.current) setSlipFile({ fileName: file.name, mimeType, dataBase64 });
    } catch (reason) {
      if (selection === slipSelection.current) setFileError(reason.message || "อ่านไฟล์หลักฐานการชำระเงินไม่สำเร็จ");
    }
  }

  async function uploadSlip() {
    if (!slipFile || !token || busy) return;
    setBusy(true); setError("");
    try {
      const attempt = await prepareFileSubmission(slipAttempt, { token }, [{ ...slipFile, kind: "slip" }], token);
      const response = await fetch("/api/slip-replacements/submit", {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": attempt.key },
        body: JSON.stringify({ token, slip: attempt.files[0] }),
      });
      const result = await response.json().catch(() => ({}));
      if (["STAGED_UPLOAD_EXPIRED", "STAGED_UPLOAD_MISSING"].includes(result.code)) slipAttempt.current = null;
      if (!response.ok) throw new Error(result.error || "อัปโหลดหลักฐานการชำระเงินไม่สำเร็จ");
      setUploaded(true);
    } catch (reason) { setError(reason.message || "อัปโหลดหลักฐานการชำระเงินไม่สำเร็จ โปรดดำเนินการอีกครั้ง"); }
    finally { setBusy(false); }
  }

  return <div className="page-stack narrow-page">
    <PageHeading eyebrow="ลิงก์ปลอดภัย" title="ส่งหลักฐานการชำระเงินฉบับใหม่" description="โปรดอัปโหลดหลักฐานฉบับใหม่เพื่อแทนที่ไฟล์เดิม ใบสมัครที่อยู่ระหว่างตรวจสอบจะกลับเข้าสู่คิวตรวจสอบ" />
    <section className="surface upload-card">
      {linkStatus === "loading" ? <div className="empty-inline"><Icon name="sync" /><span>กำลังตรวจสอบลิงก์…</span></div> : null}
      {linkStatus === "invalid" ? <div className="notice notice-amber"><Icon name="info" /><div><strong>ไม่สามารถใช้ลิงก์นี้ได้</strong><p>{error || "ลิงก์อาจหมดอายุ ถูกใช้งานแล้ว หรือระบบหลังบ้านยังไม่ได้เปิดใช้งาน"}</p></div></div> : null}
      {linkStatus === "valid" && !uploaded ? <>
        <div className="upload-token"><span className="upload-token-icon"><Icon name="upload" /></span><div><strong>{details?.schoolName ? `ชุดใบสมัครของโรงเรียน ${details.schoolName}` : "หลักฐานการชำระเงินของใบสมัคร"}</strong><small>{details?.applicationCount || 1} ใบสมัครที่อยู่ระหว่างตรวจสอบหลักฐานการชำระเงิน · ลิงก์นี้ใช้ได้ครั้งเดียว</small></div></div>
        <label className="file-drop">
          <input type="file" aria-label="เลือกไฟล์หลักฐานการชำระเงินฉบับใหม่" accept="image/jpeg,image/png,application/pdf,.pdf" disabled={busy} onChange={(event) => { selectSlip(event.target.files?.[0]); event.target.value = ""; }} />
          <span className={`file-drop-icon${slipFile ? " slip-file-ready-icon" : ""}`}><Icon name={slipFile ? "check" : "upload"} size={22} /></span>
          {slipFile ? <span role="status" className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
            <strong>แนบไฟล์แล้ว</strong>
            <small>{slipFile.fileName} · แตะเพื่อเปลี่ยนไฟล์</small>
          </span> : <><strong>เลือกไฟล์หลักฐานการชำระเงินฉบับใหม่</strong><small>รองรับ JPG, PNG หรือ PDF · ขนาดไม่เกิน 10 MB</small></>}
        </label>
        {fileError || error ? <p className="inline-error" role="alert"><Icon name="info" size={15} />{fileError || error}</p> : null}
        <div className="notice notice-blue"><Icon name="lock" /><div><strong>ลิงก์นี้ใช้สำหรับเปลี่ยนหลักฐานการชำระเงินเท่านั้น</strong><p>กรณีสมัครเป็นชุดผ่านโรงเรียน การอัปโหลดครั้งนี้จะแทนหลักฐานการชำระเงินของทั้งชุด โดยใบสมัครที่อนุมัติแล้วจะคงสถานะเดิม</p></div></div>
        <Button className="button-full" icon="upload" disabled={!slipFile || busy} onClick={uploadSlip}>{busy ? "กำลังส่งหลักฐานการชำระเงิน…" : "ส่งหลักฐานฉบับใหม่"}</Button>
      </> : null}
      {uploaded ? <div className="upload-success flex items-start gap-2" role="status"><Icon name="check" className="shrink-0 text-green-700" /><p>ระบบได้รับหลักฐานการชำระเงินฉบับใหม่แล้ว ใบสมัครที่อยู่ระหว่างตรวจสอบกลับเข้าสู่คิวตรวจสอบ และลิงก์นี้ถูกปิดใช้งานแล้ว</p></div> : null}
    </section>
    <div className="privacy-note"><Icon name="lock" size={14} />ลิงก์หมดอายุภายใน 3 วันและใช้งานได้ครั้งเดียว</div>
  </div>;
}

function AdminMockPapersPage({ applications, notify }) {
  const [tab, setTab] = useState("mock");
  const [search, setSearch] = useState("");
  const [examFilter, setExamFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [gradeFilter, setGradeFilter] = useState("all");
  const [paperFilter, setPaperFilter] = useState("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [mockBusy, setMockBusy] = useState(false);
  const [mockMessage, setMockMessage] = useState("");
  const [mockSheetUrl, setMockSheetUrl] = useState("");
  useEffect(() => { setMockMessage(""); setMockSheetUrl(""); }, [examFilter, yearFilter, gradeFilter, startDate, endDate, search]);
  const fmtMoney = (value) => `฿${Number(value || 0).toLocaleString()}`;
  const submissionDay = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return "";
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const part = (name) => parts.find((item) => item.type === name)?.value || "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  const examOptions = [...new Set(tab === "mock" ? applications.flatMap((item) => (item.competitions || []).map((competition) => competition.short || competition.name)) : applications.map((item) => item.exam))].filter(Boolean).sort();
  const years = [...new Set(applications.map((item) => item.year).filter(Boolean))].sort(compareCompetitionYearsDescending);
  const grades = [...new Set(applications.filter((item) => yearFilter === "all" || item.year === yearFilter).flatMap((item) => (item.competitions || []).filter((competition) => examFilter === "all" || (competition.short || competition.name) === examFilter).map((competition) => competition.grade)))].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const paperNames = [...new Set(applications.flatMap((item) => (item.pastPapers || []).map((paper) => paper.name)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const isMockEligible = (application) => application.status === "confirmed" || application.status === "pending";
  const applicantRows = applications.filter(isMockEligible).flatMap((application) => (application.competitions || []).map((competition) => ({ application, competition }))).filter(({ application, competition }) => {
    const query = search.trim().toLowerCase();
    const day = submissionDay(application.submitted);
    return (!query || [application.candidate, application.school].filter(Boolean).some((value) => value.toLowerCase().includes(query)))
      && (examFilter === "all" || (competition.short || competition.name) === examFilter)
      && (yearFilter === "all" || application.year === yearFilter)
      && (gradeFilter === "all" || competition.grade === gradeFilter)
      && (!isCivilDate(startDate) || day >= startDate)
      && (!isCivilDate(endDate) || day <= endDate);
  });
  const paperRows = applications.flatMap((application) => (application.pastPapers || []).map((paper) => ({ application, paper, quantity: 1 }))).filter(({ application, paper }) => {
    const query = search.trim().toLowerCase();
    return (!query || [application.candidate, application.school, application.exam, paper.name].filter(Boolean).some((value) => value.toLowerCase().includes(query)))
      && (examFilter === "all" || application.exam === examFilter)
      && (yearFilter === "all" || application.year === yearFilter)
      && (paperFilter === "all" || paper.name === paperFilter);
  });
  const totalPaperSets = paperRows.reduce((sum, row) => sum + row.quantity, 0);
  const breakdown = tab === "mock"
    ? Object.entries(applicantRows.reduce((counts, { competition }) => { const name = competition.short || competition.name; counts[name] = (counts[name] || 0) + 1; return counts; }, {}))
    : Object.entries(paperRows.reduce((counts, row) => { counts[row.paper.name] = (counts[row.paper.name] || 0) + row.quantity; return counts; }, {}));
  const paperGroupsByExamYear = Object.values(paperRows.reduce((groups, row) => {
    const key = `${row.application.exam}|${row.application.year}`;
    groups[key] ||= { exam: row.application.exam, year: row.application.year, sets: 0, total: 0 };
    groups[key].sets += row.quantity;
    groups[key].total += Number(row.paper.fee || 0);
    return groups;
  }, {}));
  const filterReset = () => { setSearch(""); setExamFilter("all"); setYearFilter("all"); setGradeFilter("all"); setPaperFilter("all"); setStartDate(""); setEndDate(""); setMockMessage(""); setMockSheetUrl(""); };
  const mockFiltersReady = examFilter !== "all" && yearFilter !== "all" && gradeFilter !== "all" && isCivilDate(startDate) && isCivilDate(endDate) && startDate <= endDate;
  async function addToMockSheet() {
    if (!mockFiltersReady) { setMockMessage("โปรดระบุรายการสอบ ปีการศึกษา ระดับชั้น และช่วงวันที่ให้ครบถ้วน ก่อนเพิ่มข้อมูลลงใน Google Sheets"); return; }
    setMockBusy(true); setMockMessage(""); setMockSheetUrl("");
    try {
      const response = await fetch("/api/admin/mock-sheets/add", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ year: yearFilter, competition: examFilter, grade: gradeFilter, startDate, endDate, ...(search.trim() ? { search: search.trim() } : {}) }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถเพิ่มรายชื่อใน Google Sheets ได้");
      setMockMessage(result.selected ? `เพิ่มข้อมูลใหม่ ${result.inserted} รายการ · ปรับปรุงข้อมูล ${result.updated} รายการในแผ่นงาน ${result.tab}` : "ไม่พบใบสมัครที่ส่งแล้วและไม่ถูกปฏิเสธตามตัวกรองที่กำหนด");
      setMockSheetUrl(result.spreadsheetUrl || "");
    } catch (error) { setMockMessage(error.message || "ไม่สามารถเพิ่มรายชื่อใน Google Sheets ได้"); }
    finally { setMockBusy(false); }
  }
  async function exportReport() {
    if (!BACKEND_ENABLED) {
      notify("โปรดเปิดใช้งาน VITE_BACKEND_ENABLED และเชื่อมต่อฐานข้อมูลก่อนส่งออกรายงาน");
      return;
    }
    const rows = tab === "mock"
      ? [["วันที่สมัคร", "ชื่อ", "อีเมล", "โทรศัพท์", "โรงเรียน", "รายการสอบ", "ระดับชั้น"],
        ...applicantRows.map(({ application, competition }) => [submissionDay(application.submitted), application.candidate,
          application.contactEmail, getApplicationPhone(application), application.school, competition.short || competition.name, competition.grade])]
      : [["APPLICATION ID", "CANDIDATE NAME", "EMAIL", "SCHOOL", "COMPETITION", "PAST PAPER", "DETAIL", "QUANTITY", "UNIT PRICE (THB)", "ACADEMIC YEAR"], ...paperRows.map(({ application, paper, quantity }) => [application.id, application.candidate, application.contactEmail, application.school, application.exam, paper.name, paper.detail || "", quantity, Number(paper.fee || 0), formatGregorianCompetitionYear(application.year)])];
    const yearPart = yearFilter === "all" ? "all-years" : formatGregorianCompetitionYear(yearFilter);
    const fileName = `ocec-${tab === "mock" ? "mock" : "past-papers"}-${yearPart}.xlsx`;
    try {
      await downloadWorkbook([{ name: tab === "mock" ? "Mock" : "Past Papers", rows }], fileName);
      notify(`ส่งออกไฟล์เรียบร้อยแล้ว จำนวน ${rows.length - 1} รายการ`);
    } catch (error) {
      notify(error.message || "ไม่สามารถส่งออกรายงานได้");
    }
  }

  return (
    <div className="page-stack admin-mock-page">
      <PageHeading title="รายชื่อ Mock และข้อสอบเก่า" description="สรุปรายชื่อผู้สมัครและรายการสั่งซื้อ" action={tab === "mock" ? <div className="flex flex-wrap gap-2"><Button variant="outline" icon="download" disabled={!BACKEND_ENABLED || !applicantRows.length} onClick={exportReport}>ส่งออก Excel</Button><Button icon="sync" disabled={!BACKEND_ENABLED || !mockFiltersReady || mockBusy || !applicantRows.length} onClick={addToMockSheet}>{mockBusy ? "กำลังเพิ่มข้อมูล…" : "เพิ่มรายชื่อใน Google Sheets"}</Button></div> : <Button icon="download" disabled={!BACKEND_ENABLED || !paperRows.length} onClick={exportReport}>ส่งออก Excel</Button>} />
      <div className="admin-mock-stat-grid">
        <article className="admin-mock-stat"><span className="admin-mock-stat-icon mock-icon-violet"><Icon name="users" /></span><div><small>ผู้สมัครทั้งหมด</small><strong>{applications.length}</strong></div></article>
        <article className="admin-mock-stat"><span className="admin-mock-stat-icon mock-icon-pink"><Icon name="building" /></span><div><small>สมัครผ่านโรงเรียน</small><strong>{applications.filter((item) => item.source === "school").length}</strong></div></article>
        <article className="admin-mock-stat"><span className="admin-mock-stat-icon mock-icon-accent"><Icon name="book" /></span><div><small>ชุดข้อสอบเก่าที่เลือก</small><strong>{applications.reduce((sum, item) => sum + (item.pastPapers || []).length, 0)}</strong></div></article>
      </div>
      <section className="surface admin-mock-workspace">
        <div className="admin-mock-tabs" role="tablist" aria-label="ประเภทข้อมูล">
          <button type="button" role="tab" aria-selected={tab === "mock"} className={tab === "mock" ? "admin-mock-tab active" : "admin-mock-tab"} onClick={() => { setTab("mock"); filterReset(); }}><Icon name="users" size={17} />รายชื่อผู้เข้าสอบ Mock <span>{applications.filter(isMockEligible).reduce((sum, item) => sum + (item.competitions || []).length, 0)}</span></button>
          <button type="button" role="tab" aria-selected={tab === "papers"} className={tab === "papers" ? "admin-mock-tab active" : "admin-mock-tab"} onClick={() => { setTab("papers"); filterReset(); }}><Icon name="book" size={17} />รายการซื้อข้อสอบเก่า <span>{applications.reduce((sum, item) => sum + (item.pastPapers || []).length, 0)}</span></button>
        </div>
        <div className="admin-mock-toolbar"><div><h2>{tab === "mock" ? `พบ ${applicantRows.length} รายการสอบ` : `พบ ${totalPaperSets} ชุด`}</h2></div><label className="admin-mock-search"><Icon name="search" size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={160} placeholder={tab === "papers" ? "ค้นหาชื่อผู้สมัคร โรงเรียน หรือรายการข้อสอบเก่า" : "ค้นหาชื่อผู้สมัครหรือโรงเรียน"} /></label></div>
        <div className="admin-mock-filters">
          <label><span>รายการสอบ</span><select value={examFilter} onChange={(event) => { setExamFilter(event.target.value); setGradeFilter("all"); }}><option value="all">ทุกรายการสอบ</option>{examOptions.map((exam) => <option key={exam}>{exam}</option>)}</select></label>
          <label><span>ปีการศึกษา</span><select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)}><option value="all">ทุกปี</option>{years.map((year) => <option key={year} value={year}>{formatGregorianCompetitionYear(year)}</option>)}</select></label>
          {tab === "mock" ? <label><span>ระดับชั้น</span><select value={gradeFilter} onChange={(event) => setGradeFilter(event.target.value)}><option value="all">ทุกระดับชั้น</option>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></label> : <label><span>ชื่อข้อสอบเก่า</span><select value={paperFilter} onChange={(event) => setPaperFilter(event.target.value)}><option value="all">ทุกรายการ</option>{paperNames.map((paper) => <option key={paper}>{paper}</option>)}</select></label>}
          {tab === "mock" ? <><Field label="วันที่เริ่มต้น"><CivilDateInput value={startDate} max={isCivilDate(endDate) ? endDate : undefined} onChange={setStartDate} /></Field><Field label="วันที่สิ้นสุด"><CivilDateInput value={endDate} min={isCivilDate(startDate) ? startDate : undefined} onChange={setEndDate} /></Field></> : null}
          <button type="button" className="admin-mock-reset" onClick={filterReset}>ล้างตัวกรอง</button>
        </div>
        {tab === "mock" && mockMessage ? <div className="admin-mock-sheet-result" role="status"><span>{mockMessage}</span>{mockSheetUrl ? <a href={mockSheetUrl} target="_blank" rel="noreferrer">เปิด Google Sheets</a> : null}</div> : null}
        {breakdown.length ? <div className="admin-mock-breakdown"><span>{tab === "mock" ? "จำนวนผู้สมัครตามรายการสอบ" : "จำนวนชุดตามชื่อข้อสอบ"}</span><div>{breakdown.map(([name, count]) => <span className="admin-mock-breakdown-chip" key={name}><strong>{count}</strong>{name}</span>)}</div></div> : null}
        {tab === "papers" ? <div className="admin-mock-breakdown admin-mock-exam-year-breakdown"><span>สรุปข้อสอบเก่าตามรายการสอบและปี</span><div>{paperGroupsByExamYear.length ? paperGroupsByExamYear.map((group) => <span className="admin-mock-breakdown-chip" key={`${group.exam}-${group.year}`}><strong>{group.sets} ชุด</strong>{group.exam} · {formatGregorianCompetitionYear(group.year)} · ฿{group.total.toLocaleString()}</span>) : <small>ไม่มีรายการซื้อข้อสอบเก่าตามตัวกรอง</small>}</div></div> : null}
        {tab === "mock" ? (
          <div className="admin-mock-table-wrap"><table className="admin-mock-table"><thead><tr><th>วันที่ส่งใบสมัคร</th><th>ชื่อ</th><th>อีเมล</th><th>หมายเลขโทรศัพท์</th><th>โรงเรียน</th><th>รายการสอบ</th><th>ระดับชั้น</th></tr></thead><tbody>{applicantRows.map(({ application, competition }) => <tr key={competition.applicationItemId || `${application.id}-${competition.id}`}><td>{submissionDay(application.submitted) || "—"}</td><td><strong>{application.candidate}</strong></td><td>{application.contactEmail || "—"}</td><td>{application.studentInformation?.phone || "—"}</td><td>{application.school}</td><td>{competition.short || competition.name}{competition.roundType ? ` ${competition.roundType}` : ""}</td><td>{competition.grade || "—"}</td></tr>)}{applicantRows.length === 0 ? <tr><td colSpan="7"><div className="admin-mock-empty"><Icon name="search" /><strong>ไม่พบรายชื่อที่ตรงกับตัวกรอง</strong></div></td></tr> : null}</tbody></table></div>
        ) : (
          <div className="admin-mock-table-wrap"><table className="admin-mock-table"><thead><tr><th>ผู้สมัคร</th><th>โรงเรียน</th><th>รายการสอบ</th><th>ข้อสอบเก่าที่เลือก</th><th>จำนวน</th><th>ราคา</th><th>ปี</th></tr></thead><tbody>{paperRows.map(({ application, paper }, index) => <tr key={`${application.id}-${paper.id}-${index}`}><td><strong>{application.candidate}</strong><small>{application.contactEmail}</small></td><td>{application.school}</td><td>{application.exam}</td><td><strong>{paper.name}</strong>{paper.detail ? <small>{paper.detail}</small> : null}</td><td><span className="admin-mock-quantity">1 ชุด</span></td><td>{fmtMoney(paper.fee)}</td><td>{formatGregorianCompetitionYear(application.year)}</td></tr>)}{paperRows.length === 0 ? <tr><td colSpan="7"><div className="admin-mock-empty"><Icon name="book" /><strong>ไม่มีรายการข้อสอบเก่าที่ตรงกับตัวกรอง</strong></div></td></tr> : null}</tbody></table></div>
        )}
        <div className="admin-mock-footer"><span><Icon name="info" size={15} />{tab === "mock" ? `${applicantRows.length} รายการสอบตามตัวกรอง · ใบสมัครที่ส่งแล้วและไม่ถูกปฏิเสธ` : `${totalPaperSets} ชุดข้อสอบเก่าตามตัวกรอง`}</span>{tab === "mock" ? <Button variant="outline" icon="sync" disabled={!BACKEND_ENABLED || !mockFiltersReady || mockBusy || !applicantRows.length} onClick={addToMockSheet}>{mockBusy ? "กำลังเพิ่มข้อมูล…" : "เพิ่มรายชื่อใน Google Sheets"}</Button> : <Button variant="outline" icon="download" disabled={!BACKEND_ENABLED || !paperRows.length} onClick={exportReport}>ส่งออก Excel</Button>}</div>
      </section>
    </div>
  );
}

function AdminApplicationEditPage({ application, onSave, navigate, competitionFees, examCatalog, competitionCatalog, centerCatalog, gradeCatalogEntries = [] }) {
  const savedCompetitions = application.competitions || [];
  const roundType = getApplicationRoundType(application);
  const catalogCompetitions = getFormCompetitions(examCatalog, competitionCatalog, roundType, { year: application.year }).filter((item) => {
    const existing = savedCompetitions.some((entry) => entry.id === item.id);
    const matchingRounds = (examCatalog || []).filter((exam) => (exam.competitionId || exam.id) === item.id
      && getExamRoundType(exam) === roundType && exam.year === application.year);
    return existing || matchingRounds.some((exam) => exam.isOpen) || (!BACKEND_ENABLED && !matchingRounds.length);
  });
  const byCatalog = new Map(catalogCompetitions.map((item) => [item.id, item]));
  const editCompetitions = [...catalogCompetitions.map((item) => {
    const saved = savedCompetitions.find((entry) => entry.id === item.id);
    const round = examCatalog.find((entry) => entry.id === saved?.roundId)
      || examCatalog.find((entry) => entry.competitionId === item.id && getExamRoundType(entry) === roundType && entry.year === application.year && entry.isOpen)
      || examCatalog.find((entry) => entry.competitionId === item.id && getExamRoundType(entry) === roundType && entry.year === application.year);
    return { ...item, roundId: saved?.roundId || round?.id || item.roundId || "", examDate: saved?.examDate || round?.examDate || "" };
  })];
  for (const saved of savedCompetitions) {
    if (!byCatalog.has(saved.id)) editCompetitions.push({ ...saved, roundId: saved.roundId, examDate: saved.examDate, grades: [...new Set([saved.grade, ...(saved.grade ? [] : DEFAULT_GRADE_CATALOG)])] });
  }
  const [profile, setProfile] = useState(() => getApplicantEditValues(application));
  const { firstName, lastName, school, email, phone } = profile;
  const updateProfileField = (key, value) => setProfile((current) => ({ ...current, [key]: value }));
  const [selectedIds, setSelectedIds] = useState(savedCompetitions.map((item) => item.id));
  const [grades, setGrades] = useState(Object.fromEntries(savedCompetitions.map((item) => [item.id, item.grade || ""])));
  const [formats, setFormats] = useState(Object.fromEntries(savedCompetitions.map((item) => [item.id, getApplicationCompetitionFormat(application, item)])));
  const [centers, setCenters] = useState(Object.fromEntries(savedCompetitions.map((item) => [item.id, item.centerId || item.centerSnapshot?.id || ""])));
  const [examEmailsByCompetition, setExamEmailsByCompetition] = useState(Object.fromEntries(savedCompetitions.filter((item) => getApplicationCompetitionFormat(application, item) === "Online").map((item) => [item.id, getApplicationCompetitionExamEmail(application, item)])));
  const [finalSelections,setFinalSelections]=useState(()=>Object.fromEntries(savedCompetitions.map(item=>[item.id,{packageCode:item.packageCode || "",shirtSize:item.shirtSize || "",guests:item.guests || []}])));
  const isFinalRound=["FINAL","FINAL_X"].includes(roundType);
  const finalValue=id=>finalSelections[id] || {packageCode:"",shirtSize:"",guests:[]};
  const [additionalSlip, setAdditionalSlip] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const today = getBangkokTodayISO();
  const competitions = editCompetitions.filter((item) => selectedIds.includes(item.id));
  const formatFor = (id) => normalizeExamFormat(formats[id], normalizeExamFormat(application.format));
  const examEmailForCompetition = (id) => getCompetitionExamEmailValue(examEmailsByCompetition, id, application.examEmail || application.studentInformation?.examEmail);
  const roundFor = (item) => examCatalog.find((round) => round.id === item.roundId)
    || examCatalog.find((round) => round.competitionId === item.id && getExamRoundType(round) === roundType && round.year === application.year);
  const examDateFor = (item) => item.examDate || roundFor(item)?.examDate || "";
  const selectionLocked = (item) => Boolean(examDateFor(item) && today >= examDateFor(item));
  const formatLocked = (item) => Boolean(examDateFor(item) && today > examDateFor(item));
  const centersFor = (id) => getCommonCenters([id], examCatalog, centerCatalog, { year: application.year, roundType });
  const packageRoundFor=competition=>{
    const round=roundFor(competition) || {};
    const previous=savedCompetitions.find(item=>item.id===competition.id);
    const same=Boolean(previous?.packageCode && previous.packageCode===finalValue(competition.id).packageCode);
    const prices={...(round.packagePrices || {})};
    if(previous?.packageCode && previous.packageFee !== undefined && previous.packageFee !== null && !Object.hasOwn(prices, previous.packageCode)){
      prices[previous.packageCode]=previous.packageFee;
    }
    return {...round,competitionId:competition.id,roundType,
      packagePrices:same && previous.packageFee !== undefined && previous.packageFee !== null ? {...prices,[previous.packageCode]:previous.packageFee} : prices,
      guestPrice:same && previous.guestUnitPrice !== undefined ? previous.guestUnitPrice : (round.guestPrice ?? null)};
  };
  const feeForCompetition = (competition) => {
    const previous = savedCompetitions.find((item) => item.id === competition.id);
    const format = formatFor(competition.id);
    if(isFinalRound && finalValue(competition.id).packageCode){const value=finalValue(competition.id);const round=packageRoundFor(competition);return Number(round.packagePrices?.[value.packageCode] || 0)+(value.packageCode==="onsite_ceremony"?Number(round.guestPrice || 0)*value.guests.length:0);}
    if (previous && getApplicationCompetitionFormat(application, previous) === format && previous.fee !== undefined) return Number(previous.fee || 0);
    return getCompetitionExamPrice(examCatalog, competition.id, roundType, format, competitionFees, application.year);
  };
  const nextRegistrationFee = competitions.reduce((sum, competition) => sum + feeForCompetition(competition), 0);
  const pastPapersTotal = Number(application.pastPapersTotal || 0);
  const nextTotal = nextRegistrationFee + pastPapersTotal;
  const paidTotal = Number(application.totalPayment || 0);
  const currentRegistrationFee = savedCompetitions.reduce((sum, competition) => sum + Number(competition.fee || 0), 0);
  const currentTotal = currentRegistrationFee + pastPapersTotal;
  const delta = nextTotal - currentTotal;
  const previousFeeForCompetition = (competition) => Number(savedCompetitions.find((item) => item.id === competition.id)?.fee || 0);
  const additionalDue = competitions.reduce((sum, competition) => sum + Math.max(0, feeForCompetition(competition) - previousFeeForCompetition(competition)), 0);
  const amountAfterEdit = paidTotal + additionalDue;
  const nonRefundableAdjustment = Math.max(0, amountAfterEdit - nextTotal);
  const changedFormats = competitions.filter((item) => {
    const previous = savedCompetitions.find((entry) => entry.id === item.id);
    return previous && getApplicationCompetitionFormat(application, previous) !== formatFor(item.id);
  });
  const hasOnsiteToOnline = changedFormats.some((item) => getApplicationCompetitionFormat(application, savedCompetitions.find((entry) => entry.id === item.id)) === "Paper-Based" && formatFor(item.id) === "Online");

  function updateAdminFinalSelection(id,value){
    setFinalSelections(current=>({...current,[id]:value}));
    const option=getFinalPackageOptions(id,roundType).find(option=>option.code===value.packageCode);
    if(!option)return;
    setFormats(current=>({...current,[id]:option.format==="online"?"Online":"Paper-Based"}));
  }
  function toggleCompetition(id) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    setError("");
  }
  function readSlip(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        if (comma < 0) return reject(new Error("อ่านไฟล์หลักฐานการชำระเงินไม่สำเร็จ"));
        const extensionType = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" }[file.name.split(".").pop()?.toLowerCase()];
        resolve({ fileName: file.name, mimeType: file.type || extensionType || "", dataBase64: result.slice(comma + 1) });
      };
      reader.onerror = () => reject(new Error("อ่านไฟล์หลักฐานการชำระเงินไม่สำเร็จ"));
      reader.readAsDataURL(file);
    });
  }
  async function submit(event) {
    event.preventDefault();
    if (!firstName.trim() || !lastName.trim()) { setError("โปรดกรอกชื่อและนามสกุลภาษาอังกฤษ"); return; }
    if (!school.trim()) { setError("โปรดกรอกชื่อโรงเรียน"); return; }
    if (!email.trim()) { setError("โปรดกรอกอีเมลติดต่อของผู้สมัคร"); return; }
    if (!phone.trim()) { setError("โปรดกรอกหมายเลขโทรศัพท์ของผู้สมัคร"); return; }
    if (!competitions.length) { setError("โปรดเลือกรายการสอบอย่างน้อย 1 รายการ"); return; }
    if (competitions.some((item) => !grades[item.id])) { setError("โปรดเลือกระดับชั้นให้ครบในทุกรายการที่สมัคร"); return; }
    if(isFinalRound){try{for(const item of competitions){if(finalValue(item.id).packageCode)resolveFinalPackageSelection(packageRoundFor(item),finalValue(item.id));else if(!savedCompetitions.some(previous=>previous.id===item.id))throw new Error("กรุณาเลือกแพ็กเกจให้ครบ");}}catch(error){setError(error.message);return;}}
    const invalidRound = competitions.find((item) => !item.roundId && !roundFor(item));
    if (invalidRound) { setError(`ไม่พบข้อมูลรอบสอบของรายการ ${invalidRound.short || invalidRound.name}`); return; }
    const missingCenter = !isFinalRound && competitions.find((item) => formatFor(item.id) === "Paper-Based"
      && !centersFor(item.id).some((option) => option.id === centers[item.id])
      && !savedCompetitions.some((previous) => previous.id === item.id && previous.centerId === centers[item.id]
        && !isOnlineCenter(previous.centerSnapshot || { id: previous.centerId, code: previous.centerCode, name: previous.center })));
    if (missingCenter) { setError(`โปรดเลือกศูนย์สอบที่เปิดให้บริการสำหรับรายการ ${missingCenter.short || missingCenter.name}`); return; }
    const invalidOnlineEmail = competitions.find((item) => formatFor(item.id) === "Online" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(examEmailForCompetition(item.id).trim()));
    if (invalidOnlineEmail) { setError(`โปรดกรอกอีเมลเข้าสอบที่ถูกต้องสำหรับรายการ ${invalidOnlineEmail.short || invalidOnlineEmail.name}`); return; }
    if (additionalDue > 0 && !additionalSlip) { setError("โปรดแนบหลักฐานการชำระเงินเพิ่มเติมเพื่อบันทึกยอดชำระส่วนที่เพิ่มขึ้น"); return; }
    const onlineCenter = centerCatalog.find((item) => item.code === ONLINE_CENTER_CODE)
      || (!BACKEND_ENABLED ? DEFAULT_CENTER_CATALOG.find((item) => item.code === ONLINE_CENTER_CODE) : null);
    const updatedCompetitions = competitions.map((item) => {
      const previous = savedCompetitions.find((entry) => entry.id === item.id);
      const format = formatFor(item.id);
      const previousFormat = previous ? getApplicationCompetitionFormat(application, previous) : "";
      const selectedCenterId = centers[item.id] || previous?.centerId || previous?.centerSnapshot?.id || "";
      const availableCenter = centersFor(item.id).find((option) => option.id === selectedCenterId);
      const catalogCenter = centerCatalog.find((option) => option.id === selectedCenterId);
      const historicalCenter = previous?.centerId === selectedCenterId || previous?.centerSnapshot?.id === selectedCenterId
        ? previous.centerSnapshot || { id: selectedCenterId, code: previous.centerCode, name: previous.center }
        : null;
      const unavailableCenter = catalogCenter || historicalCenter;
      const selectedCenter = availableCenter || (isOnlineCenter(unavailableCenter) ? null : unavailableCenter);
      const center = format === "Online"
        ? (previousFormat === "Online" ? selectedCenter || onlineCenter : onlineCenter)
        : isFinalRound ? (previous && previousFormat === "Paper-Based" ? historicalCenter : FINAL_ONSITE_CENTER) : selectedCenter;
      const round = roundFor(item);
      const gradeId = gradeCatalogEntries.find((entry) => entry.label === grades[item.id])?.id || previous?.gradeId || "";
      return { ...item, applicationItemId: previous?.applicationItemId || null, roundId: previous?.roundId || round?.id || item.roundId, gradeId,
        ...(isFinalRound && finalValue(item.id).packageCode ? finalValue(item.id) : {}),
        grade: grades[item.id], format, examEmail: format === "Online" ? examEmailForCompetition(item.id).trim() : "", fee: feeForCompetition(item),
        center: center?.name || "", centerId: center?.id || "", centerCode: center?.code || "", centerSnapshot: center ? { id: center.id, code: center.code, name: center.name } : null };
    });
    if (updatedCompetitions.some((item) => !item.gradeId)) { setError("ไม่พบข้อมูลระดับชั้นในรายการตัวเลือก"); return; }
    const missingRound = updatedCompetitions.find((item) => !item.roundId);
    if (missingRound) { setError(`ไม่พบข้อมูลรอบสอบของ ${missingRound.short || missingRound.name} โปรดโหลดหน้าเครื่องมือผู้ดูแลระบบใหม่แล้วดำเนินการอีกครั้ง`); return; }
    const missingCenterId = updatedCompetitions.find((item) => !item.centerId);
    if (missingCenterId) { setError(`ไม่พบข้อมูลศูนย์สอบของ ${missingCenterId.short || missingCenterId.name} โปรดโหลดหน้าเครื่องมือผู้ดูแลระบบใหม่แล้วดำเนินการอีกครั้ง`); return; }
    const formatSet = new Set(updatedCompetitions.map((item) => item.format));
    const legacyFormat = formatSet.size > 1 ? "Mixed" : formatSet.has("Online") ? "Online Exam" : "On-site";
    const centerNames = [...new Set(updatedCompetitions.map((item) => item.center).filter(Boolean))];
    const centerSummary = centerNames.join(" · ");
    const legacyExamEmail = updatedCompetitions.find((item) => item.format === "Online")?.examEmail || "";
    const candidate = [firstName, lastName].map((part) => part.trim()).filter(Boolean).join(" ");
    setSaving(true);
    setError("");
    try {
      const paymentSlip = additionalSlip && additionalDue > 0 ? await readSlip(additionalSlip) : null;
      await onSave(application.id, {
        candidate, nameParts: { firstName: firstName.trim(), lastName: lastName.trim() }, school: school.trim(), contactEmail: email.trim(), phone: phone.trim(),
        studentInformation: { ...application.studentInformation, ...profile, firstName: firstName.trim(), lastName: lastName.trim(), school: school.trim(), email: email.trim(), phone: phone.trim(), format: legacyFormat, center: centerSummary, examEmail: legacyExamEmail },
        examIds: updatedCompetitions.map((item) => item.id), competitions: updatedCompetitions,
        grade: updatedCompetitions.map((item) => `${item.short}: ${item.grade}`).join(" · "), format: legacyFormat, examEmail: legacyExamEmail,
        center: centerSummary, centerId: updatedCompetitions[0]?.centerId || "", centerCode: updatedCompetitions[0]?.centerCode || "",
        centerSnapshot: updatedCompetitions[0]?.centerSnapshot || null, registrationFee: nextRegistrationFee, totalPayment: amountAfterEdit,
        nonRefundableAdjustment, additionalFee: additionalDue, additionalSlipFileName: additionalSlip?.name || "",
        adminEditPayload: {
          profile: { firstNameEn: firstName.trim(), lastNameEn: lastName.trim(), firstNameTh: profile.thaiFirstName.trim(), lastNameTh: profile.thaiLastName.trim(), schoolName: school.trim(), contactEmail: email.trim(), contactPhone: phone.trim(),
            address: { address1: profile.address1, address2: profile.address2, city: profile.city, province: profile.province, postalCode: profile.postalCode } },
          items: updatedCompetitions.map((item) => ({ applicationItemId: item.applicationItemId, roundId: item.roundId, gradeId: item.gradeId,
            format: item.format === "Online" ? "online" : "paper", centerId: item.centerId, examEmail: item.examEmail,...(item.packageCode?{packageCode:item.packageCode,shirtSize:item.shirtSize,guests:item.guests || []}:{}) })),
          ...(paymentSlip ? { paymentSlip } : {}),
        },
      });
    } catch (saveError) {
      setError(saveError?.message || "บันทึกการแก้ไขไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page-stack admin-edit-application-page">
      <PageHeading title="แก้ไขใบสมัคร" description={`${application.candidate} · ${application.exam} · ${application.school}`} action={<Button variant="outline" icon="arrow" onClick={() => navigate("admin-review", application.id)}>กลับไปตรวจใบสมัคร</Button>} />
      <form className="admin-edit-layout" onSubmit={submit}>
        <div className="admin-edit-main">
          <section className="surface admin-edit-section"><div className="admin-edit-section-heading"><h2>ข้อมูลผู้เข้าสอบ</h2></div><ApplicantProfileFields values={profile} onChange={updateProfileField} showThaiNames /></section>
          <section className="surface admin-edit-section"><div className="admin-edit-section-heading"><div><h2>รายการสอบ รูปแบบ และศูนย์สอบ</h2><p>รายการและระดับชั้นแก้ได้ก่อนวันสอบ รูปแบบแก้ได้ถึงวันสอบ</p></div></div>
            <div className="admin-edit-competition-list">{editCompetitions.map((competition) => {
              const active = selectedIds.includes(competition.id);
              const format = formatFor(competition.id);
              const previous = savedCompetitions.find((item) => item.id === competition.id);
              const lockedSelection = selectionLocked(competition);
              const lockedFormat = formatLocked(competition);
              const dependentFormatChange = previous && getApplicationCompetitionFormat(application, previous) !== format;
              const availableCenters = centersFor(competition.id);
              const centerLocked = lockedSelection && !dependentFormatChange;
              return <article className={`${active ? "admin-edit-competition active" : "admin-edit-competition"}${lockedSelection ? " admin-edit-competition-locked" : ""}`} key={competition.id}>
                <label><input type="checkbox" checked={active} disabled={lockedSelection || saving} onChange={() => toggleCompetition(competition.id)} /><span className="admin-edit-checkbox"><Icon name="check" size={13} /></span><span><strong>{competition.name}</strong>{lockedSelection ? <small>ปิดการแก้ไขรายการ {examDateFor(competition)}</small> : null}</span><span className="admin-edit-fee">฿{feeForCompetition(competition).toLocaleString()}<small> / รายการ</small></span></label>
                {active ? <div className="admin-edit-competition-options">
                  {isFinalRound ? <FinalPackageFields includeApplicantShirtSize competitionId={competition.id} competitionLabel={competition.short} roundType={roundType} {...packageRoundFor(competition)} value={finalValue(competition.id)} required={Boolean(finalValue(competition.id).packageCode) || !previous} disabled={lockedFormat || saving} onChange={value=>updateAdminFinalSelection(competition.id,value)}/> : <CompetitionFormatPicker competitionId={competition.id} prefix={`admin-${application.id}`} format={format}
                    disabled={lockedFormat || saving}
                    paperPrice={getCompetitionExamPrice(examCatalog, competition.id, roundType, "Paper-Based", competitionFees, application.year)}
                    onlinePrice={getCompetitionExamPrice(examCatalog, competition.id, roundType, "Online", competitionFees, application.year)}
                    onChange={(nextFormat) => {
                      setFormats((current) => ({ ...current, [competition.id]: nextFormat }));
                      if (nextFormat === "Paper-Based") {
                        const physicalCenters = centersFor(competition.id);
                        setCenters((current) => physicalCenters.some((center) => center.id === current[competition.id])
                          ? current
                          : { ...current, [competition.id]: physicalCenters[0]?.id || "" });
                      }
                      setError("");
                    }} />}
                  {format === "Paper-Based" ? isFinalRound ? <p>Onsite</p> : <Field label={`ศูนย์สอบ ${competition.short}`} required className="competition-center-field"><select value={centers[competition.id] || ""} disabled={centerLocked || saving} onChange={(event) => setCenters((current) => ({ ...current, [competition.id]: event.target.value }))}>
                    <option value="">เลือกศูนย์สอบ</option>{previous?.centerId && !isOnlineCenter(previous.centerSnapshot || { id: previous.centerId, code: previous.centerCode, name: previous.center }) && !availableCenters.some((item) => item.id === previous.centerId) ? <option value={previous.centerId}>{previous.center} · ปัจจุบัน</option> : null}{availableCenters.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
                  </select></Field> : <div className="competition-online-fields"><Field label={`อีเมลเข้าสอบ ${competition.short}`} required className="competition-exam-email" hint="ใช้อีเมลเดียวกับรายการอื่นได้ หากใช้บัญชีเดียวกัน"><input type="email" autoComplete="email" value={examEmailForCompetition(competition.id)} disabled={(lockedSelection && !dependentFormatChange) || saving} onChange={(event) => { setExamEmailsByCompetition((current) => ({ ...current, [competition.id]: event.target.value })); setError(""); }} placeholder="student@gmail.com" required /></Field></div>}
                  <Field label={`ระดับชั้น ${competition.short}`} required className="competition-grade"><select value={grades[competition.id] || ""} disabled={lockedSelection || saving} onChange={(event) => setGrades((current) => ({ ...current, [competition.id]: event.target.value }))}>
                    <option value="">เลือกระดับชั้น</option>{grades[competition.id] && !competition.grades.includes(grades[competition.id]) ? <option value={grades[competition.id]}>{grades[competition.id]} (ปัจจุบัน)</option> : null}{competition.grades.map((grade) => <option key={grade}>{grade}</option>)}
                  </select></Field>
                </div> : null}
              </article>;
            })}</div>
          </section>
          {changedFormats.length || delta !== 0 || additionalDue > 0 ? <section className={hasOnsiteToOnline ? "notice notice-amber admin-edit-change-notice" : "notice notice-blue admin-edit-change-notice"}><Icon name={hasOnsiteToOnline ? "info" : "check"} /><div><strong>{changedFormats.length ? `เปลี่ยนรูปแบบสอบ ${changedFormats.length} รายการ` : additionalDue > 0 ? `ยอดชำระเพิ่ม ${fmtAdminMoney(additionalDue)}` : `ยอดสมัครเปลี่ยน ${delta > 0 ? "เพิ่ม" : "ลด"} ${fmtAdminMoney(Math.abs(delta))}`}</strong><p>{additionalDue > 0 ? `แนบหลักฐานการชำระเงินส่วนที่เพิ่ม ${fmtAdminMoney(additionalDue)} · ส่วนต่างจากการลดราคาไม่หักรายการอื่น` : delta < 0 ? `ยอดลดลง ${fmtAdminMoney(Math.abs(delta))} · ไม่คืนเงินและไม่นำส่วนต่างไปหักรายการที่เพิ่ม` : hasOnsiteToOnline ? "ส่วนต่างจากการเปลี่ยนเป็น Online ไม่คืนและไม่นำไปหักรายการอื่น" : "ยอดรวมไม่เปลี่ยน"}</p></div></section> : null}
          {additionalDue > 0 ? <label className="file-drop file-drop-inline admin-edit-slip"><input type="file" accept="image/jpeg,image/png,application/pdf" disabled={saving} onChange={(event) => { setAdditionalSlip(event.target.files?.[0] || null); setError(""); }} /><span className="file-drop-icon"><Icon name="upload" /></span><span className="file-drop-copy"><strong>{additionalSlip?.name || "แนบหลักฐานการชำระเงินเพิ่มเติม"}</strong><small>หลักฐานยอดที่ชำระเพิ่ม · JPG, PNG หรือ PDF</small></span><span className="file-select-label">เลือกไฟล์</span></label> : null}
          {error ? <p className="inline-error" role="alert"><Icon name="info" size={16} />{error}</p> : null}
          <div className="admin-edit-footer"><span><Icon name="info" size={15} />แจ้งผู้สมัครทางอีเมลเมื่อบันทึก</span><Button variant="outline" disabled={saving} onClick={() => navigate("admin-review", application.id)}>ยกเลิก</Button><Button type="submit" icon="check" disabled={saving}>{saving ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}</Button></div>
        </div>
        <aside className="surface admin-edit-summary"><span className="side-note-icon"><Icon name="settings" /></span><h2>สรุปยอดเปลี่ยนแปลง</h2><div className="admin-edit-total-row"><span>ยอดเดิมในใบสมัคร</span><strong>{fmtAdminMoney(paidTotal)}</strong></div><div className="admin-edit-total-row"><span>ข้อสอบเก่า</span><strong>{fmtAdminMoney(pastPapersTotal)}</strong></div><div className="admin-edit-total-row"><span>ค่าสมัครตามรายการใหม่ · {competitions.length} รายการ</span><strong>{fmtAdminMoney(nextRegistrationFee)}</strong></div>{nonRefundableAdjustment > 0 ? <div className="admin-edit-total-row"><span>ส่วนต่างที่ไม่คืน/ไม่นำไปหัก</span><strong>{fmtAdminMoney(nonRefundableAdjustment)}</strong></div> : null}<div className="admin-edit-total-row admin-edit-new-total"><span>ยอดชำระรวมหลังแก้ไข</span><strong>{fmtAdminMoney(amountAfterEdit)}</strong></div><div className={additionalDue > 0 ? "admin-edit-pay-now due" : "admin-edit-pay-now"}><small>ยอดที่ต้องชำระเพิ่ม</small><strong>{fmtAdminMoney(additionalDue)}</strong></div></aside>
      </form>
    </div>
  );
}

function fmtAdminMoney(value) { return `฿${Number(value || 0).toLocaleString()}`; }

function ExamImportScope({ rounds, scope, onChange, disabled }) {
  const years = [...new Set(rounds.map(round => formatGregorianCompetitionYear(round.year)).filter(Boolean))]
    .sort(compareCompetitionYearsDescending);
  const competitions = [...new Map(rounds.map(round => [round.competitionId, round.title]))];
  const change = next => {
    const valid = filterExamImportRounds(rounds, next);
    for (const key of ['resultRound', 'finalRound']) {
      if (!valid.some(round => round.id === next[key])) next[key] = '';
    }
    onChange(next);
  };
  return <div className="exam-import-filters">
    <label>ปีการศึกษา
      <select value={scope.year} disabled={disabled} onChange={event => change({ ...scope, year: event.target.value })}>
        <option value="">ทุกปี</option>
        {years.map(year => <option key={year}>{year}</option>)}
      </select>
    </label>
    <label>รายการสอบ
      <select value={scope.competitionId} disabled={disabled} onChange={event => change({ ...scope, competitionId: event.target.value })}>
        <option value="">ทุกรายการสอบ</option>
        {competitions.map(([id,title]) => <option key={id} value={id}>{title}</option>)}
      </select>
    </label>
  </div>;
}

function filterExamImportRounds(rounds, scope) {
  return rounds.filter(round => (!scope.year || formatGregorianCompetitionYear(round.year) === scope.year)
    && (!scope.competitionId || round.competitionId === scope.competitionId));
}

async function downloadExamImportTemplate(final, notify) {
  const columns = ["CANDIDATE NO", "GRADE", "SCHOOL NAME", "CANDIDATE NAME"];
  if (!final) columns.push("AWARD");
  try {
    await downloadWorkbook([{ name: "Import", rows: [columns] }], final ? "ocec-final-ids-template.xlsx" : "ocec-results-template.xlsx");
  } catch (error) {
    notify(error?.message || "ดาวน์โหลดไฟล์ตัวอย่างไม่สำเร็จ");
  }
}

function AdminResultsPage({ applications, examCatalog, scope, onScopeChange, resultWorkflows, onImportDraft, onResolveConflict, onPublishResult, notify, navigate }) {
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [busyImport, setBusyImport] = useState(false);
  const [manualMatches, setManualMatches] = useState({});
  const targetId = scope.resultRound || '';
  const setTargetId = resultRound => onScopeChange(current => ({ ...current, resultRound }));
  const selectedTarget = examCatalog.find((exam) => exam.id === targetId) || null;
  const targetOptions = filterExamImportRounds(examCatalog, scope).sort((left, right) => compareCompetitionYearsDescending(left.year, right.year) || left.title.localeCompare(right.title, 'th') || getExamRoundType(left).localeCompare(getExamRoundType(right)));
  const workflow = selectedTarget ? resultWorkflows[selectedTarget.id] || {} : {};
  const rows = workflow.rows || [];
  const nextRoundType = selectedTarget ? nextExamRoundType(selectedTarget.competitionId, getExamRoundType(selectedTarget)) : null;
  const nextRoundLabel = nextRoundType === "FINAL_X" ? "Final X" : "Final";
  const finalEligibleRows = rows.filter((row) => isFinalEligibleAward(row.award, selectedTarget?.competitionId, selectedTarget ? getExamRoundType(selectedTarget) : "HEAT"));
  const issueRows = rows.filter((row) => row.matchStatus !== 'matched');
  const hasConflict = issueRows.length > 0;
  const matchedRows = rows.filter((row) => row.matchStatus === 'matched');
  const awardBreakdown = (selectedTarget?.competitionId === 'bbb' ? ['1ST', '2ND', '3RD', 'MERIT AWARD', 'PARTICIPATION'] : RESULT_AWARDS).map((award) => ({
    award, count: rows.filter((row) => normalizeAwardLabel(row.award) === normalizeAwardLabel(award)).length,
  }));
  const isPublished = workflow.status === 'published' || Boolean(workflow.published);
  const targetApplications = selectedTarget ? getApplicationsForResultTarget(applications, selectedTarget) : [];
  const applicationItems = targetApplications.flatMap((application) => (application.competitions || [])
    .filter((item) => item.roundId === selectedTarget?.id && item.applicationItemId)
    .map((item) => ({ application, item })));

  async function importFile(file) {
    if (!file || !selectedTarget || busyImport) return;
    setBusyImport(true);
    try {
      const parsed = await parseAdminWorkbook(file, true);
      await onImportDraft(selectedTarget, file.name, parsed);
    } catch (error) { notify(error?.message || 'ไม่สามารถอ่านไฟล์ผลสอบได้'); }
    finally { setBusyImport(false); }
  }

  async function resolve(row, action, applicationItemId = '') {
    try {
      await onResolveConflict(selectedTarget.id, row.id, action, applicationItemId);
      setManualMatches((current) => ({ ...current, [row.id]: '' }));
    } catch (error) { notify(error?.message || 'ไม่สามารถแก้ไขรายการจับคู่ได้'); }
  }

  return <div className="page-stack">
    <section className="surface results-import-setup" aria-label="เตรียมนำเข้าผลสอบ">
      <div className="results-import-setup-heading"><div><h2>อัปโหลดผลสอบ</h2></div><Button variant="outline" icon="download" onClick={() => downloadExamImportTemplate(false, notify)}>ดาวน์โหลดไฟล์ตัวอย่าง</Button><span className={isPublished ? 'schedule-open' : workflow.id ? 'draft-badge' : 'closed-badge'}>{isPublished ? 'ประกาศผลแล้ว' : workflow.id ? 'มีฉบับร่าง' : selectedTarget ? 'พร้อมอัปโหลด' : 'รอเลือกรายการสอบ'}</span></div>
      <ExamImportScope rounds={examCatalog} scope={scope} disabled={busyImport} onChange={next => {
        onScopeChange(next);
        if (!filterExamImportRounds(examCatalog, next).some(round => round.id === targetId)) {
          setTargetId("");
          setConflictsOpen(false);
          setManualMatches({});
        }
      }} />
      <div className="results-import-setup-steps">
        <div className="results-import-setup-step"><div className="results-import-step-heading"><span className="results-import-step-number">1</span><div><strong>เลือกรายการสอบและรอบ</strong></div></div><select aria-label="เลือกรายการสอบและรอบเพื่อนำเข้าผลสอบ" value={selectedTarget?.id || ''} onChange={(event) => { setTargetId(event.target.value); setConflictsOpen(false); setManualMatches({}); }} required><option value="">เลือกรายการสอบและรอบ</option>{targetOptions.map((exam) => <option key={exam.id} value={exam.id}>{exam.title} · {exam.round || EXAM_ROUND_LABELS[getExamRoundType(exam)]} · {formatGregorianCompetitionYear(exam.year)}</option>)}</select>{!targetOptions.length ? <small className="results-import-step-help">ยังไม่มีรายการสอบในระบบ กรุณาเพิ่มรายการสอบก่อน</small> : null}</div>
        <div className={`results-import-setup-step${!selectedTarget ? ' results-import-setup-step-locked' : ''}`}><div className="results-import-step-heading"><span className="results-import-step-number">2</span><div><strong>อัปโหลดไฟล์ผลสอบ</strong><small>{selectedTarget ? resultTargetLabel(selectedTarget) : 'เลือกรอบสอบก่อนอัปโหลด'}</small></div></div><label className={`file-drop file-drop-inline results-import-file-drop${!selectedTarget || isPublished ? ' file-disabled' : ''}`}><input type="file" accept=".xlsx,.csv" disabled={!selectedTarget || isPublished || busyImport} onChange={(event) => { const file = event.target.files?.[0]; importFile(file); event.target.value = ''; }} /><span className="file-drop-icon"><Icon name={selectedTarget ? 'upload' : 'file'} /></span><span className="file-drop-copy"><strong>{busyImport ? 'กำลังอ่านและจับคู่…' : workflow.fileName || (selectedTarget ? 'เลือกไฟล์ Excel ผลสอบ' : 'รอเลือกรายการสอบ')}</strong><small>ไฟล์ .xlsx หรือ .csv · CANDIDATE NO, GRADE, SCHOOL NAME, CANDIDATE NAME, AWARD</small></span><span className="file-select-label">{isPublished ? 'บันทึกแล้ว' : !selectedTarget ? 'รอเลือก' : workflow.id ? 'แทนที่ฉบับร่าง' : 'เลือกไฟล์'}</span></label></div>
      </div>
    </section>
    {selectedTarget ? <>
      {isPublished ? <div className="notice notice-green"><Icon name="check" /><div><strong>ประกาศผล {resultTargetLabel(selectedTarget)} แล้ว</strong><p>ผลสอบเผยแพร่บนหน้าประกาศผลแล้ว และไม่สามารถแก้ไขข้อมูลได้</p></div></div> : null}
      <div className="results-admin-grid"><section className="surface import-card">
        <div className="section-heading"><div><h2>ผลการนำเข้า · {resultTargetLabel(selectedTarget)}</h2></div><span className={isPublished ? 'schedule-open' : 'draft-badge'}>{isPublished ? 'ประกาศแล้ว' : workflow.id ? 'ฉบับร่าง' : 'รออัปโหลดไฟล์'}</span></div>
        {workflow.id ? <div className="import-summary"><span className="summary-icon summary-green"><Icon name="check" /></span><div><strong>{isPublished ? 'ประกาศผลแล้ว · ปิดการแก้ไขข้อมูล' : 'บันทึกฉบับร่างเรียบร้อยแล้ว'}</strong><small>บันทึก {rows.length} รายการ · {workflow.fileName}</small></div>{nextRoundType ? <span className="summary-pill">มีสิทธิ์ {nextRoundLabel} {finalEligibleRows.length} ราย</span> : null}</div> : null}
        <div className="results-count-strip"><span><strong>{rows.length}</strong> ผู้เข้าสอบ</span>{nextRoundType ? <span><strong>{finalEligibleRows.length}</strong> มีสิทธิ์ไป {nextRoundLabel}</span> : null}<span><strong>{matchedRows.length}</strong> จับคู่ได้</span><button type="button" className={`results-count-review ${hasConflict ? 'has-conflicts' : 'all-clear'}`} disabled={!workflow.id} aria-label={`${issueRows.length} รายการที่ต้องตรวจ · เลือกเพื่อเปิดรายการ`} title="เลือกเพื่อเปิดรายการที่ต้องตรวจ" aria-haspopup="dialog" aria-expanded={conflictsOpen} onClick={() => setConflictsOpen(true)}><strong>{issueRows.length}</strong><span className="results-review-action">รายการที่ต้องตรวจ</span><span className="results-review-indicator" aria-hidden="true"><Icon name="cursor" size={18} /></span></button></div>
        <div className="results-award-breakdown" aria-label="จำนวนผู้เข้าสอบตามรางวัล">{awardBreakdown.map(({ award, count }) => <div className={`results-award-count award-count-${award.toLowerCase().replaceAll(' ', '-')}`} key={award}><span>{award}</span><strong>{count}</strong></div>)}</div>
      <div className="result-preview-heading"><div><strong>รายชื่อผู้เข้าสอบทั้งหมด</strong></div><span>{rows.length} ราย</span></div>
        {rows.length ? <div className="responsive-table admin-results-table-wrap"><table className="admin-results-table"><thead><tr><th>CANDIDATE NO</th><th>GRADE</th><th>SCHOOL NAME</th><th>CANDIDATE NAME</th><th>AWARD</th><th>จับคู่</th></tr></thead><tbody>{rows.map((row) => <tr className={row.matchStatus !== 'matched' ? 'admin-result-row-unmatched' : ''} key={row.id}><td data-label="CANDIDATE NO"><strong className="mono-number">{row.candidateNo}</strong></td><td data-label="GRADE">{row.grade}</td><td data-label="SCHOOL NAME">{row.schoolName}</td><td data-label="CANDIDATE NAME">{row.candidateName}</td><td data-label="AWARD"><span className={`award-badge award-${String(row.award || '').toLowerCase().replaceAll(' ', '-')}`}>{row.award}</span></td><td data-label="จับคู่">{row.matchStatus === 'matched' ? <span className="match-status match-ok"><Icon name="check" size={13} />จับคู่แล้ว</span> : <span className="match-status match-wait"><Icon name="info" size={13} />{row.matchNote || (row.matchStatus === 'data_mismatch' ? 'ข้อมูลไม่ตรง' : row.matchStatus === 'duplicate' ? 'เลขซ้ำ' : 'ไม่พบเลขสอบ')}</span>}</td></tr>)}</tbody></table></div> : <div className="empty-inline"><Icon name="info" /><span>นำเข้าไฟล์ผลสอบของรายการนี้เพื่อสร้างฉบับร่าง</span></div>}
        <div className="publish-box"><div><strong>{isPublished ? 'ประกาศผลแล้ว' : 'ยืนยันประกาศผล'}</strong><small>{isPublished ? 'ประกาศผลแล้วและปิดการแก้ไขข้อมูล' : hasConflict ? `แก้ไขอีก ${issueRows.length} รายการก่อนประกาศผล` : getExamRoundType(selectedTarget) === 'HEAT' ? 'ผู้ผ่านเกณฑ์จะได้รับสิทธิ์สมัคร Final' : selectedTarget?.competitionId === 'bbb' && getExamRoundType(selectedTarget) === 'FINAL' ? 'ผู้ได้รับเหรียญทอง เงิน หรือทองแดงจะได้รับสิทธิ์สมัคร Final X' : 'เผยแพร่ผลต่อสาธารณะและล็อกการแก้ไข'}</small></div><Button icon="check" disabled={!workflow.id || hasConflict || isPublished || !rows.length} onClick={() => onPublishResult(selectedTarget)}>{isPublished ? 'ประกาศผลแล้ว' : 'ประกาศผล'}</Button></div>
      </section></div>
      {conflictsOpen ? <div className="results-conflict-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setConflictsOpen(false); }}><section className="results-conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="results-conflict-title">
        <div className="results-conflict-dialog-head"><div><h2 id="results-conflict-title">รายการที่ต้องตรวจ</h2><small>จับคู่ให้ครบก่อนประกาศผล</small></div><span className={hasConflict ? 'conflict-count' : 'conflict-count conflict-count-clear'}>{issueRows.length} รายการ</span><button type="button" className="results-conflict-close" aria-label="ปิดหน้าต่าง" onClick={() => setConflictsOpen(false)}><Icon name="close" size={18} /></button></div>
        <div className="results-conflict-dialog-body">{!issueRows.length ? <div className="resolved-state"><span><Icon name="check" /></span><div><strong>ไม่พบรายการผิดปกติ</strong><p>ฉบับร่างพร้อมสำหรับตรวจสอบก่อนประกาศ</p></div></div> : <div className="conflict-list">{issueRows.map((row) => {
          const linked = applications.find((application) => (application.competitions || []).some((item) => item.applicationItemId === row.applicationItemId));
          const rowItem = applicationItems.find(({ item }) => item.applicationItemId === row.applicationItemId);
          return <article className="conflict-item" key={row.id}><div className="conflict-label"><span className="conflict-icon"><Icon name="info" /></span><div><strong>{row.matchNote || 'ตรวจการจับคู่ผลสอบ'}</strong><small>แถว {row.rowNumber} · เลขสอบ {row.candidateNo} · {row.candidateName}</small></div></div><p>{resultTargetLabel(selectedTarget)} · {row.grade}<br />โรงเรียนในไฟล์: {row.schoolName || '—'}{row.applicationItemId ? <><br />พบใบสมัคร: {rowItem?.application.candidate || linked?.candidate || row.applicationCandidateName} · {rowItem?.application.school || row.applicationSchoolName || '—'}</> : null}</p>
            {row.matchStatus === 'data_mismatch' ? <div className="conflict-actions"><Button variant="outline" icon="check" onClick={() => resolve(row, 'use_application')}>ใช้ข้อมูลจากใบสมัคร</Button><Button variant="text" icon="check" onClick={() => resolve(row, 'confirm')}>ยืนยันข้อมูลในไฟล์</Button></div> : <div className="conflict-actions"><select aria-label={`เลือกใบสมัครจับคู่แถว ${row.rowNumber}`} value={manualMatches[row.id] || ''} onChange={(event) => setManualMatches((current) => ({ ...current, [row.id]: event.target.value }))}><option value="">เลือกใบสมัครในรอบนี้</option>{applicationItems.map(({ application, item }) => <option key={item.applicationItemId} value={item.applicationItemId}>{application.candidate} · {application.school} · {item.examNumber || 'ยังไม่มีเลขประจำตัวสอบ'}</option>)}</select><Button variant="outline" disabled={!manualMatches[row.id]} onClick={() => resolve(row, 'manual_match', manualMatches[row.id])}>จับคู่กับใบสมัคร</Button></div>}
          </article>;
        })}</div>}</div>
      </section></div> : null}
    </> : null}
  </div>;
}

function AdminFinalIdsPage({ applications, examCatalog, scope, onScopeChange, onImport, onResolveRow, onApply, notify, navigate }) {
  const finalRounds = examCatalog.filter((exam) => ['FINAL', 'FINAL_X'].includes(getExamRoundType(exam)));
  const roundId = scope.finalRound || '';
  const setRoundId = finalRound => onScopeChange(current => ({ ...current, finalRound }));
  const target = finalRounds.find((exam) => exam.id === roundId) || null;
  const [workflowRecord, setWorkflowRecord] = useState({ targetId: '', workflow: null });
  const workflow = workflowRecord.targetId === target?.id ? workflowRecord.workflow : null;
  function setWorkflow(value) {
    setWorkflowRecord((current) => ({ targetId: target?.id || '', workflow: typeof value === 'function' ? value(current.targetId === target?.id ? current.workflow : null) : value }));
  }
  const [fileBusy, setFileBusy] = useState(false);
  const [manualMatches, setManualMatches] = useState({});
  const [loading, setLoading] = useState(false);
  const [eligibleSourceState, setEligibleSourceState] = useState(null);
  const eligibleItems = new Set(eligibleSourceState?.id === target?.id ? eligibleSourceState?.applicationItemIds : []);
  const targetApplications = applications.filter((application) => application.year === target?.year && application.competitions?.some((item) => item.roundId === target?.id));
  const applicationItems = targetApplications.flatMap((application) => application.competitions
    .filter((item) => item.roundId === target?.id && eligibleItems.has(item.applicationItemId))
    .map((item) => ({ application, item })));
  const rows = workflow?.rows || [];
  const conflicts = rows.filter((row) => row.matchStatus !== 'matched');
  const matchedCount = rows.length - conflicts.length;

  useEffect(() => {
    if (!target || !BACKEND_ENABLED) { setLoading(false); setWorkflow(null); return undefined; }
    let active = true;
    setLoading(true);
    const roundId = encodeURIComponent(target.id);
    function load(path) {
      return fetch(path, { credentials: 'same-origin' }).then(async (response) => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'ไม่สามารถโหลดเลขประจำตัวสอบ Final ได้');
        return result;
      });
    }
    Promise.all([load(`/api/admin/final-ids?roundId=${roundId}`), load(`/api/admin/exams/${roundId}/final-ids/eligible-sources`)])
      .then(([{ workflow }, { applicationItemIds }]) => {
        if (!active) return;
        setWorkflow(workflow || null);
        setEligibleSourceState({ id: target.id, applicationItemIds });
      })
      .catch((error) => { if (active) notify(error?.message || 'ไม่สามารถโหลดเลขประจำตัวสอบ Final ได้'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [target?.id]);

  async function chooseFile(file) {
    if (!file || !target || fileBusy) return;
    setFileBusy(true);
    try {
      const parsed = await parseAdminWorkbook(file, false);
      const imported = await onImport(target, file.name, parsed);
      setWorkflow(imported);
    } catch (error) { notify(error?.message || 'ไม่สามารถนำเข้าเลขประจำตัวสอบ Final ได้'); }
    finally { setFileBusy(false); }
  }

  async function resolve(row, action, applicationItemId = '') {
    try {
      const updated = await onResolveRow(row.id, action, applicationItemId);
      setWorkflow(updated);
      setManualMatches((current) => ({ ...current, [row.id]: '' }));
    } catch (error) { notify(error?.message || 'ไม่สามารถแก้ไขการจับคู่เลขประจำตัวสอบ Final ได้'); }
  }

  async function applyNumbers() {
    if (!target || conflicts.length || !rows.length || workflow?.applied) return;
    const applied = await onApply(target);
    if (!applied) return;
    setWorkflow((current) => current ? { ...current, applied: true } : current);
    try {
      const response = await fetch(`/api/admin/final-ids?roundId=${encodeURIComponent(target.id)}`, { credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'ไม่สามารถโหลดสถานะเลขประจำตัวสอบ Final ได้');
      setWorkflow(result.workflow || null);
    } catch { notify('บันทึกเลขประจำตัวสอบ Final แล้ว แต่ไม่สามารถโหลดสถานะล่าสุดได้ โปรดรีเฟรชหน้า'); }
  }

  return <div className="page-stack">
    <section className="surface results-import-setup" aria-label="เตรียมนำเข้าเลขประจำตัวสอบรอบ Final">
      <div className="results-import-setup-heading"><div><h2>อัปโหลดไฟล์เลขประจำตัวสอบ</h2></div><Button variant="outline" icon="download" onClick={() => downloadExamImportTemplate(true, notify)}>ดาวน์โหลดไฟล์ตัวอย่าง</Button><span className={workflow?.applied ? 'schedule-open' : workflow?.id ? 'draft-badge' : 'closed-badge'}>{workflow?.applied ? 'บันทึกเลขประจำตัวสอบแล้ว' : workflow?.id ? `อยู่ระหว่างตรวจสอบ ${conflicts.length} รายการ` : target ? 'พร้อมอัปโหลด' : 'โปรดเลือกรายการสอบ'}</span></div>
      <ExamImportScope rounds={examCatalog} scope={scope} disabled={fileBusy} onChange={next => {
        onScopeChange(next);
        if (!filterExamImportRounds(finalRounds, next).some(round => round.id === roundId)) {
          setRoundId("");
          setManualMatches({});
        }
      }} />
      <div className="results-import-setup-steps">
        <div className="results-import-setup-step"><div className="results-import-step-heading"><span className="results-import-step-number">1</span><div><strong>เลือกรายการสอบและรอบ Final</strong></div></div><select aria-label="เลือกรายการสอบและรอบ Final" value={target?.id || ''} onChange={(event) => { setRoundId(event.target.value); setWorkflow(null); setManualMatches({}); }} required><option value="">เลือกรายการสอบและรอบ Final</option>{filterExamImportRounds(finalRounds, scope).map((exam) => <option key={exam.id} value={exam.id}>{exam.title} · {exam.round || EXAM_ROUND_LABELS.FINAL} · {formatGregorianCompetitionYear(exam.year)}</option>)}</select>{!finalRounds.length ? <small className="results-import-step-help">ยังไม่มีรายการสอบรอบ Final ในระบบ</small> : null}</div>
        <div className={`results-import-setup-step${!target ? ' results-import-setup-step-locked' : ''}`}><div className="results-import-step-heading"><span className="results-import-step-number">2</span><div><strong>อัปโหลดเลขประจำตัวสอบรอบ Final</strong><small>{target ? `${target.title} · ปี ${formatGregorianCompetitionYear(target.year)}` : 'เลือกรอบสอบก่อนอัปโหลด'}</small></div></div><label className={`file-drop file-drop-inline results-import-file-drop${!target || workflow?.applied ? ' file-disabled' : ''}`}><input type="file" accept=".xlsx,.csv" disabled={!target || fileBusy || workflow?.applied} onChange={(event) => { const file = event.target.files?.[0]; chooseFile(file); event.target.value = ''; }} /><span className="file-drop-icon"><Icon name={target ? 'upload' : 'file'} /></span><span className="file-drop-copy"><strong>{fileBusy ? 'กำลังอ่านและจับคู่…' : workflow?.fileName || (target ? 'เลือกไฟล์ Excel เลขประจำตัวสอบรอบ Final' : 'โปรดเลือกรายการสอบรอบ Final')}</strong><small>ไฟล์ .xlsx หรือ .csv · CANDIDATE NO, CANDIDATE NAME, SCHOOL NAME และ GRADE (ถ้ามี)</small></span><span className="file-select-label">{workflow?.applied ? 'บันทึกแล้ว' : !target ? 'โปรดเลือก' : workflow?.id ? 'แทนที่ฉบับร่าง' : 'เลือกไฟล์'}</span></label></div>
      </div>
      {workflow?.id ? <div className="results-import-setup-summary import-summary"><span className="summary-icon summary-green"><Icon name="check" /></span><div><strong>{workflow.applied ? 'บันทึกเลขประจำตัวสอบแล้ว' : 'บันทึกฉบับร่างเรียบร้อยแล้ว'}</strong><small>จับคู่อัตโนมัติ {matchedCount} ราย · ต้องตรวจสอบด้วยตนเอง {conflicts.length} ราย</small></div><span className="summary-pill">{rows.length} ราย</span></div> : null}
    </section>
    {target ? <>
      <section className="surface final-match-table">
        <div className="section-heading"><div><p className="eyebrow">{target.title} · ปี {formatGregorianCompetitionYear(target.year)}</p><h2>ผลการนำเข้าเลขประจำตัวสอบ Final</h2></div><div className="match-legend"><span><i className="legend-green" />จับคู่แล้ว</span><span><i className="legend-amber" />อยู่ระหว่างตรวจสอบ</span></div></div>
        {loading ? <div className="empty-inline"><Icon name="sync" /><span>กำลังโหลดสถานะการนำเข้า…</span></div> : <div className="responsive-table"><table><thead><tr><th>ชื่อภาษาอังกฤษ</th><th>โรงเรียน</th><th>ระดับชั้น</th><th>เลขประจำตัวสอบรอบ Final</th><th>สถานะจับคู่</th><th>ดำเนินการ</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{row.candidateName}</td><td>{row.schoolName}</td><td>{row.grade || '—'}</td><td className="mono-number">{row.candidateNo}</td><td>{row.matchStatus === 'matched' ? <span className="match-status match-ok"><Icon name="check" size={13} />จับคู่แล้ว</span> : <span className="match-status match-wait"><Icon name="info" size={13} />{row.matchNote || 'อยู่ระหว่างตรวจสอบ'}</span>}</td><td>{row.matchStatus === 'matched' ? <Button variant="text" icon="file" onClick={() => navigate('admin-review', row.applicationId)}>ดูใบสมัคร</Button> : <div className="final-id-row-actions"><select aria-label={`เลือกผู้สมัครจับคู่เลข ${row.candidateNo}`} value={manualMatches[row.id] || ''} onChange={(event) => setManualMatches((current) => ({ ...current, [row.id]: event.target.value }))}><option value="">เลือกใบสมัครในรอบนี้</option>{applicationItems.map(({ application, item }) => <option key={item.applicationItemId} value={item.applicationItemId}>{application.candidate} · {application.school} · {item.grade}</option>)}</select><Button variant="outline" disabled={!manualMatches[row.id]} onClick={() => resolve(row, 'manual_match', manualMatches[row.id])}>จับคู่</Button></div>}</td></tr>)}</tbody></table></div>}
        {!loading && !rows.length ? <div className="empty-inline"><Icon name="info" /><span>{workflow?.applied ? 'บันทึกเลขประจำตัวสอบแล้ว แต่ไม่พบใบสมัครในรอบนี้' : 'เลือกไฟล์ Excel เพื่อเริ่มจับคู่เลขประจำตัวสอบรอบ Final'}</span></div> : null}
        <div className="publish-box"><div><strong>{workflow?.applied ? 'บันทึกเลขประจำตัวสอบแล้ว' : 'ยืนยันการบันทึกเลขประจำตัวสอบ'}</strong><small>{workflow?.applied ? 'บันทึกลงใบสมัครแล้ว' : conflicts.length ? `ตรวจอีก ${conflicts.length} รายการก่อนบันทึก` : 'บันทึกเลขที่จับคู่ลงใบสมัคร'}</small></div><Button icon="check" disabled={!workflow?.id || workflow?.applied || conflicts.length > 0 || !rows.length} onClick={applyNumbers}>{workflow?.applied ? 'บันทึกแล้ว' : 'บันทึกเลขประจำตัวสอบ'}</Button></div>
      </section>
      <div className="table-footnote"><Icon name="info" size={15} />เลขที่บันทึกแล้วจะแสดงในใบสมัคร Final และข้อมูลผู้เข้าสอบ</div>
    </> : null}
  </div>;
}

function GoogleDriveConnectionCard() {
  const confirmAction = useConfirm();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function refreshStatus() {
    if (!BACKEND_ENABLED) return;
    try {
      const response = await fetch('/api/admin/google-workspace/status', { credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "อ่านสถานะ Google Drive ไม่สำเร็จ");
      setStatus(result);
    } catch (error) { setMessage(error.message || "อ่านสถานะ Google Drive ไม่สำเร็จ"); }
  }
  useEffect(() => { refreshStatus(); }, []);
  async function connectGoogle() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch('/api/admin/google-workspace/connect', { method: 'POST', credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "เริ่มเชื่อม Google Drive ไม่สำเร็จ");
      window.location.assign(result.authorizationUrl);
    } catch (error) { setMessage(error.message || "เริ่มเชื่อม Google Drive ไม่สำเร็จ"); setBusy(false); }
  }
  async function disconnectGoogle() {
    const confirmed = await confirmAction({
      title: "ยกเลิกการเชื่อมต่อบัญชี Google?",
      message: "การรับใบสมัคร งาน Drive, Gmail และ Sheets จะหยุดชั่วคราว ไฟล์เดิมยังอยู่ใน Drive",
      confirmLabel: "ยกเลิกการเชื่อมต่อ",
      cancelLabel: "กลับ",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch('/api/admin/google-workspace/disconnect', { method: 'POST', credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ยกเลิกการเชื่อมต่อบัญชี Google ไม่สำเร็จ");
      setStatus(result);
      setMessage("ยกเลิกการเชื่อมต่อแล้ว");
    } catch (error) {
      setMessage(error.message || "ยกเลิกการเชื่อมต่อบัญชี Google ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }
  async function prepareFolders() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch('/api/admin/google-workspace/initialize-drive', { method: 'POST', credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "เตรียมโฟลเดอร์ Google Drive ไม่สำเร็จ");
      await refreshStatus(); setMessage("สร้างโฟลเดอร์ OCEC Portal ใน Google Drive แล้ว");
    } catch (error) { setMessage(error.message || "เตรียมโฟลเดอร์ Google Drive ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  async function organizePaymentSlips() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch('/api/admin/google-workspace/organize-payment-slips', { method: 'POST', credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "จัดระเบียบสลิปใน Google Drive ไม่สำเร็จ");
      const firstFailure = result.failures?.[0];
      const failureNote = firstFailure ? ` · ตัวอย่างข้อผิดพลาด${firstFailure.slipId ? ` (${firstFailure.slipId})` : ""}: ${firstFailure.message}` : "";
      setMessage(`ตรวจ ${result.total} ไฟล์ · จัดเข้าปีแล้ว ${result.moved} · อัปโหลดจากข้อมูลเดิม ${result.uploaded} · ข้าม ${result.skipped} · ผิดพลาด ${result.failed}${failureNote}`);
    } catch (error) { setMessage(error.message || "จัดระเบียบสลิปใน Google Drive ไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  const missingWorkspaceScopes = (status?.missingScopes || []).filter((scope) => scope.includes("gmail.send") || scope.includes("spreadsheets"));
  const scopeLabels = missingWorkspaceScopes.map((scope) => scope.includes("gmail.send") ? "Gmail API" : "Google Sheets API").filter((label, index, labels) => labels.indexOf(label) === index);
  return <section className="surface sync-demo-control google-drive-connection">
    <div><span className="sync-demo-icon"><Icon name="upload" /></span><div><strong>บัญชี Google สำหรับ Drive, Gmail และ Sheets</strong><p>{status?.connected ? `เชื่อมต่อแล้ว · ${status.accountEmail}` : status?.configured ? "เชื่อมต่อบัญชีเพื่อใช้งาน" : "การเชื่อมต่อ Google ยังไม่พร้อมใช้งาน"}</p>{status?.connected ? <small>{status.foldersInitialized ? "โฟลเดอร์ Drive พร้อมใช้" : "ยังไม่มีโฟลเดอร์ Drive"}{scopeLabels.length ? ` · ให้สิทธิ์ ${scopeLabels.join(" และ ")} แล้วเชื่อมต่อใหม่` : " · สิทธิ์ Gmail และ Sheets พร้อมใช้งาน"}</small> : null}{message ? <small role="status">{message}</small> : null}</div></div>
    {status?.connected ? <div className="final-id-row-actions">
      {!status.foldersInitialized ? <Button variant="outline" disabled={busy} onClick={prepareFolders}>{busy ? "กำลังเตรียม…" : "เตรียมโฟลเดอร์ Drive"}</Button> : <span className="schedule-open">Drive พร้อมใช้งาน</span>}
      <Button variant="outline" disabled={busy} onClick={organizePaymentSlips}>{busy ? "กำลังจัดระเบียบสลิป…" : "รวมสลิปเดิมตามปี"}</Button>
      <Button variant="outline" disabled={busy} onClick={connectGoogle}>{busy ? "กำลังเชื่อม…" : scopeLabels.length ? "เชื่อมต่ออีกครั้งเพื่อเพิ่มสิทธิ์" : "เชื่อมบัญชี Google ใหม่"}</Button>
      <Button variant="outline" disabled={busy} onClick={disconnectGoogle}>ยกเลิกการเชื่อมต่อ</Button>
    </div> : <Button variant="outline" disabled={busy || !status?.configured} onClick={connectGoogle}>{busy ? "กำลังเชื่อม…" : "เชื่อมบัญชี Google"}</Button>}
  </section>;
}

const integrationJobLabels = {
  "gmail.send": "ส่งอีเมล",
  "drive.rename_photo": "เปลี่ยนชื่อรูปใน Google Drive",
  "drive.transfer_upload": "ส่งไฟล์ไป Google Drive",
  "drive.delete_orphan_upload": "ลบไฟล์ที่ไม่ได้ใช้งานจาก Google Drive",
  "bucket.delete_upload": "ลบไฟล์พักจาก Bucket",
  "sheets.sync_item": "ซิงก์ Google Sheets",
  "sheets.clear_row": "ล้างข้อมูลใบสมัครใน Google Sheets",
};

const integrationJobStatusLabels = {
  completed: "ดำเนินการสำเร็จ",
  failed: "ดำเนินการไม่สำเร็จ",
  running: "กำลังดำเนินการ",
  pending: "รอดำเนินการ",
};

function AdminSheetsPage() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function refresh() {
    try {
      const response = await fetch("/api/admin/integrations/status", { credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถอ่านสถานะการเชื่อมต่อได้");
      setData(result); setMessage("");
    } catch (error) { setMessage(error.message || "ไม่สามารถอ่านสถานะการเชื่อมต่อได้"); }
  }
  useEffect(() => {
    if (!BACKEND_ENABLED) return undefined;
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, []);
  const counts = data?.queue?.counts || [];
  const jobs = data?.queue?.jobs || [];
  const totalJobs = statuses => counts.reduce((total, job) => statuses.includes(job.status) ? total + Number(job.count) : total, 0);
  async function syncApprovedItems() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/integrations/sheets/sync", { method: "POST", credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถเพิ่มงานซิงก์ได้");
      setMessage(`เพิ่ม ${result.queued} รายการเข้าคิวซิงก์แล้ว`); await refresh();
    } catch (error) { setMessage(error.message || "ไม่สามารถเพิ่มงานซิงก์ได้"); }
    finally { setBusy(false); }
  }
  async function retryJob(id) {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/integration-jobs/${id}/retry`, { method: "POST", credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถเริ่มงานอีกครั้งได้");
      await refresh();
    } catch (error) { setMessage(error.message || "ไม่สามารถเริ่มงานอีกครั้งได้"); }
    finally { setBusy(false); }
  }
  const formatTime = (value) => value ? new Intl.DateTimeFormat("th-TH", { calendar: "gregory", dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
  return (
    <div className="page-stack">
      <PageHeading title="Google Sheets" description="ซิงก์เฉพาะใบสมัครที่อนุมัติแล้ว และติดตามสถานะงาน Google Drive, Gmail และ Sheets" action={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" icon="sync" disabled={busy || !BACKEND_ENABLED} onClick={refresh}>ปรับปรุงสถานะ</Button>
          <Button icon="sync" disabled={busy || !data?.workspace?.connected} onClick={syncApprovedItems}>{busy ? "กำลังเพิ่มคิว…" : "ซิงก์ใบสมัครที่อนุมัติแล้ว"}</Button>
        </div>} />
      {BACKEND_ENABLED ? <GoogleDriveConnectionCard /> : <div className="notice notice-amber"><Icon name="info" /><div><strong>ยังไม่ได้เปิดใช้งานระบบหลังบ้าน</strong></div></div>}
      {message ? <div className="notice notice-blue" role="status"><Icon name="info" /><div><p>{message}</p></div></div> : null}
      <div className="admin-mock-stat-grid">
        {[
          ["check", "ซิงก์แล้ว / อนุมัติแล้ว", data ? (data.queue?.sheets?.synced_items ?? 0) + " / " + (data.queue?.sheets?.approved_items ?? 0) : "—", ""],
          ["clock", "งานที่รอดำเนินการ", data ? totalJobs(["pending", "running"]) : "—", "mock-icon-pink"],
          ["info", "งานที่ต้องตรวจสอบ", data ? totalJobs(["failed"]) : "—", "mock-icon-accent"],
        ].map(([icon, label, value, tone]) => <article key={label} className="admin-mock-stat">
          <span className={"admin-mock-stat-icon " + tone}><Icon name={icon} /></span>
          <div><small>{label}</small><strong>{value}</strong></div>
        </article>)}
      </div>
        <section className="surface sheets-activity"><div className="section-heading"><div><h2>ไฟล์ Google Sheets ที่สร้างแล้ว</h2></div></div>
          {(data?.queue?.workbooks || []).length ? <div className="activity-list">{data.queue.workbooks.map((book) => <div className="activity-row" key={book.academic_year}><span className="activity-mark activity-ok"><Icon name="file" size={13} /></span><div><strong>{book.title === `OCEC Applications ${book.academic_year}` ? `OCEC Applications ${formatGregorianCompetitionYear(book.academic_year)}` : book.title}</strong><small>ปีการศึกษา {formatGregorianCompetitionYear(book.academic_year)} · ปรับปรุงล่าสุด {formatTime(book.updated_at)}</small></div><a href={book.spreadsheet_url} target="_blank" rel="noreferrer">เปิด Google Sheets</a></div>)}</div> : <div className="empty-inline"><Icon name="info" /><span>ยังไม่มีไฟล์ Google Sheets</span></div>}
        </section>
      <section className="surface sheets-activity"><div className="section-heading"><div><h2>รายการดำเนินการล่าสุด</h2></div></div>
        {jobs.length ? <div className="activity-list">{jobs.map((job) => <div className={"activity-row " + (job.status === "failed" ? "activity-row-failed" : "")} key={job.id}><span className={"activity-mark " + (job.status === "completed" ? "activity-ok" : job.status === "failed" ? "activity-wait" : "")}><Icon name={job.status === "completed" ? "check" : job.status === "failed" ? "info" : "clock"} size={13} /></span><div><strong>{integrationJobLabels[job.kind] || "งานระบบ"} · {integrationJobStatusLabels[job.status] || "รอดำเนินการ"}</strong><small>{job.last_error || `สร้าง ${formatTime(job.created_at)} · ดำเนินการแล้ว ${job.attempts} ครั้ง`}</small></div>{job.status === "failed" ? <Button variant="text" disabled={busy} onClick={() => retryJob(job.id)}>ดำเนินการอีกครั้ง</Button> : null}</div>)}</div> : <div className="empty-inline"><Icon name="info" /><span>ยังไม่มีรายการดำเนินการล่าสุด</span></div>}
      </section>
    </div>
  );
}

function RegistrationLoginGate({ kind, onSignIn = null }) {
  return (
    <section className="surface registration-login-gate" aria-labelledby="registration-login-title">
      <span className="registration-login-icon"><Icon name="shield" size={22} /></span>
      <p className="eyebrow">{kind === "Final" ? "OCEC Final" : "OCEC Portal"}</p>
      <h1 id="registration-login-title">เข้าสู่ระบบเพื่อเริ่มสมัคร</h1>
      <p>เมื่อเข้าสู่ระบบแล้ว แบบฟอร์มสมัครสอบจะแสดงในหน้านี้ ท่านสามารถกรอกข้อมูลผู้สมัครและติดตามสถานะใบสมัครผ่านบัญชีได้</p>
      {typeof onSignIn === "function" ? <Button icon="user" onClick={onSignIn}>เข้าสู่ระบบด้วย Google</Button> : null}
    </section>
  );
}

function FinalAccessGate({ navigate }) {
  return <section className="surface registration-login-gate" aria-labelledby="final-access-title"><span className="registration-login-icon"><Icon name="award" size={22} /></span><p className="eyebrow">OCEC Final</p><h1 id="final-access-title">ยืนยันสิทธิ์สมัครรอบ Final</h1><p>เริ่มจากค้นหาผลสอบด้วยเลขประจำตัวสอบในหน้าผลสอบ จากนั้นกดสมัครรอบถัดไปจากการ์ดผลสอบเพื่อดึงข้อมูลเดิมมาเติมในแบบฟอร์ม</p><Button icon="arrow" onClick={() => navigate("results")}>ไปยังหน้าผลสอบและยืนยันสิทธิ์</Button></section>;
}

function AdminExamImport({ page, navigate, children }) {
  return <div className="page-stack admin-import-workspace">
    <PageHeading title="นำเข้าข้อมูลสอบ" description="เลือกประเภทข้อมูลและรอบสอบ แล้วตรวจสอบรายชื่อที่จับคู่ก่อนยืนยัน" />
    <nav aria-label="นำเข้าข้อมูลสอบ" className="surface admin-import-tabs">
      <Button icon="award" variant={page === "admin-results" ? undefined : "outline"} onClick={() => navigate("admin-results")}>ผลสอบ</Button>
      <Button icon="users" variant={page === "admin-final-ids" ? undefined : "outline"} onClick={() => navigate("admin-final-ids")}>เลขประจำตัว Final</Button>
    </nav>
    {children}
  </div>;
}

function App() {
  const confirmAction = useConfirm();
  const [page, setPage] = useState(() => routeFromLocation().page);
  const [persona, setPersona] = useState(() => routeFromLocation().page.startsWith("admin-") ? "admin" : "coordinator");
  const [adminPortalPath, setAdminPortalPath] = useState(isAdminPortalPath);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedAdminCompetitionId, setSelectedAdminCompetitionId] = useState("");
  const [adminReviewNavigation, setAdminReviewNavigation] = useState(() => ({
    source: "all",
    status: routeFromLocation().applicationId ? "all" : "pending",
    revision: 0,
  }));
  const [calendarDay, setCalendarDay] = useState(getBangkokTodayISO);
  const [centerCatalog, setCenterCatalog] = useState(BACKEND_ENABLED ? [] : DEFAULT_CENTER_CATALOG);
  const [centerPosterVersion, setCenterPosterVersion] = useState(null);
  const [finalShirtImages, setFinalShirtImages] = useState({});
  const [applications, setApplications] = useState(() => BACKEND_ENABLED ? [] : createHomeDemoApplications(demoGoogleProfile, demoExamCatalog));
  const applicationDataRequests = useRef({ started: 0, applied: 0 });
  const [adminEditState, setAdminEditState] = useState(null);
  const [reviewMutationVersion, setReviewMutationVersion] = useState(0);
  const [publicEditApplication, setPublicEditApplication] = useState(null);
  const [publicEditCredentials, setPublicEditCredentials] = useState(null);
  const defaultPhysicalCenterIds = DEFAULT_CENTER_CATALOG.filter((center) => center.code !== ONLINE_CENTER_CODE).map((center) => center.id);
  const [examCatalog, setExamCatalog] = useState(() => BACKEND_ENABLED ? [] : demoExamCatalog.map((exam) => ({
    ...exam,
    centerIds: [...defaultPhysicalCenterIds],
    gradeOptions: [...(FORM_COMPETITIONS.find((competition) => competition.id === exam.competitionId)?.grades || DEFAULT_GRADE_CATALOG)],
  })));
  const [competitionCatalog, setCompetitionCatalog] = useState(() => BACKEND_ENABLED ? [] : DEFAULT_COMPETITION_CATALOG);
  const [gradeCatalog, setGradeCatalog] = useState(BACKEND_ENABLED ? [] : DEFAULT_GRADE_CATALOG);
  const [gradeCatalogEntries, setGradeCatalogEntries] = useState([]);
  const [competitionFees, setCompetitionFees] = useState({ heatOnline: 655, heatOnsite: 755, finalOnline: 1350, finalOnsite: 1550 });
  const [pastPaperCatalog, setPastPaperCatalog] = useState(BACKEND_ENABLED ? [] : DEMO_PAST_PAPERS);
  const [paymentAccounts, setPaymentAccounts] = useState(BACKEND_ENABLED ? [] : DEFAULT_PAYMENT_ACCOUNTS);
  const [catalogRevision, setCatalogRevision] = useState(1);
  const [savedCatalogSnapshot, setSavedCatalogSnapshot] = useState(null);
  const [catalogSaveState, setCatalogSaveState] = useState({ status: "idle", error: "" });
  const [autoSaveRequested, setAutoSaveRequested] = useState(false);
  const catalogSaveInFlightRef = useRef(false);
  const lastFailedCatalogSignatureRef = useRef("");
  const latestCatalogSignatureRef = useRef("");
  const latestGeneralSignatureRef = useRef("");
  const latestPaymentAccountsSignatureRef = useRef("");
  const [activeApplicationId, setActiveApplicationId] = useState(() => routeFromLocation().applicationId);
  const submitAttempt = useRef(null);
  const [toast, setToast] = useState("");
  const [toastSequence, setToastSequence] = useState(0);
  const [authProfile, setAuthProfile] = useState(null);
  const [authChecked, setAuthChecked] = useState(!BACKEND_ENABLED);
  const [finalAccess, setFinalAccess] = useState(null);
  const [tempInviteToken, setTempInviteToken] = useState(() => new URLSearchParams(window.location.search).get("invite") || "");
  const [tempInviteState, setTempInviteState] = useState({ status: "idle", data: null, error: "" });
  const [examImportScope, setExamImportScope] = useState({ year: "", competitionId: "" });
  const [resultWorkflows, setResultWorkflows] = useState(() => BACKEND_ENABLED ? {} : createDemoResultWorkflows(createHomeDemoApplications(demoGoogleProfile, demoExamCatalog)));
  const [progressionResultsPublished, setProgressionResultsPublished] = useState(false);
  const [ownedResultState, setOwnedResultState] = useState(null);
  const adminPage = page.startsWith('admin-');
  const [adminUpdatedAt, setAdminUpdatedAt] = useState(null);
  const [reviewPending, setReviewPending] = useState(null);
  const adminCollectionPage = ['admin-list', 'admin-home', 'admin-mock-papers', 'admin-results', 'admin-final-ids'].includes(page);
  const applicationEndpoint = adminPage ? (adminCollectionPage ? '/api/admin/applications' : '') : '/api/applications/mine';
  const authUserId = authProfile?.id;

  const refreshApplicationData = useCallback(async (signal) => {
    if (!BACKEND_ENABLED || !authUserId || !applicationEndpoint) return [];
    const requestId = ++applicationDataRequests.current.started;
    const response = await fetch(applicationEndpoint, { credentials: 'same-origin', cache: 'no-store', signal });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'ไม่สามารถโหลดใบสมัครจากฐานข้อมูลได้');
    }
    const { applications: savedApplications = [] } = await response.json();
    if (!signal?.aborted && requestId > applicationDataRequests.current.applied) {
      applicationDataRequests.current.applied = requestId;
      setApplications(savedApplications);
      if (applicationEndpoint === "/api/admin/applications") setAdminUpdatedAt(new Date());
    }
    return savedApplications;
  }, [authUserId, applicationEndpoint]);

  useEffect(() => {
    if (!BACKEND_ENABLED || !authUserId || !applicationEndpoint || (adminPage && !authProfile?.isAdmin)) return undefined;
    const controller = new AbortController();
    refreshApplicationData(controller.signal).catch((error) => {
      if (!controller.signal.aborted) setToast(error.message);
    });
    return () => controller.abort();
  }, [authUserId, authProfile?.isAdmin, adminPage, applicationEndpoint, refreshApplicationData]);

  useEffect(() => {
    if (!BACKEND_ENABLED || !authProfile?.isAdmin || page !== 'admin-application-edit' || !activeApplicationId) return undefined;
    const controller = new AbortController();
    fetch(`/api/admin/applications/${encodeURIComponent(activeApplicationId)}`, { signal: controller.signal, credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'ไม่สามารถโหลดใบสมัครได้');
        if (!controller.signal.aborted) setAdminEditState({ id: activeApplicationId, application: body.application });
      })
      .catch((error) => { if (!controller.signal.aborted) setAdminEditState({ id: activeApplicationId, error: error.message }); });
    return () => controller.abort();
  }, [page, activeApplicationId, authProfile?.isAdmin]);

  useEffect(() => {
    if (!BACKEND_ENABLED || !authProfile?.isAdmin || !['admin-home', 'admin-results'].includes(page)) return undefined;
    const controller = new AbortController();
    fetch(page === 'admin-home' ? '/api/admin/results?summary=true' : '/api/admin/results', { signal: controller.signal, credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('ไม่สามารถโหลดข้อมูลผลสอบได้');
        const { workflows } = await response.json();
        if (!controller.signal.aborted) setResultWorkflows(workflows || {});
      })
      .catch((error) => { if (!controller.signal.aborted) setToast(error.message); });
    return () => controller.abort();
  }, [page, authProfile?.isAdmin]);

  useEffect(() => {
    const applicationId = page === 'applications' ? 'mine' : (page === 'application-detail' ? activeApplicationId : '');
    if (!BACKEND_ENABLED || !authUserId || !applicationId) return undefined;
    const controller = new AbortController();
    fetch(`/api/applications/${encodeURIComponent(applicationId)}/results`, { signal: controller.signal, credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('ไม่สามารถโหลดผลสอบของใบสมัครได้');
        const { results } = await response.json();
        if (!controller.signal.aborted) setOwnedResultState({ id: applicationId, ownerId: authUserId, results: results || [] });
      })
      .catch((error) => { if (!controller.signal.aborted) setToast(error.message); });
    return () => controller.abort();
  }, [page, activeApplicationId, authUserId]);

  useEffect(() => {
    if (!BACKEND_ENABLED || !tempInviteToken) {
      setTempInviteState({ status: "idle", data: null, error: "" });
      return undefined;
    }
    if (!authChecked) return undefined;
    let cancelled = false;
    setTempInviteState({ status: "loading", data: null, error: "" });
    fetch("/api/temp-links/validate", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: tempInviteToken }),
    })
      .then(async (response) => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "ไม่สามารถใช้ลิงก์สมัครสอบนี้ได้");
        return result;
      })
      .then((data) => {
        if (cancelled) return;
        setTempInviteState({ status: data.requiresSignIn ? "sign-in" : "ready", data, error: "" });
      })
      .catch((error) => {
        if (cancelled) return;
        setTempInviteState({ status: "error", data: null, error: error?.message || "ไม่สามารถใช้ลิงก์สมัครสอบนี้ได้" });
      });
    return () => { cancelled = true; };
  }, [tempInviteToken, authChecked, authProfile?.email]);
  useEffect(() => {
    if (!BACKEND_ENABLED) return undefined;
    const controller = new AbortController();
    async function loadBackendState() {
      try {
        const [catalogResponse, authResponse] = await Promise.all([
          fetch('/api/catalog', { signal: controller.signal }),
          fetch('/api/auth/me', { signal: controller.signal, credentials: 'same-origin' }),
        ]);
        if (!catalogResponse.ok || !authResponse.ok) throw new Error('Backend unavailable');
        const [catalog, auth] = await Promise.all([catalogResponse.json(), authResponse.json()]);
        if (controller.signal.aborted) return;
        setExamCatalog(catalog.exams);
        setProgressionResultsPublished(Boolean(catalog.progressionResultsPublished));
        setCompetitionCatalog(catalog.competitions || DEFAULT_COMPETITION_CATALOG);
        setGradeCatalog(catalog.grades.map((grade) => grade.label));
        setGradeCatalogEntries(catalog.grades);
        setCenterCatalog(catalog.centers);
        setCenterPosterVersion(catalog.centerPosterVersion || null);
        setFinalShirtImages(catalog.finalShirtImages || {});
        setPastPaperCatalog(catalog.pastPapers);
        setPaymentAccounts(catalog.paymentAccounts);
        setCatalogRevision(Number(catalog.revision || 1));
        setSavedCatalogSnapshot({ exams: catalog.exams, competitions: catalog.competitions || DEFAULT_COMPETITION_CATALOG, grades: catalog.grades.map((grade) => grade.label), centers: catalog.centers, pastPapers: catalog.pastPapers, paymentAccounts: catalog.paymentAccounts });
        setAuthProfile(auth.user);
        setAuthChecked(true);
      } catch (error) {
        if (!controller.signal.aborted) {
          setAuthChecked(true);
          setToast('ไม่สามารถเชื่อมต่อข้อมูลจริงได้ กรุณาตรวจสอบ Portal API');
        }
      }
    }
    loadBackendState();
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setCalendarDay(getBangkokTodayISO()), millisecondsUntilBangkokMidnight());
    return () => window.clearTimeout(timer);
  }, [calendarDay]);
  const demoPublishedResultRows = Object.entries(resultWorkflows).flatMap(([targetId, workflow]) => {
    if (!workflow.published) return [];
    const target = examCatalog.find((exam) => exam.id === targetId);
    if (!target) return [];
    return (workflow.rows || []).map((row) => ({
      ...row,
      targetId,
      competitionId: target.competitionId,
      competitionTitle: target.title,
      roundType: getExamRoundType(target),
      round: target.round || EXAM_ROUND_LABELS[getExamRoundType(target)],
      publishedAt: workflow.publishedAt || "",
      year: target.year,
    }));
  });
  const publishedHeatResults = demoPublishedResultRows.filter((row) => row.roundType === "HEAT" || (row.competitionId === "bbb" && row.roundType === "FINAL"));
  const ownedResultRows = ownedResultState?.ownerId === authUserId && ownedResultState?.id === (page === 'applications' ? 'mine' : activeApplicationId) ? ownedResultState?.results || [] : [];
  const resultPublished = BACKEND_ENABLED ? progressionResultsPublished : publishedHeatResults.length > 0;
  const effectiveExamCatalog = getFinalRegistrationCatalog(examCatalog, applications, publishedHeatResults, calendarDay);
  const registrationOpen = effectiveExamCatalog.some((exam) => exam.isOpen);
  const catalogSnapshot = { exams: examCatalog, competitions: competitionCatalog, grades: gradeCatalog, centers: centerCatalog, pastPapers: pastPaperCatalog, paymentAccounts };
  const generalOptionsSnapshot = { competitions: competitionCatalog, grades: gradeCatalog, centers: centerCatalog, pastPapers: pastPaperCatalog };
  const catalogSignature = JSON.stringify(catalogSnapshot);
  const generalOptionsSignature = JSON.stringify(generalOptionsSnapshot);
  const paymentAccountsSignature = JSON.stringify(paymentAccounts);
  latestCatalogSignatureRef.current = catalogSignature;
  latestGeneralSignatureRef.current = generalOptionsSignature;
  latestPaymentAccountsSignatureRef.current = paymentAccountsSignature;
  const catalogDirty = BACKEND_ENABLED && Boolean(savedCatalogSnapshot) && catalogSignature !== JSON.stringify(savedCatalogSnapshot);
  const generalOptionsDirty = BACKEND_ENABLED && Boolean(savedCatalogSnapshot) && generalOptionsSignature !== JSON.stringify({ competitions: savedCatalogSnapshot.competitions, grades: savedCatalogSnapshot.grades, centers: savedCatalogSnapshot.centers, pastPapers: savedCatalogSnapshot.pastPapers });
  const paymentAccountsDirty = BACKEND_ENABLED && Boolean(savedCatalogSnapshot) && paymentAccountsSignature !== JSON.stringify(savedCatalogSnapshot.paymentAccounts);
  const dirtyExamIds = savedCatalogSnapshot ? examCatalog.filter((exam) => JSON.stringify(exam) !== JSON.stringify(savedCatalogSnapshot.exams.find((saved) => saved.id === exam.id))).map((exam) => exam.id) : [];
  const catalogPage = page === "admin-round" || page === "admin-form-options";
  useEffect(() => {
    if (!BACKEND_ENABLED || catalogSaveState.status === "saving" || catalogSaveState.status === "conflict") return undefined;
    if (page === "admin-form-options" && paymentAccountsDirty && paymentAccountsSignature !== lastFailedCatalogSignatureRef.current) {
      const timer = window.setTimeout(() => { saveAdminPaymentAccounts({ silent: true }); }, 1100);
      return () => window.clearTimeout(timer);
    }
    if ((page === "admin-form-options" || autoSaveRequested) && generalOptionsDirty && generalOptionsSignature !== lastFailedCatalogSignatureRef.current) {
      const timer = window.setTimeout(() => { saveAdminCatalogOptions({ silent: true }); }, 1100);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [page, paymentAccountsDirty, paymentAccountsSignature, generalOptionsDirty, generalOptionsSignature, autoSaveRequested, catalogSaveState.status]);
  useEffect(() => {
    if (!catalogDirty && autoSaveRequested && catalogSaveState.status !== "saving") setAutoSaveRequested(false);
  }, [catalogDirty, autoSaveRequested, catalogSaveState.status]);
  useEffect(() => {
    if (!catalogPage || !catalogDirty) return undefined;
    const warnBeforeUnload = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [catalogPage, catalogDirty]);
  const activeApplication = applications.find((item) => item.id === activeApplicationId) || applications[0];
  const adminEditApplication = applications.find((item) => item.id === activeApplicationId);
  const loadedAdminEdit = adminEditState?.id === activeApplicationId ? adminEditState : null;
  const detailBatchId = page === "application-detail" && adminEditApplication?.source === "school" ? adminEditApplication.batchId : "";
  const detailSchoolApplicants = detailBatchId
    ? applications.filter((item) => item.batchId === detailBatchId).sort((left, right) => left.candidate.localeCompare(right.candidate))
    : [];
  const hasPendingSchoolEmail = detailSchoolApplicants.some((item) => ["pending", "running"].includes(item.submissionEmail?.status));
  const activeEditableApplication = publicEditApplication?.id === activeApplicationId
    ? publicEditApplication
    : applications.find((item) => item.id === activeApplicationId);
  const visibleApplications = persona === "coordinator" || persona === "admin"
    ? applications
    : persona === "guest"
      ? applications.filter((item) => item.owner === "guest")
      : applications.filter((item) => item.owner === "candidate");
  const pageTitle = pageLabels[page] || pageLabels.home;
  const requiresRegistrationLogin = BACKEND_ENABLED && !authProfile && page === "apply-heat" && Boolean(tempInviteToken);

  useEffect(() => {
    const syncRoute = () => {
      const route = routeFromLocation();
      const canonicalPath = routeUrlFor(route.page, route.applicationId);
      const currentPath = window.location.pathname;
      if (route.legacy || (route.page !== "not-found" && currentPath !== canonicalPath)) {
        window.history.replaceState(null, "", `${canonicalPath}${window.location.search}`);
      }
      setAdminPortalPath(isAdminPortalPath() || route.page.startsWith('admin-'));
      setPage(route.page);
      setTempInviteToken(new URLSearchParams(window.location.search).get("invite") || "");
      setActiveApplicationId(route.applicationId || "");
      if (route.page === "admin-review" && route.applicationId) {
        setAdminReviewNavigation((current) => ({ ...current, source: "all", status: "all" }));
      }
      if (route.page !== "edit-application") {
        setPublicEditApplication(null);
        setPublicEditCredentials(null);
      }
    };
    window.addEventListener("popstate", syncRoute);
    syncRoute();
    return () => {
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  useEffect(() => {
    if (!adminPortalPath || !authChecked) return;
    if (authProfile?.isAdmin) {
      setPersona("admin");
      if (page === "admin-login") {
        setPage("admin-home");
        window.history.replaceState(null, "", routeUrlFor("admin-home"));
      }
      return;
    }
    if (page !== "admin-login" && page !== "not-found") {
      setPage("admin-login");
      window.history.replaceState(null, "", ADMIN_PORTAL_PATH);
    }
  }, [adminPortalPath, authChecked, authProfile?.isAdmin, page]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(""), 3800);
    return () => window.clearTimeout(timer);
  }, [toast, toastSequence]);

  async function navigate(nextPage, applicationId, competitionId = "", reviewSource, options = {}) {
    const resolvedPage = nextPage === "final-confirm"
      ? "results"
      : nextPage === "lookup-choice"
        ? "check-status"
        : nextPage;
    const switchingCompetition = resolvedPage === "admin-round" && competitionId !== selectedAdminCompetitionId;
    if (catalogPage && catalogDirty && (resolvedPage !== page || switchingCompetition) && !await confirmAction({ title: 'ออกจากหน้านี้?', message: 'มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก', confirmLabel: 'ออกจากหน้า', tone: 'danger' })) return false;
    if (resolvedPage !== "edit-application") {
      setPublicEditApplication(null);
      setPublicEditCredentials(null);
    }
    if (resolvedPage === "admin-review") {
      setAdminReviewNavigation((current) => {
        const keepCurrent = page === "admin-application-edit" || (page === "admin-review" && reviewSource === undefined && options?.reviewStatus === undefined && !applicationId);
        const nextSource = reviewSource !== undefined
          ? reviewSource
          : applicationId
            ? "all"
            : (keepCurrent ? current.source : "all");
        const nextStatus = options?.reviewStatus !== undefined
          ? options.reviewStatus
          : applicationId
            ? "all"
            : (keepCurrent ? current.status : "pending");
        return {
          source: nextSource,
          status: nextStatus,
          revision: current.revision + 1,
        };
      });
    }
    setSelectedAdminCompetitionId(resolvedPage === "admin-round" ? competitionId : "");
    if (applicationId !== undefined) setActiveApplicationId(applicationId || "");
    else if (resolvedPage === "edit-verify") setActiveApplicationId("");
    setPage(resolvedPage);
    setMenuOpen(false);
    const isAdminTarget = resolvedPage.startsWith("admin-");
    const resolvedApplicationId = applicationId !== undefined
      ? applicationId
      : (resolvedPage === "application-detail" || resolvedPage === "edit-application" || resolvedPage === "admin-review" || resolvedPage === "admin-application-edit" || resolvedPage === "slip-upload" ? activeApplicationId : "");
    const baseTargetUrl = routeUrlFor(resolvedPage, resolvedApplicationId);
    const searchSuffix = options?.search ? (options.search.startsWith("?") ? options.search : `?${options.search}`) : "";
    const targetUrl = `${baseTargetUrl}${searchSuffix}`;
    setTempInviteToken(new URLSearchParams(searchSuffix).get("invite") || "");
    setAdminPortalPath(isAdminTarget);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== targetUrl) window.history.pushState(null, "", targetUrl);
    if (!options.preserveScroll) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }

  function startApplication() {
    setPersona("candidate");
    navigate("apply-heat");
  }

  function notify(message) {
    setToast(message);
    setToastSequence((sequence) => sequence + 1);
  }

  function signInWithGoogleDemo() {
    if (BACKEND_ENABLED) {
      window.location.assign(`/api/auth/google/start?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }
    signInForHomePreview();
  }

  function signInForHomePreview() {
    if (BACKEND_ENABLED) return;
    setPersona("coordinator");
    setAuthProfile(demoGoogleProfile);
  }

  function signInForRegistration(source) {
    if (!BACKEND_ENABLED) {
      signInForHomePreview();
      return;
    }
    const returnTo = `${routeUrlFor("apply-heat")}?registration=${encodeURIComponent(source)}`;
    window.location.assign(`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`);
  }

  function signInAdmin() {
    if (!BACKEND_ENABLED) {
      notify("โปรดตั้งค่า VITE_BACKEND_ENABLED=true เพื่อเปิดใช้งานระบบหลังบ้าน");
      return;
    }
    const returnTo = routeUrlFor("admin-home");
    window.location.assign(`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`);
  }

  async function signOut() {
    if (BACKEND_ENABLED) {
      try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }); }
      catch { notify('ไม่สามารถออกจากระบบได้ โปรดลองอีกครั้ง'); return; }
    }
    const wasAdminPortal = isAdminPortalPath();
    applicationDataRequests.current.applied = applicationDataRequests.current.started;
    setAuthProfile(null);
    setPersona("coordinator");
    if (BACKEND_ENABLED) setApplications([]);
    setAdminEditState(null);
    setOwnedResultState(null);
    setPublicEditApplication(null);
    setPublicEditCredentials(null);
    setActiveApplicationId("");
    setMenuOpen(false);
    if (wasAdminPortal) {
      setPage("admin-login");
      window.history.replaceState(null, "", ADMIN_PORTAL_PATH);
      setAdminPortalPath(true);
    } else {
      setPage("home");
      window.history.replaceState(null, "", routeUrlFor("home"));
      setAdminPortalPath(false);
    }
    notify(SIGNED_OUT_NOTICE);
  }

  function updateApplication(id, updates) {
    setApplications((current) => current.map((item) => item.id === id ? { ...item, ...updates } : item));
  }

  function saveAdminApplication(id, updates) {
    if (BACKEND_ENABLED) {
      return (async () => {
        const response = await fetch(`/api/admin/applications/${encodeURIComponent(id)}`, {
          method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(updates.adminEditPayload),
        });
        const responseText = await response.text().catch(() => '');
        let body = {};
        try { body = responseText ? JSON.parse(responseText) : {}; } catch { body = { message: responseText.slice(0, 240) }; }
        if (!response.ok) {
          const errorMessage = body.error || body.message || '';
          const missingRoute = response.status === 404 && (/^not found$/i.test(errorMessage) || /Route PATCH .* not found/i.test(errorMessage));
          if (missingRoute) throw new Error('Portal API ยังไม่รองรับการแก้ไขใบสมัคร โปรดเริ่ม Portal API ใหม่แล้วเปิดหน้าเครื่องมือผู้ดูแลระบบอีกครั้ง');
          if (response.status === 404) throw new Error(/application not found/i.test(errorMessage)
            ? 'ไม่พบใบสมัครนี้ในฐานข้อมูลที่กำลังเชื่อมต่อ · โหลดรายการใบสมัครใหม่แล้วดำเนินการอีกครั้ง'
            : `ไม่พบข้อมูลสำหรับบันทึก (HTTP 404)${errorMessage ? ` · ${errorMessage}` : ''}`);
          if (response.status === 401 || response.status === 403) throw new Error(`ไม่มีสิทธิ์บันทึกหรือหมดเวลาเข้าสู่ระบบ · ${errorMessage || `HTTP ${response.status}`}`);
          throw new Error(errorMessage || `บันทึกการแก้ไขไม่สำเร็จ (HTTP ${response.status})`);
        }
        setAdminEditState(null);
        notify(body.result?.additionalDue ? `บันทึกข้อมูลแล้ว · ยอดชำระเพิ่มเติม ${fmtAdminMoney(body.result.additionalDue)}` : 'บันทึกการแก้ไขใบสมัครแล้ว');
        navigate('admin-review', id);
      })();
    }
    const current = applications.find((item) => item.id === id);
    if (!current) return;
    const next = { ...current, ...updates };
    const displayCompetitions = (application) => (application.competitions || []).map((item) => `${item.short || item.name} (${item.grade || "ไม่ระบุชั้น"} · ${getApplicationCompetitionFormat(application, item) === "Online" ? `Online Exam · ${getApplicationCompetitionExamEmail(application, item) || "ไม่มีอีเมล"}` : "Paper-Based"} · ${getApplicationCompetitionCenter(application, item) || "—"})`).join(", ") || "ไม่มีรายการ";
    const displayAddress = (information = {}) => [information.address1, information.address2, information.city, information.province, information.postalCode].filter(Boolean).join(" ") || "—";
    const fields = [
      ["ชื่อภาษาอังกฤษ", current.candidate, next.candidate],
      ["โรงเรียน", current.school, next.school],
      ["อีเมลติดต่อ", current.contactEmail, next.contactEmail],
      ["หมายเลขโทรศัพท์", getApplicationPhone(current), getApplicationPhone(next)],
      ["ที่อยู่", displayAddress(current.studentInformation), displayAddress(next.studentInformation)],
      ["รายการสอบและรายละเอียด", displayCompetitions(current), displayCompetitions(next)],
      ["รูปแบบสอบ", getApplicationFormatSummary(current), getApplicationFormatSummary(next)],
      ["ศูนย์สอบ", getApplicationCenterSummary(current), getApplicationCenterSummary(next)],
      ["อีเมลเข้าสอบ Online", current.examEmail, next.examEmail],
      ["ค่าสมัครสอบ", fmtAdminMoney(current.registrationFee), fmtAdminMoney(next.registrationFee)],
      ["ส่วนต่างที่ไม่คืน/ไม่นำไปหัก", fmtAdminMoney(current.nonRefundableAdjustment), fmtAdminMoney(next.nonRefundableAdjustment)],
      ["ยอดชำระรวม", fmtAdminMoney(current.totalPayment), fmtAdminMoney(next.totalPayment)],
    ];
    const changes = fields.filter(([, oldValue, newValue]) => oldValue !== newValue).map(([label, oldValue, newValue]) => ({ label, oldValue: oldValue || "—", newValue: newValue || "—" }));
    if (updates.additionalSlipFileName && updates.additionalSlipFileName !== current.additionalSlipFileName) changes.push({ label: "หลักฐานการชำระเงินเพิ่มเติม", oldValue: current.additionalSlipFileName || "ไม่มีไฟล์", newValue: updates.additionalSlipFileName });
    if (!changes.length) { notify("ไม่มีข้อมูลที่เปลี่ยนแปลง"); return; }
    const at = new Intl.DateTimeFormat("th-TH", { calendar: "gregory", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());
    const entry = { id: `audit-${Date.now()}`, editor: "ผู้ดูแลระบบ · Aommy", at, changes };
    updateApplication(id, { ...updates, phoneLast4: (updates.phone || "").replace(/\D/g, "").slice(-4), changeHistory: [entry, ...(current.changeHistory || [])] });
    notify("บันทึกตัวอย่างการแก้ไขแล้ว · ระบบบันทึกผู้แก้ไข เวลา และค่าก่อนและหลังแก้ไข");
    navigate("admin-review", id);
  }

  function updateExam(id, updates) {
    setExamCatalog((current) => current.map((exam) => exam.id === id ? { ...exam, ...updates } : exam));
  }

  function applyLoadedCatalog(catalog) {
    setExamCatalog(catalog.exams);
    setProgressionResultsPublished(Boolean(catalog.progressionResultsPublished));
    setCompetitionCatalog(catalog.competitions || DEFAULT_COMPETITION_CATALOG);
    setGradeCatalog(catalog.grades.map((grade) => grade.label));
    setGradeCatalogEntries(catalog.grades);
    setCenterCatalog(catalog.centers);
    setCenterPosterVersion(catalog.centerPosterVersion || null);
    setFinalShirtImages(catalog.finalShirtImages || {});
    setPastPaperCatalog(catalog.pastPapers);
    setPaymentAccounts(catalog.paymentAccounts);
    setCatalogRevision(Number(catalog.revision || 1));
    setSavedCatalogSnapshot({
      exams: catalog.exams,
      competitions: catalog.competitions || DEFAULT_COMPETITION_CATALOG,
      grades: catalog.grades.map((grade) => grade.label),
      centers: catalog.centers,
      pastPapers: catalog.pastPapers,
      paymentAccounts: catalog.paymentAccounts,
    });
    lastFailedCatalogSignatureRef.current = "";
    setAutoSaveRequested(false);
    setCatalogSaveState({ status: "idle", error: "" });
  }

  async function reloadAdminCatalog() {
    if (!BACKEND_ENABLED) return false;
    try {
      const response = await fetch('/api/catalog', { credentials: 'same-origin' });
      const catalog = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(catalog.error || 'ไม่สามารถโหลดข้อมูลล่าสุดได้');
      applyLoadedCatalog(catalog);
      notify('โหลดข้อมูลแค็ตตาล็อกล่าสุดแล้ว');
      return true;
    } catch (error) {
      notify(error?.message || 'ไม่สามารถโหลดข้อมูลล่าสุดได้');
      return false;
    }
  }

  function catalogIfMatchHeader() {
    return { 'content-type': 'application/json', 'If-Match': `"catalog-rev-${catalogRevision}"` };
  }

  async function setExamManualClosed(id, manualClosed) {
    if (!BACKEND_ENABLED) {
      const today = getBangkokTodayISO();
      setExamCatalog((current) => current.map((exam) => exam.id === id ? {
        ...exam,
        finalManuallyClosed: manualClosed,
        isOpen: !manualClosed && Boolean(exam.openDate && exam.closeDate && exam.openDate <= today && today <= exam.closeDate),
      } : exam));
      return true;
    }
    const response = await fetch(`/api/admin/exams/${encodeURIComponent(id)}`, {
      method: 'PATCH', credentials: 'same-origin', headers: catalogIfMatchHeader(),
      body: JSON.stringify({ manualClosed, expectedRevision: catalogRevision }),
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 409 || response.status === 412 || response.status === 428) {
      const message = result.error || 'ข้อมูลมีการเปลี่ยนแปลงโดยผู้ดูแลระบบท่านอื่น โปรดโหลดข้อมูลล่าสุดก่อนบันทึกใหม่';
      setCatalogSaveState({ status: 'conflict', error: message, examId: id });
      throw new Error(message);
    }
    if (!response.ok) throw new Error(result.error || 'บันทึกสถานะรายการสอบไม่สำเร็จ');
    if (result.revision) setCatalogRevision(Number(result.revision));
    const today = getBangkokTodayISO();
    setExamCatalog((current) => current.map((exam) => exam.id === id ? {
      ...exam,
      ...result.exam,
      finalManuallyClosed: manualClosed,
      isOpen: !manualClosed && Boolean(exam.openDate && exam.closeDate && exam.openDate <= today && today <= exam.closeDate),
    } : exam));
    setSavedCatalogSnapshot((current) => current ? { ...current, exams: current.exams.map((item) => item.id === id ? { ...item, ...result.exam } : item) } : current);
    return result.exam;
  }

  async function saveAdminPaymentAccounts(options = {}) {
    if (!BACKEND_ENABLED) { notify("โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล"); return false; }
    if (catalogSaveInFlightRef.current) return false;
    const silent = options?.silent === true;
    const attemptedSignature = paymentAccountsSignature;
    catalogSaveInFlightRef.current = true;
    lastFailedCatalogSignatureRef.current = "";
    setCatalogSaveState({ status: "saving", error: "" });
    const selectedHeatId = paymentAccounts.find((account) => account.active !== false && account.showInHeatForm)?.id || "";
    const selectedFinalId = paymentAccounts.find((account) => account.active !== false && account.showInFinalForm)?.id || "";
    const normalizedPaymentAccounts = paymentAccounts.map((account) => {
      const showInHeatForm = Boolean(selectedHeatId && account.id === selectedHeatId);
      const showInFinalForm = Boolean(selectedFinalId && account.id === selectedFinalId);
      return {
        ...account,
        showInHeatForm,
        showInFinalForm,
        showInForm: Boolean(showInHeatForm || showInFinalForm),
      };
    });
    try {
      const response = await fetch('/api/admin/payment-accounts', {
        method: 'PUT', credentials: 'same-origin', headers: catalogIfMatchHeader(),
        body: JSON.stringify({ paymentAccounts: normalizedPaymentAccounts, expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลบัญชีรับเงินหรือแค็ตตาล็อกมีการเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุดใหม่";
        lastFailedCatalogSignatureRef.current = attemptedSignature;
        setCatalogSaveState({ status: "conflict", error: message });
        if (!silent) notify(message);
        return false;
      }
      if (!response.ok) throw new Error(result.error || "บันทึกบัญชีรับชำระเงินไม่สำเร็จ");
      if (result.revision) setCatalogRevision(Number(result.revision));
      if (latestPaymentAccountsSignatureRef.current === attemptedSignature) {
        setPaymentAccounts(result.paymentAccounts);
      }
      setSavedCatalogSnapshot((current) => current ? { ...current, paymentAccounts: result.paymentAccounts } : current);
      setCatalogSaveState({ status: "saved", error: "" });
      if (!silent) notify("บันทึกบัญชีรับชำระเงินแล้ว");
      return true;
    } catch (error) {
      const message = error?.message || "บันทึกบัญชีรับชำระเงินไม่สำเร็จ";
      lastFailedCatalogSignatureRef.current = attemptedSignature;
      setCatalogSaveState({ status: "error", error: message });
      if (!silent) notify(message);
      return false;
    } finally { catalogSaveInFlightRef.current = false; }
  }

  async function saveAdminCatalogOptions(options = {}) {
    if (!BACKEND_ENABLED) { notify("โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล"); return false; }
    if (catalogSaveInFlightRef.current) return false;
    const silent = options?.silent === true;
    const attemptedSignature = generalOptionsSignature;
    catalogSaveInFlightRef.current = true;
    lastFailedCatalogSignatureRef.current = "";
    setCatalogSaveState({ status: "saving", error: "" });
    try {
      const response = await fetch('/api/admin/catalog/options', {
        method: 'PUT', credentials: 'same-origin', headers: catalogIfMatchHeader(),
        body: JSON.stringify({ competitions: competitionCatalog, centers: centerCatalog, pastPapers: pastPaperCatalog, expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลแค็ตตาล็อกมีการเปลี่ยนแปลงโดยผู้ดูแลระบบท่านอื่น โปรดโหลดข้อมูลล่าสุดใหม่";
        lastFailedCatalogSignatureRef.current = attemptedSignature;
        setCatalogSaveState({ status: "conflict", error: message });
        if (!silent) notify(message);
        return false;
      }
      if (!response.ok) throw new Error(result.error || "บันทึกข้อมูลตั้งต้นไม่สำเร็จ");
      const catalog = result.catalog;
      setCatalogRevision(Number(catalog.revision || catalogRevision + 1));
      setGradeCatalogEntries(catalog.grades);
      if (latestGeneralSignatureRef.current === attemptedSignature) {
        setCompetitionCatalog(catalog.competitions || []);
        setGradeCatalog(catalog.grades.map((grade) => grade.label));
        setCenterCatalog(catalog.centers);
        setPastPaperCatalog(catalog.pastPapers);
        setAutoSaveRequested(false);
      }
      setSavedCatalogSnapshot((current) => ({
        exams: current?.exams || catalog.exams,
        competitions: catalog.competitions || [],
        grades: catalog.grades.map((grade) => grade.label),
        centers: catalog.centers,
        pastPapers: catalog.pastPapers,
        paymentAccounts: current?.paymentAccounts || catalog.paymentAccounts,
      }));
      setCatalogSaveState({ status: "saved", error: "" });
      if (!silent) notify("บันทึกข้อมูลตัวเลือกแล้ว");
      return true;
    } catch (error) {
      const message = error?.message || "บันทึกข้อมูลตั้งต้นไม่สำเร็จ";
      lastFailedCatalogSignatureRef.current = attemptedSignature;
      setCatalogSaveState({ status: "error", error: message });
      if (!silent) notify(message);
      return false;
    } finally { catalogSaveInFlightRef.current = false; }
  }

  async function deleteAdminCenter(centerId) {
    if (!BACKEND_ENABLED) { notify("โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล"); return; }
    if (catalogSaveInFlightRef.current || catalogDirty) {
      notify("กรุณาบันทึกการเปลี่ยนแปลงก่อนลบศูนย์สอบ");
      return;
    }
    catalogSaveInFlightRef.current = true;
    setCatalogSaveState({ status: "saving", error: "" });
    try {
      const { 'If-Match': revisionHeader } = catalogIfMatchHeader();
      const response = await fetch(`/api/admin/centers/${encodeURIComponent(centerId)}`, {
        method: "DELETE", credentials: "same-origin", headers: { 'If-Match': revisionHeader },
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 412 || response.status === 428) {
        const error = result.error || "กรุณาโหลดข้อมูลล่าสุดก่อนลบศูนย์สอบ";
        setCatalogSaveState({ status: "conflict", error });
        notify(error);
        return;
      }
      if (!response.ok) throw new Error(result.error || "ลบศูนย์สอบไม่สำเร็จ");
      setCatalogRevision(result.revision);
      setCenterCatalog((current) => current.filter((center) => center.id !== centerId));
      setSavedCatalogSnapshot((current) => current && ({
        ...current, centers: current.centers.filter((center) => center.id !== centerId),
      }));
      setCatalogSaveState({ status: "saved", error: "" });
      notify("ลบศูนย์สอบแล้ว");
    } catch (error) {
      const message = error?.message || "ลบศูนย์สอบไม่สำเร็จ";
      setCatalogSaveState({ status: "error", error: message });
      notify(message);
    } finally {
      catalogSaveInFlightRef.current = false;
    }
  }

  async function saveAdminCatalog(options = {}) {
    if (paymentAccountsDirty && generalOptionsDirty) {
      const okAccounts = await saveAdminPaymentAccounts({ ...options, silent: true });
      if (!okAccounts) return false;
      return saveAdminCatalogOptions(options);
    }
    if (paymentAccountsDirty) return saveAdminPaymentAccounts(options);
    return saveAdminCatalogOptions(options);
  }

  async function createAdminYearlyRounds({ competitionId, year }) {
    if (!BACKEND_ENABLED) return { ok: false, error: "โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล" };
    if (catalogSaveInFlightRef.current) return { ok: false, error: "กำลังบันทึกข้อมูลอื่นอยู่ กรุณารอสักครู่" };
    catalogSaveInFlightRef.current = true;
    setCatalogSaveState({ status: "saving", error: "" });
    try {
      const response = await fetch("/api/admin/exams/yearly", {
        method: "POST",
        credentials: "same-origin",
        headers: catalogIfMatchHeader(),
        body: JSON.stringify({ competitionId, year, expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลแค็ตตาล็อกมีการเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุดใหม่";
        setCatalogSaveState({ status: "conflict", error: message });
        notify(message);
        return { ok: false, error: message };
      }
      if (!response.ok) throw new Error(result.error || "สร้างรายการสอบประจำปีไม่สำเร็จ");
      if (result.revision) setCatalogRevision(Number(result.revision));
      setExamCatalog(result.exams);
      setSavedCatalogSnapshot((current) => current ? { ...current, exams: result.exams } : current);
      setCatalogSaveState({ status: "saved", error: "" });
      const createdCount = result.createdRoundIds?.length || 0;
      const existingCount = result.existingRoundIds?.length || 0;
      notify(createdCount
        ? `เตรียมรอบสอบใหม่ ${createdCount} รอบเป็นร่างแล้ว${existingCount ? ` (รักษาข้อมูลเดิม ${existingCount} รอบ)` : ""}`
        : `ปีการศึกษา ${year} มีรอบสอบครบแล้ว (รักษาข้อมูลเดิมทั้งหมด)`);
      return { ok: true, ...result };
    } catch (error) {
      const message = error?.message || "สร้างรายการสอบประจำปีไม่สำเร็จ";
      setCatalogSaveState({ status: "error", error: message });
      return { ok: false, error: message };
    } finally {
      catalogSaveInFlightRef.current = false;
    }
  }

  function handleRoundShirtImagesChange(roundId, nextImages) {
    setExamCatalog((current) => current.map((item) => item.id === roundId ? { ...item, shirtImages: nextImages } : item));
    setSavedCatalogSnapshot((current) => current ? { ...current, exams: current.exams.map((item) => item.id === roundId ? { ...item, shirtImages: nextImages } : item) } : current);
  }

  async function saveAdminCompetitionPastPapers({ competitionId, year = null, selectedPastPaperIds = [], excludedPastPaperIds = [] }) {
    if (!BACKEND_ENABLED) return { ok: false, error: "โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล" };
    if (catalogSaveInFlightRef.current) return { ok: false, error: "กำลังบันทึกข้อมูลอื่นอยู่ กรุณารอสักครู่" };
    catalogSaveInFlightRef.current = true;
    setCatalogSaveState({ status: "saving", error: "" });
    try {
      const response = await fetch(`/api/admin/competitions/${encodeURIComponent(competitionId)}/past-papers`, {
        method: "PUT",
        credentials: "same-origin",
        headers: catalogIfMatchHeader(),
        body: JSON.stringify({ year: year || null, selectedPastPaperIds, excludedPastPaperIds, expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลแค็ตตาล็อกมีการเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุดใหม่";
        setCatalogSaveState({ status: "conflict", error: message });
        notify(message);
        return { ok: false, error: message };
      }
      if (!response.ok) throw new Error(result.error || "บันทึกการตั้งค่าข้อสอบเก่าไม่สำเร็จ");
      const catalog = result.catalog;
      if (catalog) {
        if (catalog.revision) setCatalogRevision(Number(catalog.revision));
        setExamCatalog(catalog.exams || []);
        setCompetitionCatalog(catalog.competitions || []);
        setSavedCatalogSnapshot((current) => current
          ? { ...current, exams: catalog.exams || current.exams, competitions: catalog.competitions || current.competitions }
          : current);
      } else if (result.revision) {
        setCatalogRevision(Number(result.revision));
      }
      setCatalogSaveState({ status: "saved", error: "" });
      notify("บันทึกการตั้งค่าข้อสอบเก่าแล้ว");
      return { ok: true, catalog };
    } catch (error) {
      const message = error?.message || "บันทึกการตั้งค่าข้อสอบเก่าไม่สำเร็จ";
      setCatalogSaveState({ status: "error", error: message });
      notify(message);
      return { ok: false, error: message };
    } finally {
      catalogSaveInFlightRef.current = false;
    }
  }

  async function saveAdminExam(id, customPatch = null) {
    if (!BACKEND_ENABLED || catalogSaveInFlightRef.current) return { ok: false, error: "ไม่สามารถบันทึกขณะนี้ได้" };
    const exam = examCatalog.find((item) => item.id === id);
    if (!exam) return { ok: false, error: "ไม่พบรอบสอบที่ต้องการแก้ไข" };
    catalogSaveInFlightRef.current = true;
    setCatalogSaveState({ status: "saving", error: "", examId: id });
    const patch = customPatch
      ? { expectedRevision: catalogRevision, ...customPatch }
      : {
        expectedRevision: catalogRevision,
        title: exam.title,
        openDate: exam.openDate || null,
        closeDate: exam.closeDate || null,
        editCloseDate: exam.editCloseDate || null,
        examDate: exam.examDate || null,
        examStartTime: exam.examStartTime || null,
        examEndTime: exam.examEndTime || null,
        finalConfirmCloseDate: exam.finalConfirmCloseDate || null,
        venueName: exam.venueName || null,
        accent: exam.accent || null,
        logoDataUrl: exam.logoDataUrl || "",
        description: exam.description || "",
        ...(getExamRoundType(exam) === "HEAT" ? { prices: exam.prices || { paperBased: 0, onlineExam: 0 }, centerIds: exam.centerIds || [] } : { packagePrices: exam.packagePrices, guestPrice: exam.guestPrice }),
      };
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(id)}`, {
        method: "PATCH", credentials: "same-origin", headers: catalogIfMatchHeader(), body: JSON.stringify(patch),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลรอบสอบหรือแค็ตตาล็อกมีการเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุดใหม่";
        setCatalogSaveState({ status: response.status === 412 || result.code === "CATALOG_REVISION_CONFLICT" ? "conflict" : "error", error: message, examId: id });
        notify(message);
        return { ok: false, error: message };
      }
      if (!response.ok) throw new Error(result.error || "บันทึกรายการสอบไม่สำเร็จ");
      if (!result.exam) throw new Error("ไม่พบข้อมูลรายการสอบหลังบันทึก");
      if (result.revision) setCatalogRevision(Number(result.revision));
      const nextExams = Array.isArray(result.exams)
        ? result.exams
        : examCatalog.map((item) => item.id === id ? result.exam : item);
      const nextComps = Array.isArray(result.competitions) ? result.competitions : null;
      setExamCatalog(nextExams);
      if (nextComps) setCompetitionCatalog(nextComps);
      setSavedCatalogSnapshot((current) => current
        ? { ...current, exams: nextExams, ...(nextComps ? { competitions: nextComps } : {}) }
        : current);
      setCatalogSaveState({ status: "saved", error: "" });
      const actionLabels = {
        save_draft: "บันทึกร่างรอบสอบแล้ว (ยังไม่เปิดรับสมัคร)",
        confirm_schedule: "ยืนยันกำหนดการรอบสอบแล้ว",
        open_now: "เปิดรับสมัครรอบสอบทันทีแล้ว",
        close_now: "ปิดรับสมัครรอบสอบแล้ว",
        reopen: "เปิดรับสมัครต่อแล้ว",
        save_past_papers: "บันทึกการตั้งค่าข้อสอบเก่าของรอบนี้แล้ว",
      };
      notify(actionLabels[patch.action] || `บันทึก ${exam.title} ${exam.round || ""} แล้ว`);
      return { ok: true, exam: result.exam };
    } catch (error) {
      const message = error?.message || "บันทึกรายการสอบไม่สำเร็จ";
      setCatalogSaveState({ status: "error", error: message, examId: id });
      notify(message);
      return { ok: false, error: message };
    } finally { catalogSaveInFlightRef.current = false; }
  }

  async function createAdminExams(newExams) {
    if (!BACKEND_ENABLED) {
      newExams.forEach((exam) => addExam(exam));
      return true;
    }
    if (catalogSaveInFlightRef.current) return false;
    catalogSaveInFlightRef.current = true;
    setCatalogSaveState({ status: "saving", error: "" });
    try {
      const response = await fetch('/api/admin/exams', {
        method: 'POST', credentials: 'same-origin', headers: catalogIfMatchHeader(),
        body: JSON.stringify({ exams: newExams, expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลแค็ตตาล็อกมีการเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุดใหม่";
        setCatalogSaveState({ status: "conflict", error: message });
        notify(message);
        return false;
      }
      if (!response.ok) throw new Error(result.error || "เพิ่มรายการสอบไม่สำเร็จ");
      if (result.revision) setCatalogRevision(Number(result.revision));
      setExamCatalog(result.exams);
      setSavedCatalogSnapshot((current) => current ? { ...current, exams: result.exams } : current);
      setCatalogSaveState({ status: "saved", error: "" });
      return true;
    } catch (error) {
      const message = error?.message || "เพิ่มรายการสอบไม่สำเร็จ";
      setCatalogSaveState({ status: "error", error: message });
      notify(message);
      return false;
    } finally { catalogSaveInFlightRef.current = false; }
  }

  async function archiveAdminExam(id) {
    if (!BACKEND_ENABLED) {
      removeExam(id);
      return true;
    }
    if (catalogSaveInFlightRef.current) return false;
    catalogSaveInFlightRef.current = true;
    setCatalogSaveState({ status: "saving", error: "" });
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(id)}`, {
        method: 'DELETE', credentials: 'same-origin', headers: { 'If-Match': `"catalog-rev-${catalogRevision}"` },
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || response.status === 412 || response.status === 428) {
        const message = result.error || "ข้อมูลแค็ตตาล็อกมีการเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุดใหม่";
        setCatalogSaveState({ status: "conflict", error: message });
        notify(message);
        return false;
      }
      if (!response.ok) throw new Error(result.error || "ลบรายการสอบไม่สำเร็จ");
      if (result.revision) setCatalogRevision(Number(result.revision));
      setExamCatalog((current) => current.filter((exam) => exam.id !== id));
      setSavedCatalogSnapshot((current) => current ? { ...current, exams: current.exams.filter((exam) => exam.id !== id) } : current);
      setCatalogSaveState({ status: "saved", error: "" });
      return true;
    } catch (error) {
      const message = error?.message || "ลบรายการสอบไม่สำเร็จ";
      setCatalogSaveState({ status: "error", error: message });
      notify(message);
      return false;
    } finally { catalogSaveInFlightRef.current = false; }
  }

  function addExam(exam) {
    setExamCatalog((current) => [...current, exam]);
  }

  function removeExam(id) {
    setExamCatalog((current) => current.filter((exam) => exam.id !== id));
  }

  useEffect(() => {
    if (!detailBatchId || !hasPendingSchoolEmail) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshApplicationData(controller.signal).catch(() => {});
    }, 5000);
    const stop = window.setTimeout(() => window.clearInterval(timer), 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [detailBatchId, hasPendingSchoolEmail, refreshApplicationData]);

  async function refreshApplicationsAfterAdminMutation() {
    if (page === 'admin-review') {
      setReviewMutationVersion((value) => value + 1);
      return '';
    }
    try {
      await refreshApplicationData();
      return "";
    } catch {
      return " · บันทึกข้อมูลแล้ว แต่ไม่สามารถโหลดรายการล่าสุดได้ โปรดรีเฟรชหน้า";
    }
  }

  async function submitApplication(values) {
    const applicants = values.batchApplications?.length ? values.batchApplications : [values];
    if (BACKEND_ENABLED) {
      try {
        const toCandidatePayload = (applicant) => {
          const examYear = applicant.examYear || values.examYear || getActiveExamYear(examCatalog, applicant.kind === "Final" ? "FINAL" : "HEAT");
          const roundType = applicant.roundType || (applicant.kind === "Final" ? "FINAL" : "HEAT");
          const items = (applicant.examListings || []).map((listing) => {
            const round = getApplicationExamRound(examCatalog, listing, examYear, roundType);
            const grade = gradeCatalogEntries.find((item) => item.label === listing.grade);
            if (!round || !grade) throw new Error(`ไม่พบข้อมูลรอบสอบหรือระดับชั้นของ ${listing.short || listing.name}`);
            return {
              roundId: round.id,
              gradeId: grade.id,
              format: normalizeExamFormat(listing.format) === "Online" ? "online" : "paper",
              centerId: listing.centerId,
              ...(applicant.kind === "Final" ? {packageCode:listing.packageCode,shirtSize:listing.shirtSize,guests:listing.guests || []} : {}),
              ...(normalizeExamFormat(listing.format) === "Online" ? { examEmail: listing.examEmail || applicant.examEmail || "" } : {}),
            };
          });
          const information = applicant.studentInformation || applicant;
          const school = applicant.school || (information.schoolName === "Other" ? information.certificateSchoolName : information.schoolName) || "";
          return {
            applicant: {
              firstNameEn: information.firstName || applicant.firstName || "",
              middleNameEn: information.middleName || applicant.middleName || "",
              lastNameEn: information.lastName || applicant.lastName || "",
              firstNameTh: information.thaiFirstName || applicant.thaiFirstName || "",
              lastNameTh: information.thaiLastName || applicant.thaiLastName || "",
              gender: information.gender || applicant.gender || "",
              certificateSchoolName: information.certificateSchoolName || applicant.certificateSchoolName || "",
              dateOfBirth: information.dateOfBirth || applicant.dateOfBirth || "",
              schoolName: school,
              contactEmail: applicant.contactEmail || information.email || applicant.email || "",
              contactPhone: information.phone || applicant.phone || "",
              address: {
                address1: information.address1 || applicant.address1 || "",
                address2: information.address2 || applicant.address2 || "",
                city: information.city || applicant.city || "",
                province: information.province || applicant.province || "",
                postalCode: information.postalCode || applicant.postalCode || "",
              },
            },
            items,
            pastPaperIds: (applicant.pastPaperSelections || []).map((paper) => paper.id),
            marketingConsent: Boolean(applicant.marketingConsent ?? values.schoolBatch?.marketingConsent),
            ...(applicant.sourceHeatId ? { sourceHeatApplicationId: applicant.sourceHeatId } : {}),
            ...(applicant.sourceApplicationItemId ? { sourceApplicationItemId: applicant.sourceApplicationItemId } : {}),
            ...(applicant.tempLinkToken || values.tempLinkToken ? { tempLinkToken: applicant.tempLinkToken || values.tempLinkToken } : {}),
          };
        };
        const slipFile = values.schoolBatch?.paymentSlipFile || applicants[0]?.slipFile;
        if (!slipFile?.dataUrl) throw new Error("โปรดแนบหลักฐานการชำระเงินก่อนส่งใบสมัคร");
        const slipInput = { source: slipFile, kind: "slip", fileName: slipFile.name || values.schoolBatch?.paymentSlipFileName || "payment-slip", mimeType: slipFile.type, dataBase64: slipFile.dataUrl.split(",")[1] || "" };
        const candidates = applicants.map(toCandidatePayload);
        const fields = values.schoolBatch
          ? { schoolName: applicants[0]?.school || applicants[0]?.studentInformation?.schoolName || "", source: values.schoolBatch.source || "manual", applicants: candidates }
          : { ...candidates[0], source: applicants[0].kind === "Final" ? "final" : applicants[0].source || "self" };
        const photos = applicants.map(({ certificatePhoto }) => certificatePhoto && { ...certificatePhoto, source: certificatePhoto, kind: "photo" });
        const files = [slipInput, ...photos];
        const attempt = await prepareFileSubmission(submitAttempt, { ...fields, registrationDraftKey: values.registrationDraftKey, ownerId: authProfile?.id }, files);
        const [slip, ...photoReferences] = attempt.files;
        const withPhoto = (candidate, index) => photoReferences[index] ? { ...candidate, certificatePhoto: photoReferences[index] } : candidate;
        const body = values.schoolBatch ? { ...fields, applicants: candidates.map(withPhoto), slip } : { ...withPhoto(fields, 0), slip };
        const endpoint = values.schoolBatch ? '/api/school-batches/submit' : '/api/applications/submit';
        const request = {
          method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'idempotency-key': attempt.key },
          body: JSON.stringify({ ...body, registrationDraftKey: values.registrationDraftKey }),
        };
        const response = attempt.staged ? await postQueuedRegistration(`${endpoint}/queue`, request) : await fetch(endpoint, request);
        const result = await response.json().catch(() => ({}));
        if (["STAGED_UPLOAD_EXPIRED", "STAGED_UPLOAD_MISSING"].includes(result.code)) {
          forgetRegistrationUploads(files);
          submitAttempt.current = null;
        }
        if (!response.ok) {
          if (response.status === 409 && result.existingApplicationId) {
            await refreshApplicationData();
            setActiveApplicationId(result.existingApplicationId);
            setPersona(values.schoolBatch ? "coordinator" : "candidate");
            notify("พบใบสมัครสำหรับรายการนี้แล้ว ระบบกำลังเปิดใบสมัครเดิม");
            navigate("application-detail", result.existingApplicationId);
            return { ok: true };
          }
          throw new Error(result.error || "ส่งใบสมัครไม่สำเร็จ");
        }
        if (response.status === 202 && result.receipt?.id) {
          submitAttempt.current = null;
          navigate("registration-receipt", result.receipt.id);
          return { ok: true };
        }
        const firstId = values.schoolBatch ? result.batch?.applicationIds?.[0] : result.application?.id;
        if (!firstId) throw new Error("ส่งใบสมัครแล้ว แต่ระบบไม่ส่งเลขอ้างอิงกลับมา");
        submitAttempt.current = null;
        const savedApplications = await refreshApplicationData().catch(() => []);
        setActiveApplicationId(firstId);
        setPersona(values.schoolBatch ? "coordinator" : "candidate");
        notify(values.schoolBatch ? `ส่งใบสมัคร ${result.batch.applicationIds.length} คนและบันทึกลงฐานข้อมูลแล้ว · ยอดรวม ฿${Number(result.batch.total || 0).toLocaleString()}` : "ส่งใบสมัครและบันทึกข้อมูลลงฐานข้อมูลเรียบร้อยแล้ว");
        navigate("application-detail", firstId);
        return { ok: true, applications: savedApplications };
      } catch (error) {
        const message = error?.message === "School name must be the same for all applicants in a batch"
          ? "ชื่อโรงเรียนในชุดใบสมัครต้องตรงกันทุกคน กรุณาตรวจชื่อโรงเรียนของผู้สมัครแต่ละคน"
          : error?.message || "ส่งใบสมัครไม่สำเร็จ กรุณาดำเนินการอีกครั้ง";
        notify(message);
        return { ok: false, error: message };
      }
    }
    notify("โหมดตัวอย่างเป็นแบบอ่านอย่างเดียว ระบบไม่ได้บันทึกใบสมัคร");
    return { ok: false, error: "โหมดตัวอย่างเป็นแบบอ่านอย่างเดียว ระบบไม่ได้บันทึกใบสมัคร" };

  }

  async function saveApplication(id, form, publicCredentials = null) {
    const publicAccess = Boolean(publicCredentials);
    if (BACKEND_ENABLED) {
      try {
        const information = form.studentInformation || {};
        const profile = {
          firstNameEn: form.nameParts?.firstName || form.firstName || information.firstName || "",
          middleNameEn: information.middleName || "",
          lastNameEn: form.nameParts?.lastName || form.lastName || information.lastName || "",
          firstNameTh: information.thaiFirstName || "",
          lastNameTh: information.thaiLastName || "",
          schoolName: form.school || information.school || "",
          contactEmail: form.contactEmail || information.email || "",
          contactPhone: form.phone || information.phone || "",
          address: { address1: information.address1 || "", address2: information.address2 || "", city: information.city || "", province: information.province || "", postalCode: information.postalCode || "" },
        };
        const response = await fetch(publicAccess ? `/api/public/applications/${encodeURIComponent(id)}/profile` : `/api/applications/${encodeURIComponent(id)}/profile`, {
          method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(publicAccess ? { identity: publicCredentials, profile } : profile),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "บันทึกการแก้ไขไม่สำเร็จ");
        if (publicAccess) {
          setPublicEditApplication(result.application);
          setPublicEditCredentials({ candidateName: result.application.candidate, phoneLast4: result.application.phoneLast4 });
          notify("บันทึกการแก้ไขแล้ว โดยสถานะใบสมัครยังคงเดิม");
          return { ok: true };
        }
        await refreshApplicationData();
        notify("บันทึกการแก้ไขลงฐานข้อมูลแล้ว โดยสถานะการอนุมัติยังคงเดิม");
        return { ok: true };
      } catch (error) {
        const message = error?.message || "บันทึกการแก้ไขไม่สำเร็จ";
        notify(message);
        return { ok: false, error: message };
      }
    }
    const updatedApplication = { ...form, phoneLast4: form.phone.replace(/\D/g, "").slice(-4) };
    updateApplication(id, updatedApplication);
    if (publicAccess) {
      setPublicEditApplication((current) => current?.id === id ? { ...current, ...updatedApplication } : current);
      setPublicEditCredentials({ candidateName: updatedApplication.candidate, phoneLast4: updatedApplication.phoneLast4 });
      notify("บันทึกการแก้ไขแล้ว โดยสถานะใบสมัครยังคงเดิม");
      return { ok: true };
    }
    notify("บันทึกการแก้ไขแล้ว โดยสถานะใบสมัครยังคงเป็น “ยืนยันแล้ว”");
    return { ok: true };
  }

  async function saveCertificatePhoto(id, certificatePhoto) {
    if (!BACKEND_ENABLED) throw new Error("กรุณาเปิด backend ก่อนอัปโหลดรูปเกียรติบัตร");
    try {
      const response = await fetch(`/api/applications/${encodeURIComponent(id)}/certificate-photo`, {
        method: certificatePhoto ? "POST" : "DELETE",
        credentials: "same-origin",
        ...(certificatePhoto ? { headers: { "content-type": "application/json" }, body: JSON.stringify(certificatePhoto) } : {}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "บันทึกรูปเกียรติบัตรไม่สำเร็จ");
      await refreshApplicationData();
      notify(certificatePhoto ? "อัปโหลดภาพเกียรติบัตรไปยัง Google Drive เรียบร้อยแล้ว" : "ลบรูปเกียรติบัตรแล้ว");
      return result;
    } catch (error) {
      notify(error?.message || "บันทึกรูปเกียรติบัตรไม่สำเร็จ");
      throw error;
    }
  }

  async function saveShirtSizes(id, items) {
    if (!BACKEND_ENABLED) throw new Error("กรุณาเปิด backend ก่อนบันทึกไซซ์เสื้อ");
    const response = await fetch(`/api/applications/${encodeURIComponent(id)}/shirt-sizes`, {
      method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "บันทึกไซซ์เสื้อไม่สำเร็จ");
    await refreshApplicationData();
    return result;
  }

  async function approveApplication(id, paymentId = null, slipId = null, slipVersion = null) {
    const item = applications.find((entry) => entry.id === id);
    if (BACKEND_ENABLED) {
      try {
        const response = await fetch(`/api/admin/applications/${encodeURIComponent(id)}/review`, {
          method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            decision: 'approve',
            ...(paymentId ? { paymentId } : {}),
            ...(slipId ? { slipId } : {}),
            ...(Number.isInteger(slipVersion) && slipVersion >= 1 ? { slipVersion } : {}),
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status === 409) await refreshApplicationsAfterAdminMutation();
          throw new Error(result.error || 'อนุมัติใบสมัครไม่สำเร็จ');
        }
        const refreshWarning = await refreshApplicationsAfterAdminMutation();
        notify((result.paymentOnly ? 'ยืนยันยอดชำระเพิ่มแล้ว' : result.waitingPayments ? 'Portal API ยังใช้เงื่อนไขอนุมัติเวอร์ชันเก่า · กรุณารีสตาร์ต API แล้วดำเนินการอีกครั้ง' : 'อนุมัติใบสมัครแล้ว') + refreshWarning);
        return;
      } catch (error) {
        notify(error?.message || 'อนุมัติใบสมัครไม่สำเร็จ กรุณาดำเนินการอีกครั้ง');
        return;
      }
    }
    updateApplication(id, { status: "confirmed", canEdit: true });
    notify("อนุมัติใบสมัครแล้ว อีเมลแจ้งผลส่งไปยัง " + (item?.contactEmail || "อีเมลผู้เข้าสอบ"));
  }

  async function rejectApplication(id, reason) {
    if (reason?.trim().length > 240) { notify("โปรดระบุเหตุผลไม่เกิน 240 ตัวอักษร"); return false; }
    if (!BACKEND_ENABLED) { notify("โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล"); return false; }
    try {
      const response = await fetch(`/api/admin/applications/${encodeURIComponent(id)}/review`, {
        method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "reject", reason: reason?.trim() || "" }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่อนุมัติใบสมัครไม่สำเร็จ");
      const refreshWarning = await refreshApplicationsAfterAdminMutation();
      notify("บันทึกการไม่อนุมัติและเข้าคิวส่งอีเมลแจ้งผู้สมัครแล้ว" + refreshWarning);
      return true;
    } catch (error) { notify(error?.message || "ไม่อนุมัติใบสมัครไม่สำเร็จ"); return false; }
  }

  async function deleteAdminApplicationHandler(id, reason = "") {
    if (!BACKEND_ENABLED) { notify("โหมดตัวอย่างยังไม่ได้เชื่อมต่อฐานข้อมูล"); return false; }
    try {
      const response = await fetch(`/api/admin/applications/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: reason?.trim() || "" }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ลบใบสมัครไม่สำเร็จ");
      const refreshWarning = await refreshApplicationsAfterAdminMutation();
      notify("ลบใบสมัครออกจากรายการแล้ว (ไม่ถูกนำมาออกเลขประจำตัวสอบ)" + refreshWarning);
      return true;
    } catch (error) { notify(error?.message || "ลบใบสมัครไม่สำเร็จ"); return false; }
  }

  async function notifySlipIssue(id, issue, paymentId = null) {
    const item = applications.find((entry) => entry.id === id);
    if (BACKEND_ENABLED) {
      try {
        const response = await fetch(`/api/admin/applications/${encodeURIComponent(id)}/review`, {
          method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ decision: 'slip_issue', reason: issue, ...(paymentId ? { paymentId } : {}) }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'ไม่สามารถบันทึกปัญหาเกี่ยวกับหลักฐานการชำระเงินได้');
        const refreshWarning = await refreshApplicationsAfterAdminMutation();
        notify((result.emailRecipient === 'coordinator'
          ? 'บันทึกปัญหาเกี่ยวกับหลักฐานการชำระเงินแล้ว · สร้างลิงก์ใช้ครั้งเดียวและเข้าคิวแจ้งผู้ประสานงาน'
          : 'บันทึกปัญหาเกี่ยวกับหลักฐานการชำระเงินแล้ว · สร้างลิงก์ใช้ครั้งเดียวและเข้าคิวส่งอีเมล') + refreshWarning);
        return;
      } catch (error) {
        notify(error?.message || 'ไม่สามารถบันทึกปัญหาเกี่ยวกับหลักฐานการชำระเงินได้ กรุณาดำเนินการอีกครั้ง');
        return;
      }
    }
    updateApplication(id, { slipIssue: issue });
    notify("ส่งเทมเพลต “" + issue + "” พร้อมลิงก์อัปโหลดไปยัง " + (item?.contactEmail || "อีเมลผู้เข้าสอบ"));
  }

  async function generateHeatIds(examId) {
    const targetExam = examCatalog.find((exam) => exam.id === examId);
    if (!targetExam || getExamRoundType(targetExam) !== 'HEAT') return false;
    if (!BACKEND_ENABLED) { notify('โปรดเปิดใช้งานระบบหลังบ้านเพื่อสร้างเลขประจำตัวสอบและบันทึกลงฐานข้อมูล'); return false; }
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(examId)}/exam-numbers`, {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'สร้างเลขประจำตัวสอบไม่สำเร็จ');
      const refreshWarning = await refreshApplicationsAfterAdminMutation();
      notify(`สร้างเลขประจำตัวสอบ ${targetExam.title} ${targetExam.round || EXAM_ROUND_LABELS.HEAT} แล้ว · ใหม่ ${result.assigned} ราย · มีเลขเดิม ${result.alreadyAssigned} ราย${refreshWarning}`);
      return true;
    } catch (error) { notify(error?.message || 'สร้างเลขประจำตัวสอบไม่สำเร็จ'); return false; }
  }

  async function importFinalIds(target, fileName, rows) {
    if (!BACKEND_ENABLED) throw new Error('กรุณาเปิด backend เพื่อนำเข้าเลขประจำตัวสอบ');
    const response = await fetch(`/api/admin/exams/${encodeURIComponent(target.id)}/final-ids/draft`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fileName, rows }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'ไม่สามารถนำเข้าเลขประจำตัวสอบ Final ได้');
    notify(`บันทึกเลขประจำตัวสอบ Final ${result.workflow.rows.length} รายการเป็นฉบับร่างเรียบร้อยแล้ว`);
    return result.workflow;
  }

  async function resolveFinalIdRow(rowId, action, applicationItemId = '') {
    const response = await fetch(`/api/admin/final-id-import-rows/${encodeURIComponent(rowId)}/resolve`, {
      method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...(applicationItemId ? { applicationItemId } : {}) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'ไม่สามารถแก้ไขรายการจับคู่เลขประจำตัวสอบ Final ได้');
    return result.workflow;
  }

  async function saveFinalIds(target) {
    if (!target || !await confirmAction({ title: 'บันทึกเลขประจำตัวสอบรอบ Final?', message: `เลขประจำตัวสอบของ ${target.title} ปี ${formatGregorianCompetitionYear(target.year)} จะถูกบันทึกลงในใบสมัครที่จับคู่แล้ว`, confirmLabel: 'บันทึกเลขประจำตัวสอบ' })) return;
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(target.id)}/final-ids/apply`, {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'ไม่สามารถบันทึกเลขประจำตัวสอบ Final ได้');
      const refreshWarning = await refreshApplicationsAfterAdminMutation();
      notify(`บันทึกเลขประจำตัวสอบลงในใบสมัคร ${result.rows} รายการแล้ว${refreshWarning}`);
      return true;
    } catch (error) { notify(error?.message || 'ไม่สามารถบันทึกเลขประจำตัวสอบ Final ได้'); return false; }
  }

  async function importResultDraft(target, fileName, rows) {
    if (!BACKEND_ENABLED) throw new Error('กรุณาเปิด backend เพื่อนำเข้าผลสอบ');
    const response = await fetch(`/api/admin/exams/${encodeURIComponent(target.id)}/results/draft`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fileName, rows }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'ไม่สามารถนำเข้าผลสอบได้');
    setResultWorkflows((current) => ({ ...current, [target.id]: result.workflow }));
    notify(`นำเข้าผลสอบ ${result.workflow.rows.length} รายการและบันทึกเป็นฉบับร่างแล้ว`);
    return result.workflow;
  }

  async function resolveResultConflict(targetId, rowId, action, applicationItemId = '') {
    const response = await fetch(`/api/admin/result-import-rows/${encodeURIComponent(rowId)}/resolve`, {
      method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...(applicationItemId ? { applicationItemId } : {}) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'ไม่สามารถแก้ไขรายการจับคู่ผลสอบได้');
    setResultWorkflows((current) => ({ ...current, [targetId]: result.workflow }));
    notify('บันทึกการตรวจจับคู่ผลสอบแล้ว');
    return result.workflow;
  }

  async function publishResults(target) {
    const currentWorkflow = resultWorkflows[target.id] || {};
    if (!currentWorkflow.id || !currentWorkflow.rows?.length) { notify('ยังไม่มีผลสอบฉบับร่าง'); return; }
    const unresolvedCount = currentWorkflow.rows.filter((row) => row.matchStatus !== 'matched').length;
    if (unresolvedCount) { notify(`ยังไม่สามารถประกาศผลได้ · โปรดแก้ไขรายการที่ต้องตรวจสอบอีก ${unresolvedCount} รายการ`); return; }
    if (!await confirmAction({ title: 'ยืนยันการประกาศผลสอบ', message: `เผยแพร่ผล ${resultTargetLabel(target)} และล็อกการแก้ไข`, confirmLabel: 'ประกาศผลสอบ', tone: 'danger' })) return;
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(target.id)}/results/publish`, {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'ประกาศผลสอบไม่สำเร็จ');
      let refreshWarning = '';
      try {
        const [workflowResponse, catalogResponse] = await Promise.all([
          fetch('/api/admin/results', { credentials: 'same-origin' }), fetch('/api/catalog'),
        ]);
        if (!workflowResponse.ok || !catalogResponse.ok) throw new Error('Refresh failed');
        setResultWorkflows((await workflowResponse.json()).workflows || {});
        const refreshedCatalog = await catalogResponse.json();
        setExamCatalog(refreshedCatalog.exams || []);
        setProgressionResultsPublished(Boolean(refreshedCatalog.progressionResultsPublished));
        setCenterPosterVersion(refreshedCatalog.centerPosterVersion || null);
        setFinalShirtImages(refreshedCatalog.finalShirtImages || {});
      } catch {
        refreshWarning = ' · ประกาศแล้ว แต่โหลดข้อมูลใหม่ไม่สำเร็จ กรุณารีเฟรชหน้า';
      }
      const nextRound = nextExamRoundType(target.competitionId, getExamRoundType(target));
      notify(`ประกาศผล ${resultTargetLabel(target)} แล้ว${nextRound ? ` · ผู้มีสิทธิ์ ${nextRound === "FINAL_X" ? "Final X" : "Final"} ${result.eligibleForFinal} ราย` : " · สิ้นสุดการแข่งขัน"}${refreshWarning}`);
    } catch (error) { notify(error?.message || 'ประกาศผลสอบไม่สำเร็จ'); }
  }

  function confirmFinalFromApplicationCard(application, finalRounds = []) {
    if (BACKEND_ENABLED) {
      const eligibleCompetitions = new Set(finalRounds.map((round) => round.competitionId));
      const candidates = ownedResultRows.filter((result) => result.applicationId === application?.id
        && result.targetId && result.candidateNo && String(result.year) === String(application.year)
        && result.roundType === getApplicationRoundType(application) && result.eligibleForFinal !== false
        && eligibleCompetitions.has(result.competitionId));
      const result = candidates.length === 1 ? candidates[0] : null;
      const search = result ? new URLSearchParams({ candidateNo: result.candidateNo, examRoundId: result.targetId }).toString() : "";
      navigate("results", "", "", undefined, { search });
      return;
    }
    if (!authProfile?.email || authProfile.isAdmin || application?.source !== "self"
      || application.contactEmail?.toLowerCase() !== authProfile.email.toLowerCase()) return;
    const availableRounds = getEligibleFinalRounds(application, effectiveExamCatalog, publishedHeatResults, calendarDay);
    if (!availableRounds.length) {
      notify("ขณะนี้ไม่มีรอบ Final ที่เปิดให้ยืนยันสิทธิ์สำหรับใบสมัครนี้");
      return;
    }
    setFinalAccess({ heatId: application.id, mode: "account", allowedRoundIds: availableRounds.map((round) => round.id) });
    setPersona("candidate");
    navigate("apply-final", application.id);
  }

  function prepareVerifiedFinalAccess(choice) {
    const { applicant, item } = choice;
    const exam = examCatalog.find((round) => round.id === item.roundId);
    const grade = gradeCatalogEntries.find((entry) => entry.id === item.gradeId);
    const sourceGradeLabel = item.sourceGradeLabel || grade?.label || "";
    const center = item.centerId === FINAL_ONSITE_CENTER.id
      ? FINAL_ONSITE_CENTER
      : centerCatalog.find((entry) => entry.id === item.centerId) || FINAL_ONSITE_CENTER;
    if (!exam) return null;
    const sourceExamNumber = item.sourceExamNumber || "";
    const prefill = {
      id: choice.sourceHeatApplicationId,
      sourceApplicationItemId: choice.sourceApplicationItemId || "",
      year: item.year,
      heatId: item.roundType === "FINAL_X" ? "" : sourceExamNumber,
      finalId: item.roundType === "FINAL_X" ? sourceExamNumber : "",
      sourceExamNumber,
      sourceGrade: sourceGradeLabel,
      sourceRoundType: item.roundType === "FINAL_X" ? "FINAL" : "HEAT",
      candidate: [applicant.firstNameEn, applicant.middleNameEn, applicant.lastNameEn].filter(Boolean).join(" "),
      school: applicant.schoolName, contactEmail: applicant.contactEmail, center: center.name,
      competitions: [{
        id: exam.competitionId,
        roundId: exam.id,
        grade: sourceGradeLabel,
        sourceGrade: sourceGradeLabel,
        format: item.format === "online" ? "Online" : "Paper-Based",
        center: center.name,
        centerId: center.id,
        examEmail: item.examEmail,
      }],
      studentInformation: {
        firstName: applicant.firstNameEn, middleName: applicant.middleNameEn || "", lastName: applicant.lastNameEn,
        thaiFirstName: applicant.firstNameTh || "", thaiLastName: applicant.lastNameTh || "",
        gender: applicant.gender || "", certificateSchoolName: applicant.certificateSchoolName || "",
        dateOfBirth: applicant.dateOfBirth, phone: applicant.contactPhone, email: applicant.contactEmail,
        address1: applicant.address?.address1 || "", address2: applicant.address?.address2 || "",
        city: applicant.address?.city || "", province: applicant.address?.province || "", postalCode: applicant.address?.postalCode || "",
      },
    };
    return { heatId: choice.sourceHeatApplicationId, mode: "account", allowedRoundIds: [item.roundId], prefill, ownerId: authProfile?.id };
  }

  function continueVerifiedFinal(choice) {
    const access = prepareVerifiedFinalAccess(choice);
    if (!access) { notify("ข้อมูลรอบสอบไม่ครบถ้วน โปรดตรวจสอบข้อมูลแล้วดำเนินการอีกครั้ง"); return; }
    setFinalAccess(access);
    setPersona("candidate");
    navigate("apply-final", access.heatId, "", undefined, {
      search: new URLSearchParams({ item: choice.sourceApplicationItemId, round: choice.item.roundId }).toString(),
    });
  }

  const finalRouteParams = page === "apply-final" ? new URLSearchParams(window.location.search) : null;
  const finalRouteItem = finalRouteParams?.get("item");
  const finalRouteRound = finalRouteParams?.get("round");
  const hasFinalRoute = Boolean(finalRouteItem && finalRouteRound);
  const finalRouteVerified = hasFinalRoute && finalAccess?.ownerId === authProfile?.id
    && finalAccess?.prefill?.sourceApplicationItemId === finalRouteItem && finalAccess.allowedRoundIds.includes(finalRouteRound);
  useEffect(() => {
    if (!BACKEND_ENABLED || !hasFinalRoute || !authProfile?.id || !examCatalog.length || finalRouteVerified) return;
    const controller = new AbortController();
    fetch("/api/applications/final-eligibility", { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const { choices } = await response.json();
        const choice = choices.find((entry) => entry.sourceApplicationItemId === finalRouteItem && entry.item.roundId === finalRouteRound);
        if (choice && !controller.signal.aborted) {
          setFinalAccess(prepareVerifiedFinalAccess(choice));
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [hasFinalRoute, authProfile?.id, finalRouteItem, finalRouteRound, finalRouteVerified, examCatalog, gradeCatalogEntries, centerCatalog]);

  const content = (() => {
    switch (page) {
      case "not-found":
        return <NotFoundPage navigate={navigate} />;
      case "admin-login":
        return <AdminLoginPage authProfile={authProfile} authChecked={authChecked} backendEnabled={BACKEND_ENABLED} onSignIn={signInAdmin} onSignOut={signOut} />;
      case "apply-heat": {
        if (BACKEND_ENABLED && !authChecked) {
          return <section className="surface empty-state"><strong role="status">กำลังตรวจสอบบัญชี…</strong></section>;
        }
        if (BACKEND_ENABLED && tempInviteToken) {
          if (tempInviteState.status === "loading" || tempInviteState.status === "idle") {
            return <section className="surface empty-state"><strong>กำลังตรวจสอบลิงก์สมัครสอบ…</strong></section>;
          }
          if (tempInviteState.status === "error") {
            return <section className="surface empty-state"><strong>ไม่สามารถเปิดแบบฟอร์มสมัครได้</strong><p>{tempInviteState.error}</p><Button onClick={() => navigate("home")}>กลับหน้าแรก</Button></section>;
          }
          if (tempInviteState.status === "sign-in") {
            return <RegistrationLoginGate kind="Heat" onSignIn={signInWithGoogleDemo} />;
          }
          if (tempInviteState.status === "ready" && tempInviteState.data) {
            const isFinalInvite = ["FINAL", "FINAL_X"].includes(tempInviteState.data.roundType);
            return <ApplicationFormPage key={`invite-${tempInviteToken}`} kind={isFinalInvite ? "Final" : "Heat"} prefill={isFinalInvite ? tempInviteState.data.prefill : undefined} allowedRoundIds={isFinalInvite ? [tempInviteState.data.roundId] : undefined} tempLinkContext={{ token: tempInviteToken, ...tempInviteState.data }} onSubmit={submitApplication} competitionFees={competitionFees} examCatalog={examCatalog} competitionCatalog={competitionCatalog} centerCatalog={centerCatalog} pastPaperCatalog={pastPaperCatalog} paymentAccounts={paymentAccounts} centerPosterVersion={centerPosterVersion} finalShirtImages={finalShirtImages} backendEnabled={BACKEND_ENABLED} draftOwnerId={authProfile?.id} notify={notify} />;
          }
        }
        const source = new URLSearchParams(window.location.search).get("registration");
        const registrationSource = source === "self" || source === "school" ? source : "";
        return <ApplicationFormPage key={BACKEND_ENABLED ? `${page}-${authProfile?.id || "guest"}-${getActiveExamYear(examCatalog, "HEAT")}` : page} kind="Heat" registrationSource={registrationSource} canRegister={Boolean(authProfile)} onRegistrationSignIn={signInForRegistration} onSubmit={submitApplication} competitionFees={competitionFees} examCatalog={examCatalog} competitionCatalog={competitionCatalog} centerCatalog={centerCatalog} pastPaperCatalog={pastPaperCatalog} paymentAccounts={paymentAccounts} centerPosterVersion={centerPosterVersion} finalShirtImages={finalShirtImages} backendEnabled={BACKEND_ENABLED} draftOwnerId={authProfile?.id} notify={notify} />;
      }
      case "apply-final":
        if (BACKEND_ENABLED && tempInviteToken) {
          if (tempInviteState.status === "loading" || tempInviteState.status === "idle") {
            return <section className="surface empty-state"><strong>กำลังตรวจสอบลิงก์สมัครสอบ…</strong></section>;
          }
          if (tempInviteState.status === "error") {
            return <section className="surface empty-state"><strong>ไม่สามารถเปิดแบบฟอร์มสมัครได้</strong><p>{tempInviteState.error}</p><Button onClick={() => navigate("home")}>กลับหน้าแรก</Button></section>;
          }
          if (tempInviteState.status === "sign-in") {
            return <RegistrationLoginGate kind="Final" onSignIn={signInWithGoogleDemo} />;
          }
          if (tempInviteState.status === "ready" && tempInviteState.data) {
            return <ApplicationFormPage key={`invite-${tempInviteToken}`} kind="Final" prefill={tempInviteState.data.prefill} applicationMode="account" allowedRoundIds={[tempInviteState.data.roundId]} tempLinkContext={{ token: tempInviteToken, ...tempInviteState.data }} onSubmit={submitApplication} competitionFees={competitionFees} examCatalog={examCatalog} competitionCatalog={competitionCatalog} centerCatalog={centerCatalog} pastPaperCatalog={pastPaperCatalog} paymentAccounts={paymentAccounts} centerPosterVersion={centerPosterVersion} finalShirtImages={finalShirtImages} backendEnabled={BACKEND_ENABLED} draftOwnerId={authProfile?.id} notify={notify} />;
          }
        }
        return authProfile && (BACKEND_ENABLED ? finalRouteVerified : finalAccess?.heatId === activeApplicationId)
          ? <ApplicationFormPage key={`${page}-${authProfile.id}-${finalAccess.heatId}-${finalRouteRound || ""}`} kind="Final" prefill={finalAccess.prefill || activeApplication} applicationMode={finalAccess.mode} allowedRoundIds={finalAccess.allowedRoundIds} onSubmit={submitApplication} competitionFees={competitionFees} examCatalog={examCatalog} competitionCatalog={competitionCatalog} centerCatalog={centerCatalog} pastPaperCatalog={pastPaperCatalog} paymentAccounts={paymentAccounts} centerPosterVersion={centerPosterVersion} finalShirtImages={finalShirtImages} backendEnabled={BACKEND_ENABLED} draftOwnerId={authProfile?.id} notify={notify} />
          : <FinalAccessGate navigate={navigate} />;
      case "applications":
        if (BACKEND_ENABLED && !authProfile) {
          return (
            <div className="pc-results-wrap pc-service-wrap pc-apps-page">
              <div className="pc-results-container">
                <header className="pc-results-header">
                  <p className="pc-results-eyebrow">บัญชีของฉัน</p>
                  <h1>ใบสมัครของฉัน</h1>
                  <p className="pc-results-lead">{authChecked ? "เข้าสู่ระบบด้วยบัญชี Google ที่ใช้สมัครสอบเพื่อเปิดดูรายละเอียดใบสมัคร" : "กำลังตรวจสอบการเข้าสู่ระบบ…"}</p>
                </header>
                <section className="pc-results-empty-card pc-service-gate-card">
                  <span className="pc-results-empty-icon"><Icon name="user" size={22} /></span>
                  <strong>{authChecked ? "เข้าสู่ระบบเพื่อดูใบสมัครของคุณ" : "กำลังตรวจสอบการเข้าสู่ระบบ…"}</strong>
                  <small>{authChecked ? "ใช้บัญชี Google เดียวกับที่ส่งใบสมัครเพื่อตรวจสอบสถานะและรายละเอียดทั้งหมด" : "โปรดรอสักครู่"}</small>
                  {authChecked ? (
                    <button type="button" className="pc-results-submit-btn pc-service-gate-btn" onClick={signInWithGoogleDemo}>
                      <Icon name="user" size={17} />
                      <span>เข้าสู่ระบบด้วย Google</span>
                    </button>
                  ) : null}
                </section>
              </div>
            </div>
          );
        }
        return <ApplicationsPage applications={visibleApplications} navigate={navigate} resultRows={BACKEND_ENABLED ? ownedResultRows : demoPublishedResultRows} examCatalog={effectiveExamCatalog} today={calendarDay} authProfile={authProfile} onConfirmFinal={confirmFinalFromApplicationCard} />;
      case "school-application-group":
        return <SchoolApplicationGroupPage applications={visibleApplications} groupKey={activeApplicationId} navigate={navigate} />;
      case "registration-receipt":
        return <RegistrationReceiptPage key={activeApplicationId} id={activeApplicationId} authProfile={authProfile}
          onSignIn={signInWithGoogleDemo} onOpen={async (id) => {
            await refreshApplicationData().catch(() => []);
            navigate("application-detail", id);
          }} />;
      case "application-detail":
        return <ApplicationDetailPage application={adminEditApplication} schoolApplicants={detailSchoolApplicants} navigate={navigate} resultRows={BACKEND_ENABLED ? ownedResultRows : demoPublishedResultRows} examCatalog={effectiveExamCatalog} today={calendarDay} authProfile={authProfile} hasFinalApplication={applications.some((item) => item.kind === "Final" && item.sourceHeatId === activeApplicationId)} onConfirmFinal={confirmFinalFromApplicationCard} onSaveCertificatePhoto={saveCertificatePhoto} finalShirtImages={finalShirtImages} onSaveShirtSizes={saveShirtSizes} />;
      case "lookup-choice":
      case "check-status":
        return <StatusLookupPage applications={applications} navigate={navigate} backendEnabled={BACKEND_ENABLED} />;
      case "edit-method":
        return <EditMethodPage navigate={navigate} />;
      case "edit-verify":
        return <EditVerifyPage applications={applications} onVerified={(application, credentials) => {
          setPublicEditApplication(application);
          setPublicEditCredentials(credentials);
          navigate("edit-application", application.id);
        }} navigate={navigate} backendEnabled={BACKEND_ENABLED} />;
      case "edit-application":
        return activeEditableApplication
          ? <EditApplicationPage key={activeApplicationId} application={activeEditableApplication} onSave={saveApplication} navigate={navigate} examCatalog={examCatalog} publicAccess={publicEditApplication?.id === activeApplicationId} publicCredentials={publicEditCredentials} />
          : (
            <div className="pc-results-wrap pc-service-wrap">
              <div className="pc-results-container">
                <header className="pc-results-header">
                  <p className="pc-results-eyebrow">แก้ไขใบสมัคร</p>
                  <h1>แก้ไขข้อมูลใบสมัคร</h1>
                  <p className="pc-results-lead">เพื่อความปลอดภัยของข้อมูลส่วนบุคคล โปรดยืนยันตัวตนก่อนเข้าดูและแก้ไขใบสมัคร</p>
                </header>
                <section className="pc-results-empty-card pc-service-gate-card">
                  <span className="pc-results-empty-icon"><Icon name="shield" size={22} /></span>
                  <strong>กรุณาเลือกรูปแบบการสมัครก่อนแก้ไขใบสมัคร</strong>
                  <small>เข้าสู่ระบบหากสมัครด้วยตัวเอง หรือยืนยันตัวตนหากสมัครผ่านโรงเรียน</small>
                  <button type="button" className="pc-results-submit-btn pc-service-gate-btn" onClick={() => navigate("edit-method", "")}>
                    <Icon name="shield" size={17} />
                    <span>เลือกรูปแบบการสมัคร</span>
                  </button>
                </section>
              </div>
            </div>
          );
      case "slip-upload":
        return <section className="surface empty-state"><strong>ไม่สามารถใช้ลิงก์อัปโหลดหลักฐานการชำระเงินนี้ได้</strong><p>โปรดเปิดลิงก์จากอีเมลแจ้งให้แก้ไขหลักฐานการชำระเงินเท่านั้น</p><Button onClick={() => navigate("check-status")}>ตรวจสอบสถานะใบสมัคร</Button></section>;
      case "slip-replacement":
        return <SlipReplacementPage />;
      case "final-confirm":
      case "results":
        return (
          <PublicResultsPage
            resultRows={demoPublishedResultRows}
            navigate={navigate}
            examCatalog={effectiveExamCatalog}
            competitionCatalog={competitionCatalog}
            backendEnabled={BACKEND_ENABLED}
            authProfile={authProfile}
            authChecked={authChecked}
            catalogLoaded={!BACKEND_ENABLED || examCatalog.length > 0}
            onContinueFinal={continueVerifiedFinal}
            onSignIn={signInWithGoogleDemo}
            demoProfile={demoGoogleProfile}
          />
        );
      case "admin-list":
      case "admin-home":
        return <AdminHomePage expanded={page === "admin-list"} updatedAt={adminUpdatedAt} applications={applications} examCatalog={effectiveExamCatalog} resultWorkflows={resultWorkflows} navigate={navigate} resultPublished={resultPublished} backendEnabled={BACKEND_ENABLED} />;
      case "admin-review":
        return <AdminReviewPage onPendingChange={setReviewPending} key={`${adminReviewNavigation.revision}:${activeApplicationId}`} sourceFilter={adminReviewNavigation.source} statusFilter={adminReviewNavigation.status} backendEnabled={BACKEND_ENABLED} onApprove={approveApplication} onReject={rejectApplication} onDelete={deleteAdminApplicationHandler} onSlipIssue={notifySlipIssue} notify={notify} navigate={navigate} activeApplicationId={activeApplicationId} mutationVersion={reviewMutationVersion} />;
      case "admin-application-edit":
        return loadedAdminEdit?.application
          ? <AdminApplicationEditPage key={activeApplicationId} application={loadedAdminEdit.application} onSave={saveAdminApplication} navigate={navigate} competitionFees={competitionFees} examCatalog={examCatalog} competitionCatalog={competitionCatalog} centerCatalog={centerCatalog} gradeCatalogEntries={gradeCatalogEntries} />
          : <section className="surface empty-state"><strong role="status">{loadedAdminEdit?.error || 'กำลังโหลดรายละเอียดใบสมัคร…'}</strong><Button variant="outline" onClick={() => navigate("admin-review")}>กลับไปยังหน้าใบสมัคร</Button></section>;
      case "admin-mock-papers":
        return <AdminMockPapersPage applications={applications} notify={notify} />;
      case "admin-round":
        return <AdminRoundPage selectedCompetitionId={selectedAdminCompetitionId} examCatalog={effectiveExamCatalog} onUpdateExam={updateExam} onCreateYearlyRounds={createAdminYearlyRounds} onSaveCatalog={saveAdminCatalog} onSaveCompetitionPastPapers={saveAdminCompetitionPastPapers} onSaveExam={saveAdminExam} onReloadCatalog={reloadAdminCatalog} onRoundShirtImagesChange={handleRoundShirtImagesChange} catalogSaveState={catalogSaveState} centerCatalog={centerCatalog} setCenterCatalog={setCenterCatalog} centerPosterVersion={centerPosterVersion} onCenterPosterVersionChange={setCenterPosterVersion} competitionCatalog={competitionCatalog} setCompetitionCatalog={setCompetitionCatalog} pastPaperCatalog={pastPaperCatalog} setPastPaperCatalog={setPastPaperCatalog} paymentAccounts={paymentAccounts} setPaymentAccounts={setPaymentAccounts} notify={notify} />;
      case "admin-form-options":
        return <AdminRoundPage pageMode="form-options" onDeleteCenter={deleteAdminCenter} examCatalog={examCatalog} onUpdateExam={updateExam} onCreateYearlyRounds={createAdminYearlyRounds} onSaveCatalog={saveAdminCatalog} onSaveCompetitionPastPapers={saveAdminCompetitionPastPapers} onSaveExam={saveAdminExam} onReloadCatalog={reloadAdminCatalog} onRoundShirtImagesChange={handleRoundShirtImagesChange} catalogSaveState={catalogSaveState} centerCatalog={centerCatalog} setCenterCatalog={setCenterCatalog} centerPosterVersion={centerPosterVersion} onCenterPosterVersionChange={setCenterPosterVersion} competitionCatalog={competitionCatalog} setCompetitionCatalog={setCompetitionCatalog} pastPaperCatalog={pastPaperCatalog} setPastPaperCatalog={setPastPaperCatalog} paymentAccounts={paymentAccounts} setPaymentAccounts={setPaymentAccounts} notify={notify} />;
      case "admin-results":
        return <AdminExamImport page={page} navigate={navigate}><AdminResultsPage scope={examImportScope} onScopeChange={setExamImportScope} applications={applications} examCatalog={examCatalog} resultWorkflows={resultWorkflows} onImportDraft={importResultDraft} onResolveConflict={resolveResultConflict} onPublishResult={publishResults} notify={notify} navigate={navigate} /></AdminExamImport>;
      case "admin-final-ids":
        return <AdminExamImport page={page} navigate={navigate}><AdminFinalIdsPage scope={examImportScope} onScopeChange={setExamImportScope} applications={applications} examCatalog={examCatalog} onImport={importFinalIds} onResolveRow={resolveFinalIdRow} onApply={saveFinalIds} notify={notify} navigate={navigate} /></AdminExamImport>;
      case "admin-sheets":
        return <AdminSheetsPage />;
      default:
        return <HomePage navigate={navigate} persona={persona} applications={visibleApplications} />;
    }
  })();

  const protectedAdminPage = page.startsWith("admin-") && page !== "admin-login";
  if (page === "admin-login" || (protectedAdminPage && (!BACKEND_ENABLED || !authChecked || !authProfile?.isAdmin))) {
    return <AdminLoginPage authProfile={authProfile} authChecked={authChecked} backendEnabled={BACKEND_ENABLED} onSignIn={signInAdmin} onSignOut={signOut} />;
  }

  if (persona !== "admin" && !page.startsWith("admin-")) {
    const previewSignIn = !BACKEND_ENABLED;
    const pageBody = page === "home"
      ? (
        <LandingPage
          today={calendarDay}
          navigate={navigate}
          onStartApplication={startApplication}
          resultPublished={resultPublished}
          examCatalog={effectiveExamCatalog}
          competitionCatalog={competitionCatalog}
        />
      )
      : requiresRegistrationLogin
        ? <RegistrationLoginGate kind="Heat" />
        : content;
    return (
      <PublicPortalLayout
        page={page}
        navigate={navigate}
        setPersona={setPersona}
        authProfile={authProfile}
        onSignIn={previewSignIn ? signInForHomePreview : signInWithGoogleDemo}
        onSignOut={signOut}
        demoProfile={demoGoogleProfile}
        backendEnabled={BACKEND_ENABLED}
        demoSignIn={previewSignIn}
        requiresRegistrationLogin={requiresRegistrationLogin}
        toast={toast}
        setToast={setToast}
      >
        {pageBody}
      </PublicPortalLayout>
    );
  }

  const shellPersona = page.startsWith("admin-") ? "admin" : persona;
  return <AdminShell
    page={page}
    title={pageTitle}
    persona={shellPersona}
    applications={applications}
    competitionCatalog={competitionCatalog}
    selectedAdminCompetitionId={selectedAdminCompetitionId}
    reviewPending={reviewPending}
    adminReviewSourceFilter={adminReviewNavigation.source}
    adminReviewStatusFilter={adminReviewNavigation.status}
    navigate={navigate}
    menuOpen={menuOpen}
    setMenuOpen={setMenuOpen}
    onSetPersona={(next) => { setPersona(next); if (next === "admin") navigate("admin-home"); else if (page.startsWith("admin-")) navigate("home"); }}
    authProfile={authProfile}
    onSignOut={signOut}
    activeYear={getActiveExamYear(examCatalog, "HEAT")}
    backendEnabled={BACKEND_ENABLED}
    toast={toast}
    setToast={setToast}
    notify={notify}
  >{content}</AdminShell>;
}

export default App;
