import { formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { useEffect, useState } from "react";
import { Button, CivilDateInput, Field, Icon } from "../../components/ui/index.jsx";
import { getExamRoundType, isCivilDate } from "../../examUtils.js";
import { getBangkokTodayISO } from "../../../shared/roundLifecycle.js";

export function ReopenRoundDialog({ exam, onConfirm, onClose, busy = false }) {
  const today = getBangkokTodayISO();
  const [newCloseDate, setNewCloseDate] = useState(exam.closeDate && exam.closeDate >= today ? exam.closeDate : today);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    if (!isCivilDate(newCloseDate) || newCloseDate < today) {
      setError("กรุณากำหนดวันปิดรับสมัครใหม่ตั้งแต่วันนี้เป็นต้นไป");
      return;
    }
    setError("");
    const ok = await onConfirm(exam.id, newCloseDate);
    if (ok) onClose();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="เปิดรับสมัครต่อ">
      <form className="grid w-full max-w-lg gap-4 rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl" onSubmit={submit}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">เปิดรับสมัครต่อ · {exam.title} ({exam.round})</h3>
          </div>
          <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" onClick={onClose} />
        </div>
        <div className="rounded-xl border border-[#c9d8f5] bg-[#f5f8ff] p-3 text-xs leading-relaxed text-[#1e3570]">
          <strong>เปิดรับให้ผู้มีสิทธิ์ทั่วไปทั้งหมดอีกครั้ง</strong>
          <p className="m-0 mt-1">เปิดให้ผู้มีสิทธิ์ทุกคนสมัครได้จนถึงวันปิดรับใหม่</p>
        </div>
        <Field label="วันปิดรับสมัครใหม่ (เวลาไทย)" required>
          <CivilDateInput calendarOnly className="h-11 w-full rounded-xl border border-[#d7e0ee] bg-white px-3 text-ocec-ink"
            min={today}
            value={newCloseDate}
            onChange={(date) => { setNewCloseDate(date); setError(""); }}
            required
          />
        </Field>
        {error ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8eef8] pt-3">
          <Button variant="outline" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button type="submit" icon="check" disabled={busy}>{busy ? "กำลังเปิดรับ…" : "ยืนยันเปิดรับสมัครต่อ"}</Button>
        </div>
      </form>
    </div>
  );
}

const LINK_STATUS_META = {
  active: { label: "ใช้งานได้", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  used: { label: "ใช้ส่งใบสมัครแล้ว", cls: "bg-blue-50 text-blue-800 border-blue-200" },
  expired: { label: "หมดอายุแล้ว", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  revoked: { label: "ยกเลิกแล้ว", cls: "bg-rose-50 text-rose-800 border-rose-200" },
};

export function TempLinkManagerDialog({ exam, onClose, notify }) {
  const defaultExpiry = () => {
    const dt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(dt).replace(" ", "T");
  };

  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState("");
  const type = getExamRoundType(exam);
  const final = type !== "HEAT";
  const [examNo, setExamNo] = useState("");
  const [preview, setPreview] = useState(null);
  const [{ expiryDate, expiryTime }, setExpiry] = useState(() => {
    const [date, time] = defaultExpiry().split("T");
    return { expiryDate: date, expiryTime: time };
  });
  const [createdUrl, setCreatedUrl] = useState("");
  const [error, setError] = useState("");

  async function loadLinks() {
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/temp-links`, { credentials: "same-origin" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "โหลดรายการลิงก์ไม่สำเร็จ");
      setLinks(result.links || []);
    } catch (loadError) {
      setError(loadError?.message || "โหลดรายการลิงก์ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLinks();
  }, [exam.id]);

  async function checkNumber() {
    if (!examNo.trim() || creating) return;
    setCreating(true);
    setPreview(null);
    setCreatedUrl("");
    setError("");
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/temp-links/preview`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ examNo: examNo.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "ตรวจสอบเลขสอบไม่สำเร็จ");
      setPreview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleCreate(event) {
    event.preventDefault();
    setError("");
    setCreatedUrl("");
    if (final && !preview?.eligible) return checkNumber();
    if (!isCivilDate(expiryDate) || !expiryTime) { setError("กรุณากำหนดวันและเวลาหมดอายุของลิงก์"); return; }
    const isoWithBangkokOffset = `${expiryDate}T${expiryTime}:00+07:00`;
    setCreating(true);
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/temp-links`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(final && { recipientName: preview.name.trim(), examNo: examNo.trim(), sourceResultRightId: preview.sourceResultRightId,
            sourceResultVersionId: preview.sourceResultVersionId }),
          expiresAt: isoWithBangkokOffset,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "สร้างลิงก์ไม่สำเร็จ");
      const fullUrl = new URL(result.path, window.location.origin).toString();
      setCreatedUrl(fullUrl);
      setPreview(null);
      setExamNo("");
      notify?.("สร้างลิงก์สมัครชั่วคราวแล้ว");
      await loadLinks();
    } catch (createError) {
      setError(createError?.message || "สร้างลิงก์ไม่สำเร็จ");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(linkId) {
    setRevokingId(linkId);
    setError("");
    try {
      const response = await fetch(`/api/admin/temp-links/${encodeURIComponent(linkId)}/revoke`, {
        method: "POST",
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ยกเลิกลิงก์ไม่สำเร็จ");
      notify?.("ยกเลิกลิงก์สมัครชั่วคราวแล้ว");
      await loadLinks();
    } catch (revokeError) {
      setError(revokeError?.message || "ยกเลิกลิงก์ไม่สำเร็จ");
    } finally {
      setRevokingId("");
    }
  }

  async function copyUrl() {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      notify?.("คัดลอกลิงก์สมัครชั่วคราวแล้ว");
    } catch {
      notify?.("ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาคัดลอกลิงก์จากช่องด้านบน");
    }
  }

  const fmtTime = (iso) => iso
    ? new Intl.DateTimeFormat("th-TH", { calendar: "gregory", dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(iso))
    : "—";

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="สร้างลิงก์สมัครชั่วคราว">
      <div className="grid max-h-[90dvh] w-full max-w-2xl gap-4 overflow-y-auto rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">สร้างลิงก์สมัครชั่วคราว · {exam.title} ({exam.round})</h3>
          </div>
          <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" onClick={onClose} />
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
          <strong>ลิงก์สำหรับสมัครรอบนี้ได้ครั้งเดียว</strong>
          <p className="m-0 mt-1">ผู้ใช้ต้องเข้าสู่ระบบ ลิงก์ไม่ผูกกับอีเมล โปรดส่งให้ผู้สมัครโดยตรง</p>
        </div>

        <form className="grid gap-3 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3.5" onSubmit={handleCreate}>
          {final && <>
            <Field label={`เลขประจำตัวสอบ ${type === "FINAL_X" ? "FINAL" : "HEAT"}`} required>
              <input type="text" maxLength={120} value={examNo} disabled={creating} required
                onChange={event => { setExamNo(event.target.value); setPreview(null); setError(""); setCreatedUrl(""); }} />
            </Field>
            <Button variant="outline" disabled={!examNo.trim() || creating} onClick={checkNumber}>ตรวจสอบผลสอบ</Button>
            {preview && <div role="status" className="rounded-xl border border-ocec-border bg-white p-3 text-sm">
              <strong>{preview.name}</strong>
              <p>{preview.grade} · {preview.competition} · {preview.sourceRound} {formatGregorianCompetitionYear(preview.year)}</p>
              <p>รางวัล {preview.award || "—"}</p>
              <strong>{preview.eligible ? "ผ่านเกณฑ์และยังไม่ได้ใช้สิทธิ์" : "ไม่มีสิทธิ์สมัครหรือใช้สิทธิ์แล้ว"}</strong>
            </div>}
          </>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="วันหมดอายุ (เวลาไทย)" required>
              <CivilDateInput calendarOnly className="h-11 w-full rounded-xl border border-[#d7e0ee] bg-white px-3 text-ocec-ink" value={expiryDate} onChange={(date) => setExpiry((current) => ({ ...current, expiryDate: date }))} required />
            </Field>
            <Field label="เวลาหมดอายุ (เวลาไทย)" required>
              <input type="time" value={expiryTime} onChange={(event) => { const time = event.target.value; setExpiry((current) => ({ ...current, expiryTime: time })); }} required />
            </Field>
          </div>
          {error ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{error}</p> : null}
          <div className="flex justify-end">
            <Button type="submit" icon="plus" disabled={creating || (final && !preview?.eligible)}>{creating ? "กำลังดำเนินการ…" : final ? "ยืนยันและสร้างลิงก์เฉพาะผู้สมัคร" : "สร้างลิงก์สมัครชั่วคราว"}</Button>
          </div>
        </form>

        {createdUrl ? (
          <div className="grid gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3.5">
            <strong className="text-xs font-bold text-emerald-900">สร้างลิงก์สำเร็จ (แสดงครั้งเดียว โปรดคัดลอกส่งให้ผู้สมัคร)</strong>
            <div className="flex flex-wrap items-center gap-2">
              <input className="min-w-0 flex-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-2 text-xs font-mono text-[#0f1b44]" readOnly value={createdUrl} aria-label="ลิงก์สมัครชั่วคราวที่สร้าง" />
              <Button variant="outline" icon="copy" onClick={copyUrl}>คัดลอกลิงก์</Button>
            </div>
          </div>
        ) : null}

        <div className="grid gap-2">
          <strong className="text-sm font-semibold text-[#0f1b44]">รายการลิงก์ของรอบนี้ ({links.length})</strong>
          {loading ? (
            <p className="m-0 text-xs text-[#5a6782]">กำลังโหลดรายการลิงก์…</p>
          ) : links.length ? (
            <div className="grid gap-2">
              {links.map((link) => {
                const badge = LINK_STATUS_META[link.status] || LINK_STATUS_META.expired;
                return (
                  <div key={link.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e2e8f4] bg-white px-3 py-2.5">
                    <div className="grid min-w-0 gap-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-xs font-semibold text-[#0f1b44]">{link.recipientName || `ลิงก์ #${link.id.slice(0, 8)}`}</strong>
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>{badge.label}</span>
                      </div>
                      <small className="text-xs text-[#5a6782] break-all">{link.recipientEmail && link.recipientEmail + " · "}หมดอายุ {fmtTime(link.expiresAt)}</small>
                    </div>
                    {link.status === "active" ? (
                      <Button variant="outline" disabled={revokingId === link.id} onClick={() => handleRevoke(link.id)}>
                        {revokingId === link.id ? "กำลังยกเลิก…" : "ยกเลิกลิงก์"}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="m-0 rounded-xl border border-dashed border-[#dce4f5] bg-[#f8fafe] p-3 text-xs text-[#5a6782]">ยังไม่มีลิงก์สมัครชั่วคราวสำหรับรอบสอบนี้</p>
          )}
        </div>
      </div>
    </div>
  );
}

const submissionTime = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
  timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'medium',
});

function applicantType(row) {
  return row.source === 'school' ? 'กลุ่ม' : 'รายบุคคล';
}

function NumberingApplicants({ preview, onRemove, disabled }) {
  if (!preview.applicants.length) return <p>ยังไม่มีใบสมัครในรอบนี้</p>;
  return (
    <>
      {preview.duplicateCount > 0 ? (
        <p className="m-0 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950" role="status">
          <strong>พบชื่อซ้ำ {preview.duplicateCount} ใบสมัคร</strong> · ตรวจสอบว่าเป็นคนเดียวกันก่อนกด × ที่ใบสมัครที่ต้องการลบ เหลือไว้ชื่อละ 1 ใบ
        </p>
      ) : <p className="m-0 text-sm font-semibold text-emerald-800">ไม่พบชื่อซ้ำ</p>}
      <div className="min-h-36 min-w-0 overflow-auto rounded-xl border border-slate-200" tabIndex={0} role="region" aria-label="รายชื่อผู้สมัคร">
        <table className="min-w-[810px] w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 text-[#324569]">
            <tr>{['วันและเวลาสมัคร', 'ชื่อ', 'นามสกุล', 'ประเภทการสมัคร', 'ชั้น / ศูนย์สอบ', 'เลขประจำตัวสอบ', ''].map(label =>
              <th key={label} className="whitespace-nowrap px-3 py-3 font-semibold">{label}</th>)}</tr>
          </thead>
          <tbody>
            {preview.applicants.map(row => (
              <tr key={row.applicationId} className={row.duplicate ? 'bg-amber-50' : 'bg-white'}>
                <td className="border-t border-slate-200 px-3 py-2 tabular-nums">
                  {submissionTime.format(new Date(row.submittedAt))}
                  <small className="block text-slate-500">{row.applicationId.slice(0,8).toUpperCase()}</small>
                </td>
                <td className="border-t border-slate-200 px-3 py-2 font-semibold">{row.firstName}
                  {row.duplicate && <small className="block text-amber-800">ชื่อซ้ำ</small>}
                </td>
                <td className="border-t border-slate-200 px-3 py-2">{row.lastName}</td>
                <td className="border-t border-slate-200 px-3 py-2">{applicantType(row)}
                  <small className="block text-slate-600">{row.school}</small>
                </td>
                <td className="border-t border-slate-200 px-3 py-2">{row.grade}<small className="block text-slate-600">{row.center}</small></td>
                <td className="border-t border-slate-200 px-3 py-2">{row.examNumber || '—'}</td>
                <td className="sticky right-0 border-t border-slate-200 bg-inherit px-2 py-1">
                  {row.duplicate && <button type="button" disabled={disabled} title="ลบใบสมัครซ้ำ"
                    className="grid size-10 cursor-pointer place-items-center rounded-full text-red-700 hover:bg-red-100"
                    aria-label={`ลบใบสมัคร ${row.firstName} ${row.lastName} ${row.applicationId.slice(0,8)}`}
                    onClick={() => onRemove(row)}><Icon name="close" size={19} /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function HeatExamNumberDialog({ exam, onGenerated, onClose, notify }) {
  const [removing, setRemoving] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  async function loadPreview() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/exam-numbers/preview`, { credentials: "same-origin" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "โหลดสรุปจำนวนผู้สมัครไม่สำเร็จ");
      setPreview(data);
    } catch (loadError) {
      setPreview(null);
      setError(loadError?.message || "โหลดสรุปจำนวนผู้สมัครไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPreview();
  }, [exam.id]);

  async function removeDuplicate() {
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/exam-numbers/duplicates/${removing.applicationId}`, {
        method: "DELETE", headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true, version: removing.version }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "ลบใบสมัครไม่สำเร็จ");
      setResult(null);
      notify?.(data.sheetRows ? `ลบใบสมัครแล้ว บันทึก ${data.sheetRows} แถวไว้ลบจาก Google Sheets หลังออกเลขประจำตัวสอบ` : "ลบใบสมัครแล้ว");
      await loadPreview();
    } catch (err) {
      await loadPreview();
      setError(err.message);
    } finally {
      setRemoving(null);
      setSubmitting(false);
    }
  }

  async function confirmGenerate() {
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/exam-numbers`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "สร้างเลขประจำตัวสอบไม่สำเร็จ");
      setResult(data);
      notify?.(`ออกเลขประจำตัวสอบสำเร็จ ${data.assigned} รายการ (มีเลขเดิม ${data.alreadyAssigned} รายการ)`);
      await loadPreview();
      onGenerated?.(data);
    } catch (genError) {
      await loadPreview();
      setError(genError?.message || "สร้างเลขประจำตัวสอบไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid grid-cols-1 place-items-center bg-slate-950/55 p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="ตรวจสอบข้อมูลก่อนออกเลขประจำตัวสอบ">
      <div className="flex max-h-[94dvh] min-w-0 w-full max-w-6xl flex-col gap-3 overflow-y-auto rounded-2xl border border-[#e2e8f4] bg-white p-3 sm:p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow m-0">ตรวจสอบข้อมูลก่อนออกเลขประจำตัวสอบ Heat</p>
            <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">{exam.title} · ปีการศึกษา {formatGregorianCompetitionYear(exam.year)}</h3>
          </div>
          <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" disabled={submitting} onClick={onClose} />
        </div>

        {removing ? (
          <div role="alertdialog" aria-label="ยืนยันลบใบสมัครถาวร" className="grid gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-950">
            <strong className="text-base">ลบใบสมัครของ {removing.firstName} {removing.lastName} ถาวรหรือไม่</strong>
            <div>{submissionTime.format(new Date(removing.submittedAt))} · {applicantType(removing)} · {removing.school} · {removing.grade} · {removing.center}</div>
            <div className="break-all">เลขใบสมัคร {removing.applicationId}</div>
            <div>ระบบจะลบทั้งใบสมัครทันที รวม {removing.exams.length} รายการสอบ กู้คืนไม่ได้</div>
            <div>ระบบจะทยอยลบแถวที่เกี่ยวข้องใน Google Sheets หลังออกเลขประจำตัวสอบของรอบนี้สำเร็จ</div>
            <strong>{removing.exams.join(' · ')}</strong>
            {removing.examNumber && <div>เลขประจำตัวสอบ {removing.examNumber} จะถูกยกเลิก</div>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={submitting} onClick={() => setRemoving(null)}>ยกเลิก</Button>
              <Button className="!bg-red-700 !text-white" disabled={submitting} onClick={removeDuplicate}>
                {submitting ? 'กำลังลบ…' : 'ยืนยันลบถาวร'}
              </Button>
            </div>
          </div>
        ) : (<>
        {loading ? (
          <p className="m-0 text-xs text-[#5a6782]">กำลังนับผู้สมัคร…</p>
        ) : preview ? (
          <>
            {(preview.sheetDeletion?.deferred > 0 || preview.sheetDeletion?.pending > 0 || preview.sheetDeletion?.failed > 0) && (
              <div role="status" className="notice notice-amber flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong>การลบแถวใน Google Sheets ของรอบนี้</strong>
                  {preview.sheetDeletion.deferred > 0 && <div>รอออกเลขประจำตัวสอบ {preview.sheetDeletion.deferred} แถว</div>}
                  {preview.sheetDeletion.pending > 0 && <div>รอลบหรือกำลังลบเบื้องหลัง {preview.sheetDeletion.pending} แถว ปิดหน้าต่างนี้ได้</div>}
                  {preview.sheetDeletion.failed > 0 && <div>ลบไม่สำเร็จ {preview.sheetDeletion.failed} รายการ ดูสาเหตุได้ที่ประวัติการดำเนินการในหน้า Google Sheets</div>}
                </div>
                <Button variant="outline" disabled={submitting} onClick={loadPreview}>อัปเดตสถานะ</Button>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3">
                <span className="block text-[11px] text-[#5a6782]">ส่งใบสมัครแล้ว</span>
                <strong className="mt-0.5 block text-lg font-bold text-[#0f1b44]">{preview.totalSubmitted} ราย</strong>
              </div>
              <div className="rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3">
                <span className="block text-[11px] text-[#5a6782]">มีเลขแล้ว</span>
                <strong className="mt-0.5 block text-lg font-bold text-[#1d39a8]">{preview.alreadyAssigned} ราย</strong>
              </div>
              <div className="rounded-xl border border-[#c9d8f5] bg-[#eef3fc] p-3">
                <span className="block text-[11px] text-[#1e3570]">จะออกเลขเพิ่ม</span>
                <strong className="mt-0.5 block text-lg font-bold text-[#1d39a8]">{preview.toAssign} ราย</strong>
              </div>
            </div>

            <NumberingApplicants preview={preview} disabled={submitting || !preview.roundClosed} onRemove={setRemoving} />
            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer">สรุปตามศูนย์สอบ ({preview.centers.length})</summary>
              {preview.centers.map(center => <p key={center.centerId}>{center.centerCode} · {center.centerName} · ส่งแล้ว {center.submitted} · มีเลขแล้ว {center.alreadyAssigned} · จะออกเพิ่ม {center.toAssign}</p>)}
            </details>
          </>
        ) : null}

        {result ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900" role="status">
            ออกเลขประจำตัวสอบสำเร็จ {result.assigned} รายการ · มีเลขเดิมอยู่แล้ว {result.alreadyAssigned} รายการ
            {result.sheetDeletesQueued > 0 && <div>ส่งงานลบ Google Sheets เข้าคิวแล้ว {result.sheetDeletesQueued} แถว</div>}
            {result.renameJobsQueued ? ` · ส่งคำสั่งเปลี่ยนชื่อรูปใน Google Drive ${result.renameJobsQueued} รายการเข้าคิวแล้ว` : ""}
          </div>
        ) : null}
        {error ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{error}</p> : null}

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8eef8] pt-3">
          <Button variant="outline" onClick={onClose} disabled={submitting}>ปิด</Button>
          <Button icon="check" disabled={submitting || loading || !preview?.roundClosed || (!preview.toAssign && !preview.sheetDeletion?.deferred) || preview.duplicateCount > 0} onClick={confirmGenerate}>
            {submitting ? "กำลังออกเลข…" : "ออกเลขประจำตัวสอบ"}
          </Button>
        </div>
        </>)}
      </div>
    </div>
  );
}
