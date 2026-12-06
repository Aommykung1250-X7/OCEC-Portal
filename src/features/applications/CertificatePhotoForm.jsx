import { useState } from 'react';
import { FINAL_SHIRT_SIZES } from '../../../shared/finalShirts.js';
import { readFileAsDataUrl } from './formUtils.js';
import { FinalShirtImages } from '../../components/FinalShirtImages.jsx';
import { Button } from '../../components/ui/index.jsx';

export function CertificatePhotoForm({
  value,
  onChange,
  images = {},
  roundId = '',
  required = true,
  isFinal = true,
  applicantLabel = '',
  shirtItems = [],
  onChangeShirtSize = null,
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function choose(file) {
    setError('');
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('รองรับรูป JPG, PNG และ WebP เท่านั้น');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('รูปต้องมีขนาดไม่เกิน 10 MB');
      return;
    }
    setBusy(true);
    try {
      const data = await readFileAsDataUrl(file);
      onChange({ fileName: file.name, mimeType: file.type, dataBase64: data.split(',')[1] });
    } catch {
      setError('อ่านรูปภาพไม่สำเร็จ กรุณาเลือกไฟล์ใหม่');
    } finally {
      setBusy(false);
    }
  }

  const inputClass = 'min-h-11 w-full min-w-0 rounded-lg border border-ocec-border bg-white px-3 text-base text-ocec-ink focus:border-ocec-brand focus:outline-2 focus:outline-offset-2 focus:outline-ocec-brand';
  const headingSuffix = applicantLabel ? ` · ${applicantLabel}` : '';

  return (
    <section
      className="final-certificate-photo-form student-photo-form grid min-w-0 gap-3 rounded-xl border border-ocec-border bg-white p-3 sm:p-4"
      aria-label={isFinal ? 'รูปนักเรียนและไซซ์เสื้อผู้สมัคร' : 'รูปนักเรียน (ไม่บังคับ)'}
    >
      <div className="grid gap-1">
        <h2 className="m-0 text-base font-semibold text-ocec-brand">
          {isFinal ? `รูปนักเรียนและไซซ์เสื้อผู้สมัคร${headingSuffix}` : `รูปนักเรียน${headingSuffix}`}{' '}
          {required ? <span className="required-mark">*</span> : <span className="text-xs font-medium text-ocec-muted">(ไม่บังคับ)</span>}
        </h2>
        <p className="m-0 text-sm leading-relaxed text-ocec-muted">
          {isFinal
            ? 'ต้องแนบรูปนักเรียนและเลือกไซซ์เสื้อของผู้สมัครก่อนส่งใบสมัคร Final / Final X · รองรับ JPG, PNG หรือ WebP ไม่เกิน 10 MB'
            : 'สามารถแนบรูปนักเรียนล่วงหน้าสำหรับเกียรติบัตรได้ตามสมัครใจ (ส่งใบสมัครได้แม้ยังไม่มีรูป) · รองรับ JPG, PNG หรือ WebP ไม่เกิน 10 MB'}
        </p>
      </div>

      {value ? (
        <div className="grid justify-items-center gap-2 rounded-lg border border-ocec-border bg-ocec-background p-3">
          <img
            src={`data:${value.mimeType};base64,${value.dataBase64}`}
            alt="รูปนักเรียนที่เลือก"
            className="mx-auto h-40 w-full max-w-full rounded-lg object-contain"
          />
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-ocec-muted">
            <span className="break-all font-medium text-ocec-ink">{value.fileName}</span>
            {!required ? (
              <Button variant="text" icon="close" onClick={() => onChange(null)}>
                ลบรูป
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <label className="grid min-w-0 gap-2 text-sm font-semibold text-ocec-brand">
        <span>
          {busy
            ? 'กำลังอ่านรูป…'
            : value
              ? 'เปลี่ยนรูปนักเรียน'
              : required
                ? 'เลือกรูปนักเรียน (จำเป็น)'
                : 'เลือกรูปนักเรียน (ไม่บังคับ)'}
        </span>
        <input
          className="min-h-11 w-full min-w-0 rounded-lg border border-ocec-border bg-ocec-background p-2 text-base"
          aria-label="รูปสำหรับเกียรติบัตร"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          required={required && !value}
          disabled={busy}
          onChange={(event) => {
            void choose(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </label>

      {error ? <p className="m-0 text-sm text-red-700" role="alert">{error}</p> : null}

      {isFinal && shirtItems.length > 0 && typeof onChangeShirtSize === 'function' ? (
        <div className="grid min-w-0 gap-3 border-t border-ocec-border pt-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {shirtItems.map((item) => (
              <label key={item.id} className="grid min-w-0 gap-1.5 text-sm font-semibold text-ocec-brand">
                <span>
                  ไซซ์เสื้อผู้สมัคร {item.label} <span className="required-mark">*</span>
                </span>
                <select
                  aria-label={`ไซซ์เสื้อผู้สมัคร ${item.label}`}
                  className={inputClass}
                  required
                  value={item.shirtSize || ''}
                  onChange={(event) => onChangeShirtSize(item.id, event.target.value)}
                >
                  <option value="">เลือกไซซ์เสื้อ</option>
                  {FINAL_SHIRT_SIZES.map((size) => (
                    <option key={size} value={size}>{size}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {shirtItems.map((item) => (
            item.shirtImages && Object.keys(item.shirtImages).length > 0
              ? <FinalShirtImages key={`chart-${item.id}`} roundId={item.useGlobalFallback ? '' : item.roundId} images={item.shirtImages} />
              : null
          ))}
        </div>
      ) : null}

      {isFinal && (!shirtItems.length || shirtItems.every((item) => !item.shirtImages || !Object.keys(item.shirtImages).length)) && images && Object.keys(images).length > 0 ? (
        <FinalShirtImages roundId={roundId} images={images} />
      ) : null}
    </section>
  );
}
