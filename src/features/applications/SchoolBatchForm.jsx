import { studentErrors, examErrors, paymentErrors, useRegistrationErrors } from "./registrationErrors.js";
import { UploadProgress } from './UploadProgress.jsx';
import { prepareRegistrationSlip } from './registrationSlip.js';
import { SchoolField } from "./SchoolField.jsx";
import { getBangkokTodayISO } from "../../../shared/roundLifecycle.js";
import { REGISTRATION_PHONE_MAX_LENGTH, registrationPhoneDigits } from "../../../shared/registrationPhone.js";
import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useConfirm } from "../../ConfirmDialog.jsx";
import { filterSelectablePastPapers, groupSellablePastPapers } from "../../../shared/pastPapers.js";
import { DEFAULT_CENTER_CATALOG, ONLINE_CENTER_CODE, getCommonCenters, isOnlineCenter } from "../../centers.js";
import { readWorkbook } from "../../excel.js";
import { downloadSchoolTemplate, parseSchoolWorkbook } from "../../schoolBatchWorkbook.js";
import { formatThaiDate, getExamRoundType } from "../../examUtils.js";
import { formatCompetitionRoundTitle, formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { Button, CivilDateInput, Icon, PageHeading } from "../../components/ui/index.jsx";
import { ApplicantReviewDetails } from "./ApplicantReviewDetails.jsx";
import { ApplicationField } from "./FormFields.jsx";
import { APPLICATION_STEPS, ApplicationProgress, ApplicationStepActions, ApplicationStepTotal } from "./ApplicationSteps.jsx";
import { getActiveExamYear, normalizeExamFormat } from "./applicationUtils.js";
import { createSchoolApplicant, formatExamSession, formatExamTime, getCompetitionExamEmailValue, getCompetitionExamPrice, getSlipMimeType } from "./formUtils.js";
import { CompetitionCardTitle, CompetitionFormatPicker, CompetitionPriceSummary, PaymentAccountCards, filterPaymentAccountsForGroup } from "./FormOptions.jsx";
import { CenterPosterPreview } from "./CenterPosterPreview.jsx";
import { CertificatePhotoForm } from "./CertificatePhotoForm.jsx";
import { schoolDraftPhotoUrl, stageSchoolDraftPhoto } from "../../stagedFileSubmission.js";

export function SchoolBatchForm({ kind, prefill, batch, setBatch, onSubmit, draftNotice, draftKey, notify, step, setStep, competitionFees, examCatalog, competitionCatalog = [], examYear, centerCatalog, pastPaperCatalog, pastPaperSaleSettings = [], sellablePastPapers = null, paymentAccounts, competitions, centerPosterVersion = null, backendEnabled = false }) {
  const confirmAction = useConfirm();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [slipProgress, setSlipProgress] = useState(null);
  const [slipUploading, setSlipUploading] = useState(false);
  const [formError, setFormError] = useState("");
  const [errorSection, setErrorSection] = useState("");
  const [excelPreview, setExcelPreview] = useState(null);
  const [excelImportMessage, setExcelImportMessage] = useState("");
  const [expandedApplicantIds, setExpandedApplicantIds] = useState(() => new Set());
  const activeExamYear = examYear || getActiveExamYear(examCatalog, "HEAT");
  const papersReady = sellablePastPapers ? sellablePastPapers.ready : true;
  const papersLoading = sellablePastPapers ? sellablePastPapers.loading : false;
  const papersFailed = sellablePastPapers ? sellablePastPapers.failed : false;
  const papersError = sellablePastPapers?.error || "";
  const selectablePastPaperCatalog = sellablePastPapers
    ? (sellablePastPapers.ready ? sellablePastPapers.papers : [])
    : filterSelectablePastPapers(pastPaperCatalog, {
      saleSettings: pastPaperSaleSettings,
      year: activeExamYear,
      roundType: "HEAT",
    });
  const pastPaperGroups = papersReady
    ? groupSellablePastPapers(selectablePastPaperCatalog, competitionCatalog)
    : [];
  const formPaymentAccounts = filterPaymentAccountsForGroup(paymentAccounts, "heat");
  const allPastPapers = pastPaperGroups.flatMap((group) => group.items);
  // NEVER skip the past-paper step while loading or when the sellable API failed!
  const skipPapers = papersReady && allPastPapers.length === 0;
  useEffect(() => {
    if (skipPapers && step === APPLICATION_STEPS.papers) {
      setStep(APPLICATION_STEPS.payment);
    }
  }, [skipPapers, step, setStep]);

  const activeCenterCatalog = centerCatalog?.length ? centerCatalog : backendEnabled ? [] : DEFAULT_CENTER_CATALOG;
  const activeApplicant = batch.applicants.find((applicant) => applicant.id === batch.activeId) || batch.applicants[0];
  const activeIndex = Math.max(0, batch.applicants.findIndex((applicant) => applicant.id === activeApplicant.id));
  const previous = batch.applicants[activeIndex - 1];
  const canCopySchool = previous?.schoolName && (previous.schoolName !== "Other" || previous.certificateSchoolName?.trim());

  const canCopyAddress = previous && [previous.address1, previous.city, previous.province, previous.postalCode]
    .every((value) => value?.trim());

  function copyPreviousSchool() {
    if (!canCopySchool) return;
    updateActiveFields({
      schoolName: previous.schoolName,
      certificateSchoolName: previous.schoolName === "Other" ? previous.certificateSchoolName : "",
    });
  }

  function copyPreviousAddress() {
    if (!canCopyAddress) return;
    const { address1, address2 = "", city, province, postalCode } = previous;
    updateActiveFields({ address1, address2, city, province, postalCode });
  }

  function updateActiveFields(fields) {
    setBatch((current) => ({
      ...current,
      applicants: current.applicants.map((applicant) => applicant.id === activeApplicant.id
        ? { ...applicant, ...fields }
        : applicant),
    }));
    setFormError("");
    setErrorSection("");
  }

  function storeDraftPhoto(file, onProgress) {
    return backendEnabled && draftKey
      ? stageSchoolDraftPhoto(draftKey, { fileName: file.name, mimeType: file.type, blob: file }, onProgress)
      : null;
  }
  const centersForCompetition = (competitionId) => getCommonCenters([competitionId], examCatalog, activeCenterCatalog, {
    year: activeExamYear,
    roundType: "HEAT",
    roundId: competitions.find((competition) => competition.id === competitionId)?.roundId,
  });
  const formatForApplicantCompetition = (applicant, competitionId) => normalizeExamFormat(applicant.formats?.[competitionId], normalizeExamFormat(applicant.format));
  const activeApplicantHasPaperBased = competitions.some((competition) => activeApplicant.competitionIds.includes(competition.id) && formatForApplicantCompetition(activeApplicant, competition.id) === "Paper-Based");
  const examEmailForApplicantCompetition = (applicant, competitionId) => getCompetitionExamEmailValue(applicant.examEmailsByCompetition, competitionId, applicant.examEmail);
  const centerForApplicantCompetition = (applicant, competitionId) => applicant.centersByCompetition?.[competitionId] ?? (applicant.competitionIds?.length === 1 ? applicant.center || "" : "");
  const examScheduleSummary = competitions.map((competition) => {
    const exam = examCatalog.find((item) => item.id === competition.roundId)
      || examCatalog.find((item) => item.competitionId === competition.id && item.year === activeExamYear && getExamRoundType(item) === "HEAT");
    return `${competition.short} ${formatExamTime(exam)}`;
  }).join(" · ");

  const catalogKey = JSON.stringify(allPastPapers.map(({ id, title, price }) => [id, title, price]));
  useEffect(() => {
    if (!papersReady || !excelPreview || excelPreview.catalogKey === catalogKey) return;
    setExcelPreview(null);
    setExcelImportMessage("รายการหรือราคาข้อสอบเก่าเปลี่ยนแปลง กรุณาตรวจไฟล์อีกครั้ง");
  }, [papersReady, excelPreview, catalogKey]);

  async function stageSchoolWorkbook(file) {
    setExcelPreview(null);
    setExcelImportMessage("");
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setExcelImportMessage("ไฟล์ Excel ต้องมีขนาดไม่เกิน 20 MB");
      return;
    }
    try {
      const workbook = await readWorkbook(file);
      const parsed = parseSchoolWorkbook(workbook, {
        centerCatalog: activeCenterCatalog,
        competitions,
        examCatalog,
        pastPaperCatalog: selectablePastPaperCatalog,
        year: activeExamYear,
      });
      setExcelPreview({ ...parsed, catalogKey, fileName: file.name });
      setExcelImportMessage(parsed.issues.length ? `พบข้อผิดพลาด ${parsed.issues.length} รายการในไฟล์ โปรดแก้ไขก่อนนำเข้า` : `อ่านข้อมูลผู้สมัคร ${parsed.applicants.length} คนแล้ว · โปรดตรวจสอบข้อมูลตัวอย่างก่อนแทนที่รายชื่อปัจจุบัน`);
    } catch (error) {
      setExcelImportMessage(error?.message || "ไม่สามารถเปิดไฟล์ Excel ได้ โปรดตรวจสอบไฟล์แล้วดำเนินการอีกครั้ง");
    }
  }

  function importSchoolWorkbookPreview() {
    if (!papersReady || !excelPreview || excelPreview.catalogKey !== catalogKey || excelPreview.issues.length || !excelPreview.applicants.length) return;
    clear();
    const applicants = excelPreview.applicants.map(({ rowId, centerId, ...applicant }, index) => ({
      ...applicant, id: `school-excel-${Date.now()}-${index + 1}`,
    }));
    setBatch((current) => ({
      ...current,
      applicants,
      activeId: applicants[0].id,
      confirmDetails: false,
      marketingConsent: excelPreview.consent,
      paymentSlipFileName: "",
      paymentSlipFile: null,
      paymentSlipError: "",
      source: "excel",
    }));
    setExcelImportMessage(`นำเข้าข้อมูลผู้สมัคร ${applicants.length} คนจาก ${excelPreview.fileName} แล้ว · โปรดตรวจที่อยู่และศูนย์สอบของแต่ละคน`);
    setExcelPreview(null);
    setFormError("");
    setErrorSection("");
  }

  const summary = step === APPLICATION_STEPS.payment && !batch.checkout;
  function validate(destination, student = activeApplicant) {
    if (destination === APPLICATION_STEPS.student) return studentErrors(student);
    if (destination === APPLICATION_STEPS.competition) return examErrors(student, competitions, {
      format: id => formatForApplicantCompetition(student, id),
      centers: centersForCompetition,
      center: id => centerForApplicantCompetition(student, id),
      examEmail: id => examEmailForApplicantCompetition(student, id),
    });
    if (destination === APPLICATION_STEPS.payment && batch.checkout) return paymentErrors(batch.paymentSlipFile, batch.confirmDetails, batch.paymentSlipError);
    return {};
  }
  const { errors, show, attributes, clear } = useRegistrationErrors(step, activeApplicant.id, validate);

  function navigate(student, destination, editing = false) {
    if (skipPapers && destination === APPLICATION_STEPS.papers) destination = APPLICATION_STEPS.competition;
    clear();
    setFormError("");
    setErrorSection("");
    if (destination === APPLICATION_STEPS.competition) {
      const available = student.competitionIds.filter(id => competitions.some(c => c.id === id));
      if (available.length !== student.competitionIds.length) {
        updateApplicant(student.id, "competitionIds", available);
        setErrorSection("exam");
        setFormError("มีรายการสอบปิดรับสมัครแล้ว กรุณาตรวจสอบรายการที่ยังเปิดรับอีกครั้ง");
      }
    }
    setBatch(current => ({
      ...current, activeId: student.id, checkout: false, confirmDetails: false,
      applicants: current.applicants.map(entry => {
        if (entry.id === student.id) return { ...entry, editing, resumeStep: destination === APPLICATION_STEPS.payment ? step : destination };
        if (entry.id === activeApplicant.id && step > 0 && step < APPLICATION_STEPS.payment) return { ...entry, resumeStep: step };
        return entry;
      }),
    }));
    setStep(destination);
  }

  function checkout() {
    if (!papersReady) return false;
    for (const student of batch.applicants) {
      for (const destination of [APPLICATION_STEPS.student, APPLICATION_STEPS.competition]) {
        if (!Object.keys(validate(destination, student)).length) continue;
        navigate(student, destination, true);
        show(destination, student.id);
        return false;
      }
    }
    if (summary) {
      clear();
      setBatch(current => ({ ...current, checkout: true, confirmDetails: false }));
      requestAnimationFrame(() => {
        const payment = document.getElementById("group-payment");
        payment?.focus({ preventScroll: true });
        payment?.scrollIntoView({ block: "start" });
      });
    }
    return true;
  }

  function totalsFor(applicant) {
    const selectedCompetitions = competitions.filter((competition) => applicant.competitionIds.includes(competition.id));
    const selectedPapers = allPastPapers.filter((paper) => applicant.pastPaperIds.includes(paper.id));
    const papersTotal = selectedPapers.reduce((sum, paper) => sum + paper.price, 0);
    const registrationFee = selectedCompetitions.reduce((sum, competition) => sum + getCompetitionExamPrice(examCatalog, competition.id, "HEAT", formatForApplicantCompetition(applicant, competition.id), competitionFees, activeExamYear, competition.roundId), 0);
    return { selectedCompetitions, selectedPapers, papersTotal, registrationFee, totalPayment: papersTotal + registrationFee };
  }

  const applicantTotals = batch.applicants.map(totalsFor);
  const batchTotals = applicantTotals.reduce((sum, item) => ({
    papersCount: sum.papersCount + item.selectedPapers.length,
    examsCount: sum.examsCount + item.selectedCompetitions.length,
    papersTotal: sum.papersTotal + item.papersTotal,
    registrationFee: sum.registrationFee + item.registrationFee,
    totalPayment: sum.totalPayment + item.totalPayment,
  }), { papersCount: 0, examsCount: 0, papersTotal: 0, registrationFee: 0, totalPayment: 0 });

  function updateApplicant(id, key, value) {
    setBatch((current) => ({
      ...current,
      applicants: current.applicants.map((applicant) => applicant.id === id ? { ...applicant, [key]: value } : applicant),
    }));
    setFormError("");
    setErrorSection("");
  }

  function toggleCompetition(id) {
    const applicant = activeApplicant;
    const competitionIds = applicant.competitionIds.includes(id)
      ? applicant.competitionIds.filter((competitionId) => competitionId !== id)
      : [...applicant.competitionIds, id];
    setBatch((current) => ({ ...current, applicants: current.applicants.map((item) => item.id === applicant.id ? { ...item, competitionIds } : item) }));
    setFormError("");
    setErrorSection("");
  }

  function updateApplicantFormat(competitionId, format) {
    setBatch((current) => ({ ...current, applicants: current.applicants.map((applicant) => {
      if (applicant.id !== activeApplicant.id) return applicant;
      const currentCenter = applicant.centersByCompetition?.[competitionId]
        || (applicant.competitionIds?.length === 1 ? applicant.center : "");
      const centersByCompetition = format === "Online" || isOnlineCenter(currentCenter)
        ? { ...applicant.centersByCompetition, [competitionId]: "" }
        : applicant.centersByCompetition;
      return { ...applicant, formats: { ...applicant.formats, [competitionId]: format }, centersByCompetition };
    }) }));
    setFormError("");
    setErrorSection("");
  }

  function togglePastPaper(id) {
    const applicant = activeApplicant;
    updateActiveFields({ declinedPapers: false, pastPaperIds: applicant.pastPaperIds.includes(id)
      ? applicant.pastPaperIds.filter((paperId) => paperId !== id)
      : [...applicant.pastPaperIds, id] });
  }

  function addApplicant() {
    clear();
    setStep(APPLICATION_STEPS.student);
    setBatch((current) => {
      const id = `school-applicant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const applicant = createSchoolApplicant(id);
      return { ...current, checkout: false, confirmDetails: false, applicants: [...current.applicants.map(entry => entry.id === current.activeId && step < APPLICATION_STEPS.payment ? { ...entry, resumeStep: step } : entry), applicant], activeId: id };
    });
    setFormError("");
    setErrorSection("");
  }

  async function removeApplicant(applicant, position) {
    const blank = createSchoolApplicant(applicant.id, position === 1 ? prefill : undefined);
    const hasData = applicant.declinedPapers || Object.entries(blank).some(([field, initial]) => {
      const value = applicant[field];
      if (typeof value === "string") return Boolean(value.trim()) && value !== initial;
      return value && typeof value === "object" && Object.values(value).some(Boolean);
    });
    if (hasData) {
      const name = [applicant.firstName, applicant.middleName, applicant.lastName].map(part => part?.trim()).filter(Boolean).join(" ") || `ผู้เข้าสอบคนที่ ${position}`;
      const confirmed = await confirmAction({
        title: "ลบผู้เข้าสอบคนนี้?",
        message: `ข้อมูลที่กรอกไว้ของ ${name} จะถูกนำออกจากชุดใบสมัคร`,
        confirmLabel: "ลบผู้เข้าสอบ",
        tone: "danger",
      });
      if (!confirmed) return;
    }
    if (step < APPLICATION_STEPS.payment && applicant.id === activeApplicant.id) {
      const resume = (previous || batch.applicants[1])?.resumeStep || APPLICATION_STEPS.student;
      setStep(skipPapers && resume === APPLICATION_STEPS.papers ? APPLICATION_STEPS.competition : resume);
    }
    setBatch((current) => {
      if (current.applicants.length <= 1) return current;
      const index = current.applicants.findIndex((entry) => entry.id === applicant.id);
      if (index < 0) return current;
      const applicants = current.applicants.filter((entry) => entry.id !== applicant.id);
      return { ...current, applicants, activeId: current.activeId === applicant.id ? applicants[Math.max(0, index - 1)].id : current.activeId };
    });
    setFormError("");
    setErrorSection("");
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (summary || isSubmitting || slipUploading || photoUploading) return;
    if (step === APPLICATION_STEPS.payment && (!event.nativeEvent.submitter || !checkout())) return;
    if (step >= APPLICATION_STEPS.papers && !papersReady) return;
    const issues = validate(step);
    if (issues.competition && activeApplicant.competitionIds.length) {
      navigate(activeApplicant, step, activeApplicant.editing);
      return;
    }
    if (Object.keys(issues).length) {
      show();
      return;
    }
    if (step !== APPLICATION_STEPS.payment) {
      const finish = activeApplicant.editing || (skipPapers && step === APPLICATION_STEPS.competition);
      navigate(activeApplicant, finish ? APPLICATION_STEPS.payment : step + 1);
      return;
    }
    if (!formPaymentAccounts.length) {
      setFormError("ขณะนี้ไม่มีบัญชีรับโอนเงินแสดงในแบบฟอร์ม โปรดติดต่อผู้ดูแลระบบ");
      setErrorSection("payment");
      return;
    }
    setFormError("");
    setErrorSection("");
    const batchId = `school-batch-${Date.now()}`;
    const batchApplications = batch.applicants.map((applicant) => {
      const totals = totalsFor(applicant);
      const school = applicant.schoolName === "Other" ? applicant.certificateSchoolName.trim() : applicant.schoolName;
      const examListings = totals.selectedCompetitions.map((competition) => {
        const format = formatForApplicantCompetition(applicant, competition.id);
        const selectedCenter = format === "Online"
          ? activeCenterCatalog.find((center) => center.code === ONLINE_CENTER_CODE) || (!backendEnabled ? DEFAULT_CENTER_CATALOG.find((center) => center.code === ONLINE_CENTER_CODE) : null)
          : centersForCompetition(competition.id).find((center) => center.name === centerForApplicantCompetition(applicant, competition.id));
        const fee = getCompetitionExamPrice(examCatalog, competition.id, "HEAT", format, competitionFees, activeExamYear, competition.roundId);
        return { ...competition, grade: applicant.grades[competition.id], format, examEmail: format === "Online" ? examEmailForApplicantCompetition(applicant, competition.id).trim() : "", fee, chargedFee: fee, center: selectedCenter?.name || "", centerId: selectedCenter?.id || "", centerCode: selectedCenter?.code || "", centerSnapshot: selectedCenter ? { id: selectedCenter.id, code: selectedCenter.code, name: selectedCenter.name } : null };
      });
      const formats = new Set(examListings.map((listing) => listing.format));
      const centerSummary = [...new Set(examListings.map((listing) => listing.center).filter(Boolean))].join(" · ");
      const singleCenter = examListings[0]?.centerSnapshot || null;
      return {
        ...applicant,
        source: "school",
        kind,
        examYear: activeExamYear,
        candidate: [applicant.firstName, applicant.middleName, applicant.lastName].map(part => part?.trim()).filter(Boolean).join(" "),
        school,
        contactEmail: applicant.email,
        grade: examListings.map((competition) => `${competition.short}: ${competition.grade}`).join(" · "),
        format: formats.size > 1 ? "Mixed" : formats.has("Online") ? "Online Exam" : "On-site",
        center: centerSummary,
        centerId: singleCenter?.id || "",
        centerCode: singleCenter?.code || "",
        centerSnapshot: singleCenter,
        examListings,
        examEmail: examListings.find((listing) => listing.format === "Online")?.examEmail || "",
        pastPaperSelections: totals.selectedPapers,
        expectedPastPaperPrices: Object.fromEntries(totals.selectedPapers.map((paper) => [paper.id, Number(paper.price || 0)])),
        pastPapersTotal: totals.papersTotal,
        registrationFee: totals.registrationFee,
        totalPayment: totals.totalPayment,
        marketingConsent: Boolean(batch.marketingConsent),
        certificatePhoto: applicant.certificatePhoto || null,
        sourceHeatId: prefill?.id || "",
        batchId,
        groupName: batch.groupName?.trim() || "",
        invoiceTotal: batchTotals.totalPayment,
      };
    });
    setIsSubmitting(true);
    try {
      const outcome = await onSubmit({
        source: "school",
        kind,
        batchId,
        batchApplications,
        totalPayment: batchTotals.totalPayment,
        paymentAccountsSnapshot: formPaymentAccounts.map((account) => ({ ...account })),
        schoolBatch: { groupName: batch.groupName?.trim() || "", source: batch.source || "manual", paymentSlipFileName: batch.paymentSlipFileName, paymentSlipFile: batch.paymentSlipFile, marketingConsent: Boolean(batch.marketingConsent) },
      });
      if (outcome?.ok === false) {
        if (["PAST_PAPER_NOT_FOR_SALE", "PAST_PAPER_PRICE_CHANGED"].includes(outcome.code)) {
          setBatch((current) => {
            const invalidSet = new Set(outcome.invalidPastPaperIds || []);
            return {
              ...current,
              confirmDetails: false,
              applicants: invalidSet.size
                ? current.applicants.map((applicant) => ({
                  ...applicant,
                  pastPaperIds: (applicant.pastPaperIds || []).filter((id) => !invalidSet.has(id)),
                }))
                : current.applicants,
            };
          });
          sellablePastPapers?.reload?.();
        }
        setFormError(outcome.error);
        setErrorSection("payment");
        document.getElementById("school-payment-zone")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  const fullName = [activeApplicant.firstName, activeApplicant.middleName, activeApplicant.lastName].map(part => part?.trim()).filter(Boolean).join(" ");
  const activeTotals = applicantTotals[activeIndex];
  const totalLabel = (value) => `฿${value.toLocaleString()}`;

  function editReviewStep(destination, applicantId = activeApplicant.id) {
    navigate(batch.applicants.find(student => student.id === applicantId), destination, true);
  }

  function isApplicantSummaryOpen(applicantId, index) {
    if (batch.applicants.length <= 4) {
      return !expandedApplicantIds.has(`closed:${applicantId}`);
    }
    return expandedApplicantIds.has(applicantId) || (expandedApplicantIds.size === 0 && index === 0);
  }

  function toggleApplicantSummary(applicantId, index) {
    setExpandedApplicantIds((current) => {
      const next = new Set(current);
      if (batch.applicants.length <= 4) {
        const key = `closed:${applicantId}`;
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }
      if (next.size === 0 && index === 0) {
        next.add("__initialized__");
        return next;
      }
      if (next.has(applicantId)) next.delete(applicantId);
      else next.add(applicantId);
      return next;
    });
  }

  const memberTabs = (<>
              <div className="school-applicant-switcher grid grid-cols-1 gap-2 xl:grid-cols-2" role="group" aria-label="เลือกผู้เข้าสอบ">
              {batch.applicants.map((applicant, index) => {
                const applicantName = [applicant.firstName, applicant.middleName, applicant.lastName].map(part => part?.trim()).filter(Boolean).join(" ");
                return <div className={`school-applicant-tab-wrap grid min-w-0 grid-cols-[minmax(0,1fr)_44px] items-stretch gap-1.5 rounded-xl border border-ocec-border bg-white p-1.5 transition-colors motion-reduce:transition-none${applicant.id === activeApplicant.id ? " school-applicant-tab-active border-ocec-accent bg-ocec-brand-soft shadow-[inset_0_0_0_1px_var(--color-ocec-accent)]" : ""}`} key={applicant.id}>
                  <button type="button" aria-pressed={applicant.id === activeApplicant.id} className="school-applicant-tab flex min-w-0 min-h-14 cursor-pointer items-center gap-2 rounded-lg bg-transparent p-2 text-left transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-ocec-accent focus-visible:outline-offset-2" onClick={() => applicant.id !== activeApplicant.id && navigate(applicant, applicant.resumeStep || APPLICATION_STEPS.student, applicant.editing)}>
                    <span className="applicant-number grid size-8 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-xs font-bold tabular-nums text-ocec-brand">{String(index + 1).padStart(2, "0")}</span>
                    <span className="school-applicant-copy flex min-w-0 flex-1 flex-col gap-0.5"><strong className="truncate text-xs font-semibold text-ocec-ink">{applicantName || `ผู้เข้าสอบคนที่ ${index + 1}`}</strong><small className="truncate text-xs leading-snug text-ocec-muted">{applicant.schoolName === "Other" ? applicant.certificateSchoolName || "รอระบุโรงเรียน" : applicant.schoolName || "ยังไม่ได้ระบุโรงเรียน"} · {applicant.competitionIds.length} รายการสอบ</small></span>
                  </button>
                  {batch.applicants.length > 1 ? <button type="button" className="remove-applicant-button grid size-11 place-items-center self-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-red-500" aria-label={`ลบใบสมัครของผู้เข้าสอบคนที่ ${index + 1}`} onClick={() => removeApplicant(applicant, index + 1)}><Icon name="close" size={16} /></button> : null}
                </div>;
              })}
            </div>
            <Button type="button" disabled={batch.applicants.length >= 100} variant="outline" icon="plus" className="add-applicant-button mt-2 min-h-11" onClick={addApplicant}>เพิ่มสมาชิก</Button>
  </>);
  const applicantPicker = (
    <ApplicationField label="เลือกผู้เข้าสอบ" hint={`ผู้เข้าสอบ ${activeIndex + 1} จาก ${batch.applicants.length} คน`} className="mb-4">
      <select disabled={photoUploading} value={activeApplicant.id} onChange={(event) => {
        setBatch((current) => ({ ...current, activeId: event.target.value }));
        setFormError("");
        setErrorSection("");
      }}>
        {batch.applicants.map((applicant, index) => (
          <option key={applicant.id} value={applicant.id}>
            {index + 1}. {[applicant.firstName, applicant.middleName, applicant.lastName].map(part => part?.trim()).filter(Boolean).join(" ") || "ยังไม่ระบุชื่อ"}
          </option>
        ))}
      </select>
    </ApplicationField>
  );

  return (
    <div className="page-stack">
      <PageHeading
        className="application-form-heading"
        titleFirst
        eyebrow={`สมัครแบบกลุ่ม · ปีการศึกษา ${formatGregorianCompetitionYear(activeExamYear)}`}
        title={kind === "Final" ? "สมัครสอบ Final แบบกลุ่ม" : "สมัครสอบแบบกลุ่ม"}
        description="สามารถเพิ่มผู้เข้าสอบหลายคน โดยกรอกข้อมูลและเลือกรายการสอบแยกสำหรับแต่ละคน"
      />
      <ApplicationProgress step={step} skipPapers={skipPapers} />
      {draftNotice}
      <div className="school-batch-layout mx-auto w-full min-w-0 max-w-4xl">
        <form className="surface form-surface registration-form school-batch-form grid min-w-0 gap-0 rounded-2xl p-4 sm:p-5 xl:p-[clamp(20px,2.5vw,34px)]" onSubmit={handleSubmit} noValidate>
          {step === APPLICATION_STEPS.student ? (
          <section className="form-zone student-information mb-6 min-w-0 border-b border-ocec-border pb-7 last:mb-0 last:border-b-0 last:pb-0" aria-labelledby="school-zone-student">
            <div className="form-progress mb-5 flex items-start gap-3 border-b border-ocec-border pb-4"><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="text-base font-bold leading-snug text-ocec-brand md:text-lg" id="school-zone-student">Student Information <span className="text-sm font-medium text-ocec-muted">/ ข้อมูลผู้สมัคร</span></strong><small className="text-sm leading-relaxed text-ocec-muted">สร้างใบสมัครแยก 1 ใบต่อผู้เข้าสอบ</small></div><span className="applicant-count-chip inline-flex shrink-0 items-center gap-1 rounded-full border border-ocec-border bg-ocec-brand-soft px-2.5 py-1.5 text-xs font-semibold text-ocec-brand"><Icon name="users" size={14} />{batch.applicants.length} คน</span></div>
            <div className="mb-4">
              <ApplicationField label="ชื่อกลุ่ม (ไม่บังคับ)" hint="หากเว้นว่าง ระบบจะตั้งชื่อกลุ่มให้เมื่อส่งใบสมัคร">
                <input value={batch.groupName || ""} maxLength={120} placeholder="เช่น กลุ่มคณิตศาสตร์ ป. 4" onChange={(event) => {
                  const groupName = event.target.value;
                  setBatch((current) => ({ ...current, groupName }));
                }} />
              </ApplicationField>
            </div>
            <div className="school-mode-note mb-3 flex items-start gap-2 rounded-xl border border-ocec-border bg-ocec-brand-soft p-3 text-sm leading-relaxed text-ocec-brand"><Icon className="mt-0.5 shrink-0" name="info" size={17} /><span>ผู้สมัครในกลุ่มมาจากต่างโรงเรียนได้ เลือกโรงเรียน รายการสอบ และระดับชั้นแยกแต่ละคน · เลือกชื่อผู้สมัครเพื่อแก้ไขข้อมูล</span></div>
            <section className="school-import-panel grid min-w-0 gap-3 rounded-xl border border-ocec-border bg-ocec-background p-3 sm:p-4" aria-labelledby="school-excel-heading">
              <div className="school-import-copy flex min-w-0 items-start gap-3"><span className="school-import-icon grid size-9 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-ocec-brand"><Icon name="file" /></span><div className="flex min-w-0 flex-col gap-1"><strong className="text-sm font-semibold text-ocec-brand" id="school-excel-heading">นำเข้ารายชื่อจาก Excel</strong><small className="text-xs leading-relaxed text-ocec-muted">ใช้ชีตเดียว · 1 แถวต่อผู้เข้าสอบ · เลือกรายการสอบ ระดับชั้น และอีเมลสอบออนไลน์แยกรายการ เว้นอีเมลสอบว่างเพื่อสอบ Paper-Based แล้วกรอกที่อยู่และเลือกศูนย์บนเว็บ</small></div></div>
              <div className="school-import-actions grid grid-cols-1 items-stretch gap-2 sm:grid-cols-2">
                <Button variant="outline" icon="download" disabled={!papersReady} onClick={() => downloadSchoolTemplate({ centerCatalog: activeCenterCatalog, competitions, pastPaperCatalog: selectablePastPaperCatalog }, `ocec-school-registration-${activeExamYear}.xlsx`)}>ดาวน์โหลด Template Excel</Button>
                <label htmlFor="school-batch-excel-upload" className={`button button-outline school-excel-upload-button${!papersReady ? " pointer-events-none opacity-60" : ""}`}><Icon name="upload" size={17} /><span>{excelPreview ? "เปลี่ยนไฟล์ Excel" : "เลือกไฟล์ Excel"}</span><input id="school-batch-excel-upload" type="file" accept=".xlsx" disabled={!papersReady} onChange={(event) => { stageSchoolWorkbook(event.target.files?.[0]); event.target.value = ""; }} /></label>
              </div>
              {papersFailed ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
                  <span>โหลดรายการข้อสอบเก่าสำหรับเทมเพลตไม่สำเร็จ: {papersError}</span>
                  <Button type="button" variant="outline" className="min-h-8 px-2.5 text-xs" onClick={() => sellablePastPapers?.reload?.()}>ลองโหลดอีกครั้ง</Button>
                </div>
              ) : null}
              {excelImportMessage ? <p className={`school-excel-message${excelPreview?.issues.length ? " school-excel-message-error" : ""}`} role="status">{excelImportMessage}</p> : null}
              {excelPreview ? <div className="school-excel-preview"><div className="school-excel-preview-head"><strong>ตัวอย่างข้อมูลจาก {excelPreview.fileName}</strong><span>{excelPreview.applicants.length} คน · {excelPreview.issues.length} จุดที่ต้องแก้</span></div>
                {excelPreview.applicants.length ? <div className="school-excel-preview-names max-h-64 overflow-auto">{excelPreview.applicants.map((applicant, index) => <span key={`${applicant.rowId}-${index}`}>{applicant.rowId} · {applicant.candidate || `${applicant.firstName} ${applicant.lastName}`} · {applicant.competitionIds.map(id => [id, applicant.grades[id], applicant.formats[id], applicant.examEmailsByCompetition?.[id] || applicant.centersByCompetition?.[id] || "เลือกศูนย์บนเว็บ"].join(" ")).join(" · ")} · {totalsFor(applicant).selectedPapers.map(p => p.title + " " + totalLabel(p.price)).join(", ")}</span>)}</div> : null}
                {excelPreview.issues.length ? <ul className="school-excel-issues">{excelPreview.issues.slice(0, 12).map((issue, index) => <li key={`${issue.sheet}-${issue.row}-${issue.field}-${index}`}>{issue.sheet} · แถวที่ {issue.row}{issue.cell ? ` (${issue.cell})` : ""}{issue.field ? ` · ${issue.field}` : ""}: {issue.message}</li>)}{excelPreview.issues.length > 12 ? <li>และอีก {excelPreview.issues.length - 12} รายการ</li> : null}</ul> : excelPreview.applicants.length ? <Button icon="check" className="school-excel-apply" onClick={importSchoolWorkbookPreview}>ใช้ข้อมูลจาก Excel แทนรายชื่อในแบบฟอร์ม</Button> : <p className="school-excel-message-error">ไม่พบรายชื่อผู้สมัครในไฟล์นี้</p>}
              </div> : null}
            </section>
            {memberTabs}
            {formError && errorSection === "applicant" ? <p className="inline-error school-form-error mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm leading-relaxed text-red-700" role="alert"><Icon className="mt-0.5 shrink-0" name="info" size={16} />{formError}</p> : null}
            <div className="student-entry-card mt-3 min-w-0 rounded-xl border border-ocec-border bg-white p-3 sm:p-4">
              <div className="student-entry-heading mb-3 flex min-w-0 items-center gap-2 border-b border-ocec-border pb-3"><span className="student-entry-index grid size-8 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-xs font-bold tabular-nums text-ocec-brand">{String(activeIndex + 1).padStart(2, "0")}</span><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="break-words text-sm font-semibold text-ocec-ink">{fullName || `ผู้เข้าสอบคนที่ ${activeIndex + 1}`}</strong><small className="text-xs text-ocec-muted">ใบสมัครที่ {activeIndex + 1} จาก {batch.applicants.length}</small></div><span className="student-entry-total shrink-0 rounded-full bg-ocec-brand-soft px-2.5 py-1.5 text-xs font-semibold text-ocec-brand">รวม {totalLabel(activeTotals.totalPayment)}</span></div>
              <div className="form-grid grid grid-cols-1 gap-x-3 gap-y-4 md:grid-cols-2">
                <ApplicationField error={errors.firstName} label="English First Name" required><input autoComplete="given-name" value={activeApplicant.firstName} onChange={(event) => updateApplicant(activeApplicant.id, "firstName", event.target.value)} placeholder="First name" /></ApplicationField>
                <ApplicationField error={errors.middleName} label="English Middle Name (ไม่บังคับ)"><input autoComplete="additional-name" value={activeApplicant.middleName || ""} onChange={(event) => updateApplicant(activeApplicant.id, "middleName", event.target.value)} placeholder="Middle name" /></ApplicationField>
                <ApplicationField error={errors.lastName} label="English Last Name" required><input autoComplete="family-name" value={activeApplicant.lastName} onChange={(event) => updateApplicant(activeApplicant.id, "lastName", event.target.value)} placeholder="Last name" /></ApplicationField>
                <ApplicationField error={errors.thaiFirstName} label="ชื่อ (ภาษาไทย)" required><input value={activeApplicant.thaiFirstName} onChange={(event) => updateApplicant(activeApplicant.id, "thaiFirstName", event.target.value)} placeholder="ชื่อจริงภาษาไทย" /></ApplicationField>
                <ApplicationField error={errors.thaiLastName} label="นามสกุล (ภาษาไทย)" required><input value={activeApplicant.thaiLastName} onChange={(event) => updateApplicant(activeApplicant.id, "thaiLastName", event.target.value)} placeholder="นามสกุลภาษาไทย" /></ApplicationField>
                <fieldset className="gender-fieldset m-0 grid min-w-0 gap-2 border-0 p-0"><legend className="field-title text-xs font-semibold text-ocec-brand">Gender / เพศ <span className="required-mark">*</span></legend><div className="gender-options flex flex-wrap gap-x-4 gap-y-2">{[["Male", "ชาย"], ["Female", "หญิง"], ["Prefer not to say", "ไม่ประสงค์ระบุ"]].map(([value, label]) => <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ocec-muted-strong" key={value}><input className="size-4 accent-ocec-brand" type="radio" {...attributes("gender")} name={`gender-${activeApplicant.id}`} value={value} checked={activeApplicant.gender === value} onChange={() => updateApplicant(activeApplicant.id, "gender", value)} required /><span>{label}</span></label>)}</div></fieldset>
            {errors.gender && <p className="registration-error" role="alert" id="error-gender">{errors.gender}</p>}
                <ApplicationField error={errors.dateOfBirth} label="Date of Birth / วันเกิด" required><CivilDateInput calendarOnly value={activeApplicant.dateOfBirth} max={getBangkokTodayISO()} onChange={(date) => updateApplicant(activeApplicant.id, "dateOfBirth", date)} /></ApplicationField>
                {previous && (
                  <button type="button" className="button button-outline col-span-full justify-self-start disabled:opacity-50"
                    disabled={!canCopySchool} onClick={copyPreviousSchool}>
                    <Icon name="building" size={16} />ใช้โรงเรียนเดียวกับคนก่อนหน้า
                  </button>
                )}
                <SchoolField error={errors.schoolName} key={activeApplicant.id} value={activeApplicant.schoolName} onChange={schoolName => {
                  setBatch(current => ({ ...current, applicants: current.applicants.map(applicant =>
                    applicant.id === activeApplicant.id ? { ...applicant, schoolName, certificateSchoolName: "" } : applicant) }));
                  setFormError("");
                  setErrorSection("");
                }} />
                <ApplicationField error={errors.certificateSchoolName} label={activeApplicant.schoolName === "Other" ? "School Name in English / ชื่อโรงเรียน" : "Other School Name / โรงเรียน"} required={activeApplicant.schoolName === "Other"} hint={activeApplicant.schoolName === "Other" ? "ระบุชื่อโรงเรียนเป็นภาษาอังกฤษสำหรับแสดงบนเกียรติบัตร" : "เลือก Other เพื่อระบุชื่อโรงเรียนด้วยตนเอง"}><input value={activeApplicant.certificateSchoolName} onChange={(event) => updateApplicant(activeApplicant.id, "certificateSchoolName", event.target.value)} placeholder={activeApplicant.schoolName === "Other" ? "พิมพ์ชื่อโรงเรียนที่นี่" : "เลือก Other เพื่อพิมพ์ชื่อโรงเรียน"} disabled={activeApplicant.schoolName !== "Other"} /></ApplicationField>
                <ApplicationField error={errors.email} label="Email / อีเมล" required hint=""><input type="email" autoComplete="email" value={activeApplicant.email} onChange={(event) => updateApplicant(activeApplicant.id, "email", event.target.value)} placeholder="student@example.com" /></ApplicationField>
                <ApplicationField error={errors.phone} label="Phone Number / หมายเลขโทรศัพท์" required><input type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={REGISTRATION_PHONE_MAX_LENGTH} value={activeApplicant.phone} onChange={(event) => updateApplicant(activeApplicant.id, "phone", registrationPhoneDigits(event.target.value).slice(0, REGISTRATION_PHONE_MAX_LENGTH))} placeholder="0812345678" /></ApplicationField>
                <section className="address-subzone col-span-full min-w-0 rounded-xl border border-ocec-border bg-ocec-background p-3 sm:p-4" aria-labelledby={`address-${activeApplicant.id}`}>
                  <div className="address-subzone-heading mb-3 flex items-center gap-2"><span className="address-subzone-icon grid size-8 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-ocec-brand"><Icon name="building" size={15} /></span><div className="flex min-w-0 flex-col gap-0.5"><h3 className="m-0 text-sm font-semibold leading-snug text-ocec-brand" id={`address-${activeApplicant.id}`}>Address <span className="text-ocec-muted">/ ที่อยู่</span></h3><p className="m-0 text-xs text-ocec-muted">กรอกที่อยู่สำหรับติดต่อ</p></div></div>
                  {previous && (
                    <button type="button" className="button button-outline mb-3 max-w-full disabled:opacity-50"
                      disabled={!canCopyAddress} onClick={copyPreviousAddress}>
                      <Icon name="building" size={16} />ใช้ที่อยู่เดียวกับคนก่อนหน้า
                    </button>
                  )}
                  <div className="address-subzone-grid grid grid-cols-1 gap-3 md:grid-cols-2">
                    <ApplicationField error={errors.address1} label="Address Line 1 / ที่อยู่" required><input autoComplete="address-line1" value={activeApplicant.address1} onChange={(event) => updateApplicant(activeApplicant.id, "address1", event.target.value)} placeholder="บ้านเลขที่ ถนน" /></ApplicationField>
                    <ApplicationField label="Address Line 2 / ที่อยู่เพิ่มเติม"><input autoComplete="address-line2" value={activeApplicant.address2} onChange={(event) => updateApplicant(activeApplicant.id, "address2", event.target.value)} placeholder="อาคาร หมู่บ้าน (ถ้ามี)" /></ApplicationField>
                    <ApplicationField error={errors.city} label="District / City / เขตหรืออำเภอ" required><input autoComplete="address-level2" value={activeApplicant.city} onChange={(event) => updateApplicant(activeApplicant.id, "city", event.target.value)} /></ApplicationField>
                    <ApplicationField error={errors.province} label="Province / จังหวัด" required><input autoComplete="address-level1" value={activeApplicant.province} onChange={(event) => updateApplicant(activeApplicant.id, "province", event.target.value)} /></ApplicationField>
                    <ApplicationField error={errors.postalCode} label="Postal Code / รหัสไปรษณีย์" required><input autoComplete="postal-code" inputMode="numeric" maxLength={10} value={activeApplicant.postalCode} onChange={(event) => updateApplicant(activeApplicant.id, "postalCode", event.target.value.replace(/[^\d-]/g, ""))} /></ApplicationField>
                  </div>
                </section>
              </div>
            </div>
          </section>
          ) : null}

          {step === APPLICATION_STEPS.competition ? (
          <section className="form-zone mb-6 min-w-0 border-b border-ocec-border pb-7 last:mb-0 last:border-b-0 last:pb-0" aria-labelledby={`school-zone-competition-${activeApplicant.id}`}>
            <div className="form-progress mb-5 flex items-start gap-3 border-b border-ocec-border pb-4"><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="text-base font-bold leading-snug text-ocec-brand md:text-lg" id={`school-zone-competition-${activeApplicant.id}`}>Competition Selection <span className="text-sm font-medium text-ocec-muted">/ รายการสอบและระดับชั้น</span></strong><small className="text-sm leading-relaxed text-ocec-muted">เลือกได้หลายรายการ และเลือกระดับชั้นแยกในแต่ละรายการ</small></div></div>
            {memberTabs}
            {activeApplicantHasPaperBased ? <CenterPosterPreview version={centerPosterVersion} backendEnabled={backendEnabled} /> : null}
            {errors.competition && <p className="registration-error" role="alert" id="error-competition">{errors.competition}</p>}
            <div className="competition-list grid min-w-0 grid-cols-1 gap-3">{competitions.map((competition) => {
              const selected = activeApplicant.competitionIds.includes(competition.id);
              const competitionExam = examCatalog.find((exam) => exam.competitionId === competition.id && exam.year === activeExamYear && getExamRoundType(exam) === "HEAT");
              const format = formatForApplicantCompetition(activeApplicant, competition.id);
              const paperPrice = getCompetitionExamPrice(examCatalog, competition.id, "HEAT", "Paper-Based", competitionFees, activeExamYear);
              const onlinePrice = getCompetitionExamPrice(examCatalog, competition.id, "HEAT", "Online", competitionFees, activeExamYear);
              const sameExam = previous?.competitionIds.includes(competition.id);
              const previousFormat = sameExam && formatForApplicantCompetition(previous, competition.id);
              const previousCenter = previousFormat === "Paper-Based" && centerForApplicantCompetition(previous, competition.id);
              const availableCenters = selected && format === "Paper-Based" ? centersForCompetition(competition.id) : [];
              return <article className={`competition-card min-w-0 rounded-xl border border-ocec-border bg-white p-3 transition-colors motion-reduce:transition-none sm:p-4${selected ? " competition-card-selected border-ocec-accent bg-ocec-brand-soft shadow-[inset_0_0_0_1px_var(--color-ocec-accent)]" : ""}`} key={competition.id}>
                <label className="competition-select"><input type="checkbox" {...attributes("competition")} checked={selected} onChange={() => toggleCompetition(competition.id)} /><span className="competition-check-mark" aria-hidden="true" /><CompetitionCardTitle competition={competition} exam={competitionExam} /><CompetitionPriceSummary selected={selected} format={format} paperPrice={paperPrice} onlinePrice={onlinePrice} /></label>
                {selected ? <div className="competition-card-options mt-3 grid min-w-0 grid-cols-1 gap-3 border-t border-ocec-border pt-3 min-[701px]:ml-[27px] min-[701px]:grid-cols-[minmax(0,.75fr)_minmax(0,1.25fr)]">
                  <CompetitionFormatPicker variant="application" competitionId={competition.id} prefix={activeApplicant.id} format={format} paperPrice={paperPrice} onlinePrice={onlinePrice} onChange={(nextFormat) => updateApplicantFormat(competition.id, nextFormat)} />
                  {previousFormat && <Button type="button" variant="outline" className="col-span-full" onClick={() => updateApplicantFormat(competition.id, previousFormat)}>ใช้รูปแบบการสอบเดียวกับคนก่อนหน้า</Button>}
                  {format === "Paper-Based" ? <ApplicationField error={errors["center"+competition.id]} label={`ศูนย์สอบ ${competition.short}`} required largeSelect className="competition-center-field col-span-full"><select value={centerForApplicantCompetition(activeApplicant, competition.id)} onChange={(event) => updateApplicant(activeApplicant.id, "centersByCompetition", { ...activeApplicant.centersByCompetition, [competition.id]: event.target.value })}><option value="">เลือกศูนย์สอบ</option>{centerForApplicantCompetition(activeApplicant, competition.id) && !isOnlineCenter(centerForApplicantCompetition(activeApplicant, competition.id)) && !availableCenters.some((center) => center.name === centerForApplicantCompetition(activeApplicant, competition.id)) ? <option value={centerForApplicantCompetition(activeApplicant, competition.id)}>{centerForApplicantCompetition(activeApplicant, competition.id)} · กรุณาเลือกศูนย์ที่เปิด</option> : null}{availableCenters.map((center) => <option key={center.id} value={center.name}>{center.name}</option>)}</select>{!availableCenters.length ? <small className="field-hint-error">รายการนี้ยังไม่มีศูนย์สอบที่เปิดใช้งาน</small> : null}</ApplicationField> : <div className="competition-online-fields col-span-full grid min-w-0 grid-cols-1 gap-3"><ApplicationField error={errors["email"+competition.id]} label={`อีเมลเข้าสอบ ${competition.short}`} required className="competition-exam-email min-w-0" hint="สามารถใช้ที่อยู่อีเมลเดียวกับรายการสอบอื่นได้ หากใช้บัญชีเดียวกัน"><input type="email" autoComplete="email" value={examEmailForApplicantCompetition(activeApplicant, competition.id)} onChange={(event) => updateApplicant(activeApplicant.id, "examEmailsByCompetition", { ...activeApplicant.examEmailsByCompetition, [competition.id]: event.target.value })} placeholder="student@gmail.com" required /></ApplicationField></div>}
                  {previousCenter && availableCenters.some(c => c.name === previousCenter) && <Button type="button" variant="outline" className="col-span-full" onClick={() => updateApplicant(activeApplicant.id, "centersByCompetition", { ...activeApplicant.centersByCompetition, [competition.id]: previousCenter })}>ใช้ศูนย์สอบเดียวกับคนก่อนหน้า</Button>}
                  <ApplicationField error={errors["grade"+competition.id]} label={`ระดับชั้น ${competition.short}`} required largeSelect className="competition-grade col-span-full grid gap-2 border-t border-ocec-border pt-3"><select value={activeApplicant.grades[competition.id] || ""} onChange={(event) => updateApplicant(activeApplicant.id, "grades", { ...activeApplicant.grades, [competition.id]: event.target.value })}><option value="">เลือกระดับชั้น</option>{competition.grades.map((grade) => <option key={grade}>{grade}</option>)}</select></ApplicationField>
                </div> : null}
              </article>;
            })}{!competitions.length ? <div className="empty-inline flex min-w-0 items-center gap-2 rounded-xl border border-dashed border-ocec-border bg-ocec-background p-4 text-sm leading-relaxed text-ocec-muted"><Icon className="shrink-0" name="calendar" /><span>ขณะนี้ยังไม่มีรายการสอบรอบ HEAT ที่เปิดรับสมัคร</span></div> : null}</div>
            <div className="schedule-note mt-3 flex min-w-0 items-start gap-2.5 rounded-xl border border-ocec-border bg-ocec-brand-soft p-3 text-ocec-brand"><Icon className="mt-0.5 shrink-0" name="calendar" size={16} /><div className="flex min-w-0 flex-col gap-1"><strong className="text-sm font-semibold">กำหนดการรอบสอบ</strong><span className="text-sm leading-relaxed">ปิดรับสมัคร {formatThaiDate(examCatalog.find((exam) => exam.year === activeExamYear && getExamRoundType(exam) === "HEAT")?.closeDate)} · วันสอบ {formatThaiDate(examCatalog.find((exam) => exam.year === activeExamYear && getExamRoundType(exam) === "HEAT")?.examDate)}</span><small className="text-xs leading-relaxed text-ocec-muted">{examScheduleSummary}</small></div></div>
          </section>
          ) : null}

          {step === APPLICATION_STEPS.papers && !skipPapers ? (
          <section className="form-zone mb-6 min-w-0 border-b border-ocec-border pb-7 last:mb-0 last:border-b-0 last:pb-0" aria-labelledby={`school-zone-papers-${activeApplicant.id}`}>
            <div className="form-progress mb-5 flex items-start gap-3 border-b border-ocec-border pb-4"><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="text-base font-bold leading-snug text-ocec-brand md:text-lg" id={`school-zone-papers-${activeApplicant.id}`}>Past Papers <span className="text-sm font-medium text-ocec-muted">/ ข้อสอบเก่า (ไม่บังคับ)</span></strong><small className="text-sm leading-relaxed text-ocec-muted">เลือกรายการที่ต้องการซื้อเพิ่มเติม หรือกดถัดไปเพื่อข้ามขั้นตอนนี้ได้</small></div><span className="paper-total-chip shrink-0 rounded-full bg-ocec-brand-soft px-2 py-1 text-xs font-semibold text-ocec-brand">รวมคนนี้ {totalLabel(activeTotals.papersTotal)}</span></div>
            {memberTabs}
            {papersLoading ? (
              <div className="grid gap-2 rounded-xl border border-ocec-border bg-ocec-background p-5 text-center text-sm text-ocec-muted" role="status" data-past-papers-loading>
                <strong>กำลังโหลดรายการข้อสอบเก่าที่เปิดขาย…</strong>
                <small>กรุณารอสักครู่ ระบบกำลังตรวจสอบรายการข้อสอบเก่าของรอบนี้</small>
              </div>
            ) : papersFailed ? (
              <div className="grid justify-items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert" data-past-papers-error>
                <div>
                  <strong className="block font-semibold">ไม่สามารถโหลดรายการข้อสอบเก่าได้</strong>
                  <p className="m-0 mt-1 text-xs leading-relaxed">{papersError}</p>
                  <small className="mt-1 block text-xs text-red-700">ข้อมูลผู้สมัครทุกคนที่กรอกไว้จะไม่สูญหาย กรุณาลองโหลดใหม่อีกครั้ง</small>
                </div>
                <Button type="button" variant="outline" icon="sync" onClick={() => sellablePastPapers?.reload?.()}>ลองโหลดข้อสอบเก่าอีกครั้ง</Button>
              </div>
            ) : (
              <>
                <label className="mb-3 flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(activeApplicant.declinedPapers)} onChange={event => {
                  const declinedPapers = event.target.checked;
                  updateActiveFields({ declinedPapers, pastPaperIds: [] });
                }} />ไม่สนใจซื้อข้อสอบเก่า</label>
                <div className="past-paper-grid grid min-w-0 grid-cols-1 items-start gap-2 md:grid-cols-2 xl:grid-cols-3">{pastPaperGroups.map((group) => <fieldset className="past-paper-group m-0 min-w-0 rounded-xl border border-ocec-border bg-white p-3" key={group.id}><legend className="max-w-full px-1 text-xs font-semibold text-ocec-brand">{group.title}</legend><div className="grid gap-1">{group.items.map((paper) => {
                  const meta = [paper.paperRoundType, paper.paperYear].filter(Boolean).join(" · ");
                  return <label key={paper.id} className="past-paper-option flex min-w-0 min-h-11 cursor-pointer items-start gap-2 border-b border-slate-200 py-3 last:border-b-0"><input className="mt-1 size-4 shrink-0 accent-ocec-brand" type="checkbox" checked={activeApplicant.pastPaperIds.includes(paper.id)} onChange={() => togglePastPaper(paper.id)} /><span className="past-paper-copy grid min-w-0 flex-1 gap-1"><strong className="break-words text-xs font-semibold leading-snug text-ocec-ink">{paper.title}</strong>{(meta || paper.detail) ? <small className="break-words text-xs leading-snug text-ocec-muted">{[meta, paper.detail].filter(Boolean).join(" · ")}</small> : null}</span><b className="shrink-0 whitespace-nowrap text-xs font-bold text-ocec-brand">฿{Number(paper.price || 0).toLocaleString()}</b></label>;
                })}</div></fieldset>)}</div>
                <div className="past-paper-info mt-3 rounded-xl border border-ocec-border bg-ocec-background p-3 text-sm leading-relaxed text-ocec-muted"><strong className="text-sm font-semibold text-ocec-brand">ข้อมูลข้อสอบเก่า</strong><p className="my-1 text-xs leading-relaxed">สามารถซื้อข้อสอบเก่าได้ทุกหมวดที่เปิดขายในรอบนี้ แม้ผู้เข้าสอบไม่ได้สมัครสอบรายการนั้น เพื่อทบทวนหรือเตรียมสอบล่วงหน้า</p><p className="my-1 text-xs leading-relaxed">เจ้าหน้าที่ส่งข้อมูลเข้าใช้งานทางอีเมลภายใน 3–5 วันหลังสมัคร หากไม่พบอีเมล โปรดตรวจสอบโฟลเดอร์ Junk หรือ Spam</p></div>
              </>
            )}
          </section>
          ) : null}

          {step === APPLICATION_STEPS.payment ? (
          <section className="form-zone form-zone-payment min-w-0" id="school-payment-zone" aria-labelledby="school-zone-payment">
            <h2 id="school-zone-payment" className="mb-3 text-lg font-bold text-ocec-ink">สรุปใบสมัครและยอดชำระรายบุคคล</h2>
            {batch.groupName?.trim() && <p className="mb-3 break-words text-sm font-semibold text-ocec-brand">ชื่อกลุ่ม · {batch.groupName.trim()}</p>}
            <div className="grid gap-3">
              {/* Per-applicant itemized Accordion breakdown */}
              <div className="grid gap-2.5" data-group-payment-breakdown>
                {batch.applicants.map((applicant, index) => {
                  const totals = applicantTotals[index];
                  const displayName = [applicant.firstName, applicant.middleName, applicant.lastName].map(part => part?.trim()).filter(Boolean).join(" ") || `ผู้เข้าสอบคนที่ ${index + 1}`;
                  const schoolDisplay = applicant.schoolName === "Other" ? applicant.certificateSchoolName : applicant.schoolName;
                  const gradesSummary = [...new Set(totals.selectedCompetitions.map((c) => applicant.grades[c.id]).filter(Boolean))].join(", ");
                  const expanded = isApplicantSummaryOpen(applicant.id, index);
                  return (
                    <article
                      key={applicant.id}
                      data-applicant-summary={applicant.id}
                      className="school-breakdown-row min-w-0 overflow-hidden rounded-xl border border-ocec-border bg-white"
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => toggleApplicantSummary(applicant.id, index)}
                        className="flex w-full min-h-14 cursor-pointer items-center justify-between gap-3 bg-[#f8fafe] px-3.5 py-3 text-left transition-colors hover:bg-[#eef4ff]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-ocec-brand-soft text-xs font-bold tabular-nums text-ocec-brand">
                              {index + 1}
                            </span>
                            <strong className="break-words text-sm font-bold text-ocec-ink">{displayName}</strong>
                            {gradesSummary ? <span className="text-xs text-ocec-muted">({gradesSummary})</span> : null}
                          </div>
                          <small className="mt-0.5 block break-words text-xs text-ocec-muted">
                            {schoolDisplay || "ยังไม่ระบุโรงเรียน"} · {totals.selectedCompetitions.length} รายการสอบ · {totals.selectedPapers.length} ชุดข้อสอบเก่า
                          </small>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-right">
                            <small className="block text-[10px] text-ocec-muted">รวมของคนนี้</small>
                            <strong className="whitespace-nowrap text-sm font-bold tabular-nums text-ocec-brand">{totalLabel(totals.totalPayment)}</strong>
                          </span>
                          <ChevronDown size={18} className={`shrink-0 text-ocec-muted transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
                        </div>
                      </button>

                      {expanded ? (
                        <div className="grid gap-3 border-t border-ocec-border p-3.5 text-sm">
                          <div className="member-edit-actions flex flex-wrap items-center justify-end gap-1.5 border-b border-ocec-border pb-2.5">
                            <Button type="button" variant="text" className="min-h-9 px-2 text-xs" disabled={isSubmitting} onClick={() => editReviewStep(APPLICATION_STEPS.student, applicant.id)}>
                              แก้ไขข้อมูลผู้สมัคร
                            </Button>
                            <Button type="button" variant="text" className="min-h-9 px-2 text-xs" disabled={isSubmitting} onClick={() => editReviewStep(APPLICATION_STEPS.competition, applicant.id)}>
                              แก้ไขรายการสอบ
                            </Button>
                            {!skipPapers ? (
                              <Button type="button" variant="text" className="min-h-9 px-2 text-xs" disabled={isSubmitting} onClick={() => editReviewStep(APPLICATION_STEPS.papers, applicant.id)}>
                                แก้ไขข้อสอบเก่า
                              </Button>
                            ) : null}
                          </div>

                          {summary && batch.applicants.length > 1 && <Button type="button" variant="outline" onClick={() => removeApplicant(applicant, index + 1)}>ลบผู้เข้าสอบ</Button>}
                          <details open={!summary}>
                            <summary className="cursor-pointer text-sm font-semibold text-ocec-brand">ข้อมูลผู้เข้าสอบ</summary>
                            <ApplicantReviewDetails applicant={applicant} />
                          </details>

                          <div className="grid gap-2 border-t border-ocec-border pt-2.5">
                            <strong className="text-xs font-bold uppercase tracking-wide text-ocec-brand">รายการสอบ</strong>
                            <ul className="m-0 list-none divide-y divide-slate-100 p-0">
                              {totals.selectedCompetitions.map((competition) => {
                                const round = examCatalog.find((exam) => exam.id === competition.roundId);
                                const format = formatForApplicantCompetition(applicant, competition.id);
                                const online = format === "Online";
                                const fee = getCompetitionExamPrice(examCatalog, competition.id, "HEAT", format, competitionFees, activeExamYear, competition.roundId);
                                return (
                                  <li key={competition.id} className="flex items-start justify-between gap-3 py-1.5 first:pt-0 last:pb-0">
                                    <div className="min-w-0">
                                      <span className="block font-semibold text-ocec-ink">
                                        {formatCompetitionRoundTitle(competition.short, round)} · {applicant.grades[competition.id]}
                                      </span>
                                      <small className="block text-xs text-ocec-muted">
                                        {formatExamSession(round)} · {online ? `Online · ${examEmailForApplicantCompetition(applicant, competition.id)}` : "Paper-Based · " + centerForApplicantCompetition(applicant, competition.id)}
                                      </small>
                                    </div>
                                    <strong className="shrink-0 whitespace-nowrap tabular-nums text-ocec-ink">{totalLabel(fee)}</strong>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>

                          <div className="grid gap-2 border-t border-ocec-border pt-2.5">
                            <strong className="text-xs font-bold uppercase tracking-wide text-ocec-brand">ข้อสอบเก่า</strong>
                            {totals.selectedPapers.length ? (
                              <ul className="m-0 list-none divide-y divide-slate-100 p-0">
                                {totals.selectedPapers.map((paper) => (
                                  <li key={paper.id} className="flex items-baseline justify-between gap-3 py-1 first:pt-0 last:pb-0">
                                    <span className="min-w-0 break-words text-ocec-ink">{paper.title}</span>
                                    <strong className="shrink-0 whitespace-nowrap tabular-nums text-ocec-ink">{totalLabel(paper.price)}</strong>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className="text-xs text-ocec-muted">ไม่ได้เลือกข้อสอบเก่า</span>
                            )}
                          </div>

                          <div className="grid gap-1 rounded-lg bg-[#f8fafe] p-2.5 text-xs tabular-nums">
                            <div className="flex justify-between gap-3 text-ocec-muted">
                              <span>ค่าสมัครรวม</span>
                              <strong className="text-ocec-ink">{totalLabel(totals.registrationFee)}</strong>
                            </div>
                            <div className="flex justify-between gap-3 text-ocec-muted">
                              <span>ค่าข้อสอบเก่า ({totals.selectedPapers.length} ชุด)</span>
                              <strong className="text-ocec-ink">{totalLabel(totals.papersTotal)}</strong>
                            </div>
                            <div className="mt-1 flex justify-between gap-3 border-t border-[#e2e8f4] pt-1.5 text-sm font-bold text-ocec-brand">
                              <span>รวมของ {displayName}</span>
                              <strong className="whitespace-nowrap">{totalLabel(totals.totalPayment)}</strong>
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>

            </div>

            {/* Group Totals Summary Card */}
            <div className="payment-total-grid my-4 grid gap-2 rounded-xl border border-ocec-border bg-ocec-background p-3.5 text-sm tabular-nums" data-group-totals-summary>
              <strong className="text-xs font-bold uppercase tracking-wide text-ocec-brand">สรุปทั้งกลุ่ม</strong>
              <div className="flex justify-between gap-3"><span>ผู้สมัคร</span><strong>{batch.applicants.length.toLocaleString("th-TH")} คน</strong></div>
              <div className="flex justify-between gap-3"><span>รายการสอบรวม</span><strong>{batchTotals.examsCount.toLocaleString("th-TH")} รายการ</strong></div>
              <div className="flex justify-between gap-3"><span>ข้อสอบเก่า</span><strong>{batchTotals.papersCount.toLocaleString("th-TH")} ชุด</strong></div>
              <div className="flex justify-between gap-3"><span>ค่าสมัครรวม</span><strong>{totalLabel(batchTotals.registrationFee)}</strong></div>
              <div className="flex justify-between gap-3"><span>ค่าข้อสอบเก่ารวม</span><strong>{totalLabel(batchTotals.papersTotal)}</strong></div>
              <div className="payment-total-grand flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-ocec-brand-soft px-3 py-2 text-ocec-brand">
                <span className="font-semibold">ยอดชำระสุทธิ</span><strong className="whitespace-nowrap text-lg">{totalLabel(batchTotals.totalPayment)}</strong>
              </div>
            </div>
            {!summary && <>
            <h2 id="group-payment" tabIndex={-1} className="mb-3 scroll-mt-24 text-lg font-bold text-ocec-brand">ชำระเงินรวม {totalLabel(batchTotals.totalPayment)}</h2>
            <PaymentAccountCards accounts={paymentAccounts} formGroup="heat" notify={notify} />
            <div className="refund-warning my-3 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800"><Icon className="mt-0.5 shrink-0" name="info" /><div className="flex min-w-0 flex-col gap-1"><strong className="text-xs font-bold tracking-wide">REGISTRATION FEES: NON-REFUNDABLE</strong><span className="text-sm leading-relaxed text-amber-900">ค่าธรรมเนียมการสมัครขอสงวนสิทธิ์ไม่คืนเงินทุกกรณี กรุณาตรวจสอบข้อมูลให้เรียบร้อยก่อนชำระเงิน</span></div></div>
            <label className={`file-drop file-drop-inline school-batch-slip registration-slip mt-3 flex min-h-[72px] min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-ocec-border bg-ocec-background p-3 text-left text-ocec-muted transition-colors hover:border-ocec-accent hover:bg-ocec-brand-soft focus-within:ring-4 focus-within:ring-ocec-accent/20${batch.paymentSlipFile?.dataUrl ? " slip-file-ready border-emerald-400 bg-emerald-50" : ""}`}><input type="file" {...attributes("slip")} disabled={slipUploading || isSubmitting} accept="image/jpeg,image/png,application/pdf,.pdf" aria-label="แนบหลักฐานการชำระเงินยอดรวมของชุดใบสมัคร" onChange={async (event) => {
              const input = event.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              if (!file) return;
              const fileType = getSlipMimeType(file);
              if (!fileType) {
                setBatch((current) => ({ ...current, paymentSlipFileName: "", paymentSlipFile: null, paymentSlipError: "รองรับ JPG, PNG หรือ PDF เท่านั้น" }));
                return;
              }
              if (file.size > 10 * 1024 * 1024) {
                setBatch((current) => ({ ...current, paymentSlipFileName: "", paymentSlipFile: null, paymentSlipError: "ขนาดไฟล์ต้องไม่เกิน 10 MB" }));
                return;
              }
              setSlipUploading(true);
              setBatch((current) => ({ ...current, paymentSlipFileName: backendEnabled ? "กำลังอัปโหลดหลักฐานการชำระเงิน…" : "กำลังอ่านหลักฐานการชำระเงิน…", paymentSlipFile: null, paymentSlipError: "" }));
              try {
                const paymentSlipFile = await prepareRegistrationSlip(file, fileType, backendEnabled, setSlipProgress);
                setBatch((current) => ({ ...current, paymentSlipFileName: file.name, paymentSlipFile, paymentSlipError: "" }));
                setFormError("");
              } catch (error) {
                setBatch((current) => ({ ...current, paymentSlipFileName: "", paymentSlipFile: null, paymentSlipError: error.message || "ไม่สามารถอัปโหลดหลักฐานการชำระเงินได้" }));
              } finally {
                setSlipProgress(null);
                setSlipUploading(false);
              }
            }} /><span className="file-drop-icon grid size-9 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-ocec-brand"><Icon name={batch.paymentSlipFile?.dataUrl ? "check" : "upload"} /></span><span className="file-drop-copy flex min-w-0 flex-1 flex-col gap-1" aria-live="polite"><strong className="truncate text-sm font-semibold text-ocec-ink">{batch.paymentSlipFile?.dataUrl ? "แนบหลักฐานการชำระเงินแล้ว" : batch.paymentSlipFileName || "แนบหลักฐานการชำระเงินยอดรวม 1 ไฟล์"}</strong>{batch.paymentSlipFile?.dataUrl ? <small className="slip-file-name break-words text-xs leading-snug text-ocec-muted" title={batch.paymentSlipFileName}>{batch.paymentSlipFileName} · พร้อมส่งพร้อมใบสมัคร</small> : null}<small className="text-xs leading-snug text-ocec-muted">ยอด {totalLabel(batchTotals.totalPayment)} · JPG, PNG หรือ PDF · ไม่เกิน 10 MB{batch.paymentSlipError ? ` · ${batch.paymentSlipError}` : ""}</small></span><span className="file-select-label shrink-0 rounded-full border border-ocec-border bg-white px-3 py-2 text-xs font-semibold text-ocec-brand">{batch.paymentSlipFile?.dataUrl ? "เปลี่ยนไฟล์" : "เลือกไฟล์"}</span></label>
            <UploadProgress progress={slipProgress} label="หลักฐานการชำระเงิน" />
            {errors.slip && <p className="registration-error" role="alert" id="error-slip">{errors.slip}</p>}
            <div className="mt-4">
              {batch.applicants.length > 1 ? applicantPicker : null}
              <CertificatePhotoForm
                value={activeApplicant.certificatePhoto || null}
                onChange={(photo) => updateApplicant(activeApplicant.id, "certificatePhoto", photo)}
                storePhoto={storeDraftPhoto}
                uploadOnSelect={backendEnabled}
                onBusyChange={setPhotoUploading}
                previewUrl={activeApplicant.certificatePhoto?.uploadId ? schoolDraftPhotoUrl(draftKey, activeApplicant.certificatePhoto.uploadId) : ""}
                required={false}
                isFinal={false}
                applicantLabel={fullName || `ผู้เข้าสอบคนที่ ${activeIndex + 1}`}
              />
            </div>
            <label className="confirm-check mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-ocec-border bg-white p-3 text-sm leading-relaxed text-ocec-muted-strong"><input className="mt-1 size-4 shrink-0 accent-ocec-brand" type="checkbox" required {...attributes("confirm")} checked={batch.confirmDetails} onChange={(event) => { setBatch((current) => ({ ...current, confirmDetails: event.target.checked })); setFormError(""); setErrorSection(""); }} /><span>ข้าพเจ้าได้ตรวจสอบข้อมูลของผู้สมัครทุกคนและยอดชำระเงินรวมเรียบร้อยแล้ว <b className="text-red-600">*</b></span></label>
            {errors.confirm && <p className="registration-error" role="alert" id="error-confirm">{errors.confirm}</p>}
            <label className="confirm-check confirm-check-optional mt-2 flex cursor-pointer items-start gap-2.5 rounded-xl border border-ocec-border bg-ocec-background p-3 text-sm leading-relaxed text-ocec-muted"><input className="mt-1 size-4 shrink-0 accent-ocec-brand" type="checkbox" checked={batch.marketingConsent} onChange={(event) => setBatch((current) => ({ ...current, marketingConsent: event.target.checked }))} /><span>ข้าพเจ้ายินยอมให้ OCEC Thailand เผยแพร่ชื่อผู้สมัคร ผลการแข่งขัน และรางวัล ผ่านช่องทางประชาสัมพันธ์อย่างเป็นทางการ</span></label>
            {formError && errorSection === "payment" ? <p className="inline-error school-form-error mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm leading-relaxed text-red-700" role="alert"><Icon className="mt-0.5 shrink-0" name="info" size={16} />{formError}</p> : null}

            </>}
          </section>
          ) : null}
          {formError && errorSection === "exam" ? <p className="inline-error mt-3 text-sm text-red-700" role="alert">{formError}</p> : null}
          {summary ? (
            <div className="mt-4 grid gap-3 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:flex sm:pb-2">
              <Button type="button" className="summary-desktop sm:mr-auto" variant="text" onClick={() => navigate(activeApplicant, activeApplicant.resumeStep || (skipPapers ? APPLICATION_STEPS.competition : APPLICATION_STEPS.papers))}>← ย้อนกลับ</Button>
              <Button type="button" className="summary-mobile" disabled={!papersReady} onClick={checkout}>ชำระเงิน →</Button>
              <Button type="button" variant="outline" disabled={batch.applicants.length >= 100} icon="plus" onClick={addApplicant}>เพิ่มสมาชิก</Button>
              <Button type="button" className="summary-desktop" disabled={!papersReady} onClick={checkout}>ชำระเงิน →</Button>
              <Button type="button" className="summary-mobile" variant="text" onClick={() => navigate(activeApplicant, activeApplicant.resumeStep || (skipPapers ? APPLICATION_STEPS.competition : APPLICATION_STEPS.papers))}>← ย้อนกลับ</Button>
            </div>
          ) : <ApplicationStepActions
            onBack={() => {
              clear();
              setFormError("");
              if (step === APPLICATION_STEPS.payment) setBatch(current => ({ ...current, checkout: false, confirmDetails: false }));
              else if (activeApplicant.editing) navigate(activeApplicant, APPLICATION_STEPS.payment);
              else setStep(step - 1);
            }}
            last={step === APPLICATION_STEPS.payment}
            submitLabel={`ส่งใบสมัคร ${batch.applicants.length} คน`}
            disabled={slipUploading || photoUploading || (step >= APPLICATION_STEPS.papers && !papersReady)}
            submitting={isSubmitting}
            editing={step < APPLICATION_STEPS.payment && activeApplicant.editing}
          >
            {step === APPLICATION_STEPS.competition ? <ApplicationStepTotal label={`ผู้เข้าสอบ ${batch.applicants.length} คน · ค่าสอบรวม`} amount={batchTotals.registrationFee} /> : null}
            {step === APPLICATION_STEPS.papers ? <ApplicationStepTotal label={`ผู้เข้าสอบ ${batch.applicants.length} คน · ยอดรวม`} amount={batchTotals.totalPayment} /> : null}
          </ApplicationStepActions>}
        </form>

      </div>
    </div>
  );
}
