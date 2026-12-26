import { UploadProgress } from './UploadProgress.jsx';
import { optimizeRegistrationImage } from './registrationImage.js';
import { useId, useState } from 'react';
import { FINAL_SHIRT_SIZES } from '../../../shared/finalShirts.js';
import { HEAT_PHOTO_DESCRIPTION } from './applicationUtils.js';
import { readFileAsDataUrl } from './formUtils.js';
import { FinalShirtImages } from '../../components/FinalShirtImages.jsx';
import { Button, Icon } from '../../components/ui/index.jsx';
import { stageRegistrationFile } from '../../stagedFileSubmission.js';

export function CertificatePhotoForm({
  value,
  onChange,
  templatePublicationOptOut = false,
  onTemplatePublicationOptOutChange,
  images = {},
  roundId = '',
  required = true,
  isFinal = true,
  applicantLabel = '',
  shirtItems = [],
  onChangeShirtSize = null,
  storePhoto = null,
  uploadOnSelect = false,
  onBusyChange,
  previewUrl = "",
  errors = {},
}) {
  const uploadHintId = useId();
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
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
    onBusyChange?.(true);
    try {
      if (uploadOnSelect) {
        setProgress({ percent: 0 });
        file = await optimizeRegistrationImage(file, 'photo');
      }
      const stored = await storePhoto?.(file, setProgress);
      if (stored) {
        onChange(stored);
        return;
      }
      const data = await readFileAsDataUrl(file);
      const photo = { fileName: file.name, mimeType: file.type, dataBase64: data.split(',')[1] };
      if (uploadOnSelect) await stageRegistrationFile(photo, { ...photo, kind: 'photo', blob: file }, setProgress);
      onChange(photo);
    } catch (error) {
      setError(error.message || 'อ่านรูปภาพไม่สำเร็จ กรุณาเลือกไฟล์ใหม่');
    } finally {
      setProgress(null);
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  const inputClass = 'min-h-11 w-full min-w-0 rounded-lg border border-ocec-border bg-white px-3 text-base text-ocec-ink focus:border-ocec-brand focus:outline-2 focus:outline-offset-2 focus:outline-ocec-brand';


  return (
    <section
      className="final-certificate-photo-form student-photo-form grid min-w-0 gap-3 rounded-xl border border-ocec-border bg-white p-3 sm:p-4"
      aria-label={isFinal ? 'รูปนักเรียนและไซซ์เสื้อผู้สมัคร' : 'รูปนักเรียน (ไม่บังคับ)'}
    >
      <div className="grid gap-1">
        {applicantLabel ? (
          <h3 className="m-0 text-base font-bold text-ocec-ink [overflow-wrap:anywhere]">{applicantLabel}</h3>
        ) : (
          <h2 className="m-0 text-base font-bold text-ocec-ink [overflow-wrap:anywhere]">
            {isFinal ? 'รูปนักเรียนและไซซ์เสื้อผู้สมัคร' : 'รูปนักเรียน'}{' '}
            {required ? <span className="required-mark">*</span> : <span className="text-xs font-medium text-ocec-muted">(ไม่บังคับ)</span>}
          </h2>
        )}
        <p className="m-0 text-sm leading-relaxed text-ocec-muted">
          {isFinal ? 'แนบรูปสำหรับเกียรติบัตรและเลือกไซซ์เสื้อก่อนส่งใบสมัคร' : HEAT_PHOTO_DESCRIPTION}
        </p>
      </div>

      <div className={`min-w-0 rounded-xl border p-3 ${value ? 'border-ocec-border bg-ocec-background' : 'border-dashed border-ocec-accent bg-ocec-brand-soft'}`}>
        <UploadProgress progress={progress} label="รูปนักเรียน" />
        {value && <StudentPhotoPreview value={value} previewUrl={previewUrl} />}

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <label className={`relative flex min-h-12 min-w-0 cursor-pointer items-center gap-3 rounded-lg text-sm font-semibold text-ocec-brand focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ocec-brand has-[:disabled]:cursor-wait has-[:disabled]:opacity-70 ${value ? 'border border-ocec-border bg-white px-3 hover:border-ocec-accent' : 'w-full hover:bg-ocec-background'}`}>
            <span className={`grid shrink-0 place-items-center ${value ? 'size-5' : 'size-10 rounded-lg border border-ocec-border bg-white'}`}>
              <Icon name={value ? 'upload' : 'image'} size={value ? 17 : 20} />
            </span>
            <span className="min-w-0">
              <span className="block" aria-live="polite">{busy ? (uploadOnSelect ? 'กำลังอัปโหลดรูป…' : 'กำลังอ่านรูป…') : value ? 'เปลี่ยนรูป' : 'เลือกรูปนักเรียน'}</span>
              {!value ? <small id={uploadHintId} className="mt-0.5 block text-xs font-normal text-ocec-muted">JPG, PNG หรือ WebP · สูงสุด 10 MB</small> : null}
            </span>
            <input
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait"
              aria-label={isFinal ? "รูปสำหรับเกียรติบัตร" : "รูปนักเรียน"}
              aria-invalid={errors.photo ? true : undefined}
              aria-describedby={errors.photo ? "error-photo" : value ? undefined : uploadHintId}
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
          {value && !required ? (
            <Button variant="text" onClick={() => { setError(''); onChange(null); }} disabled={busy}>
              ลบรูป
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <p className="m-0 text-sm text-red-700" role="alert">{error}</p> : null}

      {errors.photo && <p id="error-photo" className="registration-error" role="alert">{errors.photo}</p>}
      <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-ocec-border bg-ocec-background p-3 text-sm font-medium leading-relaxed text-ocec-ink has-[:checked]:border-ocec-brand has-[:checked]:bg-ocec-brand-soft">
        <input
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-ocec-brand"
          checked={templatePublicationOptOut}
          onChange={(event) => onTemplatePublicationOptOutChange(event.target.checked)}
        />
        <span>ไม่ประสงค์ให้เผยแพร่เทมเพลตแสดงความยินดีของผู้สมัครบนหน้าแพลตฟอร์มสาธารณะ</span>
      </label>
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
                  aria-invalid={errors["shirt"+item.id] ? true : undefined}
                  aria-describedby={errors["shirt"+item.id] ? "shirt-"+item.id : undefined}
                  value={item.shirtSize || ''}
                  onChange={(event) => onChangeShirtSize(item.id, event.target.value)}
                >
                  <option value="">เลือกไซซ์เสื้อ</option>
                  {FINAL_SHIRT_SIZES.map((size) => (
                    <option key={size} value={size}>{size}</option>
                  ))}
                </select>
                {errors["shirt"+item.id] && <span id={"shirt-"+item.id} className="registration-error" role="alert">{errors["shirt"+item.id]}</span>}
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


export function StudentPhotoPreview({ value, previewUrl }) {
  return (
    <div className="mb-3 flex min-w-0 items-center gap-3">
      <img
        src={previewUrl || `data:${value.mimeType};base64,${value.dataBase64}`}
        alt="รูปนักเรียนที่เลือก"
        className="h-20 w-16 shrink-0 rounded-lg border border-ocec-border bg-white object-contain"
      />
      <div className="min-w-0">
        <span className="flex items-center gap-1 text-sm font-semibold text-ocec-brand" role="status">
          <Icon name="check" size={16} className="shrink-0" />
          แนบรูปแล้ว
        </span>
        <span className="mt-1 block text-sm text-ocec-muted-strong [overflow-wrap:anywhere]">{value.fileName}</span>
      </div>
    </div>
  );
}
