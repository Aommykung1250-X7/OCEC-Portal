import { examLogo } from "./adminReport.js";
import { compareCompetitionYearsDescending, formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Check, ChevronRight, Clock3, GraduationCap, Link2, MapPin, PencilLine, Tag, Ticket, X } from "lucide-react";
import { useConfirm } from "../../ConfirmDialog.jsx";
import { isOnlineCenter, ONLINE_CENTER_CODE, parseCenterRows } from "../../centers.js";
import { readWorkbook, worksheetRows } from "../../excel.js";
import { getExamRoundType, isCivilDate } from "../../examUtils.js";
import { FORM_PAST_PAPER_GROUPS } from "../applications/formCatalog.js";
import { Button, CivilDateInput, Field, Icon, PageHeading } from "../../components/ui/index.jsx";
import { CenterSelectionList } from "./CenterSelectionList.jsx";
import { CatalogOptions } from "./CatalogOptions.jsx";
import { FinalPackagePriceFields } from "./FinalPackagePriceFields.jsx";
import { RoundShirtImageUploader } from "./RoundShirtImageUploader.jsx";
import { HeatExamNumberDialog, ReopenRoundDialog, TempLinkManagerDialog } from "./RoundPostCloseDialogs.jsx";
import { ACADEMIC_YEAR_PATTERN, computeRoundLifecycle, getExpectedYearlyRoundTypes } from "../../../shared/roundLifecycle.js";
import { formatFinalPrice, getAvailableFinalPackageOptions, isConfiguredFinalPrice, normalizeFinalPackagePricing } from "../../../shared/finalPackages.js";
import { COMPETITION_PAST_PAPER_GROUP_TITLES, getInitialSelectedPastPaperIds, getMatchingPastPapersForCompetition, getPastPaperCompetitionId } from "../../../shared/pastPapers.js";
import { CompetitionPastPaperSection } from "./CompetitionPastPaperSection.jsx";

const ROUND_ORDER = { HEAT: 0, FINAL: 1, FINAL_X: 2 };
const YEARLY_YEAR_ERROR = "กรอกปีการศึกษา ค.ศ. 4 หลัก เช่น 2027";

function roundDisplayTitle(roundType) {
  if (roundType === "FINAL_X") return "Final X";
  if (roundType === "FINAL") return "Final Round";
  return "Heat Round";
}

function roundCardTitle(roundType) {
  if (roundType === "FINAL_X") return "Final X";
  if (roundType === "FINAL") return "Final";
  return "Heat";
}

function formatShortThaiDate(value) {
  if (!value) return "ยังไม่กำหนด";
  const parsed = new Date(`${value}T12:00:00`);
  if (!Number.isFinite(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString("th-TH-u-ca-gregory", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function getRoundFieldErrors(draft, roundType) {
  const errors = {};
  if (!draft.openDate) errors.openDate = "กรุณาระบุวันเปิดรับสมัคร";
  if (!draft.closeDate) errors.closeDate = "กรุณาระบุวันปิดรับสมัคร";
  if (draft.openDate && draft.closeDate && draft.openDate > draft.closeDate) {
    errors.closeDate = "วันปิดรับสมัครต้องไม่อยู่ก่อนวันเปิดรับสมัคร";
  }
  if (!draft.examDate) errors.examDate = "กรุณาระบุวันสอบ";

  if (roundType === "HEAT") {
    if (!Array.isArray(draft.centerIds) || !draft.centerIds.length) {
      errors.centerIds = "กรุณาเลือกศูนย์สอบอย่างน้อย 1 ศูนย์";
    }
    const paper = draft.prices?.paperBased;
    const online = draft.prices?.onlineExam;
    if (paper === "" || paper === null || paper === undefined || Number(paper) < 0) {
      errors.paperPrice = "กรุณากรอกราคา Paper-Based ที่ถูกต้อง";
    }
    if (online === "" || online === null || online === undefined || Number(online) < 0) {
      errors.onlinePrice = "กรุณากรอกราคา Online Exam ที่ถูกต้อง";
    }
  } else {
    if (!String(draft.venueName || "").trim()) {
      errors.venueName = "กรุณากรอกชื่อสถานที่จัดสอบ";
    }
    try {
      normalizeFinalPackagePricing(
        draft.competitionId,
        roundType,
        { packagePrices: draft.packagePrices, guestPrice: draft.guestPrice },
        { requireAtLeastOne: true, requireStudentPackage: true },
      );
    } catch (pricingError) {
      errors.packagePrices = pricingError?.message || "กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัครก่อนเปิดรับสมัคร";
    }
  }
  return errors;
}

export function AdminRoundPage({
  pageMode = "exams",
  selectedCompetitionId = "",
  applications = [],
  examCatalog = [],
  onUpdateExam,
  onCreateYearlyRounds,
  onSaveExam,
  onSaveCatalog,
  onSaveCompetitionPastPapers,
  onReloadCatalog,
  onRoundShirtImagesChange,
  catalogSaveState,
  centerCatalog = [],
  setCenterCatalog,
  onDeleteCenter,
  centerPosterVersion = null,
  onCenterPosterVersionChange,
  competitionCatalog = [],
  setCompetitionCatalog,
  pastPaperCatalog = [],
  setPastPaperCatalog,
  paymentAccounts = [],
  setPaymentAccounts,
  notify,
}) {
  // Form options state (used when pageMode === "form-options")
  const confirmAction = useConfirm();
  const [centerFile, setCenterFile] = useState("");
  const [centerPreview, setCenterPreview] = useState(null);
  const [excludeCenterIssues, setExcludeCenterIssues] = useState(false);
  const [newCenterCode, setNewCenterCode] = useState("");
  const [newCenterName, setNewCenterName] = useState("");
  const [newCompetition, setNewCompetition] = useState({ short: "", name: "" });
  const [newPaperGroup, setNewPaperGroup] = useState("Big Bay Bei Past Papers");
  const [newPaperName, setNewPaperName] = useState("");
  const [newPaperPrice, setNewPaperPrice] = useState("250");
  const [newPaymentAccount, setNewPaymentAccount] = useState({ bankName: "", accountName: "", accountNumber: "", category: "other", showInHeatForm: false, showInFinalForm: false });

  // Yearly creation modal state
  const [yearlyModalOpen, setYearlyModalOpen] = useState(false);
  const [yearlyCompetitionId, setYearlyCompetitionId] = useState(selectedCompetitionId || competitionCatalog[0]?.id || "bbb");
  const [yearlyYear, setYearlyYear] = useState(String(new Date().getFullYear()));
  const [yearlyYearChecked, setYearlyYearChecked] = useState(false);
  const [yearlyError, setYearlyError] = useState("");
  const [yearlySubmitting, setYearlySubmitting] = useState(false);

  // Active Competition + Year workspace & per-round editor
  const [selectedGroupKey, setSelectedGroupKey] = useState("");
  const [editingRoundId, setEditingRoundId] = useState("");
  const [roundDraft, setRoundDraft] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [roundActionBusy, setRoundActionBusy] = useState("");
  const [actionError, setActionError] = useState("");

  // Post-close dialogs
  const [reopenDialogExam, setReopenDialogExam] = useState(null);
  const [tempLinkDialogExam, setTempLinkDialogExam] = useState(null);
  const [heatNumberDialogExam, setHeatNumberDialogExam] = useState(null);

  // Per-competition past paper settings state
  const [selectedPastPaperIdsDraft, setSelectedPastPaperIdsDraft] = useState([]);
  const [pastPaperSaving, setPastPaperSaving] = useState(false);
  const [pastPaperSaveError, setPastPaperSaveError] = useState("");

  const activeCompetitions = useMemo(
    () => (competitionCatalog || []).filter((item) => item.active !== false),
    [competitionCatalog],
  );

  // Group exams by competitionId + year
  const [groupYear, setGroupYear] = useState("");
  const yearlyGroups = useMemo(() => {
    const map = new Map();
    for (const exam of examCatalog) {
      if (selectedCompetitionId && exam.competitionId !== selectedCompetitionId) continue;
      const year = formatGregorianCompetitionYear(exam.year);
      const key = `${exam.competitionId}:${year}`;
      if (!map.has(key)) {
        const comp = competitionCatalog.find((c) => c.id === exam.competitionId);
        map.set(key, {
          key,
          competitionId: exam.competitionId,
          short: comp?.short || exam.competitionId.toUpperCase(),
          name: comp?.name || exam.title,
          subject: comp?.subject || "",
          year,
          rounds: [],
        });
      }
      map.get(key).rounds.push(exam);
    }
    return [...map.values()]
      .map((group) => ({
        ...group,
        rounds: [...group.rounds].sort((a, b) => (ROUND_ORDER[getExamRoundType(a)] ?? 9) - (ROUND_ORDER[getExamRoundType(b)] ?? 9)),
      }))
      .sort((a, b) => compareCompetitionYearsDescending(a.year, b.year) || a.short.localeCompare(b.short));
  }, [examCatalog, competitionCatalog, selectedCompetitionId]);

  const roundApplicationCounts = useMemo(() => {
    const counts = new Map();
    for (const application of applications || []) {
      const appYear = formatGregorianCompetitionYear(application.year);
      for (const item of application.competitions || []) {
        if (item.roundId) {
          counts.set(item.roundId, (counts.get(item.roundId) || 0) + 1);
        } else if (item.id) {
          const fallbackRoundType = item.roundType || application.roundType || (application.kind === "Final" ? "FINAL" : "HEAT");
          const fallbackKey = `${item.id}:${fallbackRoundType}:${appYear}`;
          counts.set(fallbackKey, (counts.get(fallbackKey) || 0) + 1);
        }
      }
    }
    return counts;
  }, [applications]);

  useEffect(() => {
    if (!yearlyGroups.length) {
      setSelectedGroupKey("");
      return;
    }
    if (!selectedGroupKey || !yearlyGroups.some((group) => group.key === selectedGroupKey)) {
      setSelectedGroupKey(yearlyGroups[0].key);
    }
  }, [yearlyGroups, selectedGroupKey]);

  useEffect(() => {
    if (selectedCompetitionId) setYearlyCompetitionId(selectedCompetitionId);
  }, [selectedCompetitionId]);

  const activeGroup = yearlyGroups.find((group) => group.key === selectedGroupKey) || yearlyGroups[0] || null;

  // --- Per-round past paper settings ---
  const editingExam = useMemo(
    () => (editingRoundId ? examCatalog.find((item) => item.id === editingRoundId) || null : null),
    [editingRoundId, examCatalog],
  );

  useEffect(() => {
    if (!editingExam || !roundDraft) return undefined;
    const handleKeyDown = (event) => {
      if (event.key !== "Escape") return;
      if (roundActionBusy) return;
      if (document.querySelector("dialog[open]")) return;
      closeRoundEditor();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [editingExam, roundDraft, roundActionBusy]);
  const pastPaperTargetCompId = editingExam?.competitionId || "";
  const matchingPastPapers = useMemo(
    () => getMatchingPastPapersForCompetition(pastPaperCatalog, pastPaperTargetCompId, competitionCatalog),
    [pastPaperCatalog, pastPaperTargetCompId, competitionCatalog],
  );
  const savedPastPaperConfig = useMemo(
    () => ({
      pastPapersConfigured: Boolean(editingExam?.pastPapersConfigured),
      selectedPastPaperIds: Array.isArray(editingExam?.selectedPastPaperIds) ? editingExam.selectedPastPaperIds : null,
      excludedPastPaperIds: Array.isArray(editingExam?.excludedPastPaperIds) ? editingExam.excludedPastPaperIds : [],
    }),
    [editingExam],
  );
  const pastPaperSyncKey = useMemo(() => JSON.stringify({
    roundId: editingExam?.id || "",
    comp: pastPaperTargetCompId,
    matchingIds: matchingPastPapers.map((paper) => paper.id),
    configured: savedPastPaperConfig.pastPapersConfigured,
    selected: savedPastPaperConfig.selectedPastPaperIds,
    excluded: savedPastPaperConfig.excludedPastPaperIds,
  }), [editingExam?.id, pastPaperTargetCompId, matchingPastPapers, savedPastPaperConfig]);
  const initialSelectedPastPaperIds = useMemo(
    () => getInitialSelectedPastPaperIds(matchingPastPapers, savedPastPaperConfig),
    [pastPaperSyncKey],
  );
  const savedKnownPastPaperIdSet = useMemo(() => new Set([
    ...(savedPastPaperConfig.selectedPastPaperIds || []),
    ...(savedPastPaperConfig.excludedPastPaperIds || []),
  ]), [savedPastPaperConfig]);
  const hasPriorPastPaperSave = Boolean(
    savedPastPaperConfig.pastPapersConfigured
    && ((savedPastPaperConfig.selectedPastPaperIds || []).length > 0
      || (savedPastPaperConfig.excludedPastPaperIds || []).length > 0),
  );
  const computeExcludedPastPaperIds = (selectedIds) => {
    const selectedSet = new Set(selectedIds);
    return [...new Set([
      ...(savedPastPaperConfig.excludedPastPaperIds || []),
      ...matchingPastPapers.map((paper) => paper.id).filter((paperId) => !selectedSet.has(paperId)),
    ].filter((paperId) => !selectedSet.has(paperId)))];
  };
  const pastPaperSelectionDirty = useMemo(() => {
    const a = [...initialSelectedPastPaperIds].sort().join("|");
    const b = [...selectedPastPaperIdsDraft].sort().join("|");
    return a !== b;
  }, [initialSelectedPastPaperIds, selectedPastPaperIdsDraft]);

  useEffect(() => {
    setSelectedPastPaperIdsDraft(initialSelectedPastPaperIds);
    setPastPaperSaveError("");
  }, [pastPaperSyncKey]);

  function toggleCompetitionPastPaper(paperId) {
    setSelectedPastPaperIdsDraft((current) => (
      current.includes(paperId)
        ? current.filter((id) => id !== paperId)
        : [...current, paperId]
    ));
    setPastPaperSaveError("");
  }

  function selectAllCompetitionPastPapers() {
    setSelectedPastPaperIdsDraft(matchingPastPapers.map((paper) => paper.id));
    setPastPaperSaveError("");
  }

  async function savePastPaperSettings() {
    if (!editingExam?.id || !onSaveExam) return;
    setPastPaperSaveError("");
    setPastPaperSaving(true);
    try {
      const excludedPastPaperIds = computeExcludedPastPaperIds(selectedPastPaperIdsDraft);
      const outcome = await onSaveExam(editingExam.id, {
        action: "save_past_papers",
        selectedPastPaperIds: selectedPastPaperIdsDraft,
        excludedPastPaperIds,
      });
      if (!outcome?.ok) {
        setPastPaperSaveError(outcome?.error || "บันทึกการตั้งค่าข้อสอบเก่าไม่สำเร็จ");
      }
    } finally {
      setPastPaperSaving(false);
    }
  }

  // --- Form Options handlers (pageMode === "form-options") ---
  const paperGroupOptions = [...new Set([
    ...FORM_PAST_PAPER_GROUPS.map((group) => group.title),
    ...pastPaperCatalog.map((paper) => paper.group),
    newPaperGroup,
  ].filter(Boolean))];

  function stageCenterFile(file) {
    if (!file) return;
    setCenterFile(file.name);
    setCenterPreview(null);
    setExcludeCenterIssues(false);
    readWorkbook(file).then((workbook) => {
      const sheetName = workbook.Sheets.Center ? "Center" : "";
      if (!sheetName) {
        setCenterPreview({ centers: [], issues: [{ row: 1, message: "ไม่พบแผ่นงานชื่อ Center ในไฟล์" }] });
        return;
      }
      setCenterPreview(parseCenterRows(worksheetRows(workbook, sheetName), centerCatalog));
    }).catch(() => setCenterPreview({ centers: [], issues: [{ row: 1, message: "ไม่สามารถอ่านไฟล์ได้ โปรดตรวจสอบไฟล์ Excel แล้วเลือกไฟล์อีกครั้ง" }] }));
  }

  function applyCenterImport() {
    if (!centerPreview?.centers?.length || (centerPreview.issues.length && !excludeCenterIssues)) return;
    const importedByCode = new Map(centerPreview.centers.map((center) => [center.code, center]));
    const importedIds = new Set(centerPreview.centers.map((center) => center.id));
    setCenterCatalog((current) => {
      const oldByCode = new Map(current.map((center) => [center.code, center]));
      const merged = current.map((center) => {
        const incoming = importedByCode.get(center.code);
        return incoming ? { ...center, ...incoming, id: center.id, active: true } : { ...center, active: false };
      });
      centerPreview.centers.forEach((center) => {
        if (!oldByCode.has(center.code)) merged.push(center);
      });
      return merged;
    });
    examCatalog.forEach((exam) => onUpdateExam?.(exam.id, { centerIds: (exam.centerIds || []).filter((id) => importedIds.has(id)) }));
    setCenterPreview(null);
    setCenterFile("");
    setExcludeCenterIssues(false);
    notify(`นำเข้าศูนย์สอบ ${centerPreview.centers.length} รายการแล้ว${centerPreview.issues.length ? ` · ข้าม ${centerPreview.issues.length} แถวที่เลือกไว้` : ""}`);
  }

  function updateCenter(id, key, value) {
    setCenterCatalog((current) => current.map((center) => center.id === id ? { ...center, [key]: value } : center));
  }

  async function saveCenterEdit(center, draft) {
    if (isOnlineCenter(center)) { notify("ศูนย์ Online : Home Base เป็นค่าเริ่มต้นและแก้ไขไม่ได้"); return false; }
    const code = String(draft.code || "").trim();
    const name = String(draft.name || "").trim();
    if (!/^\d{3}$/.test(code)) { notify("รหัสศูนย์สอบต้องเป็นตัวเลข 3 หลัก"); return false; }
    if (code === ONLINE_CENTER_CODE) { notify("รหัส 500 สงวนไว้สำหรับ Online : Home Base"); return false; }
    if (!name) { notify("กรุณาระบุชื่อศูนย์สอบ"); return false; }
    if (centerCatalog.some((item) => item.id !== center.id && item.code === code)) { notify("รหัสศูนย์สอบนี้มีอยู่แล้ว"); return false; }
    if (code === center.code && name === center.name) return true;
    if (!await confirmAction({
      title: "ยืนยันบันทึกการแก้ไขศูนย์สอบ?",
      message: `รหัส ${center.code} → ${code} · ชื่อ ${center.name} → ${name}`,
      confirmLabel: "บันทึกการแก้ไข",
    })) return false;
    setCenterCatalog((current) => current.map((item) => item.id === center.id ? { ...item, code, name } : item));
    notify("แก้ไขศูนย์สอบแล้ว · กำลังบันทึกอัตโนมัติ");
    return true;
  }

  function addCenter(event) {
    event?.preventDefault();
    const code = newCenterCode.trim();
    const name = newCenterName.trim();
    if (!/^\d{3}$/.test(code)) { notify("รหัสศูนย์สอบต้องเป็นตัวเลข 3 หลัก"); return; }
    if (code === ONLINE_CENTER_CODE) { notify("รหัส 500 สงวนไว้สำหรับ Online : Home Base"); return; }
    if (!name) { notify("กรุณาระบุชื่อศูนย์สอบ"); return; }
    if (centerCatalog.some((center) => center.code === code)) { notify("รหัสศูนย์สอบนี้มีอยู่แล้ว"); return; }
    setCenterCatalog((current) => [...current, { id: `center-${code}`, code, name, active: true }]);
    setNewCenterCode("");
    setNewCenterName("");
    notify("เพิ่มศูนย์สอบแล้ว · กำลังบันทึกอัตโนมัติ");
  }

  async function deleteCenter(center) {
    if (examCatalog.some((exam) => exam.centerIds?.includes(center.id))) {
      notify("ลบไม่ได้ เพราะมีรอบสอบอ้างอิงศูนย์นี้");
      return;
    }
    if (!await confirmAction({ title: "ลบศูนย์สอบ?", message: `ลบ ${center.name} (รหัส ${center.code}) ออกจากระบบถาวร`, confirmLabel: "ลบศูนย์สอบ", tone: "danger" })) return;
    await onDeleteCenter(center.id);
  }

  function addCompetitionChoice() {
    const short = newCompetition.short.trim();
    const name = newCompetition.name.trim() || short;
    if (!short) { notify("โปรดกรอกชื่อย่อรายการสอบ"); return; }
    const id = short.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `comp-${Date.now()}`;
    if (competitionCatalog.some((item) => item.id === id || item.short?.toLowerCase() === short.toLowerCase())) { notify("มีรายการสอบนี้อยู่แล้ว"); return; }
    setCompetitionCatalog((current) => [...current, { id, short, name, active: true }]);
    setNewCompetition({ short: "", name: "" });
  }
  function updateCompetitionChoice(id, key, value) {
    setCompetitionCatalog((current) => current.map((item) => item.id === id ? { ...item, [key]: value } : item));
  }
  function removeCompetitionChoice(id) {
    if (examCatalog.some((exam) => exam.competitionId === id)) { notify("ไม่สามารถลบรายการสอบที่ถูกใช้ในรอบสอบได้"); return; }
    setCompetitionCatalog((current) => current.filter((item) => item.id !== id));
  }

  function addPastPaper() {
    const trimmed = newPaperName.trim();
    if (!trimmed) return;
    const dropdownCompId = FORM_PAST_PAPER_GROUPS.find((group) => group.title === newPaperGroup)?.id || null;
    const detectedCompId = getPastPaperCompetitionId({ title: trimmed, group: newPaperGroup }, competitionCatalog);
    const competitionId = detectedCompId && newPaperGroup === "Big Bay Bei Past Papers"
      ? detectedCompId
      : dropdownCompId || detectedCompId || null;
    const resolvedGroup = competitionId && competitionId !== "bbb" && newPaperGroup === "Big Bay Bei Past Papers"
      ? (COMPETITION_PAST_PAPER_GROUP_TITLES[competitionId] || newPaperGroup)
      : newPaperGroup;
    setPastPaperCatalog((current) => [...current, { id: `paper-${Date.now()}`, competitionId, group: resolvedGroup, title: trimmed, detail: "", name: trimmed, price: Math.max(0, Number(newPaperPrice) || 0), active: true }]);
    setNewPaperName("");
    notify("เพิ่มรายการแล้ว · กำลังบันทึกอัตโนมัติ");
  }

  async function removePastPaper(paper) {
    if (!await confirmAction({ title: "ลบข้อสอบเก่า?", message: paper.title || paper.name, confirmLabel: "ลบข้อสอบเก่า", tone: "danger" })) return;
    setPastPaperCatalog((current) => current.filter((item) => item.id !== paper.id));
    notify(`นำ ${paper.title || paper.name} ออกจากรายการแล้ว · กำลังบันทึกอัตโนมัติ`);
  }
  function updatePaymentAccount(id, key, value) {
    setPaymentAccounts((current) => current.map((account) => {
      if (key === "showInHeatForm") {
        const nextHeat = value ? account.id === id : (account.id === id ? false : account.showInHeatForm);
        return { ...account, showInHeatForm: nextHeat, showInForm: Boolean(nextHeat || account.showInFinalForm) };
      }
      if (key === "showInFinalForm") {
        const nextFinal = value ? account.id === id : (account.id === id ? false : account.showInFinalForm);
        return { ...account, showInFinalForm: nextFinal, showInForm: Boolean(account.showInHeatForm || nextFinal) };
      }
      return account.id === id ? { ...account, [key]: value } : account;
    }));
  }
  function addPaymentAccount() {
    const bankName = newPaymentAccount.bankName.trim();
    const accountName = newPaymentAccount.accountName.trim();
    const accountNumber = newPaymentAccount.accountNumber.trim();
    if (!bankName || !accountName || !accountNumber) { notify("โปรดกรอกชื่อธนาคาร ชื่อบัญชี และเลขที่บัญชี"); return; }
    const key = accountNumber.replace(/\D/g, "");
    if (paymentAccounts.some((account) => account.accountNumber.replace(/\D/g, "") === key)) { notify("มีเลขที่บัญชีนี้อยู่แล้ว"); return; }
    const hasHeat = paymentAccounts.some((a) => a.active !== false && a.showInHeatForm);
    const hasFinal = paymentAccounts.some((a) => a.active !== false && a.showInFinalForm);
    const useHeat = newPaymentAccount.showInHeatForm || !hasHeat;
    const useFinal = newPaymentAccount.showInFinalForm || !hasFinal;
    setPaymentAccounts((current) => [
      ...current.map((account) => ({
        ...account,
        showInHeatForm: useHeat ? false : account.showInHeatForm,
        showInFinalForm: useFinal ? false : account.showInFinalForm,
        showInForm: Boolean((useHeat ? false : account.showInHeatForm) || (useFinal ? false : account.showInFinalForm)),
      })),
      {
        id: `pay-${Date.now()}`,
        bankName,
        accountName,
        accountNumber,
        category: newPaymentAccount.category === "president" ? "president" : "other",
        showInHeatForm: useHeat,
        showInFinalForm: useFinal,
        showInForm: Boolean(useHeat || useFinal),
        active: true,
      },
    ]);
    setNewPaymentAccount({ bankName: "", accountName: "", accountNumber: "", category: "other", showInHeatForm: false, showInFinalForm: false });
  }
  function togglePaymentAccountActive(id) {
    setPaymentAccounts((current) => current.map((account) => {
      if (account.id !== id) return account;
      const nextActive = account.active === false;
      return {
        ...account,
        active: nextActive,
        showInHeatForm: nextActive ? account.showInHeatForm : false,
        showInFinalForm: nextActive ? account.showInFinalForm : false,
        showInForm: nextActive ? Boolean(account.showInHeatForm || account.showInFinalForm) : false,
      };
    }));
  }
  function removePaymentAccount(id) {
    setPaymentAccounts((current) => current.filter((account) => account.id !== id));
  }

  // --- Yearly creation handler ---
  const cleanYear = yearlyYear.trim();
  const yearlyYearValid = ACADEMIC_YEAR_PATTERN.test(cleanYear) && formatGregorianCompetitionYear(cleanYear) === cleanYear;

  const yearlyPreviewRounds = useMemo(() => {
    const types = getExpectedYearlyRoundTypes(yearlyCompetitionId);
    const existingTypes = new Set(
      examCatalog
        .filter((exam) => exam.competitionId === yearlyCompetitionId && formatGregorianCompetitionYear(exam.year) === cleanYear)
        .map((exam) => getExamRoundType(exam)),
    );
    return types.map((type) => ({
      type,
      label: roundDisplayTitle(type),
      exists: existingTypes.has(type),
    }));
  }, [yearlyCompetitionId, cleanYear, examCatalog]);

  function openYearlyModal() {
    setYearlyYearChecked(false);
    setYearlyError("");
    setYearlyModalOpen(true);
  }

  async function submitYearlyCreate(event) {
    event.preventDefault();
    setYearlyError("");
    setYearlyYearChecked(true);
    if (!yearlyCompetitionId) { setYearlyError("กรุณาเลือกรายการสอบ"); return; }
    if (!yearlyYearValid) return;
    setYearlySubmitting(true);
    try {
      const outcome = await onCreateYearlyRounds({ competitionId: yearlyCompetitionId, year: cleanYear });
      if (!outcome?.ok) {
        setYearlyError(outcome?.error || "สร้างรายการสอบประจำปีไม่สำเร็จ");
        return;
      }
      setSelectedGroupKey(`${yearlyCompetitionId}:${cleanYear}`);
      setEditingRoundId("");
      setRoundDraft(null);
      setYearlyModalOpen(false);
    } finally {
      setYearlySubmitting(false);
    }
  }

  // --- Single-round editor handlers ---
  function openRoundEditor(exam) {
    setEditingRoundId(exam.id);
    setRoundDraft({
      ...exam,
      prices: { ...(exam.prices || { paperBased: 0, onlineExam: 0 }) },
      packagePrices: { ...(exam.packagePrices || {}) },
      centerIds: [...(exam.centerIds || [])],
      venueName: exam.venueName || "",
    });
    setFieldErrors({});
    setActionError("");
  }

  function closeRoundEditor() {
    setEditingRoundId("");
    setRoundDraft(null);
    setFieldErrors({});
    setActionError("");
  }

  async function saveRoundWithAction(action) {
    if (!roundDraft) return;
    setActionError("");
    const dateFields = ["openDate", "closeDate", "editCloseDate", "examDate"];
    const dateErrors = Object.fromEntries(dateFields.filter((field) => roundDraft[field] && !isCivilDate(roundDraft[field]))
      .map((field) => [field, "กรุณากรอกวันที่ในรูปแบบ DD/MM/YYYY (ค.ศ.)"]));
    if (Object.keys(dateErrors).length) {
      setFieldErrors(dateErrors);
      setActionError("กรุณาตรวจสอบวันที่ก่อนบันทึก");
      return;
    }
    const roundType = getExamRoundType(roundDraft);
    let normalizedFinalPricing = null;
    if (action === "confirm_schedule") {
      const errors = getRoundFieldErrors(roundDraft, roundType);
      if (Object.keys(errors).length) {
        setFieldErrors(errors);
        setActionError(errors.packagePrices || "กรุณาตรวจสอบข้อมูลให้ครบถ้วนก่อนยืนยันกำหนดการ");
        return;
      }
      if (roundType !== "HEAT") {
        normalizedFinalPricing = normalizeFinalPackagePricing(
          roundDraft.competitionId,
          roundType,
          { packagePrices: roundDraft.packagePrices, guestPrice: roundDraft.guestPrice },
          { requireAtLeastOne: true, requireStudentPackage: true },
        );
      }
    } else {
      const draftErrors = {};
      if (roundDraft.openDate && roundDraft.closeDate && roundDraft.openDate > roundDraft.closeDate) {
        draftErrors.closeDate = "วันปิดรับสมัครต้องไม่อยู่ก่อนวันเปิดรับสมัคร";
      }
      if (roundType !== "HEAT") {
        try {
          normalizedFinalPricing = normalizeFinalPackagePricing(
            roundDraft.competitionId,
            roundType,
            { packagePrices: roundDraft.packagePrices, guestPrice: roundDraft.guestPrice },
            { requireAtLeastOne: true, requireStudentPackage: false },
          );
        } catch (pricingError) {
          draftErrors.packagePrices = pricingError?.message || "กรุณากรอกราคาอย่างน้อย 1 ช่อง";
        }
      }
      if (Object.keys(draftErrors).length) {
        setFieldErrors(draftErrors);
        setActionError(draftErrors.packagePrices || draftErrors.closeDate || "กรุณาตรวจสอบข้อมูลก่อนบันทึก");
        return;
      }
    }
    setFieldErrors({});
    setRoundActionBusy(`${roundDraft.id}:${action}`);
    try {
      const patch = {
        action,
        openDate: roundDraft.openDate || null,
        closeDate: roundDraft.closeDate || null,
        editCloseDate: roundDraft.editCloseDate || null,
        examDate: roundDraft.examDate || null,
        examStartTime: roundDraft.examStartTime || null,
        examEndTime: roundDraft.examEndTime || null,
        description: roundDraft.description || "",
        ...(roundDraft.id === editingExam?.id
          ? {
            selectedPastPaperIds: selectedPastPaperIdsDraft,
            excludedPastPaperIds: computeExcludedPastPaperIds(selectedPastPaperIdsDraft),
          }
          : {}),
        ...(roundType === "HEAT"
          ? {
            centerIds: roundDraft.centerIds || [],
            prices: {
              paperBased: Number(roundDraft.prices?.paperBased ?? 0),
              onlineExam: Number(roundDraft.prices?.onlineExam ?? 0),
            },
          }
          : {
            venueName: String(roundDraft.venueName || "").trim(),
            packagePrices: normalizedFinalPricing ? normalizedFinalPricing.packagePrices : {},
            guestPrice: normalizedFinalPricing ? normalizedFinalPricing.guestPrice : null,
          }),
      };
      const outcome = await onSaveExam(roundDraft.id, patch);
      if (outcome?.ok) {
        closeRoundEditor();
      } else {
        setActionError(outcome?.error || "บันทึกรอบสอบไม่สำเร็จ");
      }
    } finally {
      setRoundActionBusy("");
    }
  }

  async function triggerQuickRoundAction(exam, action, extra = {}) {
    setActionError("");
    setRoundActionBusy(`${exam.id}:${action}`);
    try {
      const outcome = await onSaveExam(exam.id, { action, ...extra });
      if (!outcome?.ok) {
        setActionError(outcome?.error || "ดำเนินการไม่สำเร็จ");
        return false;
      }
      return true;
    } finally {
      setRoundActionBusy("");
    }
  }

  if (pageMode === "form-options") {
    return (
      <div className="page-stack">
        <PageHeading
          title="ข้อมูลตัวเลือกในแบบฟอร์ม"
          description="จัดการรายการสอบ ศูนย์สอบ ข้อสอบเก่า และบัญชีรับโอนเงินแยกตามฟอร์ม Heat และ Final / Final X"
          action={catalogSaveState?.status === "conflict" ? (
            <Button variant="outline" icon="sync" onClick={onReloadCatalog}>โหลดข้อมูลล่าสุด</Button>
          ) : null}
        />
        {catalogSaveState?.status === "conflict" || catalogSaveState?.status === "error" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            <span>{catalogSaveState.error || "บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่"}</span>
            {catalogSaveState.status === "conflict" ? (
              <Button variant="outline" icon="sync" onClick={onReloadCatalog}>โหลดข้อมูลล่าสุด</Button>
            ) : null}
          </div>
        ) : catalogSaveState?.status === "saving" ? (
          <p className="m-0 text-xs font-medium text-[#5a6782]" role="status">กำลังบันทึกข้อมูล…</p>
        ) : catalogSaveState?.status === "saved" ? (
          <p className="m-0 text-xs font-medium text-emerald-700" role="status">บันทึกแล้ว</p>
        ) : null}
        <CatalogOptions
          centerCatalog={centerCatalog}
          centerFile={centerFile}
          centerPreview={centerPreview}
          excludeCenterIssues={excludeCenterIssues}
          setExcludeCenterIssues={setExcludeCenterIssues}
          onStageCenterFile={stageCenterFile}
          onApplyCenterImport={applyCenterImport}
          onSaveCenterEdit={saveCenterEdit}
          onUpdateCenter={updateCenter}
          onDeleteCenter={deleteCenter}
          newCenterCode={newCenterCode}
          setNewCenterCode={setNewCenterCode}
          newCenterName={newCenterName}
          setNewCenterName={setNewCenterName}
          onAddCenter={addCenter}
          centerPosterVersion={centerPosterVersion}
          onCenterPosterVersionChange={onCenterPosterVersionChange}
          pastPaperCatalog={pastPaperCatalog}
          setPastPaperCatalog={setPastPaperCatalog}
          paperGroupOptions={paperGroupOptions}
          newPaperGroup={newPaperGroup}
          setNewPaperGroup={setNewPaperGroup}
          newPaperName={newPaperName}
          setNewPaperName={setNewPaperName}
          newPaperPrice={newPaperPrice}
          setNewPaperPrice={setNewPaperPrice}
          onAddPastPaper={addPastPaper}
          onRemovePastPaper={removePastPaper}
          competitionCatalog={competitionCatalog}
          newCompetition={newCompetition}
          setNewCompetition={setNewCompetition}
          addCompetitionChoice={addCompetitionChoice}
          updateCompetitionChoice={updateCompetitionChoice}
          removeCompetitionChoice={removeCompetitionChoice}
          paymentAccounts={paymentAccounts}
          newPaymentAccount={newPaymentAccount}
          setNewPaymentAccount={setNewPaymentAccount}
          addPaymentAccount={addPaymentAccount}
          updatePaymentAccount={updatePaymentAccount}
          togglePaymentAccountActive={togglePaymentAccountActive}
          removePaymentAccount={removePaymentAccount}
          saveCatalogOptions={onSaveCatalog}
          catalogSaveState={catalogSaveState}
        />
      </div>
    );
  }

  const editingRoundType = roundDraft ? getExamRoundType(roundDraft) : "HEAT";

  return (
    <div className="page-stack">
      <PageHeading
        title="จัดการรายการสอบ" description="ตั้งค่ากำหนดการ ค่าสมัคร และศูนย์สอบของแต่ละรอบ"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {catalogSaveState?.status === "conflict" ? (
              <Button variant="outline" icon="sync" onClick={onReloadCatalog}>โหลดข้อมูลล่าสุด</Button>
            ) : null}
            <Button icon="plus" onClick={openYearlyModal}>
              สร้างรายการสอบประจำปี
            </Button>
          </div>
        }
      />

      {actionError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800" role="alert">
          <Icon name="info" size={16} /> {actionError}
        </div>
      ) : null}

      {/* Yearly Competition Selector Bar */}
      {yearlyGroups.length > 0 ? (() => {
        const availableYears = [...new Set(yearlyGroups.map((group) => group.year))];
        const visibleGroups = yearlyGroups.filter((group) => !groupYear || group.year === groupYear || group.key === activeGroup?.key);
        const showYearInSub = !groupYear && availableYears.length > 1;
        return (
          <section className="admin-round-picker" aria-label="เลือกรายการสอบและปีการศึกษา">
            {visibleGroups.map((group) => {
              const active = activeGroup?.key === group.key;
              const logo = examLogo(group.competitionId);
              const subText = [group.subject || group.name, showYearInSub ? group.year : ""].filter(Boolean).join(" · ");
              return (
                <button
                  key={group.key}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${group.short} · ${group.year}`}
                  onClick={() => { setSelectedGroupKey(group.key); closeRoundEditor(); }}
                >
                  {logo ? <img src={logo} alt="" /> : <span className="admin-round-picker-fallback" aria-hidden="true"><GraduationCap size={22} /></span>}
                  <span>
                    <strong>{group.short}</strong>
                    <small>{subText}</small>
                  </span>
                </button>
              );
            })}
          </section>
        );
      })() : (
        <section className="grid justify-items-center gap-3 rounded-2xl border border-dashed border-[#c9d8f5] bg-white p-8 text-center shadow-portal-card">
          <span className="grid size-12 place-items-center rounded-2xl bg-[#eef3fc] text-[#1d39a8]">
            <Icon name="calendar" size={22} />
          </span>
          <strong className="text-base font-bold text-[#0f1b44]">ยังไม่มีรายการสอบในหมวดนี้</strong>
          <p className="m-0 max-w-md text-sm text-[#5a6782]">สร้างรายการสอบประจำปีเพื่อเริ่มตั้งค่ารอบสอบ</p>
          <Button icon="plus" onClick={openYearlyModal}>
            สร้างรายการสอบประจำปี
          </Button>
        </section>
      )}

      {/* Active Competition + Year Workspace */}
      {activeGroup ? (
        <section className="admin-round-workspace" aria-label={`จัดการรอบสอบ ${activeGroup.short} ปี ${activeGroup.year}`}>
          <div className="admin-round-heading">
            <div>
              <h2>
                {activeGroup.short} · {activeGroup.year}
              </h2>
              <span>{activeGroup.rounds.length} รอบสอบ</span>
            </div>
            <div className="admin-round-heading-tools">
              {getExpectedYearlyRoundTypes(activeGroup.competitionId).some(
                (type) => !activeGroup.rounds.some((round) => getExamRoundType(round) === type),
              ) ? (
                <Button
                  variant="outline"
                  icon="plus"
                  onClick={() => {
                    setYearlyCompetitionId(activeGroup.competitionId);
                    setYearlyYear(String(activeGroup.year));
                    openYearlyModal();
                  }}
                >
                  เตรียมรอบที่ขาดของปีนี้
                </Button>
              ) : null}
              <label className="admin-round-year">
                <span className="inline-flex items-center gap-2"><CalendarDays size={18} aria-hidden="true" />ปีการศึกษา</span>
                <select value={groupYear} onChange={(event) => {
                  const year = event.target.value;
                  setGroupYear(year);
                  if (year && activeGroup?.year !== year) {
                    setSelectedGroupKey(yearlyGroups.find((group) => group.year === year)?.key || "");
                    closeRoundEditor();
                  }
                }}>
                  <option value="">ทุกปี</option>
                  {[...new Set(yearlyGroups.map((group) => group.year))].map((year) => <option key={year} value={year}>{year}</option>)}
                </select>
              </label>
            </div>
          </div>

          {/* Separate Cards for Heat, Final, Final X */}
          <div className="admin-round-cards">
            {activeGroup.rounds.map((exam) => {
              const roundType = getExamRoundType(exam);
              const isHeat = roundType === "HEAT";
              const lifecycle = exam.lifecycle || computeRoundLifecycle(exam);
              const isEditingThis = editingRoundId === exam.id;
              const isBusy = roundActionBusy.startsWith(`${exam.id}:`);
              const pkgOptions = !isHeat ? getAvailableFinalPackageOptions(exam.competitionId, roundType, exam.packagePrices) : [];
              const hasGuest = !isHeat && isConfiguredFinalPrice(exam.guestPrice);
              const hasHeatPrice = isHeat && (
                (exam.prices?.paperBased !== "" && exam.prices?.paperBased != null)
                || (exam.prices?.onlineExam !== "" && exam.prices?.onlineExam != null)
              );
              const priceLabel = isHeat ? "ค่าสมัคร" : "ค่าแพ็กเกจ";
              const priceValue = isHeat
                ? (hasHeatPrice
                  ? `Paper ฿${Number(exam.prices?.paperBased || 0).toLocaleString("th-TH")} · Online ฿${Number(exam.prices?.onlineExam || 0).toLocaleString("th-TH")}`
                  : "ยังไม่ตั้งราคา")
                : (pkgOptions.length > 0
                  ? [
                    ...pkgOptions.map((opt) => `${opt.shortLabel} ${formatFinalPrice(exam.packagePrices?.[opt.code])}`),
                    ...(hasGuest ? [`Guest ${formatFinalPrice(exam.guestPrice)}`] : []),
                  ].join(" · ")
                  : hasGuest
                    ? `เฉพาะ Guest ${formatFinalPrice(exam.guestPrice)}`
                    : "ยังไม่ตั้งราคา");
              const examTimeValue = [exam.examStartTime, exam.examEndTime]
                .filter(Boolean)
                .map((time) => String(time).slice(0, 5))
                .join(" – ") || "ยังไม่กำหนด";
              const applicationCount = roundApplicationCounts.get(exam.id)
                ?? roundApplicationCounts.get(`${exam.competitionId}:${roundType}:${activeGroup.year}`)
                ?? 0;
              const isWarningContext = lifecycle.status !== "open"
                && Boolean(lifecycle.sourceBlocker || lifecycle.configBlockers?.length);

              return (
                <article
                  key={exam.id}
                  id={`admin-exam-${exam.id}`}
                  data-round-card={exam.id}
                  data-round-type={roundType}
                  data-round-status={lifecycle.status}
                  className={`admin-round-card${isEditingThis ? " is-editing" : ""}`}
                >
                  <div className="admin-round-card-head">
                    <span className="admin-round-stamp" aria-hidden="true">
                      {isHeat ? <CalendarDays size={19} /> : <GraduationCap size={19} />}
                    </span>
                    <h3>{roundCardTitle(roundType)}</h3>
                    <span className={`admin-round-flag is-${lifecycle.status}`}>
                      {lifecycle.label}
                    </span>
                  </div>

                  <div className="admin-round-dates">
                    <span>
                      เปิดรับสมัคร
                      <strong>{formatShortThaiDate(exam.openDate)}</strong>
                    </span>
                    <ChevronRight size={17} aria-hidden="true" />
                    <span>
                      ปิดรับสมัคร
                      <strong>{formatShortThaiDate(exam.closeDate)}</strong>
                    </span>
                  </div>

                  <ul className="admin-round-facts">
                    <li>
                      <CalendarDays aria-hidden="true" />
                      <span>วันสอบ</span>
                      <b>{formatShortThaiDate(exam.examDate)}</b>
                    </li>
                    <li>
                      <Clock3 aria-hidden="true" />
                      <span>เวลาสอบ</span>
                      <b>{examTimeValue}</b>
                    </li>
                    <li>
                      <MapPin aria-hidden="true" />
                      <span>{isHeat ? "ศูนย์สอบ" : "สถานที่สอบ"}</span>
                      <b>{isHeat ? `${(exam.centerIds || []).length} แห่ง` : (exam.venueName || "ยังไม่กำหนด")}</b>
                    </li>
                    <li>
                      <Tag aria-hidden="true" />
                      <span>{priceLabel}</span>
                      <b>{priceValue}</b>
                    </li>
                    <li>
                      <Ticket aria-hidden="true" />
                      <span>ใบสมัคร</span>
                      <b>{applicationCount.toLocaleString("th-TH")} ใบ</b>
                    </li>
                  </ul>

                  <p className={`admin-round-context${isWarningContext ? " is-warning" : ""}`}>
                    <span>{lifecycle.reason || "พร้อมดำเนินการ"}</span>
                    {lifecycle.status !== "open" && lifecycle.nextStep ? (
                      <small>{lifecycle.nextStep}</small>
                    ) : null}
                  </p>

                  {/* Status-accurate action buttons */}
                  <div className="admin-round-actions">
                    <Button
                      variant="primary"
                      onClick={() => openRoundEditor(exam)}
                    >
                      <PencilLine size={16} aria-hidden="true" />
                      ตั้งค่ารอบ
                    </Button>

                    {lifecycle.canOpenNow ? (
                      <Button
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => triggerQuickRoundAction(exam, "open_now")}
                      >
                        เปิดรับตอนนี้
                      </Button>
                    ) : null}

                    {lifecycle.canCloseNow ? (
                      <Button
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => triggerQuickRoundAction(exam, "close_now")}
                      >
                        ปิดรับตอนนี้
                      </Button>
                    ) : null}

                    {lifecycle.status === "closed" ? (
                      <>
                        <Button
                          variant="outline"
                          disabled={isBusy || !lifecycle.canReopen}
                          onClick={() => setReopenDialogExam(exam)}
                        >
                          เปิดรับสมัครต่อ
                        </Button>
                        <Button
                          variant="outline"
                          disabled={isBusy || !lifecycle.canCreateTempLink}
                          onClick={() => setTempLinkDialogExam(exam)}
                        >
                          <Link2 size={15} aria-hidden="true" />
                          สร้างลิงก์สมัครชั่วคราว
                        </Button>
                        {lifecycle.canGenerateHeatIds ? (
                          <Button
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => setHeatNumberDialogExam(exam)}
                          >
                            สร้างเลขประจำตัวสอบ
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>

          {/* Focused Single-Round Editor Modal (shown when admin clicks ตั้งค่ารอบ) */}
          {editingExam && roundDraft ? (
            <div
              className="admin-round-modal-backdrop"
              onClick={(event) => {
                if (event.target === event.currentTarget && !roundActionBusy) closeRoundEditor();
              }}
            >
              <section
                role="dialog"
                aria-modal="true"
                className="admin-single-round-editor admin-round-modal"
                aria-label={`แก้ไขรอบ ${roundCardTitle(editingRoundType)} · ${activeGroup.short} ${activeGroup.year}`}
                data-round-editor={editingExam.id}
              >
                <div className="admin-round-modal-head">
                  <h2>
                    แก้ไขรอบ {roundCardTitle(editingRoundType)} · {activeGroup.short} {activeGroup.year}
                  </h2>
                  <button
                    type="button"
                    className="admin-round-modal-close"
                    aria-label="ปิดหน้าต่าง"
                    disabled={Boolean(roundActionBusy)}
                    onClick={closeRoundEditor}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>

                <div className="admin-round-modal-body">
                  {/* Schedule & Exam Date/Time */}
                  <div className="grid gap-3">
                    <h3 className="admin-round-modal-section-title">1. กำหนดการรับสมัครและวันสอบ (เวลาไทย)</h3>
                    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="วันเปิดรับสมัคร" required>
                        <CivilDateInput
                          value={roundDraft.openDate || ""}
                          onChange={(date) => { setRoundDraft((c) => ({ ...c, openDate: date })); setFieldErrors((e) => ({ ...e, openDate: "" })); }}
                        />
                        {fieldErrors.openDate ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.openDate}</small> : null}
                      </Field>
                      <Field label="วันปิดรับสมัคร" required>
                        <CivilDateInput
                          value={roundDraft.closeDate || ""}
                          onChange={(date) => { setRoundDraft((c) => ({ ...c, closeDate: date })); setFieldErrors((e) => ({ ...e, closeDate: "" })); }}
                        />
                        {fieldErrors.closeDate ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.closeDate}</small> : null}
                      </Field>
                      <Field label="วันปิดแก้ไขข้อมูลใบสมัคร">
                        <CivilDateInput
                          value={roundDraft.editCloseDate || ""}
                          onChange={(date) => { setRoundDraft((c) => ({ ...c, editCloseDate: date })); setFieldErrors((e) => ({ ...e, editCloseDate: "" })); }}
                        />
                        {fieldErrors.editCloseDate ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.editCloseDate}</small> : null}
                      </Field>
                      <Field label="วันสอบ" required>
                        <CivilDateInput
                          value={roundDraft.examDate || ""}
                          onChange={(date) => { setRoundDraft((c) => ({ ...c, examDate: date })); setFieldErrors((e) => ({ ...e, examDate: "" })); }}
                        />
                        {fieldErrors.examDate ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.examDate}</small> : null}
                      </Field>
                      <Field label="เวลาเริ่มสอบ">
                        <input
                          type="time"
                          value={roundDraft.examStartTime || ""}
                          onChange={(event) => setRoundDraft((c) => ({ ...c, examStartTime: event.target.value }))}
                        />
                      </Field>
                      <Field label="เวลาสิ้นสุดสอบ">
                        <input
                          type="time"
                          value={roundDraft.examEndTime || ""}
                          onChange={(event) => setRoundDraft((c) => ({ ...c, examEndTime: event.target.value }))}
                        />
                      </Field>
                    </div>
                  </div>

                  {/* Heat-specific: Centers & Paper/Online Prices */}
                  {editingRoundType === "HEAT" ? (
                    <>
                      <div className="grid gap-3 border-t border-[#e8eef8] pt-4">
                        <h3 className="admin-round-modal-section-title">2. ค่าสมัครสอบ Heat (บาท)</h3>
                        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
                          <Field label="ราคา Paper-Based (บาท)" required>
                            <input
                              type="number"
                              min="0"
                              value={roundDraft.prices?.paperBased ?? ""}
                              onChange={(event) => {
                                setRoundDraft((c) => ({ ...c, prices: { ...(c.prices || {}), paperBased: event.target.value === "" ? "" : Number(event.target.value) } }));
                                setFieldErrors((e) => ({ ...e, paperPrice: "" }));
                              }}
                            />
                            {fieldErrors.paperPrice ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.paperPrice}</small> : null}
                          </Field>
                          <Field label="ราคา Online Exam (บาท)" required>
                            <input
                              type="number"
                              min="0"
                              value={roundDraft.prices?.onlineExam ?? ""}
                              onChange={(event) => {
                                setRoundDraft((c) => ({ ...c, prices: { ...(c.prices || {}), onlineExam: event.target.value === "" ? "" : Number(event.target.value) } }));
                                setFieldErrors((e) => ({ ...e, onlinePrice: "" }));
                              }}
                            />
                            {fieldErrors.onlinePrice ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.onlinePrice}</small> : null}
                          </Field>
                        </div>
                      </div>
                      <div className="grid gap-2 border-t border-[#e8eef8] pt-4">
                        <h3 className="admin-round-modal-section-title">3. ศูนย์สอบที่เปิดรับในรอบนี้</h3>
                        <CenterSelectionList
                          centerCatalog={centerCatalog}
                          selectedIds={roundDraft.centerIds || []}
                          onChange={(centerIds) => {
                            setRoundDraft((c) => ({ ...c, centerIds }));
                            setFieldErrors((e) => ({ ...e, centerIds: "" }));
                          }}
                        />
                        {fieldErrors.centerIds ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.centerIds}</small> : null}
                      </div>
                    </>
                  ) : (
                    /* Final / Final X specific: Venue Name, Package Prices, Per-round Shirt Chart */
                    <>
                      <div className="grid gap-3 border-t border-[#e8eef8] pt-4">
                        <h3 className="admin-round-modal-section-title">2. สถานที่จัดสอบและราคาแพ็กเกจ</h3>
                        <Field label="ชื่อสถานที่จัดสอบ" required hint="แสดงในแบบฟอร์มสมัคร">
                          <input
                            value={roundDraft.venueName || ""}
                            placeholder="เช่น โรงแรมเซ็นทารา แกรนด์ แอท เซ็นทรัลเวิลด์ หรือ Hong Kong Convention Centre"
                            onChange={(event) => {
                              setRoundDraft((c) => ({ ...c, venueName: event.target.value }));
                              setFieldErrors((e) => ({ ...e, venueName: "" }));
                            }}
                          />
                          {fieldErrors.venueName ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.venueName}</small> : null}
                        </Field>
                        <FinalPackagePriceFields
                          exam={roundDraft}
                          onChange={(patch) => {
                            setRoundDraft((c) => ({ ...c, ...patch }));
                            setFieldErrors((e) => ({ ...e, packagePrices: "" }));
                          }}
                        />
                        {fieldErrors.packagePrices ? <small className="text-xs font-semibold text-red-700" role="alert">{fieldErrors.packagePrices}</small> : null}
                      </div>

                      <div className="grid gap-3 border-t border-[#e8eef8] pt-4">
                        <h3 className="admin-round-modal-section-title">3. รูปตารางไซซ์เสื้อประจำรอบนี้</h3>
                        <RoundShirtImageUploader
                          roundId={editingExam.id}
                          images={editingExam.shirtImages || {}}
                          onChange={(nextImages) => {
                            onRoundShirtImagesChange?.(editingExam.id, nextImages);
                          }}
                          notify={notify}
                        />
                      </div>
                    </>
                  )}

                  <div className="border-t border-[#e8eef8] pt-4">
                    <CompetitionPastPaperSection
                      competitionId={pastPaperTargetCompId}
                      competitionShort={activeGroup.short}
                      roundLabel={roundDisplayTitle(editingRoundType)}
                      matchingPapers={matchingPastPapers}
                      selectedIds={selectedPastPaperIdsDraft}
                      savedKnownIdSet={savedKnownPastPaperIdSet}
                      hasPriorSave={hasPriorPastPaperSave}
                      dirty={pastPaperSelectionDirty}
                      saving={pastPaperSaving}
                      error={pastPaperSaveError}
                      onTogglePaper={toggleCompetitionPastPaper}
                      onSelectAll={selectAllCompetitionPastPapers}
                      onSave={savePastPaperSettings}
                    />
                  </div>

                  {/* DB-managed grades read-only summary */}
                  <div className="grid gap-2 rounded-xl border border-[#dce4f5] bg-[#f5f8ff] p-3.5">
                    <strong className="text-xs font-semibold text-[#1e3570]">ชุดระดับชั้นที่ผูกจากฐานข้อมูล ({(editingExam.gradeOptions || []).length} ระดับ)</strong>
                    <div className="flex flex-wrap gap-1.5">
                      {(editingExam.gradeOptions || []).map((grade) => (
                        <span key={grade} className="rounded-md border border-[#c9d8f5] bg-white px-2 py-0.5 text-[11px] font-medium text-[#0f1b44]">{grade}</span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Separate Draft vs Confirm Schedule buttons */}
                <div className="admin-round-modal-foot">
                  <span className="admin-round-modal-hint">
                    การกด “บันทึกร่าง” จะเก็บข้อมูลไว้โดยยังไม่เปิดรับสมัคร · กด “ยืนยันกำหนดการ” เมื่อพร้อมให้ระบบเปิด–ปิดตามวันเวลาไทย
                  </span>
                  <div className="admin-round-modal-actions">
                    <Button
                      variant="outline"
                      disabled={Boolean(roundActionBusy)}
                      onClick={closeRoundEditor}
                    >
                      ยกเลิก
                    </Button>
                    <Button
                      variant="outline"
                      disabled={Boolean(roundActionBusy)}
                      onClick={() => saveRoundWithAction("save_draft")}
                    >
                      {roundActionBusy === `${editingExam.id}:save_draft` ? "กำลังบันทึกร่าง…" : "บันทึกร่าง"}
                    </Button>
                    <Button
                      disabled={Boolean(roundActionBusy)}
                      onClick={() => saveRoundWithAction("confirm_schedule")}
                    >
                      <Check size={16} aria-hidden="true" />
                      {roundActionBusy === `${editingExam.id}:confirm_schedule` ? "กำลังยืนยันกำหนดการ…" : "ยืนยันกำหนดการ"}
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Yearly Competition Creation Modal */}
      {yearlyModalOpen ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="สร้างรายการสอบประจำปี">
          <form className="grid w-full max-w-lg gap-4 rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl" onSubmit={submitYearlyCreate} noValidate>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">สร้างรายการสอบประจำปี</h3>
              </div>
              <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" onClick={() => setYearlyModalOpen(false)} />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="รายการสอบ" required>
                <select value={yearlyCompetitionId} onChange={(event) => { setYearlyCompetitionId(event.target.value); setYearlyError(""); }} required>
                  {activeCompetitions.map((comp) => (
                    <option key={comp.id} value={comp.id}>{comp.short} — {comp.name}</option>
                  ))}
                </select>
              </Field>
              <Field
                label="ปีการศึกษา"
                hint="กรอกปี ค.ศ. 4 หลัก เช่น 2027"
                error={yearlyYearChecked && !yearlyYearValid ? YEARLY_YEAR_ERROR : undefined}
                required
              >
                <input
                  value={yearlyYear}
                  inputMode="numeric"
                  onChange={(event) => { setYearlyYear(event.target.value); setYearlyError(""); }}
                  onBlur={() => setYearlyYearChecked(true)}
                  readOnly={yearlySubmitting}
                  required
                />
              </Field>
            </div>

            {yearlyYearValid ? <div className="grid gap-2 rounded-xl border border-[#dce4f5] bg-[#f5f8ff] p-3.5">
              <strong className="text-xs font-semibold text-[#1e3570]">รอบสอบที่จะสร้าง</strong>
              <ul className="m-0 grid gap-1.5 pl-4 text-xs text-[#0f1b44]">
                {yearlyPreviewRounds.map((round) => (
                  <li key={round.type}>
                    <strong>{round.label}</strong>{" "}
                    <span className={round.exists ? "text-[#5a6782]" : "font-semibold text-[#1d39a8]"}>
                      {round.exists ? "— มีอยู่แล้ว" : "— ฉบับร่าง"}
                    </span>
                  </li>
                ))}
              </ul>
            </div> : null}

            {yearlyError ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{yearlyError}</p> : null}

            <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8eef8] pt-3">
              <Button variant="outline" onClick={() => setYearlyModalOpen(false)} disabled={yearlySubmitting}>ยกเลิก</Button>
              <Button type="submit" icon="plus" disabled={yearlySubmitting}>
                {yearlySubmitting ? "กำลังเตรียมรอบสอบ…" : "สร้างและไปหน้าจัดการรอบ"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Post-Close Dialogs */}
      {reopenDialogExam ? (
        <ReopenRoundDialog
          exam={reopenDialogExam}
          busy={roundActionBusy === `${reopenDialogExam.id}:reopen`}
          onConfirm={(id, closeDate) => triggerQuickRoundAction(reopenDialogExam, "reopen", { closeDate })}
          onClose={() => setReopenDialogExam(null)}
        />
      ) : null}

      {tempLinkDialogExam ? (
        <TempLinkManagerDialog
          exam={tempLinkDialogExam}
          onClose={() => setTempLinkDialogExam(null)}
          notify={notify}
        />
      ) : null}

      {heatNumberDialogExam ? (
        <HeatExamNumberDialog
          exam={heatNumberDialogExam}
          onGenerated={() => onReloadCatalog?.()}
          onClose={() => setHeatNumberDialogExam(null)}
          notify={notify}
        />
      ) : null}
    </div>
  );
}
