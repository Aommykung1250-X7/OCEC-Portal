import { useEffect, useState } from "react";
import { Button, CivilDateInput, Field, Icon } from "../../components/ui/index.jsx";
import { isCivilDate } from "../../examUtils.js";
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
            <p className="eyebrow m-0">หลังปิดรับสมัคร · ทางเลือกที่ 1</p>
            <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">เปิดรับสมัครต่อ · {exam.title} ({exam.round})</h3>
          </div>
          <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" onClick={onClose} />
        </div>
        <div className="rounded-xl border border-[#c9d8f5] bg-[#f5f8ff] p-3 text-xs leading-relaxed text-[#1e3570]">
          <strong>เปิดรับให้ผู้มีสิทธิ์ทั่วไปทั้งหมดอีกครั้ง</strong>
          <p className="m-0 mt-1">คำสั่งนี้จะเปิดหน้าสมัครสาธารณะให้ผู้มีสิทธิ์ทุกคนสมัครได้อีกครั้งจนถึงวันปิดรับใหม่ (หากต้องการเปิดเฉพาะผู้สมัครรายเดียวโดยหน้าสาธารณะยังปิดรับ ให้ใช้คำสั่ง “สร้างลิงก์สมัครชั่วคราว” แทน)</p>
        </div>
        <Field label="วันปิดรับสมัครใหม่ (เวลาไทย)" required>
          <CivilDateInput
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
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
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

  async function handleCreate(event) {
    event.preventDefault();
    setError("");
    setCreatedUrl("");
    if (!recipientName.trim()) { setError("กรุณากรอกชื่อผู้สมัคร"); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) { setError("กรุณากรอกอีเมลผู้สมัครให้ถูกต้อง"); return; }
    if (!isCivilDate(expiryDate) || !expiryTime) { setError("กรุณากำหนดวันและเวลาหมดอายุของลิงก์"); return; }
    const isoWithBangkokOffset = `${expiryDate}T${expiryTime}:00+07:00`;
    setCreating(true);
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(exam.id)}/temp-links`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recipientName: recipientName.trim(),
          recipientEmail: recipientEmail.trim(),
          expiresAt: isoWithBangkokOffset,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "สร้างลิงก์ไม่สำเร็จ");
      const fullUrl = new URL(result.path, window.location.origin).toString();
      setCreatedUrl(fullUrl);
      setRecipientName("");
      setRecipientEmail("");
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
            <p className="eyebrow m-0">หลังปิดรับสมัคร · ทางเลือกที่ 2</p>
            <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">สร้างลิงก์สมัครชั่วคราว · {exam.title} ({exam.round})</h3>
          </div>
          <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" onClick={onClose} />
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
          <strong>เปิดรับเฉพาะผู้สมัครรายนี้เท่านั้น</strong>
          <p className="m-0 mt-1">หน้าสมัครสาธารณะจะยังคงปิดรับสมัคร ลิงก์นี้ผูกกับอีเมลผู้สมัคร รายการ ปี และรอบสอบนี้ ใช้ส่งใบสมัครสำเร็จได้ 1 ครั้ง และสามารถยกเลิกได้ทุกเมื่อ (หากต้องการเปิดให้ผู้มีสิทธิ์ทั่วไปทั้งหมด ให้ใช้คำสั่ง “เปิดรับสมัครต่อ” แทน)</p>
        </div>

        <form className="grid gap-3 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3.5" onSubmit={handleCreate}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="ชื่อผู้สมัคร" required>
              <input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} placeholder="เช่น Nicha Srisawat" required />
            </Field>
            <Field label="อีเมลบัญชี Google ของผู้สมัคร" required>
              <input type="email" value={recipientEmail} onChange={(event) => setRecipientEmail(event.target.value)} placeholder="student@example.com" required />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="วันหมดอายุ (เวลาไทย)" required>
              <CivilDateInput value={expiryDate} onChange={(date) => setExpiry((current) => ({ ...current, expiryDate: date }))} required />
            </Field>
            <Field label="เวลาหมดอายุ (เวลาไทย)" required>
              <input type="time" value={expiryTime} onChange={(event) => { const time = event.target.value; setExpiry((current) => ({ ...current, expiryTime: time })); }} required />
            </Field>
          </div>
          {error ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{error}</p> : null}
          <div className="flex justify-end">
            <Button type="submit" icon="plus" disabled={creating}>{creating ? "กำลังสร้างลิงก์…" : "สร้างลิงก์สมัครชั่วคราว"}</Button>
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
                        <strong className="text-xs font-semibold text-[#0f1b44]">{link.recipientName}</strong>
                        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>{badge.label}</span>
                      </div>
                      <small className="text-xs text-[#5a6782] break-all">{link.recipientEmail} · หมดอายุ {fmtTime(link.expiresAt)}</small>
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

export function HeatExamNumberDialog({ exam, onGenerated, onClose, notify }) {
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
      setError(loadError?.message || "โหลดสรุปจำนวนผู้สมัครไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPreview();
  }, [exam.id]);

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
      setError(genError?.message || "สร้างเลขประจำตัวสอบไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="สร้างเลขประจำตัวสอบ Heat">
      <div className="grid max-h-[90dvh] w-full max-w-2xl gap-4 overflow-y-auto rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow m-0">ออกเลขประจำตัวสอบ Heat</p>
            <h3 className="m-0 mt-1 text-lg font-bold text-[#0f1b44]">{exam.title} · ปีการศึกษา {exam.year}</h3>
          </div>
          <Button variant="text" icon="close" ariaLabel="ปิดหน้าต่าง" onClick={onClose} />
        </div>

        <p className="m-0 text-xs leading-relaxed text-[#5a6782]">
          ระบบจะออกเลขประจำตัวสอบเฉพาะใบสมัครที่ส่งสำเร็จแล้วทุกสถานะ (รวมรอตรวจ สลิปมีปัญหา ยืนยันแล้ว และไม่อนุมัติ) ยกเว้นฉบับร่างและใบสมัครที่แอดมินลบออก โดยคงเลขเดิมไว้และออกเพิ่มเฉพาะรายการที่ยังไม่มีเลข
        </p>

        {loading ? (
          <p className="m-0 text-xs text-[#5a6782]">กำลังคำนวณยอดผู้สมัครแยกตามศูนย์สอบ…</p>
        ) : preview ? (
          <>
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

            {preview.centers.length ? (
              <div className="overflow-x-auto rounded-xl border border-[#e2e8f4]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#dce4f5] bg-[#f5f8ff] text-[#3d4f70]">
                      <th className="px-3 py-2 font-semibold">ศูนย์สอบ</th>
                      <th className="px-3 py-2 text-right font-semibold">ส่งแล้ว</th>
                      <th className="px-3 py-2 text-right font-semibold">มีเลขแล้ว</th>
                      <th className="px-3 py-2 text-right font-semibold">จะออกเพิ่ม</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.centers.map((center) => (
                      <tr key={center.centerId} className="border-b border-[#e8eef8] last:border-b-0">
                        <td className="px-3 py-2 font-medium text-[#0f1b44]">{center.centerCode} · {center.centerName}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{center.submitted}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#5a6782]">{center.alreadyAssigned}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-[#1d39a8]">{center.toAssign}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="m-0 rounded-xl border border-dashed border-[#dce4f5] bg-[#f8fafe] p-3 text-xs text-[#5a6782]">ยังไม่มีใบสมัครที่ส่งเข้าในรอบนี้</p>
            )}
          </>
        ) : null}

        {result ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900" role="status">
            ออกเลขประจำตัวสอบสำเร็จ {result.assigned} รายการ · มีเลขเดิมอยู่แล้ว {result.alreadyAssigned} รายการ
            {result.renameJobsQueued ? ` · ส่งคำสั่งเปลี่ยนชื่อรูปใน Google Drive ${result.renameJobsQueued} รายการเข้าคิวแล้ว` : ""}
          </div>
        ) : null}
        {error ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{error}</p> : null}

        <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8eef8] pt-3">
          <Button variant="outline" onClick={onClose} disabled={submitting}>ปิด</Button>
          <Button icon="check" disabled={submitting || loading || !preview?.roundClosed} onClick={confirmGenerate}>
            {submitting ? "กำลังสร้างเลขประจำตัวสอบ…" : preview?.toAssign ? `ยืนยันออกเลขเพิ่ม ${preview.toAssign} ราย` : "ยืนยันตรวจสอบและออกเลข"}
          </Button>
        </div>
      </div>
    </div>
  );
}
