import { useId, useState } from "react";
import { FINAL_SHIRT_IMAGE_LABELS } from "../../../shared/finalShirts.js";
import { Button } from "../../components/ui/index.jsx";
import { readFileAsDataUrl } from "../applications/formUtils.js";

const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

export function RoundShirtImageUploader({ roundId, images = {}, onChange, notify }) {
  const [busyKind, setBusyKind] = useState("");
  const [error, setError] = useState("");
  const idPrefix = useId();

  async function upload(kind, file) {
    setError("");
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError("รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("ไฟล์ภาพต้องมีขนาดไม่เกิน 5 MB");
      return;
    }
    setBusyKind(kind);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(roundId)}/shirt-images/${kind}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mimeType: file.type, dataBase64: dataUrl.split(",")[1] || "" }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "อัปโหลดภาพไม่สำเร็จ");
      onChange({ ...images, [kind]: result.version });
      notify?.(`อัปโหลด${FINAL_SHIRT_IMAGE_LABELS[kind]}ของรอบนี้แล้ว`);
    } catch (uploadError) {
      setError(uploadError?.message || "อัปโหลดภาพไม่สำเร็จ");
    } finally {
      setBusyKind("");
    }
  }

  async function remove(kind) {
    setError("");
    setBusyKind(kind);
    try {
      const response = await fetch(`/api/admin/exams/${encodeURIComponent(roundId)}/shirt-images/${kind}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ลบภาพไม่สำเร็จ");
      const next = { ...images };
      delete next[kind];
      onChange(next);
      notify?.(`ลบ${FINAL_SHIRT_IMAGE_LABELS[kind]}แล้ว`);
    } catch (removeError) {
      setError(removeError?.message || "ลบภาพไม่สำเร็จ");
    } finally {
      setBusyKind("");
    }
  }

  return (
    <div className="grid min-w-0 gap-3 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3.5" aria-label="รูปตารางไซซ์เสื้อประจำรอบสอบ">
      <div className="grid gap-1">
        <strong className="text-sm font-semibold text-[#0f1b44]">รูปตารางไซซ์เสื้อและภาพตัวอย่างประจำรอบนี้</strong>
        <p className="m-0 text-xs text-[#5a6782]">ฟอร์มสมัครและหน้าแก้ไขไซซ์เสื้อของรอบนี้จะแสดงตารางไซซ์ที่อัปโหลดไว้ที่นี่ · รองรับ PNG, JPG, WebP ไม่เกิน 5 MB</p>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        {Object.entries(FINAL_SHIRT_IMAGE_LABELS).map(([kind, label]) => {
          const version = images?.[kind];
          const isBusy = busyKind === kind;
          const src = version ? `/api/exams/${encodeURIComponent(roundId)}/shirt-images/${kind}?v=${encodeURIComponent(version)}` : "";
          return (
            <div key={kind} className="grid min-w-0 gap-2.5 rounded-xl border border-[#dce4f5] bg-white p-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs font-semibold text-[#1d39a8]">{label}</strong>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${version ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                  {version ? "อัปโหลดแล้ว" : "ยังไม่มีภาพ"}
                </span>
              </div>
              {src ? (
                <img
                  src={src}
                  alt={label}
                  className="mx-auto h-36 w-full max-w-full rounded-lg border border-[#e8eef8] bg-[#f8fafe] object-contain p-1"
                />
              ) : (
                <div className="grid h-28 place-items-center rounded-lg border border-dashed border-[#d7e2f6] bg-[#f8fafe] text-xs text-[#64748b]">
                  ยังไม่ได้อัปโหลด{label}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor={`${idPrefix}-${kind}`}
                  className="button button-outline min-h-9 cursor-pointer px-3 text-xs"
                >
                  <span>{isBusy ? "กำลังอัปโหลด…" : version ? "เปลี่ยนรูป" : "อัปโหลดรูป"}</span>
                  <input
                    id={`${idPrefix}-${kind}`}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={Boolean(busyKind)}
                    aria-label={`อัปโหลด${label}`}
                    className="sr-only"
                    onChange={(event) => {
                      void upload(kind, event.target.files?.[0]);
                      event.target.value = "";
                    }}
                  />
                </label>
                {version ? (
                  <Button
                    variant="text"
                    icon="close"
                    disabled={Boolean(busyKind)}
                    onClick={() => remove(kind)}
                  >
                    ลบรูป
                  </Button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      {error ? <p className="m-0 text-xs font-semibold text-red-700" role="alert">{error}</p> : null}
    </div>
  );
}
