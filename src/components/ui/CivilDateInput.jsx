import { useId, useLayoutEffect, useRef, useState } from "react";
import { getBangkokTodayISO } from "../../../shared/roundLifecycle.js";
import { isCivilDate, formatCivilDateInput, parseCivilDateInput } from "../../examUtils.js";

const monthNames = Array.from({ length: 12 }, (_, month) =>
  new Intl.DateTimeFormat("th-TH", { month: "long", calendar: "gregory", timeZone: "UTC" })
    .format(new Date(Date.UTC(2000, month, 1))));
const weekdays = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const calendarButton = "grid min-h-10 min-w-0 place-items-center rounded-lg border border-ocec-border bg-white px-2 text-sm text-ocec-ink focus-visible:outline-2 focus-visible:outline-ocec-brand";

export function CivilDateInput({ value = "", onChange, min, max, className, calendarOnly = false, clearable = false, triggerRef, ...inputProps }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const headingId = useId();
  const valueId = useId();
  const [view, setView] = useState(() => {
    const [year, month] = getBangkokTodayISO().split("-").map(Number);
    return { year, month: month - 1 };
  });
  const invalid = value && (!isCivilDate(value) || (min && value < min) || (max && value > max));

  useLayoutEffect(() => {
    input.current?.setCustomValidity(invalid ? "กรุณากรอกวันที่ให้ถูกต้องในรูปแบบ DD/MM/YYYY (ค.ศ.)" : "");
  }, [invalid]);

  function openCalendar() {
    const today = getBangkokTodayISO();
    const candidate = isCivilDate(value) ? value : today;
    const start = min && candidate < min ? min : max && candidate > max ? max : candidate;
    const [year, month] = start.split("-").map(Number);
    setView({ year, month: month - 1 });
    dialog.current.showModal();
  }

  function changeText(text) {
    const digits = /^\d{1,8}$/.test(text) ? [text.slice(0, 2), text.slice(2, 4), text.slice(4)].filter(Boolean).join("/") : text;
    onChange(parseCivilDateInput(digits) || digits);
  }

  const { year, month } = view;
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const firstYear = min ? Number(min.slice(0, 4)) : Math.min(1900, year);
  const lastYear = max ? Number(max.slice(0, 4)) : Math.max(Number(getBangkokTodayISO().slice(0, 4)) + 25, year);

  const icon = (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7 3v4m10-4v4M3 10h18" />
    </svg>
  );

  return (
    <div className="civil-date-field flex w-full min-w-0 items-stretch gap-1.5">
      {calendarOnly ? (
        <button
          id={inputProps.id}
          ref={triggerRef}
          type="button"
          aria-labelledby={[inputProps["aria-labelledby"], valueId].filter(Boolean).join(" ")}
          aria-describedby={inputProps["aria-describedby"]}
          aria-invalid={inputProps["aria-invalid"]}
          aria-haspopup="dialog"
          disabled={inputProps.disabled}
          onClick={openCalendar}
          className={`${className || ""} flex cursor-pointer items-center justify-between gap-2 text-left`}
        >
          <span id={valueId} className={value ? "" : "text-ocec-muted"}>{formatCivilDateInput(value) || "DD/MM/YYYY"}</span>
          <span className="shrink-0 text-ocec-brand">{icon}</span>
        </button>
      ) : (
        <>
          <input
            {...inputProps}
            ref={input}
            type="text"
            inputMode="numeric"
            placeholder="DD/MM/YYYY"
            maxLength={10}
            value={formatCivilDateInput(value)}
            onChange={(event) => changeText(event.target.value)}
            className={`civil-date-input ${className || ""}`}
          />
          <button
            type="button"
            className={`${calendarButton} w-11 shrink-0`}
            aria-label="เปิดปฏิทิน ค.ศ."
            aria-haspopup="dialog"
            disabled={inputProps.disabled}
            onClick={openCalendar}
          >
            {icon}
          </button>
        </>
      )}
      <dialog ref={dialog} aria-labelledby={headingId} className="civil-date-calendar fixed inset-0 m-auto max-h-[90dvh] w-[min(22rem,calc(100vw-24px))] max-w-none overflow-auto rounded-2xl border border-ocec-border bg-white p-4 text-ocec-ink shadow-xl backdrop:bg-slate-950/40">
        <div className="mb-3 flex items-center justify-between gap-2">
          <strong id={headingId}>เลือกวันที่ (ค.ศ.)</strong>
          {clearable && value && (
            <button type="button" className={calendarButton} onClick={() => { onChange(""); dialog.current.close(); }}>ล้างวันที่</button>
          )}
          <button type="button" className={calendarButton} onClick={() => dialog.current.close()}>ปิด</button>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-2">
          <select className={calendarButton} aria-label="เดือน" value={month} onChange={(event) => setView({ year, month: Number(event.target.value) })}>
            {monthNames.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
          <select className={calendarButton} aria-label="ปี ค.ศ." value={year} onChange={(event) => setView({ year: Number(event.target.value), month })}>
            {Array.from({ length: Math.max(0, lastYear - firstYear + 1) }, (_, index) => lastYear - index)
              .map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs">
          {weekdays.map((day) => <span key={day} className="pb-1">{day}</span>)}
          {Array.from({ length: firstWeekday }, (_, index) => <span key={index} />)}
          {Array.from({ length: days }, (_, index) => {
            const day = index + 1;
            const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            return <button
              key={date}
              type="button"
              aria-label={`${day} ${monthNames[month]} ${year}`}
              aria-pressed={date === value}
              disabled={(min && date < min) || (max && date > max)}
              className={`${calendarButton} px-0 aria-pressed:bg-ocec-brand aria-pressed:text-white disabled:opacity-35`}
              onClick={() => { onChange(date); dialog.current.close(); }}
            >{day}</button>;
          })}
        </div>
      </dialog>
    </div>
  );
}
