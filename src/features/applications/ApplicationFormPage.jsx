import { FINAL_SHIRT_SIZES } from "../../../shared/finalShirts.js";
import { englishNameErrors } from "../../../shared/englishNames.js";
import { studentErrors, examErrors, paymentErrors, useRegistrationErrors } from "./registrationErrors.js";
import { UploadProgress } from './UploadProgress.jsx';
import { prepareRegistrationSlip } from './registrationSlip.js';
import { SchoolField } from "./SchoolField.jsx";
import { getBangkokTodayISO } from "../../../shared/roundLifecycle.js";
import { REGISTRATION_PHONE_MAX_LENGTH, registrationPhoneDigits } from "../../../shared/registrationPhone.js";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_CENTER_CATALOG, ONLINE_CENTER_CODE, getCommonCenters, isOnlineCenter } from "../../centers.js";
import { formatThaiDate, getExamRoundType } from "../../examUtils.js";
import { getFormCompetitions } from "../../applicationCatalog.js";
import { formatCompetitionRoundTitle, formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { Button, CivilDateInput, Icon, PageHeading } from "../../components/ui/index.jsx";
import { RegistrationFormSkeleton } from "../../components/ui/Skeleton.jsx";
import { ApplicantReviewDetails } from "./ApplicantReviewDetails.jsx";
import { ApplicationField } from "./FormFields.jsx";
import { getActiveExamYear, getApplicationCompetitionFormat, getApplicationCompetitionExamEmail, isFinalConfirmationWindowOpen, normalizeExamFormat } from "./applicationUtils.js";
import { createSchoolApplicant, formatExamSession, getCompetitionExamEmailValue, getCompetitionExamPrice, groupPastPaperCatalog, validateSlipFile } from "./formUtils.js";
import { FORM_SCHOOLS } from "../../schoolCatalog.js";
import { CompetitionCardTitle, CompetitionFormatPicker, CompetitionPriceSummary, PaymentAccountCards, filterPaymentAccountsForGroup } from "./FormOptions.jsx";
import { SchoolBatchForm } from "./SchoolBatchForm.jsx";
import { APPLICATION_STEPS, ApplicationPaymentTotals, ApplicationProgress, ApplicationReviewBlock, ApplicationSourceStep, ApplicationStepActions, ApplicationStepTotal, useApplicationReview } from "./ApplicationSteps.jsx";
import { FINAL_ONSITE_CENTER } from '../../../shared/finalPackages.js';
import { CenterPosterPreview } from "./CenterPosterPreview.jsx";
import { FinalPackageFields } from './FinalPackageFields.jsx';
import { CertificatePhotoForm } from './CertificatePhotoForm.jsx';
import { formatFinalPrice, getAvailableFinalPackageOptions, getFinalPackageOptions, isConfiguredFinalPrice, resolveFinalPackageSelection } from '../../../shared/finalPackages.js';
import { useRegistrationDraft } from "./useRegistrationDraft.js";
import { RegistrationDraftNotice } from "./RegistrationDraftNotice.jsx";
import { stageSchoolDraftPhoto } from "../../stagedFileSubmission.js";
import { useSellablePastPapers } from "./useSellablePastPapers.js";
import { groupSellablePastPapers } from "../../../shared/pastPapers.js";

export function ApplicationFormPage({ kind, prefill, applicationMode, allowedRoundIds, tempLinkContext = null, onSubmit, competitionFees, examCatalog, competitionCatalog, centerCatalog, pastPaperCatalog, pastPaperSaleSettings = [], catalogRevision = 1, paymentAccounts, centerPosterVersion = null, finalShirtImages = {}, backendEnabled = false, draftOwnerId, notify, registrationSource = "", canRegister = true, onRegistrationSignIn }) {
  const isFinal = kind === "Final";
  const hasTempLink = Boolean(tempLinkContext?.token && tempLinkContext?.roundId);
  const selectedRound = (examCatalog || []).find((exam) => allowedRoundIds?.includes(exam.id) || (hasTempLink && exam.id === tempLinkContext.roundId));
  const examRoundType = isFinal && selectedRound ? getExamRoundType(selectedRound) : isFinal ? "FINAL" : "HEAT";
  const finalLabel = examRoundType === "FINAL_X" ? "Final X" : "Final";
  const sourceLabel = examRoundType === "FINAL_X" ? "Final" : "Heat";
  const sourceExamNumber = prefill?.sourceExamNumber || (examRoundType === "FINAL_X" ? prefill?.finalId : prefill?.heatId) || prefill?.heatId || prefill?.finalId || "—";
  // Pin a started draft to its year even if a different year opens on focus.
  const [heatYear] = useState(() => getActiveExamYear(examCatalog, 'HEAT'));
  const examYear = hasTempLink && tempLinkContext.year
    ? tempLinkContext.year
    : isFinal && prefill?.year
      ? prefill.year
      : heatYear || getActiveExamYear(examCatalog, examRoundType);
  // Final and Final X use only the exact rounds returned by the eligibility flow (or temp link).
  const catalogCompetitions = getFormCompetitions(examCatalog, competitionCatalog, examRoundType, {
    openOnly: !isFinal && !hasTempLink,
    year: examYear,
    ...(hasTempLink
      ? { roundIds: [tempLinkContext.roundId] }
      : isFinal && Array.isArray(allowedRoundIds)
        ? { roundIds: allowedRoundIds }
        : {}),
  });
  const allowedFinalRounds = Array.isArray(allowedRoundIds) ? new Set(allowedRoundIds) : null;
  const openCompetitions = isFinal
    ? catalogCompetitions.filter((competition) => {
      const exam = examCatalog.find((entry) => entry.id === competition.roundId);
      if (!exam || exam.competitionId !== competition.id || exam.year !== examYear || getExamRoundType(exam) !== examRoundType) return false;
      if (hasTempLink && exam.id === tempLinkContext.roundId) return true;
      return Boolean(!exam.finalManuallyClosed
        && isFinalConfirmationWindowOpen(exam) && (!allowedFinalRounds || allowedFinalRounds.has(exam.id)));
    })
    : catalogCompetitions;
  const competitions = isFinal && prefill?.competitions?.length
    ? openCompetitions.filter((competition) => prefill.competitions.some((selected) => selected.id === competition.id))
    : openCompetitions;
  const sellablePastPapers = useSellablePastPapers({
    year: examYear,
    roundType: examRoundType,
    backendEnabled,
    catalogRevision,
    fallbackCatalog: pastPaperCatalog,
    fallbackSaleSettings: pastPaperSaleSettings,
  });
  const pastPaperGroups = sellablePastPapers.ready
    ? groupSellablePastPapers(sellablePastPapers.papers, competitionCatalog)
    : [];
  const allPastPapers = pastPaperGroups.flatMap((group) => group.items);
  // NEVER skip the past-paper step while loading or when the sellable API failed!
  const skipPapers = sellablePastPapers.ready && allPastPapers.length === 0;
  const paymentFormGroup = isFinal ? "final" : "heat";
  const formPaymentAccounts = filterPaymentAccountsForGroup(paymentAccounts, paymentFormGroup);
  const activeCenterCatalog = centerCatalog?.length ? centerCatalog : backendEnabled ? [] : DEFAULT_CENTER_CATALOG;
  const firstStep = isFinal || hasTempLink ? APPLICATION_STEPS.student : APPLICATION_STEPS.source;
  const [step, setStep] = useState(registrationSource ? APPLICATION_STEPS.student : firstStep);
  const review = useApplicationReview(step, setStep, { skipPapers });
  const [applicationSource, setApplicationSource] = useState(registrationSource);
  const [schoolBatch, setSchoolBatch] = useState(() => {
    const firstApplicant = createSchoolApplicant("school-applicant-1", prefill);
    return { groupName: "", applicants: [firstApplicant], activeId: firstApplicant.id, confirmDetails: false, marketingConsent: false, paymentSlipFileName: "", paymentSlipFile: null, paymentSlipError: "", source: "manual" };
  });
  const [form, setForm] = useState(() => ({
    source: applicationMode === "guest" ? "guest" : "self",
    firstName: prefill?.studentInformation?.firstName || prefill?.candidate?.split(" ")[0] || "",
    middleName: prefill?.studentInformation?.middleName || "",
    lastName: prefill?.studentInformation?.lastName || prefill?.candidate?.split(" ").slice(1).join(" ") || "",
    thaiFirstName: prefill?.studentInformation?.thaiFirstName || "",
    thaiLastName: prefill?.studentInformation?.thaiLastName || "",
    gender: prefill?.studentInformation?.gender || "",
    dateOfBirth: prefill?.studentInformation?.dateOfBirth || "",
    schoolName: prefill?.school && FORM_SCHOOLS.includes(prefill.school) ? prefill.school : prefill?.school ? "Other" : "",
    certificateSchoolName: prefill?.studentInformation?.certificateSchoolName || (prefill?.school && !FORM_SCHOOLS.includes(prefill.school) ? prefill.school : ""),
    email: prefill?.studentInformation?.email || prefill?.contactEmail || "",
    examEmail: prefill?.examEmail || "",
    examEmailsByCompetition: Object.fromEntries((prefill?.competitions || []).filter((competition) => getApplicationCompetitionFormat(prefill, competition) === "Online").map((competition) => [competition.id, getApplicationCompetitionExamEmail(prefill, competition)])),
    address1: prefill?.studentInformation?.address1 || "",
    address2: prefill?.studentInformation?.address2 || "",
    city: prefill?.studentInformation?.city || "",
    province: prefill?.studentInformation?.province || "",
    postalCode: prefill?.studentInformation?.postalCode || "",
    phone: registrationPhoneDigits(prefill?.studentInformation?.phone),
    competitionIds: isFinal
      ? (prefill?.competitions || []).map((competition) => competition.id)
      : hasTempLink && tempLinkContext?.competitionId
        ? [tempLinkContext.competitionId]
        : [],
    grades: isFinal
      ? Object.fromEntries((prefill?.competitions || []).map((competition) => {
        const destination = competitions.find((item) => item.id === competition.id);
        const originalGrade = competition.sourceGrade || competition.grade || prefill?.sourceGrade || "";
        const defaultGrade = destination && destination.grades.includes(originalGrade) ? originalGrade : "";
        return [competition.id, defaultGrade];
      }))
      : {},
    format: normalizeExamFormat(prefill?.format),
    formats: isFinal ? Object.fromEntries((prefill?.competitions || []).map((competition) => [competition.id, normalizeExamFormat(competition.format, normalizeExamFormat(prefill?.format))])) : {},
    centersByCompetition: isFinal ? Object.fromEntries((prefill?.competitions || []).map((competition) => [competition.id, normalizeExamFormat(competition.format, normalizeExamFormat(prefill?.format)) === "Paper-Based" ? (competition.center || prefill?.center || "") : ""])) : {},
    center: prefill?.center && prefill.center !== "Online Exam" ? prefill.center : "",
    pastPaperIds: [],
    confirmDetails: false,
    marketingConsent: false,
    templatePublicationOptOut: prefill?.templatePublicationOptOut === true,
  }));
  const [fileName, setFileName] = useState("");
  const [slipFile, setSlipFile] = useState(null);
  const [slipProgress, setSlipProgress] = useState(null);
  const [slipUploading, setSlipUploading] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);
  const [fileError, setFileError] = useState("");
  const birthDateControl = useRef(null);
  const [selectionError, setSelectionError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [finalSelections,setFinalSelections]=useState({});
  const [certificatePhoto,setCertificatePhoto]=useState(null);
  const migratedSchoolPhotos = useRef(new WeakMap());
  const draftKey = hasTempLink
    ? `invite:${tempLinkContext.draftScopeId || tempLinkContext.roundId}`
    : isFinal
      ? selectedRound && prefill?.sourceResultRightId
        ? `final:${selectedRound.id}:right:${prefill.sourceResultRightId}`
        : selectedRound && prefill?.sourceApplicationItemId
          ? `final:${selectedRound.id}:${prefill.sourceApplicationItemId}`
          : ""
      : examYear ? `heat:${examYear}` : "";
  async function prepareDraftSnapshot(snapshot) {
    const legacyPhotos = snapshot.schoolBatch.applicants.filter(({ certificatePhoto }) => certificatePhoto?.dataBase64);
    if (!legacyPhotos.length) return snapshot;
    const replacements = new Map();
    for (let start = 0; start < legacyPhotos.length; start += 3) {
      await Promise.all(legacyPhotos.slice(start, start + 3).map(async ({ id, certificatePhoto }) => {
        if (!migratedSchoolPhotos.current.has(certificatePhoto)) {
          migratedSchoolPhotos.current.set(certificatePhoto, stageSchoolDraftPhoto(draftKey, certificatePhoto).catch((error) => {
            migratedSchoolPhotos.current.delete(certificatePhoto);
            throw error;
          }));
        }
        const reference = await migratedSchoolPhotos.current.get(certificatePhoto);
        if (reference) replacements.set(id, { previous: certificatePhoto, reference });
      }));
    }
    if (!replacements.size) return snapshot;
    const replacePhotos = (applicants) => applicants.map((applicant) => {
      const replacement = replacements.get(applicant.id);
      return replacement && applicant.certificatePhoto === replacement.previous
        ? { ...applicant, certificatePhoto: replacement.reference } : applicant;
    });
    setSchoolBatch((current) => ({ ...current, applicants: replacePhotos(current.applicants) }));
    return { ...snapshot, schoolBatch: { ...snapshot.schoolBatch, applicants: replacePhotos(snapshot.schoolBatch.applicants) } };
  }
  // A draft remembers quoted prices only for change detection. The catalog determines all totals.
  const [quotedPrices, setQuotedPrices] = useState({});
  const [paperNotice, setPaperNotice] = useState("");
  const selectedIds = new Set([...form.pastPaperIds, ...schoolBatch.applicants.flatMap(a => a.pastPaperIds)]);
  const paperPrices = sellablePastPapers.ready
    ? Object.fromEntries(allPastPapers.filter(p => selectedIds.has(p.id)).map(p => [p.id, String(p.price)]))
    : quotedPrices;
  const priceKey = JSON.stringify(paperPrices);
  const quoteKey = JSON.stringify(quotedPrices);
  const unavailable = sellablePastPapers.ready && [...selectedIds].some(id => !Object.hasOwn(paperPrices, id));
  useEffect(() => {
    if (!sellablePastPapers.ready) return;
    if (quoteKey !== priceKey) setQuotedPrices(paperPrices);
    const changed = Object.entries(paperPrices).some(([id, price]) => Object.hasOwn(quotedPrices, id) && quotedPrices[id] !== price);
    if (!changed && !unavailable) return;
    setPaperNotice("ราคาเปลี่ยนหรือมีข้อสอบเก่าปิดขาย ระบบปรับรายการและยอดแล้ว กรุณาตรวจสอบอีกครั้งก่อนชำระเงิน");
    const reconcile = person => ({
      ...person, pastPaperIds: person.pastPaperIds.filter(id => Object.hasOwn(paperPrices, id)),
    });
    setForm(current => ({ ...reconcile(current), confirmDetails: false }));
    setSchoolBatch(current => ({ ...current, applicants: current.applicants.map(reconcile), confirmDetails: false }));
  }, [sellablePastPapers.ready, priceKey, quoteKey, unavailable]);

  const draft = useRegistrationDraft(backendEnabled ? draftOwnerId : "", draftKey, {
    step, applicationSource, certificatePhoto, finalSelections, paperPrices, form: { ...form, confirmDetails: undefined },
    schoolBatch: {
      checkout: Boolean(schoolBatch.checkout), groupName: schoolBatch.groupName || "", applicants: schoolBatch.applicants, activeId: schoolBatch.activeId,
      source: schoolBatch.source, marketingConsent: schoolBatch.marketingConsent,
    },
  }, (saved) => {
    setQuotedPrices(saved.paperPrices || {});
    const groupMember = saved.applicationSource === "school" && saved.step > 0 && saved.step < APPLICATION_STEPS.payment;
    setStep(groupMember ? APPLICATION_STEPS.student : Math.max(firstStep, saved.step));
    setApplicationSource(saved.applicationSource);
    setForm((current) => ({ ...current, ...saved.form, phone: registrationPhoneDigits(saved.form.phone ?? current.phone), confirmDetails: false }));
    setFinalSelections(saved.finalSelections);
    setCertificatePhoto(saved.certificatePhoto);
    setSchoolBatch((current) => ({
      ...current, ...saved.schoolBatch, checkout: saved.step === APPLICATION_STEPS.payment, confirmDetails: false,
      applicants: saved.schoolBatch.applicants?.map((applicant) => ({
        ...createSchoolApplicant(applicant.id, prefill), ...applicant, phone: registrationPhoneDigits(applicant.phone),
      })) || current.applicants,
      paymentSlipFileName: "", paymentSlipFile: null, paymentSlipError: "",
    }));
    setFileName("");
    setSlipFile(null);
    setFileError("");
  }, () => notify?.("บันทึกฉบับร่างแล้ว"), prepareDraftSnapshot);
  const submitRegistration = (values) => draft.submit(onSubmit, values);
  const draftNotice = <>
    <RegistrationDraftNotice draft={draft} />
    {paperNotice && <p className="rounded-xl bg-amber-50 p-3 text-amber-900" role="alert">{paperNotice}</p>}
    {step === APPLICATION_STEPS.payment && !sellablePastPapers.ready && <div role="status">
      {sellablePastPapers.failed ? <Button type="button" onClick={sellablePastPapers.reload}>โหลดข้อสอบเก่าไม่สำเร็จ ลองอีกครั้ง</Button> : "กำลังโหลดรายการข้อสอบเก่า…"}
    </div>}
  </>;
  const selectedCompetitions = competitions.filter((competition) => form.competitionIds.includes(competition.id));

  // If 0 past papers are sellable (e.g. after restoring an older draft or after admin closes sales),
  // cleanly move off the past-papers step and clear stale draft selections.
  useEffect(() => {
    if (skipPapers && step === APPLICATION_STEPS.papers) {
      setStep(APPLICATION_STEPS.payment);
    }
  }, [skipPapers, step]);
  const formatForCompetition = (competitionId, state = form) => normalizeExamFormat(state.formats?.[competitionId], normalizeExamFormat(state.format));
  const examEmailForCompetition = (competitionId, state = form) => getCompetitionExamEmailValue(state.examEmailsByCompetition, competitionId, state.examEmail);
  const centerForCompetition = (competitionId, state = form) => state.centersByCompetition?.[competitionId] ?? (state.center && state.competitionIds?.length === 1 ? state.center : "");
  const roundIdForCompetition = (competitionId) => competitions.find((competition) => competition.id === competitionId)?.roundId;
  const centersForCompetition = (competitionId) => getCommonCenters([competitionId], examCatalog, activeCenterCatalog, { year: examYear, roundType: examRoundType, roundId: roundIdForCompetition(competitionId) });
  const finalValue=id=>finalSelections[id] || {packageCode:'',shirtSize:'',guests:[]};
  const competitionRound=competition=>(examCatalog || []).find(exam=>exam.id===competition.roundId);
  const guestFeeFor = (competition) => {
    const selection = finalValue(competition.id);
    const round = competitionRound(competition);
    if (selection.packageCode !== 'onsite_ceremony' || !isConfiguredFinalPrice(round?.guestPrice)) return 0;
    return (Math.round(Number(round.guestPrice) * 100) * selection.guests.length) / 100;
  };
  const priceForCompetition = (competition, format = formatForCompetition(competition.id)) => {
    if (!isFinal) {
      return getCompetitionExamPrice(examCatalog, competition.id, examRoundType, format, competitionFees, examYear, competition.roundId);
    }
    const selection = finalValue(competition.id);
    const round = competitionRound(competition);
    if (!selection.packageCode || !isConfiguredFinalPrice(round?.packagePrices?.[selection.packageCode])) return 0;
    return (Math.round(Number(round.packagePrices[selection.packageCode]) * 100) + Math.round(guestFeeFor(competition) * 100)) / 100;
  };
  const selectedPastPapers = allPastPapers.filter((paper) => form.pastPaperIds.includes(paper.id));
  const pastPapersTotal = selectedPastPapers.reduce((sum, paper) => sum + paper.price, 0);
  const registrationFee = selectedCompetitions.reduce((sum, competition) => sum + priceForCompetition(competition), 0);
  const guestFeesTotal=isFinal?selectedCompetitions.reduce((sum,competition)=>sum+guestFeeFor(competition),0):0;
  const scheduleExam = (examCatalog || []).find((exam) => exam.year === examYear && getExamRoundType(exam) === examRoundType);
  const totalPayment = pastPapersTotal + registrationFee;
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  async function selectSlip(file) {
    if (!file) return;
    const { mimeType: fileType, error } = validateSlipFile(file);
    if (error) {
      setFileName("");
      setSlipFile(null);
      setFileError(error);
      return;
    }
    setSlipUploading(true);
    setFileName(backendEnabled ? "กำลังอัปโหลดหลักฐานการชำระเงิน…" : "กำลังอ่านหลักฐานการชำระเงิน…");
    setSlipFile(null);
    setFileError("");
    try {
      const selected = await prepareRegistrationSlip(file, fileType, backendEnabled, setSlipProgress);
      setSlipFile(selected);
      setFileName(file.name);
      setFileError("");
    } catch (error) {
      setFileName("");
      setSlipFile(null);
      setFileError(error.message || "ไม่สามารถอัปโหลดหลักฐานการชำระเงินได้");
    } finally {
      setSlipProgress(null);
      setSlipUploading(false);
    }
  }
  function toggleCompetition(id) {
    setForm((current) => {
      const competitionIds = current.competitionIds.includes(id)
        ? current.competitionIds.filter((competitionId) => competitionId !== id)
        : [...current.competitionIds, id];
      return { ...current, competitionIds };
    });
    setSelectionError("");
  }
  function updateCompetitionFormat(competitionId, format) {
    setForm((current) => {
      const currentCenter = current.centersByCompetition?.[competitionId]
        || (current.competitionIds?.length === 1 ? current.center : "");
      const centersByCompetition = format === "Online" || isOnlineCenter(currentCenter)
        ? { ...current.centersByCompetition, [competitionId]: "" }
        : current.centersByCompetition;
      return { ...current, formats: { ...current.formats, [competitionId]: format }, centersByCompetition };
    });
    setPaymentError("");
  }
  function updateFinalSelection(competitionId,value){
    setFinalSelections(current=>({...current,[competitionId]:value}));
    const option=getFinalPackageOptions(competitionId,examRoundType).find(option=>option.code===value.packageCode);
    if(option)updateCompetitionFormat(competitionId,option.format==='online'?'Online':'Paper-Based');
    setSelectionError('');
  }
  function updateCompetitionCenter(competitionId, centerName) {
    setForm((current) => ({ ...current, centersByCompetition: { ...current.centersByCompetition, [competitionId]: centerName } }));
    setPaymentError("");
  }
  function updateCompetitionExamEmail(competitionId, email) {
    setForm((current) => ({ ...current, examEmailsByCompetition: { ...current.examEmailsByCompetition, [competitionId]: email } }));
    setPaymentError("");
  }
  function togglePastPaper(id) {
    setForm((current) => ({ ...current, declinedPapers: false, pastPaperIds: current.pastPaperIds.includes(id) ? current.pastPaperIds.filter((paperId) => paperId !== id) : [...current.pastPaperIds, id] }));
  }
  function validate(destination) {
    if (destination === APPLICATION_STEPS.student) return studentErrors(form);
    if (destination === APPLICATION_STEPS.competition) {
      const errors = examErrors(form, competitions, {
        format: formatForCompetition, centers: centersForCompetition, center: centerForCompetition, examEmail: examEmailForCompetition, isFinal,
      });
      if (isFinal) for (const competition of selectedCompetitions) {
        const { id } = competition;
        const selection = finalValue(id);
        const options = getAvailableFinalPackageOptions(id, examRoundType, competitionRound(competition)?.packagePrices);
        if (!options.some(option => option.code === selection.packageCode)) errors["package"+id] = "กรุณาเลือกแพ็กเกจที่เปิดรับ";
        (selection.guests || []).forEach((guest, index) => {
          const guestErrors = englishNameErrors(guest);
          if (!FINAL_SHIRT_SIZES.includes(guest.shirtSize)) guestErrors.shirtSize = "กรุณาเลือกไซซ์เสื้อ";
          if (Object.keys(guestErrors).length) errors[id + "-guest-" + index] = guestErrors;
        });
      }
      return errors;
    }
    if (destination === APPLICATION_STEPS.payment) {
      const errors = paymentErrors(slipFile, form.confirmDetails, fileError);
      if (isFinal && !certificatePhoto) errors.photo = "กรุณาแนบรูปนักเรียนก่อนส่งใบสมัคร";
      if (isFinal) for (const { id } of selectedCompetitions) {
        if (!FINAL_SHIRT_SIZES.includes(finalValue(id).shirtSize)) errors["shirt"+id] = "กรุณาเลือกไซซ์เสื้อผู้สมัคร";
      }
      return errors;
    }
    return {};
  }
  const { errors, show, attributes, clear } = useRegistrationErrors(step, "self", validate);
  const slipError = fileError || errors.slip;

  async function submit(event) {
    event.preventDefault();
    if (isSubmitting || slipUploading || photoUploading || !canRegister) return;
    if (step === APPLICATION_STEPS.payment && (!event.nativeEvent.submitter || !sellablePastPapers.ready)) return;
    if (!isFinal && [APPLICATION_STEPS.competition, APPLICATION_STEPS.payment].includes(step) && form.competitionIds.length !== selectedCompetitions.length) {
      update("competitionIds", selectedCompetitions.map(c => c.id));
      setSelectionError("มีรายการสอบปิดรับสมัครแล้ว กรุณาตรวจสอบรายการที่ยังเปิดรับอีกครั้ง");
      setStep(APPLICATION_STEPS.competition);
      return;
    }
    const { student, competition, payment } = APPLICATION_STEPS;
    for (const destination of step === payment ? [student, competition, payment] : [step]) {
      if (!Object.keys(validate(destination)).length) continue;
      setStep(destination);
      show(destination);
      return;
    }
    clear();
    if (step >= APPLICATION_STEPS.papers && !sellablePastPapers.ready) {
      return;
    }
    if (step !== APPLICATION_STEPS.payment) {
      review.advance();
      return;
    }
    if (isFinal) {
      try {
        for (const competition of selectedCompetitions) resolveFinalPackageSelection(competitionRound(competition), finalValue(competition.id));
      } catch (error) {
        setPaymentError(error.message);
        return;
      }
    }
    if (!formPaymentAccounts.length) {
      setPaymentError("ขณะนี้ไม่มีบัญชีรับโอนเงินแสดงในแบบฟอร์ม โปรดติดต่อผู้ดูแลระบบ");
      return;
    }
    setFileError("");
    const candidate = [form.firstName, form.middleName, form.lastName].map(part => part?.trim()).filter(Boolean).join(" ");
    const school = form.schoolName === "Other" ? form.certificateSchoolName : form.schoolName;
    const examListings = selectedCompetitions.map((competition) => {
      const format = formatForCompetition(competition.id);
      const selectedCenter = format === "Online"
        ? activeCenterCatalog.find((center) => center.code === ONLINE_CENTER_CODE) || (!backendEnabled ? DEFAULT_CENTER_CATALOG.find((center) => center.code === ONLINE_CENTER_CODE) : null)
        : isFinal ? FINAL_ONSITE_CENTER : centersForCompetition(competition.id).find((center) => center.name === centerForCompetition(competition.id));
      const fee = priceForCompetition(competition);
      return { ...competition,...(isFinal?finalValue(competition.id):{}),grade: form.grades[competition.id], format, examEmail: format === "Online" ? examEmailForCompetition(competition.id).trim() : "", fee, chargedFee: fee, center: selectedCenter?.name || "", centerId: selectedCenter?.id || "", centerCode: selectedCenter?.code || "", centerSnapshot: selectedCenter ? { id: selectedCenter.id, code: selectedCenter.code, name: selectedCenter.name } : null };
    });
    const formats = new Set(examListings.map((listing) => listing.format));
    const centersSummary = [...new Set(examListings.map((listing) => listing.center).filter(Boolean))].join(" · ");
    const legacyCenter = formats.size === 1 && formats.has("Online")
      ? activeCenterCatalog.find((center) => center.code === ONLINE_CENTER_CODE) || (!backendEnabled ? DEFAULT_CENTER_CATALOG[0] : null)
      : examListings[0]?.centerSnapshot || null;
    const legacyFormat = formats.size > 1 ? "Mixed" : formats.has("Online") ? "Online Exam" : "On-site";
    setIsSubmitting(true);
    try {
      const expectedPastPaperPrices = Object.fromEntries(selectedPastPapers.map((paper) => [paper.id, Number(paper.price || 0)]));
      const outcome = await submitRegistration({ ...form, examEmail: examListings.find((listing) => listing.format === "Online")?.examEmail || "", format: legacyFormat, kind, roundType: examRoundType, examYear, candidate, school, contactEmail: form.email, grade: selectedCompetitions.map((competition) => `${competition.short}: ${form.grades[competition.id]}`).join(" · "), center: centersSummary, centerId: legacyCenter?.id || "", centerCode: legacyCenter?.code || "", centerSnapshot: legacyCenter || null, examListings, pastPaperSelections: selectedPastPapers, expectedPastPaperPrices, pastPapersTotal, registrationFee, totalPayment, fileName, slipFile, certificatePhoto, tempLinkToken: tempLinkContext?.token || "", paymentAccountsSnapshot: formPaymentAccounts.map((account) => ({ ...account })), sourceHeatId: prefill?.sourceResultRightId ? "" : (prefill?.id || ""), sourceApplicationItemId: prefill?.sourceResultRightId ? "" : (prefill?.sourceApplicationItemId || ""), sourceResultRightId: prefill?.sourceResultRightId || "" });
      if (outcome?.ok === false) {
        if (["PAST_PAPER_NOT_FOR_SALE", "PAST_PAPER_PRICE_CHANGED"].includes(outcome.code)) {
          update("confirmDetails", false);
          if (Array.isArray(outcome.invalidPastPaperIds) && outcome.invalidPastPaperIds.length) {
            const invalidSet = new Set(outcome.invalidPastPaperIds);
            setForm((current) => ({ ...current, pastPaperIds: current.pastPaperIds.filter((id) => !invalidSet.has(id)) }));
          }
          sellablePastPapers.reload();
        }
        setPaymentError(outcome.error);
      }
    } finally {
      setIsSubmitting(false);
    }
  }
  function editReviewStep(destination) {
    update("confirmDetails", false);
    setPaymentError("");
    review.open(destination);
  }

  const showSourceStep = step === APPLICATION_STEPS.source;
  const needsSignIn = !showSourceStep && !canRegister;
  if (draft.loading) {
    return <RegistrationFormSkeleton label="กำลังตรวจสอบฉบับร่าง…" />;
  }
  if (draft.loadFailed) {
    return <section className="surface empty-state">
      <strong role="alert">โหลดฉบับร่างไม่สำเร็จ</strong>
      <Button onClick={draft.retryLoad}>ลองอีกครั้ง</Button>
    </section>;
  }
  if (!showSourceStep && !needsSignIn && applicationSource === "school") {
    return <SchoolBatchForm kind={kind} prefill={prefill} batch={schoolBatch} setBatch={setSchoolBatch} onSubmit={submitRegistration} draftNotice={draftNotice} draftKey={draftKey} notify={notify} competitionFees={competitionFees} examCatalog={examCatalog} competitionCatalog={competitionCatalog} examYear={examYear} centerCatalog={centerCatalog} pastPaperCatalog={pastPaperCatalog} pastPaperSaleSettings={pastPaperSaleSettings} sellablePastPapers={sellablePastPapers} paymentAccounts={paymentAccounts} competitions={competitions} centerPosterVersion={centerPosterVersion} backendEnabled={backendEnabled} step={step} setStep={setStep} />;
  }
  return (
    <div className="page-stack">
      <PageHeading
        className="application-form-heading"
        titleFirst
        eyebrow={isFinal ? `OCEC ${finalLabel} ${formatGregorianCompetitionYear(examYear)}` : `เปิดรับสมัคร · ปีการศึกษา ${formatGregorianCompetitionYear(examYear)}`}
        title={isFinal ? `สมัครสอบ ${finalLabel}` : "สมัครสอบ OCEC"}
      />
      {isFinal ? (
        <div className="final-source-banner" role="region" aria-label="ข้อมูลอ้างอิงจากรอบต้นทาง">
          <div className="final-source-banner-badge">
            <span className="final-source-banner-icon"><Icon name="award" size={18} /></span>
            <div>
              <span className="final-source-banner-label">
                {examRoundType === "FINAL_X" ? "เลขประจำตัวสอบรอบ Final" : "เลขประจำตัวสอบรอบ Heat"}
              </span>
              <strong className="final-source-banner-number">{sourceExamNumber}</strong>
            </div>
          </div>
          <p className="final-source-banner-note">
            ข้อมูลจากใบสมัครรอบ {sourceLabel} · ระบบดึงข้อมูลส่วนตัวมาเติมให้อัตโนมัติ สามารถตรวจสอบและแก้ไขได้ก่อนส่งใบสมัครรอบ {finalLabel}
          </p>
        </div>
      ) : null}
      <ApplicationProgress step={step} firstStep={firstStep} skipPapers={skipPapers} focusOnMount={showSourceStep && Boolean(applicationSource)} />
      {draftNotice}
      {showSourceStep ? (
        <ApplicationSourceStep value={applicationSource} onChange={setApplicationSource} onNext={() => setStep(APPLICATION_STEPS.student)} />
      ) : needsSignIn ? (
        <section className="surface registration-login-gate">
          <h2 className="text-lg font-bold text-ocec-ink">เข้าสู่ระบบเพื่อกรอกข้อมูลผู้สมัคร</h2>
          <p>ใช้บัญชีของคุณเพื่อส่งใบสมัครและติดตามสถานะ</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button variant="outline" onClick={() => setStep(APPLICATION_STEPS.source)}>ย้อนกลับ</Button>
            <Button icon="user" onClick={() => onRegistrationSignIn(applicationSource)}>{backendEnabled ? "เข้าสู่ระบบด้วย Google" : "ใช้บัญชีตัวอย่าง"}</Button>
          </div>
        </section>
      ) : (
      <div className="mx-auto w-full min-w-0 max-w-4xl">
        <form className="surface form-surface registration-form grid gap-0 rounded-2xl p-4 sm:p-5 xl:p-[clamp(20px,2.5vw,34px)]" onSubmit={submit} noValidate>
          {step === APPLICATION_STEPS.student ? (
          <section className="form-zone student-information mb-6 min-w-0 border-b border-ocec-border pb-7 last:mb-0 last:border-b-0 last:pb-0" aria-labelledby="zone-student">
          <div className="form-progress mb-5 flex items-start gap-3 border-b border-ocec-border pb-4"><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="text-base font-bold leading-snug text-ocec-brand md:text-lg" id="zone-student">Student Information <span className="text-sm font-medium text-ocec-muted">/ ข้อมูลผู้สมัคร</span></strong><small className="text-sm leading-relaxed text-ocec-muted">ชื่อ - นามสกุล โปรดตรวจสอบก่อนส่งใบสมัคร <div className = "text-base underline text-red-600"> ใช้สำหรับการออกเกียรติบัตร </div></small></div><span className="shrink-0 text-xs text-ocec-muted"><span className="required-mark">*</span> จำเป็น</span></div>
          <div className="form-grid grid grid-cols-1 gap-x-3 gap-y-4 md:grid-cols-2">
            <ApplicationField error={errors.firstName} label="English First Name" required><input autoComplete="given-name" value={form.firstName} onChange={(event) => update("firstName", event.target.value)} placeholder="First name" required /></ApplicationField>
            <ApplicationField error={errors.lastName} label="English Last Name" required><input autoComplete="family-name" value={form.lastName} onChange={(event) => update("lastName", event.target.value)} placeholder="Last name" required /></ApplicationField>
            <ApplicationField error={errors.thaiFirstName} label="ชื่อ (ภาษาไทย)" required><input value={form.thaiFirstName} onChange={(event) => update("thaiFirstName", event.target.value)} placeholder="ชื่อจริงภาษาไทย" required /></ApplicationField>
            <ApplicationField error={errors.thaiLastName} label="นามสกุล (ภาษาไทย)" required><input value={form.thaiLastName} onChange={(event) => update("thaiLastName", event.target.value)} placeholder="นามสกุลภาษาไทย" required /></ApplicationField>
            <fieldset className="gender-fieldset m-0 grid min-w-0 gap-2 border-0 p-0"><legend className="field-title text-xs font-semibold text-ocec-brand">Gender / เพศ <span className="required-mark">*</span></legend><div className="gender-options flex flex-wrap gap-x-4 gap-y-2">{[["Male", "ชาย"], ["Female", "หญิง"], ["Prefer not to say", "ไม่ประสงค์ระบุ"]].map(([value, label]) => <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ocec-muted-strong" key={value}><input className="size-4 accent-ocec-brand" type="radio" {...attributes("gender")} name="gender" value={value} checked={form.gender === value} onChange={() => update("gender", value)} required /><span>{label}</span></label>)}</div>
              {errors.gender && <p className="registration-error" role="alert" id="error-gender">{errors.gender}</p>}
            </fieldset>
            <ApplicationField error={errors.dateOfBirth} label="Date of Birth / วันเกิด" required>
              <CivilDateInput calendarOnly triggerRef={birthDateControl} value={form.dateOfBirth} max={getBangkokTodayISO()} onChange={(date) => {
                update("dateOfBirth", date);
              }} />
            </ApplicationField>
            <SchoolField error={errors.schoolName} value={form.schoolName} onChange={schoolName =>
              setForm(current => ({ ...current, schoolName, certificateSchoolName: "" }))} />
            <ApplicationField error={errors.certificateSchoolName} label={form.schoolName === "Other" ? "School Name in English / ชื่อโรงเรียน" : "Other School Name / โรงเรียน"} required={form.schoolName === "Other"} hint={form.schoolName === "Other" ? "ระบุชื่อโรงเรียนเป็นภาษาอังกฤษสำหรับแสดงบนเกียรติบัตร" : "เลือก Other เพื่อระบุชื่อโรงเรียนด้วยตนเอง"}><input value={form.certificateSchoolName} onChange={(event) => update("certificateSchoolName", event.target.value)} placeholder={form.schoolName === "Other" ? "ระบุชื่อโรงเรียนเป็นภาษาอังกฤษ" : "เลือก Other เพื่อพิมพ์ชื่อโรงเรียน"} required={form.schoolName === "Other"} disabled={form.schoolName !== "Other"} /></ApplicationField>
            <ApplicationField error={errors.email} label="Email / อีเมล" required hint=""><input type="email" autoComplete="email" value={form.email} onChange={(event) => update("email", event.target.value)} placeholder="student@example.com" required /></ApplicationField>
            <ApplicationField error={errors.phone} label="Phone Number / หมายเลขโทรศัพท์" required>
              <input type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={REGISTRATION_PHONE_MAX_LENGTH} value={form.phone} onChange={(event) => {
                update("phone", registrationPhoneDigits(event.target.value).slice(0, REGISTRATION_PHONE_MAX_LENGTH));
              }} placeholder="0812345678" required />
            </ApplicationField>
            <section className="address-subzone col-span-full min-w-0 rounded-xl border border-ocec-border bg-ocec-background p-3 sm:p-4" aria-labelledby="address-subzone-title">
              <div className="address-subzone-heading mb-3 flex items-center gap-2"><span className="address-subzone-icon grid size-8 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-ocec-brand"><Icon name="building" size={15} /></span><div className="flex min-w-0 flex-col gap-0.5"><h3 className="m-0 text-sm font-semibold leading-snug text-ocec-brand" id="address-subzone-title">Address <span className="text-ocec-muted">/ ที่อยู่</span></h3><p className="m-0 text-xs text-ocec-muted">โปรดระบุที่อยู่สำหรับติดต่อ</p></div></div>
              <div className="address-subzone-grid grid grid-cols-1 gap-3 md:grid-cols-2">
                <ApplicationField error={errors.address1} label="Address Line 1 / ที่อยู่" required><input autoComplete="address-line1" value={form.address1} onChange={(event) => update("address1", event.target.value)} placeholder="บ้านเลขที่ ถนน" required /></ApplicationField>
                <ApplicationField label="Address Line 2 / ที่อยู่เพิ่มเติม"><input autoComplete="address-line2" value={form.address2} onChange={(event) => update("address2", event.target.value)} placeholder="อาคาร หมู่บ้าน (หากมี)" /></ApplicationField>
                <ApplicationField error={errors.city} label="District / City / เขตหรืออำเภอ" required><input autoComplete="address-level2" value={form.city} onChange={(event) => update("city", event.target.value)} required /></ApplicationField>
                <ApplicationField error={errors.province} label="Province / จังหวัด" required><input autoComplete="address-level1" value={form.province} onChange={(event) => update("province", event.target.value)} required /></ApplicationField>
                <ApplicationField error={errors.postalCode} label="Postal Code / รหัสไปรษณีย์" required><input autoComplete="postal-code" inputMode="numeric" maxLength={10} value={form.postalCode} onChange={(event) => update("postalCode", event.target.value.replace(/[^\d-]/g, ""))} required /></ApplicationField>
              </div>
            </section>
          </div>
          </section>
          ) : null}
          {step === APPLICATION_STEPS.competition ? (
          <section className="form-zone mb-6 min-w-0 border-b border-ocec-border pb-7 last:mb-0 last:border-b-0 last:pb-0" aria-labelledby="zone-competition">
            <div className="form-progress mb-5 flex items-start gap-3 border-b border-ocec-border pb-4"><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="text-base font-bold leading-snug text-ocec-brand md:text-lg" id="zone-competition">Competition Selection <span className="text-sm font-medium text-ocec-muted">/ เลือกรายการสอบและระดับชั้น</span></strong><small className="text-sm leading-relaxed text-ocec-muted">เลือกรายการที่ต้องการสมัคร แล้วเลือกระดับชั้นแยกในแต่ละรายการ</small></div></div>
            {!isFinal && selectedCompetitions.some((competition) => formatForCompetition(competition.id) === "Paper-Based") ? <CenterPosterPreview version={centerPosterVersion} backendEnabled={backendEnabled} /> : null}
            {errors.competition && <p className="registration-error" role="alert" id="error-competition">{errors.competition}</p>}
            <div className="competition-list grid min-w-0 grid-cols-1 gap-3">
              {competitions.map((competition) => {
                const selected = form.competitionIds.includes(competition.id);
                const competitionExam = (examCatalog || []).find((exam) => exam.id === competition.roundId)
                  || (examCatalog || []).find((exam) => exam.competitionId === competition.id && exam.year === examYear && getExamRoundType(exam) === examRoundType);
                const format = formatForCompetition(competition.id);
                const paperPrice = priceForCompetition(competition, "Paper-Based");
                const onlinePrice = priceForCompetition(competition, "Online");
                const competitionCenters = selected && format === "Paper-Based" ? centersForCompetition(competition.id) : [];
                return <article className={`competition-card min-w-0 rounded-xl border border-ocec-border bg-white p-3 transition-colors motion-reduce:transition-none sm:p-4${selected ? " competition-card-selected border-ocec-accent bg-ocec-brand-soft shadow-[inset_0_0_0_1px_var(--color-ocec-accent)]" : ""}`} key={competition.id}>
                  <label className="competition-select"><input type="checkbox" {...attributes("competition")} checked={selected} onChange={() => toggleCompetition(competition.id)} /><span className="competition-check-mark" aria-hidden="true" /><CompetitionCardTitle competition={competition} exam={competitionExam} />{isFinal ? <span className="competition-fee grid gap-1 text-right text-sm font-semibold text-ocec-brand"><small>{getFinalPackageOptions(competition.id,examRoundType).find(option=>option.code===finalValue(competition.id).packageCode)?.label || "เลือกแพ็กเกจ"}</small><strong>{finalValue(competition.id).packageCode ? formatFinalPrice(priceForCompetition(competition)) : "—"}</strong></span> : <CompetitionPriceSummary selected={selected} format={format} paperPrice={paperPrice} onlinePrice={onlinePrice} />}</label>
                  {selected ? <div className="competition-card-options mt-3 grid min-w-0 grid-cols-1 gap-3 border-t border-ocec-border pt-3 min-[701px]:ml-[27px] min-[701px]:grid-cols-[minmax(0,.75fr)_minmax(0,1.25fr)]">
                    {isFinal ? <FinalPackageFields errors={errors} competitionId={competition.id} roundType={examRoundType} competitionLabel={competition.short} packagePrices={competitionExam?.packagePrices} guestPrice={competitionExam?.guestPrice} value={finalValue(competition.id)} onChange={value=>updateFinalSelection(competition.id,value)} /> : <CompetitionFormatPicker variant="application" competitionId={competition.id} format={format} paperPrice={paperPrice} onlinePrice={onlinePrice} onChange={(nextFormat) => updateCompetitionFormat(competition.id, nextFormat)} />}
                    {format === "Paper-Based" ? isFinal ? <p className="col-span-full m-0 rounded-lg border border-ocec-border bg-ocec-background px-3 py-2 text-sm text-ocec-ink"><strong className="text-ocec-brand">สถานที่จัดสอบ:</strong> {competitionExam?.venueName || "Onsite"}</p> : <ApplicationField error={errors["center"+competition.id]} label={`ศูนย์สอบ ${competition.short}`} required largeSelect className="competition-center-field col-span-full"><select value={centerForCompetition(competition.id)} onChange={(event) => updateCompetitionCenter(competition.id, event.target.value)} required><option value="">เลือกศูนย์สอบ</option>{centerForCompetition(competition.id) && !isOnlineCenter(centerForCompetition(competition.id)) && !competitionCenters.some((center) => center.name === centerForCompetition(competition.id)) ? <option value={centerForCompetition(competition.id)}>{centerForCompetition(competition.id)} · กรุณาเลือกศูนย์ที่เปิด</option> : null}{competitionCenters.map((center) => <option key={center.id} value={center.name}>{center.name}</option>)}</select>{!competitionCenters.length ? <small className="field-hint-error">ยังไม่มีศูนย์สอบที่เปิดรับสำหรับรายการนี้</small> : null}</ApplicationField> : <div className="competition-online-fields col-span-full grid min-w-0 grid-cols-1 gap-3"><ApplicationField error={errors["email"+competition.id]} label={`อีเมลเข้าสอบ ${competition.short}`} required className="competition-exam-email min-w-0" hint="สามารถใช้ที่อยู่อีเมลเดียวกับรายการสอบอื่นได้ หากใช้บัญชีเดียวกัน"><input type="email" autoComplete="email" value={examEmailForCompetition(competition.id)} onChange={(event) => updateCompetitionExamEmail(competition.id, event.target.value)} placeholder="student@gmail.com" required /></ApplicationField></div>}
                    {isFinal ? (() => {
                      const prefillComp = (prefill?.competitions || []).find((entry) => entry.id === competition.id);
                      const originalGrade = prefillComp?.sourceGrade || prefillComp?.grade || prefill?.sourceGrade || "";
                      const originalSupported = Boolean(originalGrade && competition.grades.includes(originalGrade));
                      return (
                        <div className="final-grade-section col-span-full grid gap-3 border-t border-ocec-border pt-3">
                          <div className="final-original-grade-box">
                            <span className="final-original-grade-label">ระดับชั้นเดิม (รอบ {sourceLabel})</span>
                            <strong className="final-original-grade-value">{originalGrade || "—"}</strong>
                            <small className="final-original-grade-hint">
                              {originalGrade && !originalSupported
                                ? `ระดับชั้นเดิมไม่อยู่ในตัวเลือกของรอบ ${finalLabel} กรุณาเลือกระดับชั้นที่ใช้สมัครรอบนี้ด้านล่าง`
                                : "ข้อมูลอ้างอิงจากรอบต้นทาง การเลือกระดับชั้นรอบนี้จะไม่เปลี่ยนแปลงใบสมัครและผลสอบเดิม"}
                            </small>
                          </div>
                          <ApplicationField error={errors["grade"+competition.id]} label="ระดับชั้นที่ใช้สมัครรอบนี้" required largeSelect className="competition-grade col-span-full grid gap-2">
                            <select
                              value={competition.grades.includes(form.grades[competition.id]) ? form.grades[competition.id] : ""}
                              onChange={(event) => { setForm((current) => ({ ...current, grades: { ...current.grades, [competition.id]: event.target.value } })); setSelectionError(""); }}
                              required
                            >
                              <option value="">เลือกระดับชั้นที่ใช้สมัครรอบนี้</option>
                              {competition.grades.map((grade) => <option key={grade} value={grade}>{grade}</option>)}
                            </select>
                          </ApplicationField>
                        </div>
                      );
                    })() : (
                      <ApplicationField error={errors["grade"+competition.id]} label={`ระดับชั้น ${competition.short}`} required largeSelect className="competition-grade col-span-full grid gap-2 border-t border-ocec-border pt-3"><select value={competition.grades.includes(form.grades[competition.id]) ? form.grades[competition.id] : ""} onChange={(event) => { setForm((current) => ({ ...current, grades: { ...current.grades, [competition.id]: event.target.value } })); setSelectionError(""); }} required><option value="">เลือกระดับชั้น</option>{competition.grades.map((grade) => <option key={grade}>{grade}</option>)}</select></ApplicationField>
                    )}
                  </div> : null}
                </article>;
              })}
              {!competitions.length ? <div className="empty-inline flex min-w-0 items-center gap-2 rounded-xl border border-dashed border-ocec-border bg-ocec-background p-4 text-sm leading-relaxed text-ocec-muted"><Icon className="shrink-0" name="calendar" /><span>ขณะนี้ยังไม่มีรายการสอบรอบนี้ที่เปิดรับสมัคร</span></div> : null}
            </div>
            <div className="schedule-note mt-3 flex min-w-0 items-start gap-2.5 rounded-xl border border-ocec-border bg-ocec-brand-soft p-3 text-ocec-brand"><Icon className="mt-0.5 shrink-0" name="calendar" size={16} /><div className="flex min-w-0 flex-col gap-1"><strong className="text-sm font-semibold">{isFinal ? `การสมัครรอบ ${finalLabel}` : "กำหนดการรอบสอบ"}</strong><span className="text-sm leading-relaxed">{isFinal ? `ใบสมัครรอบ ${finalLabel} แยกจากรอบ ${sourceLabel} และต้องแนบหลักฐานการชำระเงินใหม่` : `ปิดรับสมัคร ${formatThaiDate(scheduleExam?.closeDate)} · วันสอบ ${formatThaiDate(scheduleExam?.examDate)}`}</span><small className="text-xs leading-relaxed text-ocec-muted">{isFinal ? `โปรดตรวจสอบรายการสอบและระดับชั้นจากรอบ ${sourceLabel} ก่อนส่งใบสมัคร` : "โปรดตรวจสอบเวลาเข้าสอบในรายละเอียดของแต่ละรายการ"}</small></div></div>
            {selectionError ? <p className="inline-error selection-error mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm leading-relaxed text-red-700" role="alert"><Icon className="mt-0.5 shrink-0" name="info" size={16} />{selectionError}</p> : null}
          </section>
          ) : null}
          {step === APPLICATION_STEPS.papers && !skipPapers ? (
          <section className="form-zone mb-6 min-w-0 border-b border-ocec-border pb-7 last:mb-0 last:border-b-0 last:pb-0" aria-labelledby="zone-papers">
            <div className="form-progress mb-5 flex items-start gap-3 border-b border-ocec-border pb-4"><div className="flex min-w-0 flex-1 flex-col gap-0.5"><strong className="text-base font-bold leading-snug text-ocec-brand md:text-lg" id="zone-papers">Past Papers <span className="text-sm font-medium text-ocec-muted">/ ข้อสอบเก่า (ไม่บังคับ)</span></strong><small className="text-sm leading-relaxed text-ocec-muted">เลือกรายการที่ต้องการซื้อเพิ่มเติม หรือกดถัดไปเพื่อข้ามขั้นตอนนี้ได้</small></div></div>
            {sellablePastPapers.loading ? (
              <div className="grid gap-2 rounded-xl border border-ocec-border bg-ocec-background p-5 text-center text-sm text-ocec-muted" role="status" data-past-papers-loading>
                <strong>กำลังโหลดรายการข้อสอบเก่าที่เปิดขาย…</strong>
                <small>กรุณารอสักครู่ ระบบกำลังตรวจสอบรายการข้อสอบเก่าของรอบนี้</small>
              </div>
            ) : sellablePastPapers.failed ? (
              <div className="grid justify-items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert" data-past-papers-error>
                <div>
                  <strong className="block font-semibold">ไม่สามารถโหลดรายการข้อสอบเก่าได้</strong>
                  <p className="m-0 mt-1 text-xs leading-relaxed">{sellablePastPapers.error}</p>
                  <small className="mt-1 block text-xs text-red-700">ข้อมูลที่ท่านกรอกไว้ในขั้นตอนก่อนหน้าจะไม่สูญหาย กรุณาลองโหลดใหม่อีกครั้ง</small>
                </div>
                <Button type="button" variant="outline" icon="sync" onClick={sellablePastPapers.reload}>ลองโหลดข้อสอบเก่าอีกครั้ง</Button>
              </div>
            ) : (
              <>
                <label className="decline-papers mb-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold"><input className="size-5 shrink-0" type="checkbox" checked={Boolean(form.declinedPapers)} onChange={event => {
                  const declinedPapers = event.target.checked;
                  setForm(current => ({ ...current, declinedPapers, pastPaperIds: [] }));
                }} />ไม่สนใจซื้อข้อสอบเก่า</label>
                <div className="past-paper-grid grid min-w-0 grid-cols-1 items-start gap-2 md:grid-cols-2 xl:grid-cols-3">{pastPaperGroups.map((group) => <fieldset className="past-paper-group m-0 min-w-0 rounded-xl border border-ocec-border bg-white p-3" key={group.id}><legend className="max-w-full px-1 text-xs font-semibold text-ocec-brand">{group.short}</legend><div className="grid gap-1">{group.items.map((paper) => {
                  return <label key={paper.id} className="past-paper-option flex min-w-0 min-h-11 cursor-pointer items-start gap-2 border-b border-slate-200 py-3 last:border-b-0"><input className="mt-1 size-4 shrink-0 accent-ocec-brand" type="checkbox" checked={form.pastPaperIds.includes(paper.id)} onChange={() => togglePastPaper(paper.id)} /><span className="past-paper-copy grid min-w-0 flex-1 gap-1"><strong className="break-words text-xs font-semibold leading-snug text-ocec-ink">{paper.title}</strong>{paper.detail && <small className="text-xs leading-snug text-ocec-muted [overflow-wrap:anywhere]">{paper.detail}</small>}</span><b className="shrink-0 whitespace-nowrap text-xs font-bold text-ocec-brand">฿{Number(paper.price || 0).toLocaleString()}</b></label>;
                })}</div></fieldset>)}</div>
                <div className="past-paper-info mt-3 rounded-xl border border-ocec-border bg-ocec-background p-3 text-sm leading-relaxed text-ocec-muted"><strong className="text-sm font-semibold text-ocec-brand">📚 ข้อมูลข้อสอบเก่า</strong><p className="my-1 text-xs leading-relaxed">เข้าใช้งานผ่าน <a className="font-semibold text-ocec-brand underline underline-offset-2" href="https://www.learnocecth.com/" target="_blank" rel="noreferrer">Learn OCEC Thailand</a> เจ้าหน้าที่จะส่งข้อมูลทางอีเมลภายใน 3–5 วันหลังยื่นใบสมัคร</p><small className="mt-1 block text-xs leading-relaxed text-ocec-muted">สามารถซื้อข้อสอบเก่าได้ทุกหมวดที่เปิดขายในรอบนี้ แม้ไม่ได้สมัครสอบรายการนั้น เพื่อทบทวนหรือเตรียมสอบล่วงหน้า · หากไม่พบอีเมล โปรดตรวจสอบโฟลเดอร์ Junk หรือ Spam</small></div>
              </>
            )}
          </section>
          ) : null}
          {step === APPLICATION_STEPS.payment ? (
          <section className="form-zone form-zone-payment min-w-0" aria-labelledby="zone-payment">
            <h2 id="zone-payment" className="mb-3 text-lg font-bold text-ocec-ink">สรุปใบสมัคร</h2>
            <div className="grid gap-2">
              <ApplicationReviewBlock title="ข้อมูลผู้สมัคร" onEdit={() => editReviewStep(APPLICATION_STEPS.student)} disabled={isSubmitting}>
                <ApplicantReviewDetails applicant={form} />
              </ApplicationReviewBlock>
              <ApplicationReviewBlock title="รายการสอบ" onEdit={() => editReviewStep(APPLICATION_STEPS.competition)} disabled={isSubmitting}>
                <ul className="m-0 list-none divide-y divide-ocec-border p-0">
                  {selectedCompetitions.map((competition) => {
                    const round = competitionRound(competition);
                    const online = formatForCompetition(competition.id) === "Online";
                    const location = online ? examEmailForCompetition(competition.id) : isFinal ? round?.venueName || "Onsite" : centerForCompetition(competition.id);
                    const packageLabel = isFinal ? getFinalPackageOptions(competition.id, examRoundType).find((option) => option.code === finalValue(competition.id).packageCode)?.label : null;
                    return <li key={competition.id} className="py-2 first:pt-0 last:pb-0">
                      <strong className="block text-ocec-ink">{formatCompetitionRoundTitle(competition.short, round)} · {form.grades[competition.id]}</strong>
                      <span className="block">{formatExamSession(round)}</span>
                      <span className="block">{online ? "Online" : "Paper-Based"} · {location}</span>
                      {packageLabel ? <span className="block">{packageLabel}</span> : null}
                    </li>;
                  })}
                </ul>
              </ApplicationReviewBlock>
              {!skipPapers ? (
              <ApplicationReviewBlock title="ข้อสอบเก่า" onEdit={() => editReviewStep(APPLICATION_STEPS.papers)} disabled={isSubmitting}>
                {selectedPastPapers.length ? (
                  <ul className="m-0 list-none divide-y divide-ocec-border p-0">
                    {selectedPastPapers.map((paper) => (
                      <li key={paper.id} className="flex items-baseline justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                        <span>{paper.title}</span>
                        <strong className="whitespace-nowrap tabular-nums text-ocec-brand">฿{Number(paper.price || 0).toLocaleString()}</strong>
                      </li>
                    ))}
                  </ul>
                ) : "ไม่ได้เลือกข้อสอบเก่า"}
              </ApplicationReviewBlock>
              ) : null}
            </div>
            <section className="my-8 min-w-0" aria-labelledby="zone-photo">
              <div className="form-progress mb-5 border-b border-ocec-border pb-4">
                <h2 id="zone-photo" className="m-0">
                  <strong>Student Photo <span>/ รูปนักเรียน{isFinal ? "" : " (ไม่บังคับ)"}</span></strong>
                </h2>
              </div>
              <CertificatePhotoForm errors={errors}
                value={certificatePhoto}
                onChange={setCertificatePhoto}
                templatePublicationOptOut={form.templatePublicationOptOut}
                onTemplatePublicationOptOutChange={(checked) => update("templatePublicationOptOut", checked)}
                uploadOnSelect={backendEnabled}
                onBusyChange={setPhotoUploading}
                required={isFinal}
                isFinal={isFinal}
                images={finalShirtImages}
                roundId={selectedCompetitions.length === 1 ? selectedCompetitions[0].roundId : ""}
                shirtItems={isFinal ? selectedCompetitions.map((competition) => {
                  const round = competitionRound(competition);
                  const hasRoundImages = Boolean(round?.shirtImages && Object.keys(round.shirtImages).length);
                  return {
                    id: competition.id,
                    roundId: competition.roundId,
                    label: competition.short || competition.name,
                    shirtSize: finalValue(competition.id).shirtSize || "",
                    shirtImages: hasRoundImages ? round.shirtImages : finalShirtImages,
                    useGlobalFallback: !hasRoundImages,
                  };
                }) : []}
                onChangeShirtSize={isFinal ? (competitionId, shirtSize) => updateFinalSelection(competitionId, { ...finalValue(competitionId), shirtSize }) : null}
              />
            </section>
            <ApplicationPaymentTotals papers={pastPapersTotal} registration={registrationFee - guestFeesTotal} guest={isFinal ? guestFeesTotal : undefined} total={totalPayment} />
            <PaymentAccountCards accounts={paymentAccounts} formGroup={paymentFormGroup} notify={notify} />
            <div className="refund-warning my-3 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800"><Icon className="mt-0.5 shrink-0" name="info" /><div className="flex min-w-0 flex-col gap-1"><strong className="text-xs font-bold tracking-wide">REGISTRATION FEES: NON-REFUNDABLE</strong><span className="text-sm leading-relaxed text-amber-900">ค่าธรรมเนียมการสมัครขอสงวนสิทธิ์ไม่คืนเงินทุกกรณี กรุณาตรวจสอบข้อมูลให้เรียบร้อยก่อนชำระเงิน</span></div></div>
            <label className={`file-drop file-drop-inline registration-slip mt-3 flex min-h-[72px] min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-dashed border-ocec-border bg-ocec-background p-3 text-left text-ocec-muted transition-colors hover:border-ocec-accent hover:bg-ocec-brand-soft focus-within:ring-4 focus-within:ring-ocec-accent/20${slipFile?.dataUrl ? " slip-file-ready border-emerald-400 bg-emerald-50" : ""}`}>
              <input type="file" aria-invalid={slipError ? true : undefined} aria-describedby={slipError ? "error-slip" : undefined} disabled={slipUploading || isSubmitting} accept="image/jpeg,image/png,application/pdf,.pdf" onChange={(event) => { selectSlip(event.target.files?.[0]); event.target.value = ""; }} aria-label="แนบหลักฐานการชำระเงิน" />
              <span className="file-drop-icon grid size-9 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-ocec-brand"><Icon name={slipFile?.dataUrl ? "check" : "upload"} /></span>
              <span className="file-drop-copy flex min-w-0 flex-1 flex-col gap-1" aria-live="polite"><strong className="truncate text-sm font-semibold text-ocec-ink">{slipFile?.dataUrl ? "แนบหลักฐานการชำระเงินแล้ว" : fileName || "แนบหลักฐานการชำระเงิน"}</strong>{slipFile?.dataUrl ? <small className="slip-file-name break-words text-xs leading-snug text-ocec-muted" title={fileName}>{fileName} · พร้อมส่งพร้อมใบสมัคร</small> : null}<small className="text-xs leading-snug text-ocec-muted">รองรับ JPG, PNG หรือ PDF · ไม่เกิน 10 MB · ผู้ดูแลระบบจะเห็นหลักฐานการชำระเงินในใบสมัคร</small></span>
              <span className="file-select-label shrink-0 rounded-full border border-ocec-border bg-white px-3 py-2 text-xs font-semibold text-ocec-brand">{slipFile?.dataUrl ? "เปลี่ยนไฟล์" : "เลือกไฟล์"}</span>
            </label>
            <UploadProgress progress={slipProgress} label="หลักฐานการชำระเงิน" />
            {slipError && <p className="registration-error" role="alert" id="error-slip">{slipError}</p>}
            <label className="confirm-check mt-3 flex cursor-pointer items-start gap-2.5 rounded-xl border border-ocec-border bg-white p-3 text-sm leading-relaxed text-ocec-muted-strong"><input className="mt-1 size-4 shrink-0 accent-ocec-brand" type="checkbox" required {...attributes("confirm")} checked={form.confirmDetails} onChange={(event) => { update("confirmDetails", event.target.checked); setSelectionError(""); setPaymentError(""); }} /><span>ข้าพเจ้ารับทราบและตรวจสอบข้อมูลเรียบร้อยแล้ว และต้องการยืนยันส่งแบบฟอร์มนี้ <b className="text-red-600">*</b></span></label>
            {errors.confirm && <p className="registration-error" role="alert" id="error-confirm">{errors.confirm}</p>}
            <label className="confirm-check confirm-check-optional mt-2 flex cursor-pointer items-start gap-2.5 rounded-xl border border-ocec-border bg-ocec-background p-3 text-sm leading-relaxed text-ocec-muted"><input className="mt-1 size-4 shrink-0 accent-ocec-brand" type="checkbox" checked={form.marketingConsent} onChange={(event) => update("marketingConsent", event.target.checked)} /><span>ข้าพเจ้ายินยอมให้ OCEC Thailand เผยแพร่ชื่อผู้สมัคร ผลการแข่งขัน และรางวัล ผ่านช่องทางประชาสัมพันธ์อย่างเป็นทางการของ OCEC Thailand และรายการแข่งขัน</span></label>
            {paymentError ? <p className="inline-error selection-error mt-2 flex items-start gap-2 text-sm leading-relaxed text-red-700" role="alert"><Icon className="mt-0.5 shrink-0" name="info" size={16} />{paymentError}</p> : null}

          </section>
          ) : null}
          <ApplicationStepActions onBack={step > firstStep && !review.editing ? () => {
            if (step === APPLICATION_STEPS.payment) update("confirmDetails", false);
            review.back(firstStep);
          } : undefined} last={step === APPLICATION_STEPS.payment} editing={review.editing} disabled={slipUploading || photoUploading || (step >= APPLICATION_STEPS.papers && !sellablePastPapers.ready)} submitting={isSubmitting}>
            {step === APPLICATION_STEPS.competition ? <ApplicationStepTotal label={`เลือก ${selectedCompetitions.length} รายการ · ค่าสอบ`} amount={registrationFee} /> : null}
            {step === APPLICATION_STEPS.papers ? <ApplicationStepTotal label="ยอดรวม" amount={totalPayment} /> : null}
          </ApplicationStepActions>
        </form>
      </div>
      )}
    </div>
  );
}
