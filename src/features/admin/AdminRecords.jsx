import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, GraduationCap, Users, Search, SlidersHorizontal, UserRound, X } from 'lucide-react';
import { clearFilters, date, fmt, sources, states } from './adminReport.js';

export function Dialog({ title, close, children, side = false, menu = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      className={menu ? 'drawer menu' : side ? 'drawer' : 'dialog'}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-inner">
        {!menu && (
          <div className="dialog-title">
            <h2>{title}</h2>
            <button type="button" className="icon" onClick={close} aria-label="ปิด">
              <X aria-hidden="true" />
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

export function Popup({ title, ariaLabel, close, children, wide = false, busy = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={'work-pop' + (wide ? ' wide' : '')}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) close();
      }}
      aria-label={ariaLabel || title}
    >
      <div className="box-title">
        <h2>{title}</h2>
        <button type="button" className="icon" disabled={busy} onClick={close} aria-label="ปิดหน้าต่าง">
          <X aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Status({ value }) {
  return (
    <span className={'badge ' + value}>
      <i />
      {states[value] || value}
    </span>
  );
}

export function Choose({ label, value, values, onChange, children, cls = '' }) {
  return (
    <label className={'select ' + cls}>
      {children}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(values).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={16} />
    </label>
  );
}

function ReceiptResult({ receipt, list }) {
  const messages = {
    loading: ['กำลังตรวจสอบเลขอ้างอิง'],
    pending: ['กำลังดำเนินการ', 'ระบบได้รับคำขอแล้ว'],
    processing: ['กำลังดำเนินการ', 'ระบบได้รับคำขอแล้ว'],
    failed: ['สมัครไม่สำเร็จ', receipt.error],
    not_found: ['ไม่พบเลขอ้างอิง', 'กรุณาตรวจสอบเลขอ้างอิงอีกครั้ง'],
    error: ['ตรวจสอบเลขอ้างอิงไม่ได้', 'กรุณากด Enter เพื่อค้นหาอีกครั้ง'],
    completed: [
      list.length && list.every(row => row.status === 'pending') ? 'สมัครสำเร็จ (รอตรวจสลิป)' : 'สมัครสำเร็จ',
      list.length ? 'เลือกชื่อผู้สมัครเพื่อดูรายละเอียดและสถานะการตรวจสอบ' : 'ไม่พบใบสมัครในรายการปัจจุบัน กรุณาตรวจสอบตัวกรอง',
    ],
  };
  const [title, detail] = messages[receipt.status];
  const color = ['failed', 'not_found', 'error'].includes(receipt.status)
    ? 'bg-red-50 text-red-800' : 'bg-blue-50 text-blue-900';
  return (
    <div role="status" className={`mx-4 my-3 rounded-xl px-4 py-3 text-sm wrap-anywhere ${color}`}>
      <strong className="block text-base">{title}</strong>
      {detail}
    </div>
  );
}

export function Applications({
  receipt,
  exams,
  days,
  list,
  filters,
  change,
  reset,
  show,
  expanded,
  toggle,
  page,
  setPage,
  stage,
}) {
  const [more, setMore] = useState(false);
  const pages = Math.max(1, Math.ceil(list.length / 10));
  const showExamNumber = filters.round.startsWith('Final') && !(expanded && filters.status === 'pending');
  const start = expanded ? page * 10 : 0;
  const slice = receipt ? list : list.slice(start, start + (expanded ? 10 : 5));
  const filter = (key, value) => change({ ...filters, [key]: value });
  const active = Object.keys(filters).filter((key) => filters[key] !== clearFilters[key]);
  const labels = {
    status: states[filters.status],
    exam: filters.exam,
    source: filters.source,
    round: filters.round,
    query: 'ค้นหา “' + filters.query + '”',
    day: date(filters.day, true),
  };
  return (
    <section className="panel records" ref={stage} aria-labelledby="table-title">
      <div className="panel-head">
        <h2 id="table-title">
          {expanded ? 'รายการใบสมัคร' : 'ใบสมัครล่าสุด'} {expanded && <small>{fmt(list.length)}</small>}
        </h2>
        <button
          className={'filter-btn btn small' + (more ? ' chosen' : '')}
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <SlidersHorizontal />
          ตัวกรอง
        </button>
        <button className="link" onClick={toggle}>
          {expanded ? 'กลับภาพรวม' : 'ดูทั้งหมด'}
          <ArrowRight size={17} />
        </button>
      </div>
      {more && (
        <div className="filters">
          <Choose
            label="สถานะใบสมัคร"
            value={filters.status}
            values={{ all: 'ทุกสถานะ', ...states }}
            onChange={(v) => filter('status', v)}
          />
          <Choose
            label="รายการสอบ"
            value={filters.exam}
            values={{ all: 'ทุกรายการสอบ', ...Object.fromEntries(exams.map((e) => [e.name, e.name])) }}
            onChange={(v) => filter('exam', v)}
          />
          <Choose
            label="ประเภท"
            value={filters.source}
            values={{ all: 'ทุกประเภท', รายบุคคล: 'รายบุคคล', กลุ่ม: 'กลุ่ม' }}
            onChange={(v) => filter('source', v)}
          />
          <Choose
            label="รอบ"
            value={filters.round}
            values={{ all: 'ทุกรอบ', Heat: 'Heat', Final: 'Final', 'Final X': 'Final X' }}
            onChange={(v) => filter('round', v)}
          />
          <Choose
            label="วันที่สมัคร"
            value={filters.day === null ? 'all' : 'd' + filters.day}
            values={{
              all: 'ทุกวัน',
              ...Object.fromEntries(
                days.map(day => ['d' + day, date(day, true)]),
              ),
            }}
            onChange={(v) => filter('day', v === 'all' ? null : +v.slice(1))}
          />
        </div>
      )}
      {!!active.length && (
        <div className="chips">
          {active.map((key) => (
            <button key={key} onClick={() => filter(key, clearFilters[key])}>
              {labels[key]}
              <X size={15} />
            </button>
          ))}
          <button onClick={reset}>ล้างทั้งหมด</button>
        </div>
      )}
      {receipt && <ReceiptResult receipt={receipt} list={list} />}
      {(!receipt || slice.length > 0) && <div className="report-scroll"><table>
        <thead>
          <tr>
            {[
              'ชื่อผู้สมัคร',
              'รายการสอบ',
              showExamNumber ? 'เลขประจำตัวสอบ' : 'ประเภท',
              'เวลาสมัคร',
              'สถานะ',
              '',
            ].map((s) => (
              <th key={s}>{s}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {slice.map((row) => (
            <tr key={row.id} onClick={() => show(row)}>
              <td>
                <button className="who" aria-label={'ดูใบสมัคร ' + row.name + ' ' + row.id}>
                  <span className={'initial a' + (row.id.charCodeAt(0) % 5)}>{row.name?.[0]}</span>
                  <span>
                    {expanded ? row.candidate : row.name}
                    {expanded && row.school && <small>{row.school}</small>}
                    <small title={row.code}>{row.code.slice(0, 16)}…</small>
                  </span>
                </button>
              </td>
              <td>
                <span className="exam">
                  {row.logo ? <img src={row.logo} alt="" /> : <GraduationCap size={20} />}
                  {row.competitions.map((c) => c.short).join(' + ')} {row.round}
                </span>
              </td>
              <td>
                {showExamNumber ? (
                  row.number || 'ยังไม่ได้กำหนด'
                ) : (
                  <span className="source">
                    {row.source === sources[0] ? <UserRound /> : <Users />}
                    {row.source}
                  </span>
                )}
              </td>
              <td>
                {date(row.day, true)} <span className="time"> · {row.time}</span>
              </td>
              <td>
                <Status value={row.status} />
              </td>
              <td>
                <ChevronRight size={18} />
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>}
      {receipt ? null : !slice.length ? (
        <div className="empty">
          <Search />
          <h3>ไม่พบใบสมัครที่ตรงกัน</h3>
          <button className="link" onClick={reset}>
            ล้างการค้นหาและตัวกรอง
          </button>
        </div>
      ) : (
        expanded && (
          <div className="pages">
            <span>
              {fmt(start + 1)}–{fmt(start + slice.length)} จาก {fmt(list.length)}
            </span>
            {[
              [ChevronsLeft, 'หน้าแรก', 0],
              [ChevronLeft, 'หน้าก่อน', page - 1],
              [ChevronRight, 'หน้าถัดไป', page + 1],
              [ChevronsRight, 'หน้าสุดท้าย', pages - 1],
            ].map(([Icon, name, p]) => (
              <button
                className="icon"
                key={name}
                aria-label={name}
                disabled={p === page || p < 0 || p >= pages}
                onClick={() => {
                  setPage(p);
                  stage.current?.scrollIntoView();
                }}
              >
                <Icon />
              </button>
            ))}
          </div>
        )
      )}
    </section>
  );
}
