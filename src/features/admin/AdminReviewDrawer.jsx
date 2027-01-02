import { SlipPdf } from './SlipPdf.jsx';
import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, History, Link2, Info, PencilLine, ReceiptText, Trash2, ZoomIn } from 'lucide-react';
import { formatCompetitionRoundTitle } from '../../../shared/competitionDisplay.js';
import {
  getApplicationCompetitionCenter,
  getApplicationCompetitionExamEmail,
  getApplicationCompetitionFormat,
  getApplicationPhone,
  getApplicationRoundType,
} from '../applications/applicationUtils.js';
import { DemoTransferSlip } from './ReviewDialogs.jsx';
import { Dialog, Popup, Status } from './AdminRecords.jsx';
import { fmt, reviewStatus } from './adminReport.js';
import { formatChangeHistoryChange, formatChangeHistoryDateTime } from './changeHistoryUtils.js';

const PACKAGE_LABELS = {
  onsite: 'Competition Only',
  onsite_ceremony: 'Full Student',
  online: 'Online',
};

const ISSUE_PRESETS = [
  'หลักฐานการชำระเงินไม่ถูกต้อง',
  'เปิดหลักฐานการชำระเงินไม่ได้',
  'ภาพไม่ชัด',
  'ยอดไม่ถูกต้อง',
];

const fmtMoney = (value) => `฿${fmt(Number(value || 0))}`;

function Pair({ label, value, copy = false, notify }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span>{value || 'ยังไม่กำหนด'}</span>
        {copy && value ? (
          <button
            type="button"
            aria-label={'คัดลอก' + label}
            title={'คัดลอก' + label}
            className="copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(String(value));
                setCopied(true);
                notify?.(`คัดลอก${label}แล้ว`);
              } catch {
                notify?.('เบราว์เซอร์นี้ไม่อนุญาตให้คัดลอกข้อมูล');
              }
              window.setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? <Check size={15} /> : <Copy size={14} />}
          </button>
        ) : null}
      </dd>
    </div>
  );
}

const deliveryLabels = {
  not_sent: 'ไม่ได้ส่งอีเมล', pending: 'รอส่ง', running: 'กำลังส่ง', completed: 'ส่งแล้ว', failed: 'ส่งไม่สำเร็จ',
  manual: 'ต้องตรวจสอบในกล่องส่งแล้ว', demo: 'ตัวอย่าง · ไม่ได้ส่งอีเมลจริง',
};

function SlipHistory({ application, backendEnabled, close, notify }) {
  const [entries, setEntries] = useState(backendEnabled ? null : application.slipHistory || []);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!backendEnabled) return;
    const controller = new AbortController();
    fetch(`/api/admin/applications/${encodeURIComponent(application.id)}/slip-history`, {
      signal: controller.signal, cache: 'no-store', credentials: 'same-origin',
    }).then(async response => {
      if (!response.ok) throw new Error();
      const { history } = await response.json();
      if (!controller.signal.aborted) setEntries(history);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [application.id, backendEnabled]);

  return (
    <Popup title="ประวัติการแจ้งปัญหา" close={close}>
      {error ? <p role="alert">โหลดประวัติไม่ได้ กรุณาปิดแล้วเปิดอีกครั้ง</p>
        : !entries ? <p role="status">กำลังโหลดประวัติ…</p>
        : !entries.length ? <p>ยังไม่มีประวัติการแจ้งปัญหา</p>
        : entries.map((entry, index) => (
          <section key={index} className="slip-history-entry">
            <h3>{entry.status === 'not_sent' ? 'แอดมินสร้างลิงก์ใหม่' : entry.reason}</h3>
            <dl>
              <Pair label={entry.status === 'not_sent' ? 'สร้างเมื่อ' : 'แจ้งเมื่อ'} value={formatChangeHistoryDateTime(entry.createdAt)} />
               {entry.status !== 'not_sent' && <Pair label="อีเมลผู้รับ" value={entry.recipient} copy notify={notify} />}
              <Pair label="สถานะอีเมล" value={deliveryLabels[entry.status] || 'ไม่ทราบสถานะ'} />
              {entry.sentAt && <Pair label="ส่งเมื่อ" value={formatChangeHistoryDateTime(entry.sentAt)} />}
              {entry.linkStatus && <Pair label="ลิงก์แก้ไข" value={{
                replaced: 'ได้รับสลิปใหม่แล้ว', revoked: 'ยกเลิกแล้ว', expired: 'หมดอายุแล้ว',
                active: 'หมดอายุ ' + formatChangeHistoryDateTime(entry.expiresAt),
              }[entry.linkStatus]} />}
            </dl>
          </section>
        ))}
    </Popup>
  );
}

export function AdminReviewDrawer({
  applicationId,
  fallbackApplication,
  backendEnabled,
  mutationVersion,
  onApprove,
  onReject,
  onDelete,
  onSlipIssue,
  notify,
  navigate,
  onClose,
}) {
  const [detail, setDetail] = useState(null);
  const [retryCount, setRetryCount] = useState(0);
  const [selectedPaymentId, setSelectedPaymentId] = useState('');
  const [zoom, setZoom] = useState(false);
  const [loadedSlip, setLoadedSlip] = useState(null);
  const [viewedPdf, setViewedPdf] = useState('');
  const [slipRetry, setSlipRetry] = useState(0);
  const [slipLoading, setSlipLoading] = useState(false);
  const [slipLoadError, setSlipLoadError] = useState('');
  const [mode, setMode] = useState('');
  const [slipLink, setSlipLink] = useState(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setZoom(false);
    setSelectedPaymentId('');
    setMode('');
    setReason('');
    setBusy(false);
  }, [applicationId]);

  useEffect(() => {
    if (!applicationId || !backendEnabled) return undefined;
    const controller = new AbortController();
    fetch(`/api/admin/applications/${encodeURIComponent(applicationId)}`, {
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'ไม่สามารถโหลดรายละเอียดใบสมัครได้');
        return body.application;
      })
      .then((application) => {
        if (!controller.signal.aborted) setDetail({ id: applicationId, application });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setDetail({ id: applicationId, error: error.message });
      });
    return () => controller.abort();
  }, [applicationId, backendEnabled, mutationVersion, retryCount]);

  const fetched = detail?.id === applicationId ? detail : null;
  const selected = fetched?.application || (fallbackApplication?.id === applicationId ? fallbackApplication : null);
  const loadError = !selected ? (fetched?.error || '') : '';

  const paymentRecords = selected?.paymentRecords || [];
  const selectedPayment = paymentRecords.find((payment) => payment.id === selectedPaymentId) || paymentRecords[0] || null;
  const slipMetadata = paymentRecords.length ? (selectedPayment?.slipFile || null) : (selected?.slipFile || null);
  const selectedSlipKey = `${selected?.id || ''}:${selectedPayment?.id || ''}:${slipMetadata?.id || ''}:${slipMetadata?.version || ''}`;
  const selectedSlipFile = slipMetadata?.dataUrl
    ? slipMetadata
    : loadedSlip?.key === selectedSlipKey
      ? loadedSlip
      : slipMetadata;
  const selectedSlipDataUrl = selectedSlipFile?.dataUrl || '';
  const selectedSlipType = selectedSlipFile?.type || slipMetadata?.type || '';
  const isPdfSlip = selectedSlipType === 'application/pdf';
  const canOpenPdfDialog = Boolean(backendEnabled && isPdfSlip && slipMetadata?.url);
  const selectedSlipFileName = selectedSlipFile?.name
    || selected?.slipFileName
    || (backendEnabled ? 'ไม่พบไฟล์หลักฐานการชำระเงิน' : `payment-slip-${selected?.id || 'application'}.pdf`);

  useEffect(() => {
    setLoadedSlip(null);
    setViewedPdf('');
    setSlipLoading(false);
    setSlipLoadError('');
  }, [selectedSlipKey]);

  useEffect(() => {
    let cancelled = false;
    if (!selected || !slipMetadata?.url || slipMetadata.dataUrl) {
      if (!slipMetadata?.url) setLoadedSlip(null);
      setSlipLoading(false);
      setSlipLoadError('');
      return undefined;
    }
    // PDF slips must be explicitly opened in the document viewer before loading the preview.
    if (slipMetadata.type === 'application/pdf' && !zoom) {
      setSlipLoading(false);
      return undefined;
    }
    if (loadedSlip?.key === selectedSlipKey && loadedSlip?.dataUrl) {
      setSlipLoading(false);
      return undefined;
    }
    setSlipLoading(true);
    setSlipLoadError('');
    fetch(slipMetadata.url, { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('เปิดไฟล์หลักฐานการชำระเงินจากฐานข้อมูลไม่สำเร็จ');
        const slipIdHeader = response.headers.get('X-Payment-Slip-Id') || slipMetadata.id || '';
        const slipVersionHeader = Number(response.headers.get('X-Payment-Slip-Version') || slipMetadata.version || 0);
        const blob = await response.blob();
        if (!blob.size) throw new Error('ไม่พบเนื้อหาไฟล์หลักฐานการชำระเงิน');
        return { blob, slipId: slipIdHeader, slipVersion: slipVersionHeader };
      })
      .then(({ blob, slipId, slipVersion }) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({
          dataUrl: typeof reader.result === 'string' ? reader.result : '',
          slipId,
          slipVersion,
        });
        reader.onerror = () => reject(new Error('อ่านไฟล์หลักฐานการชำระเงินไม่สำเร็จ'));
        reader.readAsDataURL(blob);
      }))
      .then(({ dataUrl, slipId, slipVersion }) => {
        if (!cancelled) {
          setLoadedSlip({
            key: selectedSlipKey,
            applicationId: selected.id,
            paymentId: selectedPayment?.id,
            slipId,
            slipVersion,
            name: slipMetadata.name,
            type: slipMetadata.type,
            dataUrl,
          });
          setSlipLoading(false);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setSlipLoadError(error.message || 'เปิดไฟล์หลักฐานการชำระเงินไม่สำเร็จ');
          setSlipLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [selected?.id, selectedPayment?.id, selectedSlipKey, slipMetadata?.url, slipMetadata?.dataUrl, slipMetadata?.type, zoom, slipRetry]);

  const verifiedSlipId = loadedSlip?.key === selectedSlipKey ? loadedSlip.slipId : (slipMetadata?.id || null);
  const verifiedSlipVersion = loadedSlip?.key === selectedSlipKey ? loadedSlip.slipVersion : (Number(slipMetadata?.version) || null);
  const hasLoadedSlip = !backendEnabled || Boolean((!isPdfSlip || viewedPdf === selectedSlipKey) && !slipLoadError && selectedSlipDataUrl && loadedSlip?.key === selectedSlipKey && verifiedSlipId && verifiedSlipVersion >= 1);
  const pendingAdditionalPayment = selected?.status === 'confirmed' && selectedPayment?.status === 'pending';
  const canApproveSlip = (selected?.status === 'pending' || pendingAdditionalPayment) && !selected?.slipIssue && hasLoadedSlip;
  const expectedTransferAmount = selectedPayment
    ? Number(selectedPayment.expectedAmount || 0)
    : selected?.batchId ? Number(selected.invoiceTotal || 0) : Number(selected?.totalPayment || 0);

  const firstName = selected?.nameParts?.firstName || selected?.studentInformation?.firstName || selected?.candidate?.trim().split(/\s+/)[0] || '';
  const lastName = selected?.nameParts?.lastName || selected?.studentInformation?.lastName || selected?.candidate?.trim().split(/\s+/).slice(1).join(' ') || '';
  const submittedDate = selected?.submitted ? new Date(selected.submitted) : null;
  const submittedAtLabel = submittedDate && Number.isFinite(submittedDate.getTime())
    ? `${new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Bangkok',
      }).format(submittedDate)} น.`
    : String(selected?.submitted || 'ไม่ระบุ');
  const addressText = ['address1', 'address2', 'subdistrict', 'city', 'province', 'postalCode']
    .map((key) => selected?.studentInformation?.[key])
    .filter(Boolean)
    .join(' ');
  const code = selected ? `OC-${selected.year}-${selected.id.toUpperCase()}` : '';
  const statusValue = selected ? reviewStatus(selected) : 'pending';

  const recipient = selected?.batchId ? selected.coordinatorEmail : selected?.contactEmail;
  const historyButton = (selected?.hasSlipHistory || selected?.slipHistory?.length > 0) ? (
    <button type="button" className="icon slip-history-trigger" aria-label="ประวัติการแจ้งปัญหา"
      aria-haspopup="dialog" onClick={() => openMode('history')}>
      <History size={18} aria-hidden="true" />
    </button>
  ) : null;

  const confirmTitles = {
    issue: 'แจ้งปัญหาสลิป',
    confirmed: pendingAdditionalPayment ? 'ยืนยันยอดชำระเพิ่ม' : 'ยืนยันการชำระเงิน',
    rejected: 'ปฏิเสธใบสมัคร',
    deleted: 'ลบใบสมัคร',
  };

  function openMode(nextMode) {
    setReason('');
    setMode(nextMode);
  }

  async function createSlipLink() {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/applications/${selected.id}/slip-link`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ paymentId: selectedPayment.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'สร้างลิงก์ไม่สำเร็จ');
      setSlipLink(result);
      setCopyStatus('');
      openMode('link');
    } catch (error) {
      notify(error.message || 'สร้างลิงก์ไม่สำเร็จ กรุณาลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  async function copySlipLink() {
    try {
      await navigator.clipboard.writeText(slipLink.replacementUrl);
      setCopyStatus('คัดลอกลิงก์แล้ว');
    } catch {
      setCopyStatus('โปรดเลือกและคัดลอกลิงก์จากช่องด้านบน');
    }
  }

  function closeMode() {
    if (busy) return;
    setSlipLink(null);
    setReason('');
    setMode('');
  }

  async function submitDecision(event) {
    event.preventDefault();
    if (!selected || busy) return;
    if (mode === 'issue' && (!reason.trim() || !recipient)) return;
    setBusy(true);
    try {
      let ok = false;
      if (mode === 'confirmed') {
        ok = await onApprove(selected.id, selectedPayment?.id, verifiedSlipId, verifiedSlipVersion);
      } else if (mode === 'issue') {
        ok = await onSlipIssue(selected.id, reason.trim(), selectedPayment?.id);
      } else if (mode === 'rejected') {
        ok = await onReject(selected.id, reason.trim());
      } else if (mode === 'deleted') {
        ok = await onDelete(selected.id, reason.trim());
      }
      if (ok) {
        setReason('');
        setMode('');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  }

  const demoReceipt = selected ? (
    <div className="receipt">
      <span>
        <ReceiptText size={18} />
        ยอดตามสลิปตัวอย่าง
      </span>
      <strong>{fmtMoney(expectedTransferAmount)}</strong>
      <small>{submittedAtLabel} · REF {code}</small>
    </div>
  ) : null;

  return (
    <Dialog title="รายละเอียดใบสมัคร" close={onClose} side>
      {!selected ? (
        <div className="empty">
          {loadError ? (
            <>
              <Info />
              <h3 role="alert">{loadError}</h3>
              <button type="button" className="btn" onClick={() => setRetryCount((value) => value + 1)}>
                ลองอีกครั้ง
              </button>
            </>
          ) : (
            <p role="status">กำลังโหลดรายละเอียดใบสมัคร…</p>
          )}
        </div>
      ) : (
        <div className="detail review review-detail">
          <div className="person">
            <span className="initial">{(selected.candidate || '?')[0]}</span>
            <div>
              <h3>{selected.candidate}</h3>
              <span>{code}</span>
            </div>
            <Status value={statusValue} />
          </div>

          <div className="tools">
            <button
              type="button"
              className="btn primary"
              onClick={() => navigate('admin-application-edit', selected.id)}
            >
              <PencilLine size={16} />
              แก้ไขใบสมัคร
            </button>
            {typeof onDelete === 'function' ? (
              <button type="button" className="btn" onClick={() => openMode('deleted')}>
                <Trash2 size={16} />
                ลบใบสมัคร
              </button>
            ) : null}
          </div>

          {selected.batchId && (
            <section className="review-group-contact">
              <div className="review-contact-heading"><h3>ข้อมูลกลุ่ม</h3>{historyButton}</div>
              <dl aria-label="ข้อมูลกลุ่ม">
                <Pair label="ชื่อกลุ่ม" value={selected.groupName} />
                <Pair label="อีเมลผู้ดำเนินการสมัคร" value={recipient} copy notify={notify} />
              </dl>
              <p>ระบบส่งลิงก์แก้ไขสลิปของกลุ่มไปที่อีเมลนี้</p>
            </section>
          )}
          {selected.slipIssue && <p className="issue-note"><strong>หลักฐานการชำระเงินมีปัญหา</strong> · รอสลิปใหม่</p>}
          <div className="review-contact-heading"><h3>ข้อมูลผู้สมัคร</h3>{!selected.batchId && historyButton}</div>
          <dl aria-label="ข้อมูลผู้สมัคร">
            <Pair label="สมัครเมื่อ" value={submittedAtLabel} />
            <Pair label="ชื่อ" value={firstName} copy notify={notify} />
            <Pair label="นามสกุล" value={lastName} copy notify={notify} />
            <Pair label="หมายเลขโทรศัพท์" value={getApplicationPhone(selected)} copy notify={notify} />
            <Pair label="อีเมลผู้สมัคร" value={selected.contactEmail} copy notify={notify} />
            <Pair label="โรงเรียน" value={selected.school} />
            <Pair label="ที่อยู่" value={addressText} />
          </dl>

          <h3>รายการสอบและรูปแบบ</h3>
          {selected.competitions?.length ? selected.competitions.map((competition) => {
            const format = getApplicationCompetitionFormat(selected, competition);
            const roundType = competition.roundType || getApplicationRoundType(selected);
            const title = formatCompetitionRoundTitle(competition.short || competition.name, { roundType, year: selected.year });
            const examEmail = getApplicationCompetitionExamEmail(selected, competition);
            const isFinal = roundType === 'FINAL' || roundType === 'FINAL_X' || Boolean(competition.packageCode);
            return (
              <div key={competition.applicationItemId || competition.id} className="review-exam-row">
                <dl>
                  <Pair label={title} value={fmtMoney(competition.fee)} />
                  <Pair label="ระดับชั้น" value={competition.grade || 'ไม่ระบุชั้น'} />
                  <Pair label="รูปแบบสอบ" value={format === 'Online' ? 'Online Exam' : format} />
                  <Pair label="ศูนย์สอบ" value={getApplicationCompetitionCenter(selected, competition) || 'ไม่ระบุศูนย์สอบ'} />
                  {format === 'Online' ? (
                    <Pair label="อีเมลเข้าสอบ" value={examEmail || 'ยังไม่ได้ระบุ'} copy={Boolean(examEmail)} notify={notify} />
                  ) : null}
                  {isFinal ? (
                    <>
                      {competition.packageCode ? (
                        <Pair
                          label="แพ็กเกจ"
                          value={PACKAGE_LABELS[competition.packageCode] || competition.packageName || competition.packageCode}
                        />
                      ) : null}
                      <Pair label="ไซซ์เสื้อ" value={competition.shirtSize || 'ยังไม่ได้เลือก'} />
                      {(competition.packageCode || competition.guests?.length) ? (
                        <>
                          <Pair label="ผู้ติดตาม" value={`${competition.guests?.length || 0} คน`} />
                          {(competition.guests || []).map((guest, index) => (
                            <Pair
                              key={guest.id || index}
                              label={`Guest ${index + 1}`}
                              value={[`${guest.firstNameEn || ''} ${guest.lastNameEn || ''}`.trim(), guest.shirtSize].filter(Boolean).join(' · ')}
                            />
                          ))}
                        </>
                      ) : null}
                    </>
                  ) : null}
                </dl>
              </div>
            );
          }) : <dl><p className="review-empty-note">ไม่มีรายละเอียดรายการสอบในใบสมัครนี้</p></dl>}

          <h3>ข้อสอบเก่า</h3>
          <dl>
            <Pair label={`ข้อสอบเก่า · ${selected.pastPapers?.length || 0} ชุด`} value={fmtMoney(selected.pastPapersTotal)} />
            {selected.pastPapers?.length ? selected.pastPapers.map((paper) => {
              const title = paper.title || (paper.name || '').replace(/[\s–—-]+$/u, '');
              const metaParts = [
                paper.competitionShort || '',
                paper.paperRoundType || '',
                paper.paperYear ? String(paper.paperYear) : '',
              ].filter(Boolean).join(' · ');
              const detailText = paper.title && /[^\s–—-]/u.test(paper.detail || '') ? paper.detail : '';
              return (
                <small key={paper.id} className="review-paper-item">
                  {[title, metaParts || detailText, fmtMoney(paper.totalPrice ?? paper.fee)].filter(Boolean).join(' · ')}
                </small>
              );
            }) : <p className="review-empty-note">ไม่มีรายการข้อสอบเก่า</p>}
          </dl>

          <section aria-label="หลักฐานการชำระเงิน">
          <h3>การชำระเงิน</h3>
          <dl>
            <Pair label="ค่าสมัคร" value={fmtMoney(selected.registrationFee)} />
            {Number(selected.pastPapersTotal || 0) > 0 ? (
              <Pair label="ข้อสอบเก่า" value={fmtMoney(selected.pastPapersTotal)} />
            ) : null}
            {Number(selected.nonRefundableAdjustment || 0) > 0 ? (
              <Pair label="ส่วนต่างที่ไม่คืน" value={fmtMoney(selected.nonRefundableAdjustment)} />
            ) : null}
            <Pair label="ยอดรวม" value={fmtMoney(expectedTransferAmount)} />
          </dl>

          {selected.status === 'pending' && selectedPayment?.status === 'confirmed' && !selected.slipIssue ? (
            <p className="info">
              {selected.batchId ? 'สลิปร่วมของกลุ่ม' : 'สลิปนี้'}ยืนยันแล้ว จึงแจ้งปัญหาสลิปไม่ได้
              {paymentRecords.some(payment => payment.status === 'pending') ? ' เลือกยอดที่ยังรอตรวจเพื่อแจ้งปัญหา' : ' ยังต้องตรวจใบสมัครนี้แยกต่างหาก'}
            </p>
          ) : null}

          {paymentRecords.length > 1 ? (
            <div className="switches" role="group" aria-label="เลือกหลักฐานการชำระเงินที่ต้องการตรวจสอบ">
              {paymentRecords.map((payment, index) => (
                <button
                  type="button"
                  key={payment.id}
                  aria-pressed={selectedPayment?.id === payment.id}
                  onClick={() => {
                    setSelectedPaymentId(payment.id);
                    setLoadedSlip(null);
                    setSlipLoadError('');
                  }}
                >
                  {index === paymentRecords.length - 1 ? 'ยอดแรก' : `ยอดเพิ่ม ${paymentRecords.length - 1 - index}`} · {fmtMoney(payment.expectedAmount)}
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            className="zoom-slip review-slip-preview"
            aria-label={`ขยายดูหลักฐานการชำระเงินของ ${selected.candidate}`}
            disabled={!selectedSlipDataUrl && !canOpenPdfDialog && backendEnabled}
            onClick={() => setZoom(true)}
          >
            {selectedSlipDataUrl && selectedSlipType.startsWith('image/') ? (
              <span className="review-slip-thumb-wrap">
                <img
                  key={selectedSlipKey}
                  className="review-slip-image"
                  onError={() => setSlipLoadError('เปิดรูปสลิปไม่ได้ โปรดตรวจสอบไฟล์หรือแจ้งปัญหาเพื่อขอภาพใหม่')}
                  src={selectedSlipDataUrl}
                  alt={`หลักฐานการชำระเงินโอนเงินของ ${selected.candidate}`}
                />
                <span className="review-slip-meta">
                  <strong>{selectedSlipFileName}</strong>
                  <small>{fmtMoney(expectedTransferAmount)} · แตะเพื่อขยาย</small>
                </span>
              </span>
            ) : isPdfSlip && (selectedSlipDataUrl || canOpenPdfDialog) ? (
              <span className="review-slip-pdf-card">
                <ReceiptText size={20} aria-hidden="true" />
                <span>
                  <strong>PDF · {selectedSlipFileName}</strong>
                  <small>{fmtMoney(expectedTransferAmount)} · เปิดดู PDF</small>
                </span>
              </span>
            ) : slipLoading ? (
              <span>กำลังโหลดหลักฐานการชำระเงิน…</span>
            ) : backendEnabled ? (
              <span>ไม่พบไฟล์หลักฐานการชำระเงินใน Portal</span>
            ) : (
              demoReceipt
            )}
            <ZoomIn size={19} aria-hidden="true" />
          </button>

          {slipLoadError ? <p className="issue-note" role="alert">{slipLoadError} <button type="button" onClick={() => setSlipRetry(n => n + 1)}>ลองใหม่</button></p> : null}
          </section>

          {zoom ? (
            <Popup
              title="หลักฐานการชำระเงิน"
              ariaLabel={`หลักฐานการชำระเงินของ ${selected.candidate}`}
              close={() => setZoom(false)}
              wide
            >
              {slipLoading ? (
                <p role="status">กำลังเปิดสลิป…</p>
              ) : slipLoadError ? (
                <p className="issue-note" role="alert">{slipLoadError} <button type="button" onClick={() => setSlipRetry(n => n + 1)}>ลองใหม่</button></p>
              ) : selectedSlipDataUrl && selectedSlipType.startsWith('image/') ? (
                <img
                  className="slip-img"
                  alt={`หลักฐานการชำระเงินของ ${selected.candidate}`}
                  src={selectedSlipDataUrl}
                />
              ) : selectedSlipDataUrl && isPdfSlip ? (
                <SlipPdf key={selectedSlipKey} source={selectedSlipDataUrl} fileName={selectedSlipFileName}
                  onViewed={() => setViewedPdf(selectedSlipKey)} />
              ) : backendEnabled ? (
                <p>ไม่พบไฟล์หลักฐานการชำระเงินใน Portal · ตรวจสอบข้อมูลไฟล์บน Google Drive</p>
              ) : (
                <DemoTransferSlip
                  application={selected}
                  amount={expectedTransferAmount}
                />
              )}
            </Popup>
          ) : null}

          <details>
            <summary>
              <History size={16} />
              ประวัติการแก้ไข · {(selected.changeHistory || []).length} ครั้ง
            </summary>
            {selected.changeHistory?.length ? selected.changeHistory.map((entry) => {
              const formattedChanges = (entry.changes || [])
                .map(formatChangeHistoryChange)
                .filter(Boolean);
              return (
                <article className="review-history-item" key={entry.id}>
                  <header>
                    <strong>{entry.editor}</strong>
                    <time dateTime={entry.at}>{formatChangeHistoryDateTime(entry.at)}</time>
                  </header>
                  {formattedChanges.length ? formattedChanges.map((change, index) => (
                    <div className="review-history-change" key={`${entry.id}-${index}`}>
                      <span className="review-history-label">{change.label}</span>
                      <div className="review-history-diff">
                        <div className="review-history-group review-history-before">
                          <span className="review-history-group-title">ก่อนแก้</span>
                          <ul className="review-history-list">
                            {change.beforeItems.map((item, itemIndex) => (
                              <li key={itemIndex}>- {item}</li>
                            ))}
                          </ul>
                        </div>
                        <div className="review-history-group review-history-after">
                          <span className="review-history-group-title">หลังแก้</span>
                          <ul className="review-history-list">
                            {change.afterItems.map((item, itemIndex) => (
                              <li key={itemIndex}>- {item}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )) : <p>ไม่มีรายละเอียดการเปลี่ยนแปลง</p>}
                </article>
              );
            }) : <p>ยังไม่มีการแก้ไข</p>}
          </details>

          {!backendEnabled ? (
            <p className="info">
              <Info size={16} />
              ข้อมูลตัวอย่าง การตรวจใบสมัครจะไม่ส่งอีเมลจริง
            </p>
          ) : null}

          <div className="review-actions">
            {selected.status === 'rejected' ? (
              <span className="review-status-summary">ไม่อนุมัติใบสมัครนี้</span>
            ) : selected.status === 'confirmed' && !pendingAdditionalPayment ? (
              <span className="review-status-summary">ยืนยันใบสมัครเรียบร้อยแล้ว</span>
            ) : selected.slipIssue ? (
              <>
                <span className="review-status-summary">รอหลักฐานการชำระเงินฉบับใหม่</span>
                {backendEnabled && selectedPayment?.status === 'slip_issue' && (
                  <>
                    <small className="w-full text-slate-600">การสร้างลิงก์ใหม่จะยกเลิกลิงก์เดิมของยอดนี้ทันที โดยไม่ส่งอีเมล</small>
                    <button type="button" className="btn primary" disabled={busy} onClick={createSlipLink}>
                      <Link2 size={16} />{busy ? 'กำลังสร้างลิงก์…' : 'สร้างลิงก์ใหม่'}
                    </button>
                  </>
                )}
                <button type="button" className="btn" onClick={() => openMode('rejected')}>
                  ปฏิเสธ
                </button>
              </>
            ) : (
              <>
                {selected.status !== 'confirmed' ? (
                  <button type="button" className="btn" onClick={() => openMode('rejected')}>
                    ปฏิเสธ
                  </button>
                ) : null}
                {selectedPayment?.status !== 'confirmed' ? (
                  <button type="button" className="btn" onClick={() => openMode('issue')}>
                    แจ้งปัญหา
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn primary"
                  disabled={!canApproveSlip || busy}
                  title={!hasLoadedSlip ? (isPdfSlip ? 'โปรดเปิดดู PDF ก่อนยืนยันสลิป' : 'กำลังโหลดหลักฐานการชำระเงิน') : undefined}
                  onClick={() => openMode('confirmed')}
                >
                  <Check size={16} />
                  {pendingAdditionalPayment ? 'ยืนยันยอดเพิ่ม' : 'ยืนยันสลิป'}
                </button>
              </>
            )}
          </div>

          {mode === 'link' && slipLink ? (
            <Popup title="ลิงก์แนบสลิปใหม่" close={closeMode}>
              <p>{selected.batchId ? 'สลิปร่วมของกลุ่ม ' + (selected.groupName || selected.school) : selected.candidate} · {fmtMoney(expectedTransferAmount)}</p>
              <p>ใช้ได้ครั้งเดียวภายใน 3 วัน หมดอายุ {formatChangeHistoryDateTime(slipLink.expiresAt)}<br />ระบบไม่ได้ส่งลิงก์ทางอีเมล</p>
              <textarea aria-label="ลิงก์แนบสลิปใหม่" readOnly rows={4} className="w-full resize-none rounded-lg border border-slate-300 p-3 text-sm"
                value={slipLink.replacementUrl} onFocus={event => event.target.select()} />
              <div className="tools">
                <button type="button" className="btn primary" onClick={copySlipLink}><Copy size={16} />คัดลอกลิงก์</button>
                <a className="btn" href={slipLink.replacementUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />เปิดเพื่อแนบสลิป</a>
              </div>
              {copyStatus && <p role="status">{copyStatus}</p>}
            </Popup>
          ) : mode === 'history' ? (
            <SlipHistory application={selected} backendEnabled={backendEnabled} close={closeMode} notify={notify} />
          ) : mode ? (
            <Popup title={confirmTitles[mode]} close={closeMode} busy={busy}>
              <form onSubmit={submitDecision}>
                <p>{selected.candidate} · {code}</p>
                {mode === 'confirmed' ? (
                  <p>ยืนยันยอดชำระ {fmtMoney(expectedTransferAmount)} หรือไม่</p>
                ) : (
                  <>
                    {mode === 'deleted' ? (
                      <p>นำใบสมัครออกจากรายการและคิวออกเลขสอบ Heat</p>
                    ) : null}
                    {mode === 'issue' && (
                      <p className="review-recipient">
                        {backendEnabled ? 'ระบบจะส่งลิงก์แก้ไขสลิปไปยัง' : 'ผู้รับตัวอย่าง (ไม่ส่งอีเมลจริง)'}
                        {selected.batchId ? 'อีเมลผู้ดำเนินการสมัคร' : 'อีเมลผู้สมัคร'}
                        <strong>{recipient || 'ไม่พบอีเมลผู้รับ'}</strong>
                      </p>
                    )}
                    {mode === 'issue' ? (
                      <div className="tools">
                        {ISSUE_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            className="btn small"
                            type="button"
                            onClick={() => setReason(preset)}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <label>
                      เหตุผล{mode === 'issue' ? '' : ' (ไม่บังคับ)'}
                      <textarea
                        required={mode === 'issue'}
                        maxLength={240}
                        value={reason}
                        placeholder={mode === 'deleted' ? 'เช่น สมัครซ้ำหรือผู้สมัครขอยกเลิก' : 'ระบุเหตุผลที่จะแจ้งผู้สมัคร'}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </label>
                  </>
                )}
                <div className="actions">
                  <button type="button" className="btn" disabled={busy} onClick={closeMode}>
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    disabled={busy || (mode === 'issue' && (!reason.trim() || !recipient))}
                    className={'btn ' + (mode === 'confirmed' ? 'primary' : 'danger')}
                  >
                    {busy
                      ? 'กำลังบันทึก…'
                      : mode === 'issue'
                        ? 'บันทึกปัญหา'
                        : confirmTitles[mode]}
                  </button>
                </div>
              </form>
            </Popup>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
