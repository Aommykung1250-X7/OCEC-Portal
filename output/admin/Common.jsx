import React, { useRef, useEffect, useState } from 'react';
import { X, ChevronLeft, ChevronRight, Search } from 'lucide-react';
export const YearTools = React.createContext(null);
export function Head({ title, sub, children }) {
  return (
    <div className="title section-title">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="tools">
        {React.useContext(YearTools)}
        {children}
      </div>
    </div>
  );
}
export function Box({ title, icon: Icon, children, action, cls = '' }) {
  return (
    <section className={'panel box ' + cls}>
      <div className="box-title">
        {Icon && (
          <span className="stamp">
            <Icon size={20} />
          </span>
        )}
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Field({ label, choices, value, onChange, ...props }) {
  const attributes = { ...props, value: value ?? '', onChange: (e) => onChange(e.target.value) };
  return (
    <label className="control">
      <span>{label}</span>
      {choices ? (
        <select {...attributes}>
          {choices.map((pair) => {
            const [k, t] = Array.isArray(pair) ? pair : [pair, pair];
            return (
              <option key={k} value={k}>
                {t}
              </option>
            );
          })}
        </select>
      ) : (
        <input {...attributes} />
      )}
    </label>
  );
}
export function Toggle({ label, value, onChange, disabled }) {
  return (
    <label className="toggle">
      <input
        type="checkbox"
        checked={!!value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}
export function Popup({ title, close, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={'work-pop' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.stopPropagation();
        close();
      }}
      aria-label={title}
    >
      <div className="box-title">
        <h2>{title}</h2>
        <button type="button" className="icon" onClick={close} aria-label="ปิด">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Tabs({ options, value, change }) {
  return (
    <div className="switches">
      {options.map(([k, t, Icon]) => (
        <button key={k} aria-pressed={value === k} onClick={() => change(k)}>
          {Icon && <Icon size={17} />}
          {t}
        </button>
      ))}
    </div>
  );
}
export function Grid({ rows, labels, render, limit = 12 }) {
  const [page, move] = useState(0);
  const end = Math.max(0, Math.ceil(rows.length / limit) - 1);
  const p = Math.min(end, page);
  return rows.length ? (
    <>
      <div className="grid-scroll">
        <table className="ledger">
          <thead>
            <tr>
              {labels.map((l) => (
                <th key={l}>{l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(p * limit, p * limit + limit).map((r, i) => (
              <tr key={r.id ?? i}>
                {render(r, i + p * limit).map((v, j) => (
                  <td key={j} data-label={labels[j]}>
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {end > 0 && (
        <div className="pages">
          <span>
            {p * limit + 1}–{Math.min(rows.length, (p + 1) * limit)} จาก {rows.length.toLocaleString()} รายการ
          </span>
          <button className="icon" aria-label="ก่อนหน้า" disabled={!p} onClick={() => move(p - 1)}>
            <ChevronLeft />
          </button>
          <button className="icon" aria-label="ถัดไป" disabled={p === end} onClick={() => move(p + 1)}>
            <ChevronRight />
          </button>
        </div>
      )}
    </>
  ) : (
    <div className="empty">
      <Search />
      <p>ไม่พบข้อมูลในกลุ่มที่เลือก</p>
    </div>
  );
}
