import { useEffect, useRef, useState } from "react";
import { Button, Icon } from "../../components/ui/index.jsx";

export const APPLICATION_STEPS = {
  source: 0,
  student: 1,
  competition: 2,
  papers: 3,
  payment: 4,
};

const stepLabels = ["รูปแบบสมัคร", "ข้อมูลผู้สมัคร", "รายการสอบ", "ข้อสอบเก่า", "ตรวจสอบและชำระเงิน"];

export function ApplicationProgress({ step, firstStep = APPLICATION_STEPS.source, skipPapers = false, focusOnMount = false }) {
  const progressRef = useRef(null);
  const previousStep = useRef(focusOnMount || step !== firstStep ? null : step);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    progressRef.current.focus({ preventScroll: true });
    progressRef.current.scrollIntoView({ block: "start", behavior: "instant" });
  }, [step]);

  const visibleSteps = stepLabels
    .map((label, position) => ({ label, position }))
    .filter(({ position }) => position >= firstStep && (!skipPapers || position !== APPLICATION_STEPS.papers));
  const currentStepIndex = Math.max(
    0,
    visibleSteps.findIndex((item) => item.position === step),
  );
  const currentLabel = visibleSteps[currentStepIndex]?.label || stepLabels[step] || "";

  return (
    <nav className="surface grid min-w-0 scroll-mt-24 gap-3 rounded-2xl p-4 outline-none sm:p-5" aria-label="ขั้นตอนการสมัคร" ref={progressRef} tabIndex={-1}>
      <p className="m-0 text-sm font-bold text-ocec-brand">ขั้นตอนที่ {currentStepIndex + 1} จาก {visibleSteps.length} <span className="text-ocec-ink">· {currentLabel}</span></p>
      <ol className="m-0 flex list-none gap-1.5 p-0 sm:gap-3">
        {visibleSteps.map(({ label, position }) => (
          <li key={label} className="grid min-w-0 flex-1 gap-2" aria-current={position === step ? "step" : undefined}>
            <span className={`h-1.5 rounded-full ${position === step ? "bg-ocec-brand" : position < step ? "bg-ocec-accent" : "bg-ocec-border"}`} aria-hidden="true" />
            <span className={`sr-only sm:not-sr-only sm:text-xs ${position === step ? "font-bold text-ocec-brand" : "text-ocec-muted"}`}>{label}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function useApplicationReview(step, setStep, { skipPapers = false } = {}) {
  const [editing, setEditing] = useState(false);

  return {
    editing,
    open(destination) {
      setEditing(true);
      setStep(destination);
    },
    advance() {
      if (editing) {
        setStep(APPLICATION_STEPS.payment);
        setEditing(false);
        return;
      }
      const next = step + 1;
      setStep(skipPapers && next === APPLICATION_STEPS.papers ? APPLICATION_STEPS.payment : next);
      setEditing(false);
    },
    back(firstStep = APPLICATION_STEPS.source) {
      const prev = step - 1;
      const target = skipPapers && prev === APPLICATION_STEPS.papers ? APPLICATION_STEPS.competition : prev;
      setStep(Math.max(firstStep, target));
    },
  };
}

const baht = (amount) => `฿${amount.toLocaleString()}`;

export function ApplicationStepTotal({ label, amount }) {
  return (
    <div className="application-step-total mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-lg bg-ocec-brand-soft px-3 py-2.5 text-sm text-ocec-brand" role="status" aria-label="ยอดในขั้นตอนนี้">
      <span>{label}</span>
      <strong className="whitespace-nowrap tabular-nums">{baht(amount)}</strong>
    </div>
  );
}

export function ApplicationReviewBlock({ title, onEdit, disabled, children }) {
  return (
    <div className="min-w-0 rounded-xl border border-ocec-border bg-white px-3 py-2 sm:px-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-bold text-ocec-ink">{title}</h3>
        <Button variant="text" ariaLabel={`แก้ไข${title}`} onClick={onEdit} disabled={disabled} className="min-h-11 shrink-0 px-2">แก้ไข</Button>
      </div>
      <div className="pb-2 text-sm leading-relaxed text-ocec-muted-strong [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

export function ApplicationPaymentTotals({ papers, registration, guest, total }) {
  return (
    <div className="payment-total-grid my-4 grid gap-2 rounded-xl border border-ocec-border bg-ocec-background p-3 text-sm tabular-nums" data-final-totals-summary={guest !== undefined || undefined}>
      <div className="flex justify-between gap-3"><span>ข้อสอบเก่า</span><strong>{baht(papers)}</strong></div>
      <div className="flex justify-between gap-3"><span>ค่าสมัครสอบ</span><strong>{baht(registration)}</strong></div>
      {guest !== undefined ? <div className="flex justify-between gap-3"><span>ผู้ติดตาม (Guest)</span><strong>{baht(guest)}</strong></div> : null}
      <div className="payment-total-grand flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg bg-ocec-brand-soft px-3 py-2 text-ocec-brand">
        <span className="font-semibold">ยอดที่ต้องชำระ</span><strong className="whitespace-nowrap text-lg">{baht(total)}</strong>
      </div>
    </div>
  );
}

export function ApplicationStepActions({ onBack, disabled = false, submitting = false, submitLabel = "ส่งใบสมัคร", last = false, editing = false, children }) {
  return (
    <div className="mt-5 border-t border-ocec-border pt-4">
      {children}
      <div className="flex items-stretch gap-2 sm:justify-between">
        {onBack ? <Button variant="outline" onClick={onBack} disabled={submitting} icon="arrow" className="min-h-11 shrink-0 [&_.ocec-icon]:rotate-180">ย้อนกลับ</Button> : null}
        <Button className="min-h-11 min-w-0 flex-1 whitespace-normal text-center sm:ml-auto sm:flex-none" type="submit" icon={submitting ? undefined : "arrow"} disabled={disabled || submitting}>
          {submitting ? "กำลังส่งใบสมัคร…" : last ? submitLabel : editing ? "กลับไปตรวจสอบ" : "ถัดไป"}
        </Button>
      </div>
    </div>
  );
}

const sourceOptions = [
  { value: "self", icon: "user", title: "สมัครแบบบุคคล", description: "สมัครสำหรับผู้เข้าสอบ 1 คน" },
  { value: "school", icon: "users", title: "สมัครแบบกลุ่ม", description: "สมัครร่วมกันได้มากกว่า 1 คน" },
];

export function ApplicationSourceStep({ value, onChange, onNext }) {
  return (
    <form className="surface form-surface registration-form rounded-2xl p-4 sm:p-5" onSubmit={(event) => { event.preventDefault(); if (value) onNext(); }}>
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <legend className="mb-3 text-lg font-bold text-ocec-ink">เลือกรูปแบบการสมัคร</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {sourceOptions.map((option) => (
            <label key={option.value} className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-ocec-border bg-white p-4 hover:border-ocec-accent focus-within:ring-2 focus-within:ring-ocec-accent has-[:checked]:border-ocec-brand has-[:checked]:bg-ocec-brand-soft">
              <input className="mt-2.5 shrink-0 accent-ocec-brand" type="radio" name="source" value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} required />
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-ocec-brand-soft text-ocec-brand"><Icon name={option.icon} size={18} /></span>
              <span className="min-w-0"><strong className="block text-sm text-ocec-ink">{option.title}</strong><small className="mt-1 block text-xs leading-relaxed text-ocec-muted">{option.description}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <ApplicationStepActions disabled={!value} />
    </form>
  );
}
