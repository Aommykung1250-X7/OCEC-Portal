import { useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { FORM_SCHOOLS } from "../../schoolCatalog.js";
import { ApplicationField } from "./FormFields.jsx";

export function SchoolField({ error, value, onChange, disabled = false, className = "" }) {
  const id = useId();
  const list = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(null);
  const [active, setActive] = useState(-1);
  const term = query?.trim().toLowerCase();
  const options = term
    ? FORM_SCHOOLS.filter(name => name === "Other" || name.toLowerCase().includes(term))
    : FORM_SCHOOLS;

  function close() {
    setQuery(null);
    setActive(-1);
    setOpen(false);
  }

  function choose(name) {
    if (name !== value) onChange(name);
    close();
  }

  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (open && event.key === "Enter") {
      event.preventDefault();
      if (active >= 0) choose(options[active]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(active + 1, options.length - 1)
        : active < 0 ? options.length - 1 : Math.max(0, active - 1);
      setOpen(true);
      setActive(next);
      requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView({ block: "nearest" }));
    }
  }

  return (
    <ApplicationField className={className} error={error} label="School Name / โรงเรียน" required
      hint="พิมพ์ชื่อโรงเรียนเพื่อค้นหา หากไม่พบ ให้เลือก Other แล้วกรอกชื่อภาษาอังกฤษในช่องถัดไป">
      <div className="school-picker relative min-w-0">
        <input role="combobox" className="pr-[44px]! text-ellipsis" disabled={disabled} required autoComplete="off" placeholder="พิมพ์เพื่อค้นหาโรงเรียน"
          aria-expanded={open} aria-controls={open ? id : undefined} aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 ? id + "-" + active : undefined}
          value={query ?? value ?? ""}
          onFocus={event => { event.target.select(); setOpen(true); }}
          onClick={() => setOpen(true)} onBlur={close} onKeyDown={navigate}
          onChange={event => {
            const text = event.target.value;
            setQuery(text);
            setOpen(true);
            setActive(-1);
            if (list.current) list.current.scrollTop = 0;
            // A search string must never be submitted as a school or leave a stale selection.
            if (value) onChange("");
          }} />
        <ChevronDown size={20} aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ocec-brand" />
        {open && (
          <div className="absolute inset-x-0 top-full z-50 mt-1 rounded-xl border border-[#bfd0e6] bg-white p-1 shadow-lg"
            onMouseDown={event => event.preventDefault()}>
            <ul ref={list} id={id} role="listbox" aria-label="รายชื่อโรงเรียน"
              className="m-0 max-h-[min(40dvh,280px)] list-none overflow-y-auto overscroll-contain p-0">
              {options.map((name, index) => (
                <li key={name} id={id + "-" + index} role="option" aria-selected={name === value}
                  className={`cursor-pointer rounded-lg px-3 py-3 text-left text-sm leading-5 [overflow-wrap:anywhere] hover:bg-blue-50
                    ${index === active ? "bg-blue-100" : ""} ${name === "Other" || name === value ? "font-semibold text-blue-700" : "text-ocec-ink"}`}
                  onClick={() => choose(name)}>
                  {name === "Other" ? "Other / ไม่มีชื่อโรงเรียนในรายการ" : name}
                </li>
              ))}
            </ul>
            {term && options.length === 1 && <p role="status" className="m-0 px-3 py-2 text-sm text-ocec-muted">ไม่พบชื่อโรงเรียน เลือก Other เพื่อกรอกเอง</p>}
          </div>
        )}
      </div>
    </ApplicationField>
  );
}
