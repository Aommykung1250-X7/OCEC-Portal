import { FinalBookingSummary } from '../applications/FinalBookingSummary.jsx';
import { useEffect, useState } from "react";
import { Button, Icon, PageHeading, StatusBadge } from "../../components/ui/index.jsx";
import { formatCompetitionRoundTitle } from "../../competitionDisplay.js";
import {
  getApplicationCompetitionCenter,
  getApplicationCompetitionExamEmail,
  getApplicationCompetitionFormat,
  getApplicationFormatSummary,
  getApplicationPhone,
  getApplicationRoundType,
} from "../applications/applicationUtils.js";
import { DemoTransferSlip, ReviewRejectDialog, ReviewSlipDialog } from "./ReviewDialogs.jsx";

function getAdminReviewExamLabel(item) {
  const competitionNames = (item.competitions || []).map((competition) => competition.short || competition.name).filter(Boolean);
  const examName = competitionNames.join(" : ") || item.exam || "รายการสอบ";
  const kind = String(item.kind || "").trim().toUpperCase();
  const round = kind ? (kind.includes("ROUND") ? kind : `${kind} ROUND`) : "ไม่ระบุรอบ";
  const format = getApplicationFormatSummary(item);

  return `${examName} ${round} · ${format}`;
}

function formatReviewRoundLabel(roundType, kind) {
  const normalized = String(roundType || "").trim().toUpperCase();
  if (normalized === "FINAL_X") return "FINAL X";
  if (normalized === "FINAL") return "FINAL";
  if (normalized === "HEAT") return "HEAT";
  const fallback = String(kind || "").trim().toUpperCase();
  return fallback || "HEAT";
}

function getApplicationExamRoundOptions(item) {
  const year = String(item?.year || "").trim();
  const competitions = item?.competitions || [];
  if (competitions.length) {
    return competitions
      .map((competition) => {
        const short = String(competition?.short || competition?.name || competition?.id || "").trim();
        if (!short) return null;
        const roundLabel = formatReviewRoundLabel(competition?.roundType, item?.kind);
        return {
          key: `${short.toLocaleUpperCase("en")}|${roundLabel}|${year}`,
          label: formatCompetitionRoundTitle(short, { round: roundLabel, year }),
          year,
        };
      })
      .filter(Boolean);
  }
  const fallbackExam = String(item?.exam || "").trim();
  if (!fallbackExam) return [];
  const roundLabel = formatReviewRoundLabel("", item?.kind);
  return [{
    key: `${fallbackExam.toLocaleUpperCase("en")}|${roundLabel}|${year}`,
    label: formatCompetitionRoundTitle(fallbackExam, { round: roundLabel, year }),
    year,
  }];
}

export function AdminReviewPage({ applications, schoolBatches = [], sourceFilter = "all", statusFilter = "pending", onApprove, onReject, onDelete, onSlipIssue, notify, navigate, activeApplicationId, backendEnabled }) {
  const hasUnreviewedPayment = (item) => (item.paymentRecords || []).some((payment) => payment.status === "pending");
  const pendingApps = applications.filter((item) => item.status === "pending" || hasUnreviewedPayment(item));
  const [selectedId, setSelectedId] = useState(activeApplicationId || pendingApps[0]?.id || applications[0]?.id || "");
  const [search, setSearch] = useState("");
  const [examRoundFilter, setExamRoundFilter] = useState("all");
  const [slipPreviewOpen, setSlipPreviewOpen] = useState(false);
  const [loadedSlip, setLoadedSlip] = useState(null);
  const [selectedPaymentId, setSelectedPaymentId] = useState("");
  const [rejectApplicationId, setRejectApplicationId] = useState("");
  const [deleteApplicationId, setDeleteApplicationId] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const sourceApplications = sourceFilter === "all"
    ? applications
    : applications.filter((item) => sourceFilter === "school" ? item.source === "school" : item.source !== "school");
  const matchesStatusFilter = (item) => statusFilter === "all"
    || (statusFilter === "pending" ? item.status === "pending" || hasUnreviewedPayment(item) : item.status === statusFilter && !hasUnreviewedPayment(item));
  const scopedApplications = sourceApplications.filter(matchesStatusFilter);
  const examRoundOptions = [...new Map(
    applications.flatMap((item) => getApplicationExamRoundOptions(item).map((option) => [option.key, option])),
  ).values()].sort((left, right) => {
    const yearDelta = Number(right.year || 0) - Number(left.year || 0);
    return yearDelta || left.label.localeCompare(right.label, "en");
  });
  const filteredApplications = scopedApplications.filter((item) => {
    const query = search.trim().toLowerCase();
    const applicationNumber = `OC-${item.year}-${String(item.id || "").toUpperCase()}`;
    const competitionTerms = (item.competitions || []).flatMap((competition) => [competition.short, competition.name, competition.subject, competition.examNumber]).filter(Boolean);
    const matchesSearch = !query || [item.candidate, item.id, applicationNumber, item.school, item.contactEmail, item.heatId, item.finalId, item.exam, item.year, ...competitionTerms].filter(Boolean).some((value) => String(value).toLowerCase().includes(query));
    const matchesExamRound = examRoundFilter === "all"
      || getApplicationExamRoundOptions(item).some((option) => option.key === examRoundFilter);
    return matchesSearch && matchesExamRound;
  });
  const selected = filteredApplications.find((item) => item.id === selectedId) || filteredApplications[0];
  const rejectTarget = applications.find((item) => item.id === rejectApplicationId);
  const deleteTarget = applications.find((item) => item.id === deleteApplicationId);
  const selectedSchoolBatch = selected?.batchId ? schoolBatches.find((item) => item.id === selected.batchId) : null;
  const paymentRecords = selected?.paymentRecords || [];
  const selectedPayment = paymentRecords.find((payment) => payment.id === selectedPaymentId) || paymentRecords[0] || null;
  const slipMetadata = paymentRecords.length ? selectedPayment?.slipFile || null : selectedSchoolBatch?.paymentSlipFile || selected?.slipFile || null;
  const selectedSlipKey = `${selected?.id || ""}:${selectedPayment?.id || ""}:${slipMetadata?.id || ""}:${slipMetadata?.version || ""}`;
  const selectedSlipFile = slipMetadata?.dataUrl ? slipMetadata : loadedSlip?.key === selectedSlipKey ? loadedSlip : slipMetadata;
  const selectedSlipDataUrl = selectedSlipFile?.dataUrl || "";
  const selectedSlipType = selectedSlipFile?.type || slipMetadata?.type || "";
  const isPdfSlip = selectedSlipType === "application/pdf";
  const canOpenPdfDialog = Boolean(backendEnabled && isPdfSlip && slipMetadata?.url);
  const selectedSlipFileName = selectedSlipFile?.name || selectedSchoolBatch?.paymentSlipFileName || selected?.slipFileName || (backendEnabled ? "ไม่พบไฟล์หลักฐานการชำระเงิน" : `payment-slip-${selected?.id || "application"}.pdf`);
  const [slipLoading, setSlipLoading] = useState(false);
  const [slipLoadError, setSlipLoadError] = useState("");
  const [confirmedSlip, setConfirmedSlip] = useState(null);
  const [confirmingSlip, setConfirmingSlip] = useState(false);
  const [slipConfirmError, setSlipConfirmError] = useState("");
  const verifiedSlipId = loadedSlip?.key === selectedSlipKey ? loadedSlip.slipId : (slipMetadata?.id || null);
  const verifiedSlipVersion = loadedSlip?.key === selectedSlipKey ? loadedSlip.slipVersion : (Number(slipMetadata?.version) || null);
  const hasLoadedSlip = !backendEnabled || Boolean(selectedSlipDataUrl && loadedSlip?.key === selectedSlipKey && verifiedSlipId && verifiedSlipVersion >= 1);
  const hasConfirmedSlip = !backendEnabled || Boolean(
    hasLoadedSlip
    && confirmedSlip?.key === selectedSlipKey
    && confirmedSlip.slipId === verifiedSlipId
    && confirmedSlip.slipVersion === verifiedSlipVersion
  );
  const hasReviewableSlip = hasConfirmedSlip;
  const pendingAdditionalPayment = selected?.status === "confirmed" && selectedPayment?.status === "pending";
  const pendingCount = applications.filter((item) => item.status === "pending" || hasUnreviewedPayment(item)).length;
  const sourceHeading = sourceFilter === "school" ? "สมัครแบบโรงเรียน" : sourceFilter === "self" ? "สมัครแบบบุคคล" : "ใบสมัครทั้งหมด";
  const statusHeading = statusFilter === "pending" ? "รอตรวจสอบ" : statusFilter === "confirmed" ? "ยืนยันแล้ว" : "ทั้งหมด";
  const fmtMoney = (value) => `฿${Number(value || 0).toLocaleString()}`;
  const firstName = selected?.nameParts?.firstName || selected?.studentInformation?.firstName || selected?.candidate?.trim().split(/\s+/)[0] || "";
  const lastName = selected?.nameParts?.lastName || selected?.studentInformation?.lastName || selected?.candidate?.trim().split(/\s+/).slice(1).join(" ") || "";
  const candidateExamNumber = selected?.kind === "Final" ? selected?.finalId : selected?.heatId;
  const expectedTransferAmount = selectedPayment
    ? Number(selectedPayment.expectedAmount || 0)
    : selectedSchoolBatch ? Number(selectedSchoolBatch.invoiceTotal || 0) : Number(selected?.totalPayment || 0);
  const submittedDate = selected?.submitted ? new Date(selected.submitted) : null;
  const submittedAtISO = submittedDate && Number.isFinite(submittedDate.getTime()) ? submittedDate.toISOString() : "";
  const submittedAtLabel = submittedAtISO
    ? new Intl.DateTimeFormat("th-TH", { calendar: "gregory", dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(submittedDate)
    : String(selected?.submitted || "ไม่ระบุ");

  useEffect(() => {
    if (activeApplicationId) setSelectedId(activeApplicationId);
  }, [activeApplicationId]);

  useEffect(() => {
    setSlipPreviewOpen(false);
    setSelectedPaymentId("");
    setConfirmedSlip(null);
    setSlipConfirmError("");
  }, [selected?.id]);

  useEffect(() => {
    setLoadedSlip(null);
    setConfirmedSlip(null);
    setSlipLoading(false);
    setSlipLoadError("");
    setSlipConfirmError("");
  }, [selectedSlipKey]);

  useEffect(() => {
    let cancelled = false;
    if (!selected || !slipMetadata?.url || slipMetadata.dataUrl) {
      if (!slipMetadata?.url) setLoadedSlip(null);
      setSlipLoading(false);
      setSlipLoadError("");
      return undefined;
    }
    // PDF slips must be explicitly opened in the document viewer before loading and confirming inspection.
    if (slipMetadata.type === "application/pdf" && !slipPreviewOpen) {
      setSlipLoading(false);
      return undefined;
    }
    if (loadedSlip?.key === selectedSlipKey && loadedSlip?.dataUrl) {
      setSlipLoading(false);
      return undefined;
    }
    setSlipLoading(true);
    setSlipLoadError("");
    fetch(slipMetadata.url, { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("เปิดไฟล์หลักฐานการชำระเงินจากฐานข้อมูลไม่สำเร็จ");
        const slipIdHeader = response.headers.get("X-Payment-Slip-Id") || slipMetadata.id || "";
        const slipVersionHeader = Number(response.headers.get("X-Payment-Slip-Version") || slipMetadata.version || 0);
        const blob = await response.blob();
        if (!blob.size) throw new Error("ไม่พบเนื้อหาไฟล์หลักฐานการชำระเงิน");
        return { blob, slipId: slipIdHeader, slipVersion: slipVersionHeader };
      })
      .then(({ blob, slipId, slipVersion }) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ dataUrl: typeof reader.result === "string" ? reader.result : "", slipId, slipVersion });
        reader.onerror = () => reject(new Error("อ่านไฟล์หลักฐานการชำระเงินไม่สำเร็จ"));
        reader.readAsDataURL(blob);
      }))
      .then(({ dataUrl, slipId, slipVersion }) => { if (!cancelled) { setLoadedSlip({ key: selectedSlipKey, applicationId: selected.id, paymentId: selectedPayment?.id, slipId, slipVersion, name: slipMetadata.name, type: slipMetadata.type, dataUrl }); setSlipLoading(false); } })
      .catch((error) => { if (!cancelled) { setSlipLoadError(error.message || "เปิดไฟล์หลักฐานการชำระเงินไม่สำเร็จ"); setSlipLoading(false); } });
    return () => { cancelled = true; };
  }, [selected?.id, selectedPayment?.id, selectedSlipKey, slipMetadata?.url, slipMetadata?.dataUrl, slipMetadata?.type, slipPreviewOpen]);



  async function confirmSlipInspection() {
    if (!backendEnabled || !hasLoadedSlip || !selectedPayment?.id || !verifiedSlipId || !verifiedSlipVersion || confirmingSlip) return false;
    setConfirmingSlip(true);
    setSlipConfirmError("");
    try {
      const response = await fetch(`/api/admin/payment-slips/${encodeURIComponent(verifiedSlipId)}/confirm-inspection`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paymentId: selectedPayment.id, slipVersion: verifiedSlipVersion }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ยืนยันการตรวจหลักฐานการชำระเงินไม่สำเร็จ");
      setConfirmedSlip({
        key: selectedSlipKey,
        slipId: result.slipId || verifiedSlipId,
        slipVersion: Number(result.slipVersion || verifiedSlipVersion),
        confirmedAt: result.confirmedAt || new Date().toISOString(),
      });
      notify("ยืนยันการตรวจหลักฐานการชำระเงินฉบับล่าสุดแล้ว");
      return true;
    } catch (error) {
      const message = error?.message || "ยืนยันการตรวจหลักฐานการชำระเงินไม่สำเร็จ";
      setSlipConfirmError(message);
      notify(message);
      return false;
    } finally {
      setConfirmingSlip(false);
    }
  }

  async function copyApplicantField(label, value) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(String(value));
      notify(`คัดลอก${label}แล้ว`);
    } catch {
      notify("เบราว์เซอร์นี้ไม่อนุญาตให้คัดลอกข้อมูล");
    }
  }
  return (
    <div className="page-stack">
      <PageHeading eyebrow="จัดการใบสมัคร · คิวตรวจ" title="ตรวจใบสมัครและหลักฐานการชำระเงิน" description="ตรวจสอบข้อมูลผู้สมัคร รายการสอบ และยอดชำระ ก่อนอนุมัติใบสมัครหรือแจ้งปัญหาเกี่ยวกับหลักฐานการชำระเงิน" action={<span className="queue-indicator"><span />รอตรวจสอบ {pendingCount} ใบ</span>} />
      <div className="review-layout grid min-w-0 grid-cols-[308px_minmax(0,1fr)] items-start gap-[17px] max-[1020px]:grid-cols-[265px_minmax(0,1fr)] max-[800px]:grid-cols-1">
        <section className="surface review-queue min-w-0 overflow-hidden">
          <div className="review-queue-head flex items-center justify-between px-[15px] pb-[10px] pt-[15px]">
            <div>
              <h2 className="m-0 text-[16px] font-semibold text-[#0f1b44]">{sourceHeading}</h2>
              <p className="mb-0 mt-[3px] text-xs text-[#5a6782]">{statusHeading} · {filteredApplications.length} จาก {scopedApplications.length} รายการ</p>
            </div>
            <span className="queue-pill grid h-[25px] min-w-[25px] place-items-center rounded-[7px] bg-[#fff4d9] px-1.5 text-xs font-bold text-[#8a5610]" title={`รอตรวจสอบ ${scopedApplications.filter((item) => item.status === "pending" || hasUnreviewedPayment(item)).length} รายการ`}>{scopedApplications.filter((item) => item.status === "pending" || hasUnreviewedPayment(item)).length}</span>
          </div>
          <label className="input-with-icon review-search mx-[11px] mb-[9px]"><Icon name="search" /><input className="min-h-9 text-xs" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาชื่อ โรงเรียน หรือเลขประจำตัวสอบ" /></label>
          <div className="review-filter-selects grid-cols-1">
            <label>
              <span>รายการสอบและรอบสอบ</span>
              <select value={examRoundFilter} onChange={(event) => setExamRoundFilter(event.target.value)}>
                <option value="all">ทั้งหมด</option>
                {examRoundOptions.map((option) => (
                  <option key={option.key} value={option.key}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="review-list grid max-h-[calc(11*82px)] overflow-y-auto overscroll-contain [scrollbar-width:thin]">
            {filteredApplications.map((item) => (
              <button className={`review-list-item flex min-h-[82px] w-full items-center gap-2 border-0 border-t border-[#e8eef8] bg-white px-[11px] py-[9px] text-left transition-colors hover:bg-[#f6f9ff] ${selected?.id === item.id ? "review-list-selected" : ""}`} key={item.id} onClick={() => setSelectedId(item.id)}>
                <span className={`review-status-avatar ${item.status === "confirmed" && !hasUnreviewedPayment(item) ? "review-status-avatar-confirmed" : item.slipIssue ? "review-status-avatar-issue" : "review-status-avatar-pending"}`} title={hasUnreviewedPayment(item) ? "มีรายการชำระเงินรอตรวจสอบ" : item.status === "confirmed" ? "ยืนยันใบสมัคร" : item.slipIssue ? `ต้องตรวจสอบ: ${item.slipIssue}` : "บันทึกใบสมัคร"} aria-label={hasUnreviewedPayment(item) ? "มีรายการชำระเงินรอตรวจสอบ" : item.status === "confirmed" ? "ยืนยันใบสมัคร" : item.slipIssue ? `ต้องตรวจสอบ: ${item.slipIssue}` : "บันทึกใบสมัคร"}>
                  <Icon name={item.status === "confirmed" && !hasUnreviewedPayment(item) ? "check" : item.slipIssue ? "info" : "clock"} size={16} />
                </span>
                <span className="review-list-copy flex min-w-0 flex-1 flex-col gap-[3px]"><strong className="truncate text-[13px] text-[#0f1b44]">{item.candidate}</strong><small className="truncate text-xs text-[#5a6782]">{getAdminReviewExamLabel(item)}</small><small className="truncate text-xs text-[#5a6782]">{item.source === "school" ? "ส่งผ่านโรงเรียน" : "สมัครด้วยตนเอง"} · {(item.competitions || []).length} รายการ · {fmtMoney(item.totalPayment)}</small>{hasUnreviewedPayment(item) && item.status === "confirmed" ? <small className="review-list-payment-pending truncate text-xs font-bold text-[#8a5610]">ยอดชำระเพิ่มเติมอยู่ระหว่างตรวจสอบ</small> : null}</span>
              </button>
            ))}
            {!filteredApplications.length ? <div className="review-empty-filter"><Icon name="search" /><strong>ไม่พบใบสมัคร</strong><span>โปรดปรับคำค้นหาหรือตัวกรอง</span></div> : null}
          </div>
        </section>
        {selected ? (
          <section className="surface review-detail min-w-0 max-h-none gap-0 overflow-visible p-[14px] min-[801px]:px-[18px] min-[801px]:py-4">
            <div className="review-detail-head flex items-center justify-between gap-3 border-b border-[#e8eef8] pb-[10px] max-[800px]:items-start max-[800px]:flex-col">
              <div>
                <p className="eyebrow">{selected.kind} · {selected.source === "school" ? "ส่งผ่านโรงเรียน" : "สมัครด้วยตนเอง"}</p>
                <h2>{selected.candidate}</h2>
                <span>{selected.school}{selected.batchId ? ` · ชุด ${selected.batchId}` : ""}</span>
              </div>
              <div className="review-detail-actions flex flex-wrap items-center justify-between gap-2 max-[800px]:w-full">
                <StatusBadge status={selected.status} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" icon="edit" onClick={() => navigate("admin-application-edit", selected.id)}>แก้ไขใบสมัคร</Button>
                  {typeof onDelete === "function" ? (
                    <Button
                      variant="outline"
                      icon="close"
                      className="border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                      onClick={() => { setDeleteReason(""); setDeleteApplicationId(selected.id); }}
                    >
                      ลบใบสมัคร
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
            {selected.slipIssue ? <div className="review-record-issue"><Icon name="info" size={16} /><span><strong>หลักฐานการชำระเงินมีปัญหา</strong> · {selected.slipIssue} · ผู้รับลิงก์จะอัปโหลดผ่านอีเมล</span></div> : null}
            <div className="review-detail-body grid max-h-none grid-cols-1 gap-[10px] overflow-visible pt-3">
              <section className="review-profile-strip col-start-1 min-w-0 rounded-[14px] border border-[#e2e8f4] bg-white px-[15px] py-[13px]" aria-label="ข้อมูลผู้สมัคร">
                <div className="review-section-heading border-b border-[#e8eef8] pb-[9px]">
                  <span className="review-section-icon"><Icon name="users" size={16} /></span>
                  <div><strong>ข้อมูลผู้สมัคร</strong><small>ใบสมัคร OC-{selected.year}-{selected.id.toUpperCase()}</small></div>
                  <time className="review-submitted-at" dateTime={submittedAtISO || undefined}><Icon name="clock" size={14} /><span><small>สมัครเมื่อ</small><strong>{submittedAtLabel}</strong></span></time>
                </div>
                <div className="review-copy-grid mt-[9px] grid grid-cols-4 gap-2 max-[800px]:grid-cols-2 max-[540px]:grid-cols-1">
                  {[["ชื่อ", firstName], ["นามสกุล", lastName], ["หมายเลขโทรศัพท์", getApplicationPhone(selected)], ["รหัสประจำตัว", candidateExamNumber || "ยังไม่กำหนด"], ["อีเมล", selected.contactEmail]].map(([label, value]) => (
                    <div className={`review-copy-field grid min-h-[42px] min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 rounded-lg border border-[#e6ecf8] bg-[#f8fafe] px-[7px] py-[5px]${label === "อีเมล" ? " review-copy-email col-span-full" : ""}`} key={label}>
                      <span className="col-span-full text-[10px] leading-[1.2] text-[#64748b]">{label}</span><strong className={`min-w-0 text-[13px] font-[650] text-[#0f1b44] ${label === "อีเมล" ? "overflow-visible whitespace-normal [overflow-wrap:anywhere] leading-[1.4]" : "truncate"}`} title={value}>{value || "—"}</strong>
                      {(label !== "รหัสประจำตัว" || candidateExamNumber) ? <button type="button" className="review-copy-button grid h-[29px] w-[29px] place-items-center rounded-[7px] border border-[#d7e2f6] bg-white text-[#1d39a8] max-[800px]:h-11 max-[800px]:w-11 enabled:hover:border-[#1d39a8] enabled:hover:bg-[#eef3fc] disabled:cursor-not-allowed disabled:bg-[#f4f5f7] disabled:text-[#a5a9b3]" aria-label={`คัดลอก${label}`} title={`คัดลอก${label}`} disabled={!value} onClick={() => copyApplicantField(label, value)}><Icon name="copy" size={14} /></button> : null}
                    </div>
                  ))}
                </div>
              </section>
              <section className="review-exam-panel col-start-1 min-w-0 rounded-[14px] border border-[#e2e8f4] bg-white px-[15px] py-[13px]" aria-label="รายละเอียดการสมัคร">
                <div className="review-section-heading border-b border-[#e8eef8] pb-[9px]"><span className="review-section-icon review-section-icon-violet"><Icon name="book" size={16} /></span><div><strong>รายการสอบและรูปแบบ</strong></div></div>
                <div className="review-exam-list mt-[9px] grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-[7px] max-[540px]:grid-cols-1">
                  {selected.competitions?.length ? selected.competitions.map((competition) => {
                    const format = getApplicationCompetitionFormat(selected, competition);
                    const roundType = competition.roundType || getApplicationRoundType(selected);
                    const title = formatCompetitionRoundTitle(competition.short || competition.name, { roundType, year: selected.year });
                    const details = [
                      ["ระดับชั้น", competition.grade || "ไม่ระบุชั้น"],
                      ["รูปแบบสอบ", format === "Online" ? "Online Exam" : format],
                      ["ศูนย์สอบ", getApplicationCompetitionCenter(selected, competition) || "ไม่ระบุศูนย์สอบ"],
                    ];
                    if (format === "Online") details.push(["อีเมลเข้าสอบ", getApplicationCompetitionExamEmail(selected, competition) || "ยังไม่ได้ระบุ"]);
                    if (roundType === "FINAL" || roundType === "FINAL_X") details.push(["ไซซ์เสื้อ", competition.shirtSize || "ยังไม่ได้เลือก"]);
                    return <div className="review-exam-row grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-[#e6ecf8] bg-[#f8fafe] px-[10px] py-2" key={competition.id}>
                      <strong className="min-w-0 font-portal text-[14px] leading-snug text-[#1d39a8] [overflow-wrap:anywhere]">{title}</strong>
                      <b className="col-start-2 row-start-1 whitespace-nowrap text-xs text-[#0f1b44]">{fmtMoney(competition.fee)}</b>
                      <dl className="col-span-full m-0 grid gap-1 text-xs leading-[1.45]">
                        {details.map(([label, value]) => <div className="grid min-w-0 grid-cols-[85px_minmax(0,1fr)] gap-2" key={label}>
                          <dt className="text-[#5a6782]">{label}</dt>
                          <dd className={`m-0 font-semibold text-[#0f1b44] [overflow-wrap:anywhere]${label === "อีเมลเข้าสอบ" ? " review-exam-email" : ""}`}>{value}</dd>
                        </div>)}
                      </dl>
                    </div>;
                  }) : <p className="review-no-data">ไม่มีรายละเอียดรายการสอบในใบสมัครนี้</p>}
                </div>
                {(selected.competitions || []).map(competition=><FinalBookingSummary key={competition.applicationItemId || competition.id} competition={competition}/>)}
                <div className="review-papers-row mt-2 grid gap-2 rounded-[10px] border border-[#dce4f5] bg-[#f5f8ff] px-3 py-[10px]">
                  <div className="review-papers-heading flex items-center justify-between gap-2.5"><strong className="text-[13px] text-[#0f1b44]">ข้อสอบเก่าที่เลือก</strong><span className="review-paper-count whitespace-nowrap rounded-md bg-[#e9effc] px-1.5 py-1 text-[11px] font-semibold text-[#1d39a8]">{selected.pastPapers?.length || 0} ชุด</span></div>
                  {selected.pastPapers?.length ? (
                    <table className="review-papers-table w-full table-fixed border-collapse">
                      <thead><tr><th className="border-b border-[#dce4f5] bg-[#eef3fc] px-2.5 py-2 text-left text-[11px] font-bold text-[#3d4f70]" scope="col">รายการข้อสอบเก่า</th><th className="w-[112px] border-b border-[#dce4f5] bg-[#eef3fc] px-2.5 py-2 text-right text-[11px] font-bold text-[#3d4f70] max-[480px]:w-[86px]" scope="col">ราคา</th></tr></thead>
                      <tbody>{selected.pastPapers.map((paper) => {
                        const title = paper.title || (paper.name || "").replace(/[\s–—-]+$/u, "");
                        const detail = paper.title && /[^\s–—-]/u.test(paper.detail || "") ? paper.detail : "";
                        return <tr key={paper.id}>
                          <td className="break-words border-b border-[#e6ecf8] px-2.5 py-2 text-[12px] leading-[1.5] text-[#2c3b5b]">{title}{detail ? <small className="block text-[11px] text-[#5a6782]">{detail}</small> : null}</td>
                          <td className="whitespace-nowrap border-b border-[#e6ecf8] px-2.5 py-2 text-right text-[13px] font-bold tabular-nums text-[#0f1b44] max-[480px]:w-[86px]">{fmtMoney(paper.fee)}</td>
                        </tr>;
                      })}</tbody>
                    </table>
                  ) : <p className="review-no-papers m-0 rounded-[7px] bg-white px-2.5 py-[9px] text-[12px] text-[#5a6782]">ไม่ได้ซื้อข้อสอบเก่า</p>}
                </div>
                <div className="review-fee-summary mt-[9px] grid grid-cols-3 gap-2 max-[480px]:grid-cols-2"><span className="flex min-h-[49px] min-w-0 flex-col items-start justify-center gap-1 rounded-lg border border-[#e2e8f4] bg-[#f8fafe] px-[9px] py-[7px] text-[11px] font-medium text-[#5a6782]">ค่าสมัคร <b className="whitespace-nowrap text-[12px] font-bold text-[#0f1b44]">{fmtMoney(selected.registrationFee)}</b></span><span className="flex min-h-[49px] min-w-0 flex-col items-start justify-center gap-1 rounded-lg border border-[#e2e8f4] bg-[#f8fafe] px-[9px] py-[7px] text-[11px] font-medium text-[#5a6782]">ข้อสอบเก่า <b className="whitespace-nowrap text-[12px] font-bold text-[#0f1b44]">{fmtMoney(selected.pastPapersTotal)}</b></span>{Number(selected.nonRefundableAdjustment || 0) > 0 ? <span className="flex min-h-[49px] min-w-0 flex-col items-start justify-center gap-1 rounded-lg border border-[#e2e8f4] bg-[#f8fafe] px-[9px] py-[7px] text-[11px] font-medium text-[#5a6782]">ส่วนต่างไม่คืน/ไม่นำไปหัก <b className="whitespace-nowrap text-[12px] font-bold text-[#0f1b44]">{fmtMoney(selected.nonRefundableAdjustment)}</b></span> : null}<strong className="flex min-h-[49px] min-w-0 flex-col items-start justify-center gap-1 rounded-lg border border-[#c9d8f5] bg-[#eef3fc] px-[9px] py-[7px] text-[11px] font-medium text-[#1e3570] max-[480px]:col-span-full">ยอดที่ต้องชำระ <b className="font-portal text-[15px] font-bold text-[#1d39a8]">{fmtMoney(expectedTransferAmount)}</b></strong></div>
              </section>
              <section className="review-payment-panel col-start-1 min-w-0 rounded-[14px] border border-[#e2e8f4] bg-white px-[15px] py-[13px]" aria-label="หลักฐานการชำระเงิน">
                <div className="review-section-heading border-b border-[#e8eef8] pb-[9px]"><span className="review-section-icon review-section-icon-amber"><Icon name="image" size={16} /></span><div><strong>หลักฐานการชำระเงิน</strong><small>ตรวจสอบหลักฐานและยอดชำระเงิน</small></div></div>
                {paymentRecords.length > 1 ? <div className="review-payment-switcher flex gap-[7px] overflow-x-auto py-[9px] pb-0.5" aria-label="เลือกหลักฐานการชำระเงินที่ต้องการตรวจสอบ">{paymentRecords.map((payment, index) => <button type="button" key={payment.id} className={`grid min-w-[150px] flex-none gap-1 rounded-[9px] border border-[#e2e8f4] bg-[#f8fafe] px-2.5 py-2 text-left text-[#455675] transition-colors ${selectedPayment?.id === payment.id ? "active border-[#1d39a8] bg-[#eef3fc] text-[#1d39a8] shadow-[inset_0_0_0_1px_rgba(29,57,168,0.12)]" : ""}`} aria-pressed={selectedPayment?.id === payment.id} onClick={() => { setSelectedPaymentId(payment.id); setLoadedSlip(null); setSlipLoadError(""); }}><span className="text-[9px]">{payment.status === "confirmed" ? "ยืนยันแล้ว" : "อยู่ระหว่างตรวจสอบ"} · {index === 0 && selected.status === "confirmed" ? "ยอดล่าสุด" : `รายการชำระ ${paymentRecords.length - index}`}</span><strong className="font-portal text-[13px] font-bold">{fmtMoney(payment.expectedAmount)}</strong></button>)}</div> : null}
                {selectedPayment ? <div className="review-payment-amount my-2 flex items-center gap-2 rounded-[9px] border border-[#f1e5c7] bg-[#fffaf0] px-2.5 py-2"><span className="text-[10px] text-[#788398]">ยอดของหลักฐานการชำระเงินนี้</span><strong className="font-portal text-[14px] font-bold text-[#0f1b44]">{fmtMoney(expectedTransferAmount)}</strong><small className="ml-auto text-[9px] text-[#97723a]">{selectedPayment.status === "confirmed" ? "ยืนยันยอดแล้ว" : "อยู่ระหว่างตรวจสอบยอดนี้"}</small></div> : null}
                <div className="review-slip-only flex items-start">
                  <div className="review-slip-column w-full max-w-[200px] min-w-0">
                    <button type="button" className="review-slip-preview box-border flex h-[min(400px,70dvh)] min-h-0 max-h-[400px] w-full max-w-[200px] items-center justify-center overflow-hidden rounded-[10px] border border-[#d7e2f6] bg-[#f4f7fd] p-[5px] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#1d39a8] disabled:cursor-not-allowed disabled:opacity-75" aria-label={"ขยายดูหลักฐานการชำระเงินของ " + selected.candidate} title="เลือกเพื่อขยายดูหลักฐานการชำระเงิน" disabled={!selectedSlipDataUrl && !canOpenPdfDialog && backendEnabled} onClick={() => setSlipPreviewOpen(true)}>
                      {selectedSlipDataUrl && selectedSlipType.startsWith("image/") ? <img className="review-slip-image block h-auto max-h-full max-w-full w-auto flex-[0_1_auto] object-contain" src={selectedSlipDataUrl} alt={"หลักฐานการชำระเงินโอนเงินของ " + selected.candidate} />
                        : selectedSlipType === "application/pdf" && (selectedSlipDataUrl || canOpenPdfDialog) ? <span className="review-slip-pdf-card grid min-h-full place-content-center justify-items-center gap-[5px] text-[#1d39a8]"><Icon name="file" size={25} /><strong className="text-[15px]">PDF</strong><small className="text-[11px] text-[#5a6782]">คลิกเพื่อเปิดดูเอกสาร PDF ฉบับเต็มก่อนยืนยัน</small></span>
                          : backendEnabled ? <span className="review-slip-empty"><Icon name="info" /><strong>ไม่พบไฟล์หลักฐานการชำระเงินใน Portal</strong><small>ตรวจสอบไฟล์บน Google Drive</small></span> : <DemoTransferSlip application={selected} amount={expectedTransferAmount} />}
                    </button>
                    {slipLoadError ? <small className="review-slip-load-error">{slipLoadError}</small> : null}
                    {backendEnabled && (hasLoadedSlip || canOpenPdfDialog) && selected.status !== "rejected" && (selected.status !== "confirmed" || pendingAdditionalPayment) && !selected.slipIssue ? (
                      <div className="review-slip-confirm mt-2 grid gap-1.5">
                        {hasConfirmedSlip ? (
                          <div className="review-slip-confirmed-badge flex items-center gap-1.5 rounded-lg border border-[#b9e4c9] bg-[#eefaf2] px-2.5 py-2 text-xs font-semibold text-[#1f6b3b]">
                            <Icon name="check" size={14} />
                            <span>ยืนยันการตรวจหลักฐานแล้ว (ฉบับที่ v{verifiedSlipVersion})</span>
                          </div>
                        ) : isPdfSlip ? (
                          <Button
                            type="button"
                            variant="outline"
                            className="min-h-10 w-full px-2.5 py-1.5 text-xs"
                            icon="file"
                            onClick={() => setSlipPreviewOpen(true)}
                          >
                            เปิดดูไฟล์ PDF เพื่อยืนยันการตรวจ
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            className="min-h-10 w-full px-2.5 py-1.5 text-xs"
                            icon="check"
                            disabled={confirmingSlip}
                            onClick={confirmSlipInspection}
                          >
                            {confirmingSlip ? "กำลังยืนยันการตรวจ…" : "ยืนยันว่าตรวจหลักฐานการชำระเงินแล้ว"}
                          </Button>
                        )}
                        {slipConfirmError ? <small className="review-slip-load-error">{slipConfirmError}</small> : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              </section>
            </div>
            <details className="review-history-collapsible"><summary>ประวัติการแก้ไข · {(selected.changeHistory || []).length} ครั้ง</summary>{selected.changeHistory?.length ? <div className="review-history-list">{selected.changeHistory.map((entry) => <article className="review-history-entry" key={entry.id}><div className="review-history-meta"><strong>{entry.editor}</strong><time>{entry.at}</time></div><div className="review-history-changes">{entry.changes.map((change, index) => <div key={`${entry.id}-${index}`}><span>{change.label}</span><div><del>{change.oldValue || "—"}</del><Icon name="arrow" size={13} /><strong>{change.newValue || "—"}</strong></div></div>)}</div></article>)}</div> : <p className="review-history-empty">ยังไม่มีประวัติการแก้ไข</p>}</details>
            <div className="review-actions mt-[9px] flex items-center justify-between gap-3 border-t border-[#e8eef8] pt-[9px] max-[800px]:items-stretch max-[800px]:flex-col">
              <div className="review-action-label"><strong>ผลการตรวจสอบ</strong><small>{pendingAdditionalPayment ? (hasConfirmedSlip ? "ใบสมัครอนุมัติแล้ว · พร้อมยืนยันยอดชำระเพิ่ม" : isPdfSlip ? "ใบสมัครอนุมัติแล้ว · เปิดดูไฟล์ PDF และกดยืนยันการตรวจก่อน" : "ใบสมัครอนุมัติแล้ว · เปิดดูและกดยืนยันการตรวจหลักฐานยอดชำระเพิ่มก่อน") : selected.status === "confirmed" ? "ใบสมัครนี้อนุมัติแล้ว" : selected.slipIssue ? "รอหลักฐานการชำระเงินใหม่ก่อนอนุมัติ" : (!hasLoadedSlip && !canOpenPdfDialog) ? "ยังเปิดหลักฐานการชำระเงินไม่ได้ จึงยังอนุมัติไม่ได้" : !hasConfirmedSlip ? (isPdfSlip ? "กรุณาเปิดดูไฟล์ PDF ฉบับเต็มและกดยืนยันการตรวจก่อนอนุมัติ" : "โปรดกดยืนยันว่าตรวจหลักฐานการชำระเงินแล้วก่อนอนุมัติ") : "ยืนยันการตรวจหลักฐานแล้ว · พร้อมอนุมัติใบสมัคร"}</small></div>
              <div className="review-action-buttons flex flex-col items-end gap-2 max-[800px]:items-stretch">
                {selected.status !== "confirmed" && !selected.slipIssue && selectedPayment?.status !== "confirmed" ? <div className="template-menu"><span>ส่งเทมเพลตแจ้งปัญหาหลักฐานการชำระเงิน</span><div><Button className="min-h-9 px-[9px] text-xs max-[800px]:min-h-11" variant="outline" icon="mail" onClick={() => onSlipIssue(selected.id, "หลักฐานการชำระเงินไม่ถูกต้อง", selectedPayment?.id)}>หลักฐานการชำระเงินไม่ถูกต้อง</Button><Button className="min-h-9 px-[9px] text-xs max-[800px]:min-h-11" variant="outline" icon="mail" onClick={() => onSlipIssue(selected.id, "เปิดหลักฐานการชำระเงินไม่ได้", selectedPayment?.id)}>เปิดหลักฐานการชำระเงินไม่ได้</Button></div></div> : null}
                <div className="review-decision-buttons grid w-full max-w-[360px] grid-cols-2 gap-2 max-[800px]:max-w-full">
                  <Button className={`min-h-11 min-w-0 whitespace-normal px-[10px] py-2 leading-[1.35] ${selected.status === "confirmed" || selected.status === "rejected" ? "col-start-2" : ""}`} icon="check" disabled={(selected.status === "confirmed" && !pendingAdditionalPayment) || Boolean(selected.slipIssue) || !hasReviewableSlip} onClick={() => onApprove(selected.id, selectedPayment?.id, verifiedSlipId, verifiedSlipVersion)} title={!hasReviewableSlip ? "โปรดเปิดหลักฐานการชำระเงินก่อนอนุมัติ หรือแจ้งปัญหาที่พบ" : undefined}>{pendingAdditionalPayment ? "ยืนยันยอดชำระเพิ่ม" : selected.status === "confirmed" ? "อนุมัติแล้ว" : "อนุมัติใบสมัคร"}</Button>
                  {selected.status !== "confirmed" && selected.status !== "rejected" ? <Button variant="outline" className="review-reject-trigger min-h-11 min-w-0 whitespace-normal border-[#fecdd3] bg-[#fff5f6] px-[10px] py-2 leading-[1.35] text-[#9f1239] hover:border-[#fda4af] hover:bg-[#ffe4e6]" onClick={() => setRejectApplicationId(selected.id)}>ไม่อนุมัติใบสมัคร</Button> : null}
                </div>
              </div>
            </div>
          </section>
        ) : <div className="surface empty-state">เลือกใบสมัครเพื่อดูรายละเอียด</div>}
      </div>
      {slipPreviewOpen && selected ? <ReviewSlipDialog key={selected.id} backendEnabled={backendEnabled} application={selected} amount={expectedTransferAmount} fileName={selectedSlipFileName} dataUrl={selectedSlipDataUrl} fileType={selectedSlipType} loading={slipLoading} loadError={slipLoadError} slipConfirmed={hasConfirmedSlip} confirmingSlip={confirmingSlip} onConfirmSlip={backendEnabled && selected.status !== "rejected" && (selected.status !== "confirmed" || pendingAdditionalPayment) && !selected.slipIssue ? confirmSlipInspection : null} onClose={() => setSlipPreviewOpen(false)} /> : null}
      {rejectTarget ? <ReviewRejectDialog key={rejectTarget.id} application={rejectTarget} onReject={onReject} onClose={() => setRejectApplicationId("")} /> : null}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="ยืนยันการลบใบสมัคร">
          <div className="grid w-full max-w-md gap-4 rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl">
            <div>
              <p className="eyebrow m-0">ลบใบสมัคร (แยกจากสถานะไม่อนุมัติ)</p>
              <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">ลบใบสมัครของ {deleteTarget.candidate}</h3>
              <p className="m-0 mt-1.5 text-xs leading-relaxed text-[#5a6782]">
                ใบสมัครที่ถูกลบจะไม่แสดงในรายการใบสมัครและจะไม่ถูกนำมาออกเลขประจำตัวสอบ Heat (ต่างจากการ “ไม่อนุมัติ” ซึ่งยังคงอยู่ในคิวออกเลขสอบ)
              </p>
            </div>
            <label className="grid gap-1.5 text-xs font-semibold text-[#3d4f70]">
              <span>เหตุผลการลบ (ไม่บังคับ)</span>
              <input
                className="min-h-10 rounded-lg border border-[#dce4f5] bg-white px-3 text-sm text-[#0f1b44] outline-none focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none"
                value={deleteReason}
                maxLength={240}
                placeholder="เช่น สมัครซ้ำหรือผู้สมัครขอยกเลิก"
                onChange={(event) => setDeleteReason(event.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2 border-t border-[#e8eef8] pt-3">
              <Button variant="outline" disabled={deleting} onClick={() => setDeleteApplicationId("")}>ยกเลิก</Button>
              <Button
                className="bg-rose-700 text-white hover:bg-rose-800"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    const ok = await onDelete(deleteTarget.id, deleteReason);
                    if (ok) setDeleteApplicationId("");
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                {deleting ? "กำลังลบ…" : "ยืนยันลบใบสมัคร"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
