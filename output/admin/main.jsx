import { YearTools } from './Common.jsx';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  LayoutDashboard,
  ClipboardList,
  WalletCards,
  CalendarDays,
  GraduationCap,
  FileDown,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Search,
  Bell,
  Menu,
  PanelLeft,
  BookOpen,
  Download,
  ArrowRight,
  X,
  SlidersHorizontal,
  Check,
  School,
  UserRound,
  RotateCcw,
  Clock3,
  FileWarning,
  Info,
  ChevronsLeft,
  ChevronsRight,
  Command,
} from 'lucide-react';
import logo from '../../public/ocec-logo.png';
import bear from '../../src/public-theme/assets/guide.webp';
import { makeData, states, exams as originalExams, fmt, sources, date } from './data.js';
import { Metrics, Trend, Breakdown } from './Charts.jsx';
import { download } from './export.js';
import { Settings, FileUp, RefreshCw, BookMarked } from 'lucide-react';
import { newCatalog, populate } from './model';
import { Detail, Edit } from './Review';
import { Rounds, Options } from './Catalog';
import { ImportPage, Mock, Sheets } from './Operations';
import './style.css';
import './admin.css';
const pages = ['rounds', 'options', 'results', 'final', 'mock', 'sheets'];
const isImport = (view) => view === 'results' || view === 'final';
const fromHash = () => pages.find((id) => location.hash === '#' + id) || 'home';

const clearFilters = { status: 'all', exam: 'all', source: 'all', round: 'all', day: null, query: '' };
function Sidebar({ exams, view, go, filters, expandedList, jump, open, modal, collapse, mobile, counts }) {
  const [expanded, setExpanded] = useState(false);
  const link = (Icon, title, action, extra, active = false) => (
    <button
      title={title}
      aria-label={title}
      className={'nav-item' + (active ? ' current' : '')}
      aria-current={active ? 'page' : undefined}
      onClick={action}
    >
      <Icon />
      <span>{title}</span>
      {extra}
    </button>
  );
  return (
    <>
      <div className="brand">
        <button onClick={jump} aria-label="OCEC Portal">
          <span>
            <img alt="OCEC TH" src={logo} />
          </span>
          Portal
        </button>
        {mobile && (
          <button className="icon" onClick={collapse} aria-label="ปิดเมนู">
            <X />
          </button>
        )}
      </div>
      <nav aria-label="เมนูแอดมิน">
        <p>เมนูหลัก</p>
        {link(LayoutDashboard, 'ภาพรวม', jump, null, !expandedList && view === 'home')}
        {link(
          ClipboardList,
          'รายการใบสมัคร',
          () => open({}),
          null,
          view === 'home' && expandedList && filters.status !== 'pending',
        )}
        {link(
          WalletCards,
          'ตรวจใบสมัคร',
          () => open({ status: 'pending' }),
          <b>{counts.pending}</b>,
          view === 'home' && expandedList && filters.status === 'pending',
        )}
        <p>จัดการการสอบ</p>
        {link(CalendarDays, 'จัดการรายการสอบ', () => go('rounds'), null, view === 'rounds')}
        {link(Settings, 'ข้อมูลตัวเลือกในแบบฟอร์ม', () => go('options'), null, view === 'options')}
        {link(FileUp, 'นำเข้าข้อมูลสอบ', () => go(isImport(view) ? view : 'results'), null, isImport(view))}
        {link(BookMarked, 'รายชื่อ Mock และข้อสอบเก่า', () => go('mock'), null, view === 'mock')}
        {link(RefreshCw, 'Google Sheets', () => go('sheets'), null, view === 'sheets')}
        <p>รายงาน</p>
        <button
          className="nav-item"
          aria-label="แยกตามรายการสอบ"
          title="รายการสอบ"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <CalendarDays />
          <span>แยกตามรายการสอบ</span>
          <ChevronDown className="expand" />
        </button>
        {expanded && (
          <div className="sub">
            {exams.map((e) => (
              <button key={e.name} onClick={() => open({ exam: e.name })}>
                {e.logo ? <img width="22" height="22" src={e.logo} alt="" /> : <GraduationCap size={20} />}
                {e.name}
              </button>
            ))}
          </div>
        )}
        {link(FileDown, 'ส่งออกรายงาน', () => modal('export'))}
      </nav>
      <div className="side-bottom">
        <div className="cloud">
          <img src={bear} alt="" />
        </div>
        <button
          className="guide"
          onClick={() => modal('help')}
          title="คู่มือการใช้งาน"
          aria-label="คู่มือการใช้งาน"
        >
          <BookOpen size={19} />
          <span>คู่มือการใช้งาน</span>
          <ChevronRight size={16} />
        </button>
      </div>
    </>
  );
}

function Dialog({ title, close, children, side = false, menu = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={menu ? 'drawer menu' : side ? 'drawer' : 'dialog'}
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialog-inner">
        {!menu && (
          <div className="dialog-title">
            <h2>{title}</h2>
            <button className="icon" onClick={close} aria-label="ปิด">
              <X />
            </button>
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}

function Status({ value }) {
  return (
    <span className={'badge ' + value}>
      <i />
      {states[value]}
    </span>
  );
}

function Choose({ label, value, values, onChange, children, cls = '' }) {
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

function Applications({
  exams,
  year,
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
  const start = page * 10;
  const slice = list.slice(start, start + (expanded ? 10 : 5));
  const filter = (key, value) => change({ ...filters, [key]: value });
  const active = Object.keys(filters).filter((key) => filters[key] !== clearFilters[key]);
  const labels = {
    status: states[filters.status],
    exam: filters.exam,
    source: filters.source,
    round: filters.round,
    query: 'ค้นหา “' + filters.query + '”',
    day: date(filters.day, year) + ' ' + year,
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
            values={{ all: 'ทุกประเภท', รายบุคคล: 'รายบุคคล', โรงเรียน: 'โรงเรียน' }}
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
                Array.from({ length: 60 }, (_, day) => ['d' + day, date(day, year) + ' ' + year]),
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
      <table>
        <thead>
          <tr>
            {[
              'ชื่อผู้สมัคร',
              'รายการสอบ',
              filters.round.startsWith('Final') ? 'เลขประจำตัวสอบ' : 'ประเภท',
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
                  <span className={'initial a' + (+row.id.slice(-3) % 5)}>{row.name[0]}</span>
                  <span>
                    {expanded ? row.candidate : row.name}
                    <small>
                      {expanded && row.name !== row.candidate ? row.name + ' · ' : ''}
                      {row.id}
                    </small>
                  </span>
                </button>
              </td>
              <td>
                <span className="exam">
                  {row.exam.logo ? <img src={row.exam.logo} alt="" /> : <GraduationCap size={20} />}
                  {row.competitions.map((c) => c.short).join(' + ')} {row.round}
                </span>
              </td>
              <td>
                {filters.round.startsWith('Final') ? (
                  row.number || 'ยังไม่ได้กำหนด'
                ) : (
                  <span className="source">
                    {row.source === sources[0] ? <UserRound /> : <School />}
                    {row.source}
                  </span>
                )}
              </td>
              <td>
                {date(row.day, year)} {year} <span className="time"> · {row.time}</span>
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
      </table>
      {!slice.length ? (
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

function App() {
  const [year, adjustYear] = useState(2026);
  const [changes, update] = useState({});
  const [view, setView] = useState(fromHash);
  const [editing, setEditing] = useState(null);
  const [catalog, saveCatalog] = useState(newCatalog);
  const [books, saveBooks] = useState({});
  const [sync, setSync] = useState({ connected: true, jobs: [], mock: [], count: 0, files: [] });
  const sample = useMemo(() => makeData(year).map((r, i) => populate(r, i, year)), [year]);
  const rows = useMemo(
    () =>
      sample
        .map((r) => (changes[r.id] ? { ...r, ...changes[r.id] } : r))
        .filter((r) => r.status !== 'deleted'),
    [sample, changes],
  );
  const exams = useMemo(() => {
    const names = new Set(rows.flatMap((r) => r.competitions.map((c) => c.short)));
    const extra = [...names].filter((name) => !originalExams.some((e) => e.name === name));
    return [
      ...originalExams,
      ...extra.map((name, i) => ({ name, color: ['#b369cd', '#138d8c', '#805ac4'][i % 3] })),
    ];
  }, [rows]);
  const [filters, setFilters] = useState(clearFilters);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState('');
  const [collapsed, collapse] = useState(false);
  const [drop, setDrop] = useState('');
  const [read, setRead] = useState(false);
  const [toast, notify] = useState('');
  const [scope, chooseScope] = useState('all');
  const stage = useRef(null);
  const search = useRef(null);
  const counts = {
    pending: rows.filter((r) => r.status === 'pending').length,
    issue: rows.filter((r) => r.status === 'issue').length,
  };
  const list = rows.filter(
    (r) =>
      ['status', 'round', 'source'].every((k) => filters[k] === 'all' || filters[k] === r[k]) &&
      (filters.exam === 'all' || r.competitions.some((c) => c.short === filters.exam)) &&
      (filters.day === null || filters.day === r.day) &&
      [
        r.name,
        r.candidate,
        r.contactEmail,
        r.phone,
        r.id,
        r.batchId,
        ...r.competitions.map((c) => c.number || ''),
        r.school,
      ].some((s) => s.toLowerCase().includes(filters.query.trim().toLowerCase())),
  );
  useEffect(() => {
    function key(e) {
      if (e.key === 'Escape') setDrop('');
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        setDrop('');
        search.current.focus();
        search.current.select();
      }
    }
    const outside = (e) => {
      if (!e.target.closest('.user-tools')) setDrop('');
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', outside);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => notify(''), 3000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    function back() {
      setView(fromHash());
      setEditing(null);
      setPanel('');
      window.scrollTo(0, 0);
    }
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  function go(target) {
    modal('');
    setEditing(null);
    setView(target);
    const hash = target === 'home' ? '' : '#' + target;
    if (location.hash !== hash) history.pushState(null, '', location.pathname + hash);
    window.scrollTo(0, 0);
  }
  function change(next) {
    setFilters(next);
    setPage(0);
    setExpanded(true);
  }
  function modal(name) {
    setDrop('');
    setPanel(name);
    chooseScope(view === 'home' && expanded && list.length ? 'list' : 'all');
  }
  function open(next) {
    go('home');
    change({ ...clearFilters, ...next });
    requestAnimationFrame(() => stage.current?.scrollIntoView({ block: 'start' }));
  }
  function jump() {
    go('home');
    setExpanded(false);
    setPage(0);
    setFilters(clearFilters);
    modal('');
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  function decide(row, status, reason) {
    update((prev) => ({
      ...prev,
      [row.id]: {
        ...prev[row.id],
        status,
        reason,
        history: [(states[status] || 'ลบ') + (reason ? ' · ' + reason : ''), ...row.history],
      },
    }));
    if (page * 10 === list.length - 1 && page > 0) setPage(page - 1);
    modal('');
    notify(row.id + ' · ' + (states[status] || 'ลบใบสมัครแล้ว'));
  }
  function finishEdit(next) {
    if (next) {
      update((prev) => ({ ...prev, [next.id]: next }));
      notify('บันทึกการแก้ไขแล้ว');
    }
    const target = next || editing;
    setEditing(null);
    modal(target);
    requestAnimationFrame(() => stage.current?.scrollIntoView({ block: 'start' }));
  }
  function assignNumbers(items) {
    update((prev) => {
      const result = { ...prev };
      rows.forEach((row) => {
        if (!row.competitions.some((c) => items[c.applicationItemId])) return;
        const competitions = row.competitions.map((c) => ({
          ...c,
          number: items[c.applicationItemId] || c.number,
        }));
        result[row.id] = { ...prev[row.id], competitions, number: competitions[0].number };
      });
      return result;
    });
  }
  const tools = {
    catalog,
    saveCatalog,
    year,
    rows,
    notify,
    books,
    saveBooks,
    sync,
    setSync,
    assignNumbers,
    go,
  };
  const nav = {
    exams,
    view,
    go,
    filters,
    expandedList: expanded || !!editing,
    jump,
    open,
    modal,
    counts,
    collapse: () => setPanel(''),
  };
  const titles = {
    menu: 'เมนู',
    help: 'คู่มือการใช้งาน',
    export: 'ส่งออกรายงาน',
    reset: 'รีเซ็ตข้อมูลตัวอย่าง',
  };
  return (
    <div className={'app' + (collapsed ? ' collapsed' : '')}>
      <a className="skip" href="#main">
        ข้ามไปยังเนื้อหา
      </a>
      <aside>
        <Sidebar {...nav} />
      </aside>
      <div className="workspace">
        <header>
          <button
            className="icon desktop-toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'ขยายเมนู' : 'ย่อเมนู'}
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft />
          </button>
          <button
            className="icon mobile-toggle"
            aria-label="เปิดเมนู"
            aria-haspopup="dialog"
            aria-expanded={panel === 'menu'}
            onClick={() => modal('menu')}
          >
            <Menu />
          </button>
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              open({ query: search.current.value.trim() });
              search.current.blur();
            }}
          >
            <Search size={19} />
            <input
              type="search"
              aria-label="ค้นหาใบสมัคร"
              key={year + ':' + filters.query}
              defaultValue={filters.query}
              ref={search}
              placeholder="ค้นหาใบสมัคร"
              onChange={(e) => {
                if (!e.target.value && filters.query) change({ ...filters, query: '' });
              }}
            />
            <kbd>
              <Command size={13} /> K
            </kbd>
          </form>
          <div className="user-tools">
            <span className="preview">โหมดตัวอย่าง</span>
            <button
              className="icon bell"
              aria-label="การแจ้งเตือน"
              aria-expanded={drop === 'notify'}
              onClick={() => {
                setDrop(drop === 'notify' ? '' : 'notify');
                setRead(true);
              }}
            >
              <Bell />
              {!read && <i />}
            </button>
            <button
              className="profile"
              aria-label="เมนูผู้ดูแลระบบ"
              aria-expanded={drop === 'user'}
              onClick={() => setDrop(drop === 'user' ? '' : 'user')}
            >
              <span className="avatar">พ</span>
              <span>
                พิมพ์ชนก ว.<small>ผู้ดูแลระบบ</small>
              </span>
              <ChevronDown size={16} />
            </button>
            {drop && (
              <div className="popover">
                {drop === 'notify' ? (
                  <>
                    <strong>งานที่ต้องตรวจ</strong>
                    <button onClick={() => open({ status: 'pending' })}>
                      <Clock3 />
                      รอตรวจสลิป <b>{counts.pending}</b>
                    </button>
                    <button onClick={() => open({ status: 'issue' })}>
                      <FileWarning />
                      สลิปมีปัญหา <b>{counts.issue}</b>
                    </button>
                  </>
                ) : (
                  <>
                    <strong>ผู้ดูแลระบบ · โหมดตัวอย่าง</strong>
                    <button onClick={() => modal('help')}>
                      <BookOpen />
                      คู่มือการใช้งาน
                    </button>
                    <button onClick={() => modal('reset')}>
                      <RotateCcw />
                      รีเซ็ตข้อมูลตัวอย่าง
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </header>
        <main id="main" tabIndex={-1}>
          {editing ? (
            <Edit row={editing} catalog={catalog} finish={finishEdit} />
          ) : view !== 'home' ? (
            <div className="work" key={isImport(view) ? 'imports' : view + year}>
              <YearTools.Provider
                value={
                  ['results', 'mock', 'final', 'sheets'].includes(view) && (
                    <Choose
                      label="ปีการศึกษา"
                      value={year}
                      values={{ 2025: 'ปี 2025', 2026: 'ปี 2026' }}
                      onChange={(v) => {
                        adjustYear(+v);
                        setPage(0);
                        setFilters(clearFilters);
                        setExpanded(false);
                      }}
                    >
                      <CalendarDays size={18} />
                    </Choose>
                  )
                }
              >
                {view === 'rounds' ? (
                  <Rounds {...tools} />
                ) : view === 'options' ? (
                  <Options {...tools} />
                ) : view === 'mock' ? (
                  <Mock {...tools} />
                ) : view === 'sheets' ? (
                  <Sheets {...tools} />
                ) : (
                  <ImportPage {...tools} final={view === 'final'} />
                )}
              </YearTools.Provider>
            </div>
          ) : (
            <>
              <div className="title">
                <div>
                  <h1>{expanded ? (filters.status === 'pending' ? 'ตรวจใบสมัคร' : 'รายการใบสมัคร') : 'ภาพรวมการสมัคร'}</h1>
                  <p>
                    <span className="sample">ข้อมูลตัวอย่าง · </span>อัปเดตล่าสุด 15 ธันวาคม {year} เวลา 14:39
                    น.
                  </p>
                </div>
                <div className="controls">
                  <Choose
                    label="ปีการศึกษา"
                    value={year}
                    values={{ 2025: 'ปีการศึกษา 2025', 2026: 'ปีการศึกษา 2026' }}
                    onChange={(v) => {
                      adjustYear(+v);
                      jump();
                    }}
                  >
                    <CalendarDays size={18} />
                  </Choose>
                  <button className="btn primary" onClick={() => modal('export')}>
                    <Download />
                    ส่งออกรายงาน
                  </button>
                </div>
              </div>
              {!expanded && <><Metrics year={year} rows={rows} open={open} />
              <div className="charts">
                <Trend key={year} rows={rows} year={year} open={open} />
                <Breakdown exams={exams} rows={rows} open={open} />
              </div></>}
              <Applications
                {...{ exams, year, list, filters, change, page, setPage, expanded, stage }}
                show={modal}
                reset={() => change(clearFilters)}
                toggle={expanded ? jump : () => open({})}
              />
            </>
          )}{' '}
        </main>
      </div>
      {panel && (
        <Dialog
          key={typeof panel === 'string' ? panel : panel.id}
          title={titles[panel] || 'รายละเอียดใบสมัคร'}
          close={() => modal('')}
          side={typeof panel === 'object'}
          menu={panel === 'menu'}
        >
          {panel === 'menu' ? (
            <Sidebar {...nav} mobile />
          ) : panel === 'help' ? (
            <div className="help">
              <p>หน้านี้ใช้ข้อมูลตัวอย่างสำหรับปีการศึกษา 2025 และ 2026 การเปลี่ยนแปลงจะหายไปเมื่อรีเฟรช</p>
              <h3>ค้นหาใบสมัคร</h3>
              <p>
                พิมพ์ชื่อ โรงเรียน หรือเลขที่ใบสมัครด้านบนแล้วกด Enter ใช้ ⌘ K หรือ Ctrl K
                เพื่อไปที่ช่องค้นหาได้ทันที
              </p>
              <h3>ตรวจสลิป</h3>
              <p>กดที่ยอดรอตรวจสลิป เลือกชื่อผู้สมัครเพื่อดูยอดชำระ แล้วกดยืนยันหรือบันทึกปัญหา</p>
              <h3>ดูและส่งออกรายงาน</h3>
              <p>เลือกวันที่บนกราฟหรือชื่อรายการสอบเพื่อกรองใบสมัคร จากนั้นเลือกส่งออกเป็นไฟล์ CSV</p>
              <button className="btn primary" onClick={() => modal('')}>
                เข้าใจแล้ว
              </button>
            </div>
          ) : panel === 'export' ? (
            <div className="export">
              <p>ดาวน์โหลดข้อมูลใบสมัครปีการศึกษา {year} เป็นไฟล์ CSV สำหรับเปิดใน Excel</p>
              {[
                ['all', 'ใบสมัครทั้งหมด', rows],
                ['list', 'ตามตัวกรองที่เลือก', list],
              ].map(([key, label, data]) => (
                <label key={key}>
                  <input
                    type="radio"
                    name="scope"
                    value={key}
                    checked={scope === key}
                    disabled={!data.length}
                    onChange={() => chooseScope(key)}
                  />
                  {label}
                  <b>{fmt(data.length)} ใบ</b>
                </label>
              ))}
              <div className="actions">
                <button className="btn" onClick={() => modal('')}>
                  ยกเลิก
                </button>
                <button
                  className="btn primary"
                  disabled={scope === 'list' && !list.length}
                  onClick={() => {
                    download(scope === 'all' ? rows : list, year);
                    modal('');
                  }}
                >
                  <Download />
                  ดาวน์โหลด CSV
                </button>
              </div>
            </div>
          ) : panel === 'reset' ? (
            <>
              <p>คืนสถานะใบสมัครตัวอย่างและการตั้งค่าทุกปีเป็นค่าเริ่มต้นหรือไม่</p>
              <div className="actions">
                <button className="btn" onClick={() => modal('')}>
                  ยกเลิก
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    update({});
                    saveCatalog(newCatalog());
                    saveBooks({});
                    setSync({ connected: true, jobs: [], mock: [], count: 0, files: [] });
                    setRead(false);
                    jump();
                    notify('คืนข้อมูลตัวอย่างแล้ว');
                  }}
                >
                  รีเซ็ตข้อมูล
                </button>
              </div>
            </>
          ) : (
            <Detail
              row={panel}
              Status={Status}
              decide={decide}
              edit={(r) => {
                modal('');
                setEditing(r);
                window.scrollTo(0, 0);
              }}
            />
          )}
        </Dialog>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={19} />
          {toast}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')).render(<App />);
