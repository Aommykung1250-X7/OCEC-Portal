import { createContext, useEffect, useRef, useState } from 'react';
import {
  Bell, BookMarked, BookOpen, CalendarDays, ChevronDown, ChevronRight, ClipboardList,
  Clock3, Command, FileDown, FileUp, LayoutDashboard, LogOut, Menu, PanelLeft,
  RefreshCw, Search, Settings, WalletCards, X,
} from 'lucide-react';
import { Icon, ProfileAvatar } from '../../components/ui/index.jsx';
import { formatGregorianCompetitionYear } from '../../competitionDisplay.js';
import { routeUrlFor } from '../../routes.js';
import bear from '../../public-theme/assets/guide.webp';
import { Dialog } from './AdminRecords.jsx';
import { clearFilters, examLogo, reviewStatus } from './adminReport.js';

export const ReportContext = createContext(null);
const menu = [
  ['admin-round', 'จัดการรายการสอบ', CalendarDays],
  ['admin-form-options', 'ข้อมูลตัวเลือกในแบบฟอร์ม', Settings],
  ['admin-results', 'นำเข้าข้อมูลสอบ', FileUp],
  ['admin-mock-papers', 'รายชื่อ Mock และข้อสอบเก่า', BookMarked],
  ['admin-sheets', 'Google Sheets', RefreshCw],
];

function Navigation(props) {
  const {
    page,
    activeApplicationId,
    drawerOrigin,
    report,
    navigate,
    competitionCatalog,
    menuOpen,
    setMenuOpen,
    expanded,
    toggle,
    openList,
    pending,
    help,
    download,
  } = props;
  const [reports, setReports] = useState(false);
  const [rounds, setRounds] = useState(false);
  useEffect(() => {
    if (!expanded || menuOpen) setReports(false);
    setRounds(false);
  }, [menuOpen, expanded]);

  const isDrawerOpen = page === 'admin-review' && Boolean(activeApplicationId);
  const isHomeActive = page === 'admin-home' || (isDrawerOpen && drawerOrigin === 'admin-home');
  const isReviewActive = (page === 'admin-review' && (!isDrawerOpen || drawerOrigin === 'admin-review' || report.filters.status === 'pending'))
    || page === 'admin-application-edit';
  const isListActive = page === 'admin-list'
    || (isDrawerOpen && drawerOrigin === 'admin-list' && report.filters.status !== 'pending');

  const link = (id, label, Glyph, active = page === id, action = () => navigate(id, '')) => (
    <a
      key={id}
      href={routeUrlFor(id)}
      aria-current={active ? 'page' : undefined}
      title={label}
      aria-label={label}
      className={'nav-item' + (active ? ' current' : '')}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        action();
      }}
    >
      <Glyph />
      <span>{label}</span>
      {id === 'admin-review' && pending != null && <b>{pending}</b>}
    </a>
  );
  const groupToggle = (label, open, set, cls = '') => (
    <button
      className={'branch-toggle ' + cls}
      aria-label={(open ? 'ยุบ' : 'ขยาย') + 'เมนู' + label}
      aria-expanded={open}
      onClick={() => set(!open)}
    >
      <ChevronDown size={15} />
    </button>
  );
  return (
    <>
      {menuOpen && <button className="sidebar-scrim" aria-label="ปิดเมนู" onClick={() => setMenuOpen(false)} />}
      <aside className={'sidebar' + (menuOpen ? ' sidebar-open' : '')}>
        <div className="brand">
          <button onClick={() => navigate('admin-home', '')} aria-label="OCEC Portal ผู้ดูแลระบบ">
            <span className="admin-brand-logo-wrap">
              <img alt="OCEC" className="admin-brand-logo-img" src="/ocec-logo.png" />
            </span>
            Portal
          </button>
          <button className="icon mobile-toggle" aria-label="ปิดแถบเมนู" onClick={() => setMenuOpen(false)}>
            <X />
          </button>
        </div>
        <nav aria-label="เมนูแอดมิน">
          <p>เมนูหลัก</p>
          {link('admin-home', 'ภาพรวมผู้ดูแลระบบ', LayoutDashboard, isHomeActive)}
          <button
            className={'nav-item' + (isListActive ? ' current' : '')}
            aria-label="รายการใบสมัคร"
            aria-current={isListActive ? 'page' : undefined}
            title="รายการใบสมัคร"
            onClick={() => openList({})}
          >
            <ClipboardList />
            <span>รายการใบสมัคร</span>
          </button>
          {link(
            'admin-review',
            'ตรวจใบสมัคร',
            WalletCards,
            isReviewActive,
            () => openList({ status: 'pending' }),
          )}
          <p>จัดการการสอบ</p>
          {menu.map(([id, label, Glyph]) => (id === 'admin-round' ? (
            <div key={id}>
              <div className="branch">
                {link(id, label, Glyph)}
                {groupToggle('รายการสอบ', rounds, setRounds)}
              </div>
              {rounds && (
                <div className="sub">
                  {competitionCatalog.map((c) => (
                    <button key={c.id} onClick={() => navigate('admin-round', '', c.id)}>
                      {c.short || c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : link(id, label, Glyph, page === id || (id === 'admin-results' && page === 'admin-final-ids'))))}
          <p>รายงาน</p>
          <button
            className="nav-item"
            aria-label="แยกตามรายการสอบ"
            title="แยกตามรายการสอบ"
            aria-expanded={reports}
            onClick={() => {
              if (!expanded && !menuOpen) toggle();
              setReports(!reports);
            }}
          >
            <CalendarDays />
            <span>แยกตามรายการสอบ</span>
            <ChevronDown className="expand" />
          </button>
          {reports && (
            <div className="sub">
              {competitionCatalog.map((c) => (
                <button key={c.id} onClick={() => openList({ exam: c.short || c.name })}>
                  {examLogo(c.id) && <img src={examLogo(c.id)} width="22" height="22" alt="" />}
                  {c.short || c.name}
                </button>
              ))}
            </div>
          )}
          <button className="nav-item" aria-label="ส่งออกรายงาน" title="ส่งออกรายงาน" onClick={download}>
            <FileDown />
            <span>ส่งออกรายงาน</span>
          </button>
        </nav>
        <div className="side-bottom">
          <div className="cloud"><img src={bear} alt="" /></div>
          <button className="guide" aria-label="คู่มือการใช้งาน" onClick={help}>
            <BookOpen size={19} />
            <span>คู่มือการใช้งาน</span>
            <ChevronRight size={16} />
          </button>
        </div>
      </aside>
    </>
  );
}

function Header({ menuOpen, setMenuOpen, expanded, toggle, authProfile, onSignOut, activeYear, navigate, openList, pending, query, help }) {
  const [drop, setDrop] = useState('');
  const tools = useRef(null);
  const input = useRef(null);
  useEffect(() => {
    const close = (e) => { if (!tools.current?.contains(e.target)) setDrop(''); };
    const handle = (e) => {
      if (e.key === 'Escape') { setDrop(''); setMenuOpen(false); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open],[aria-modal=true]')) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', handle);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', handle); };
  }, [setMenuOpen]);
  return (
    <header inert={menuOpen}>
      <button
        className="icon desktop-toggle"
        aria-expanded={expanded}
        aria-label={expanded ? 'ย่อแถบเมนู' : 'ขยายแถบเมนู'}
        onClick={toggle}
      >
        <PanelLeft />
      </button>
      <button className="icon mobile-toggle" aria-label="เปิดเมนู" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
        <Menu />
      </button>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          openList({ query: input.current.value.trim() }, true);
          input.current.blur();
        }}
      >
        <Search size={19} />
        <input
          ref={input}
          type="search"
          key={query}
          onChange={(e) => { if (query && !e.target.value) openList({}, true); }}
          defaultValue={query}
          aria-label="ค้นหาใบสมัคร"
          placeholder="ค้นหาใบสมัคร"
        />
        <kbd><Command size={13} />K</kbd>
      </form>
      <div ref={tools} className="user-tools">
        <span className="preview topbar-round">
          {activeYear ? 'รอบสอบ ' + formatGregorianCompetitionYear(activeYear) : 'รอบสอบ'}
        </span>
        <button
          className="icon bell"
          aria-label="การแจ้งเตือน"
          aria-expanded={drop === 'notify'}
          onClick={() => setDrop(drop === 'notify' ? '' : 'notify')}
        >
          <Bell />
          {pending > 0 && <i />}
        </button>
        <button
          className="profile"
          aria-label="เมนูผู้ดูแลระบบ"
          aria-expanded={drop === 'user'}
          onClick={() => setDrop(drop === 'user' ? '' : 'user')}
        >
          <ProfileAvatar className="avatar" src={authProfile?.picture} alt="" />
          <span>{authProfile?.name || 'เจ้าหน้าที่'}<small>ผู้ดูแลระบบ</small></span>
          <ChevronDown size={16} />
        </button>
        {drop && (
          <div className="popover" onClick={() => setDrop('')}>
            {drop === 'notify' ? (
              <>
                <strong>งานที่ต้องตรวจ</strong>
                <button onClick={() => openList({ status: 'pending' }, true)}>
                  <Clock3 />
                  รอตรวจสอบ <b>{pending}</b>
                </button>
                <button onClick={() => openList({ status: 'issue' }, true)}>
                  <WalletCards />
                  สลิปมีปัญหา
                </button>
                <button onClick={() => navigate('admin-sheets')}>
                  <RefreshCw />
                  คิวอีเมลและ Google Sheets
                </button>
              </>
            ) : (
              <>
                <strong>{authProfile?.email}</strong>
                <button onClick={help}><BookOpen />คู่มือการใช้งาน</button>
                <button onClick={onSignOut}><LogOut />ออกจากระบบ</button>
              </>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

export function AdminShell(props) {
  const { page, activeApplicationId, applications, navigate, setMenuOpen, menuOpen, children, toast, setToast } = props;
  const [expanded, setExpanded] = useState(() => !window.matchMedia('(min-width: 961px) and (max-width: 1199px)').matches);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 961px)');
    const close = () => setMenuOpen(false);
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, [setMenuOpen]);
  const [guide, showGuide] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [drawerOrigin, setDrawerOrigin] = useState(() => (
    page === 'admin-home' ? 'admin-home' : page === 'admin-review' && !activeApplicationId ? 'admin-review' : 'admin-list'
  ));
  const [report, update] = useState(() => ({
    year: '',
    filters: page === 'admin-review' && !activeApplicationId
      ? { ...clearFilters, status: 'pending' }
      : clearFilters,
    page: 0,
  }));
  const overview = ['admin-home', 'admin-list', 'admin-review'].includes(page);
  // The three reports share an open filter panel and review drawer across route changes.
  const contentKey = overview ? 'overview' : page === 'admin-round' ? page + props.selectedAdminCompetitionId : page;
  const reportView = page === 'admin-review' && activeApplicationId ? drawerOrigin : page;
  const [queueCount, setQueueCount] = useState(null);

  useEffect(() => {
    if (!overview) setExporting(false);
    if (page === 'admin-home') {
      setDrawerOrigin('admin-home');
      update((current) => ({ ...current, filters: clearFilters, page: 0 }));
    } else if (page === 'admin-review' && !activeApplicationId) {
      setDrawerOrigin('admin-review');
      update((current) => (current.filters.status === 'pending'
        ? current
        : { ...current, filters: { ...current.filters, status: 'pending' }, page: 0 }));
    } else if (page === 'admin-list') {
      setDrawerOrigin('admin-list');
      update((current) => (current.filters.status === 'pending'
        ? { ...current, filters: { ...current.filters, status: 'all' }, page: 0 }
        : current));
    }
  }, [page, overview, activeApplicationId]);

  const collection = overview || ['admin-results', 'admin-final-ids', 'admin-mock-papers'].includes(page);
  useEffect(() => {
    if (collection) return;
    const controller = new AbortController();
    fetch('/api/admin/applications/queue?page=1', { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => { if (!controller.signal.aborted) setQueueCount(data?.pendingTotal); })
      .catch(() => { if (!controller.signal.aborted) setQueueCount(null); });
    return () => controller.abort();
  }, [collection, page]);

  const pending = !collection
    ? queueCount
    : applications.filter((item) => reviewStatus(item) === 'pending').length;

  const openList = async (filters = {}, allYears = false) => {
    const nextFilters = { ...clearFilters, ...filters };
    const targetPage = nextFilters.status === 'pending' ? 'admin-review' : 'admin-list';
    if (await navigate(targetPage, '') === false) return;
    setDrawerOrigin(targetPage);
    update((current) => ({
      year: allYears ? '' : current.year,
      filters: nextFilters,
      page: 0,
    }));
  };

  const changeFilters = (nextFilters) => {
    const targetPage = nextFilters.status === 'pending' ? 'admin-review' : 'admin-list';
    update((current) => ({ ...current, filters: nextFilters, page: 0 }));
    setDrawerOrigin(targetPage);
    if (page !== targetPage || activeApplicationId) {
      void navigate(targetPage, '', '', undefined, { preserveScroll: true });
    }
  };

  const openDrawer = (applicationId) => {
    const origin = page === 'admin-home'
      ? 'admin-home'
      : (report.filters.status === 'pending' ? 'admin-review' : 'admin-list');
    setDrawerOrigin(origin);
    void navigate('admin-review', applicationId, '', undefined, { preserveScroll: true });
  };

  const closeDrawer = () => {
    const targetPage = drawerOrigin === 'admin-home'
      ? 'admin-home'
      : (report.filters.status === 'pending' ? 'admin-review' : 'admin-list');
    void navigate(targetPage, '', '', undefined, { preserveScroll: true });
  };

  const download = async () => {
    if (!overview && await navigate('admin-list', '') === false) return;
    setMenuOpen(false);
    setExporting(true);
  };
  const help = () => { setMenuOpen(false); showGuide(true); };
  const style = 'admin-design' + (expanded ? '' : ' collapsed');
  return (
    <ReportContext.Provider value={{
      report,
      update,
      openList,
      changeFilters,
      openDrawer,
      closeDrawer,
      drawerOrigin,
      exporting,
      setExporting,
    }}
    >
      <div className={'admin-shell portal-admin' + (expanded ? '' : ' compact-admin')} data-page={page}>
        <a className="skip-link" href="#main-content">ข้ามไปยังเนื้อหาหลัก</a>
        <div className={style}>
          <Navigation
            {...props}
            {...{ pending, expanded, openList, help, download, drawerOrigin, report }}
            toggle={() => setExpanded(!expanded)}
          />
          <Header
            key={overview ? 'overview' : page}
            {...props}
            {...{ pending, expanded, openList, help }}
            toggle={() => setExpanded(!expanded)}
            query={overview ? report.filters.query : ''}
          />
          {guide && (
            <Dialog title="คู่มือการใช้งาน" close={() => showGuide(false)}>
              <div className="help">
                <h3>ค้นหาใบสมัคร</h3>
                <p>กด Ctrl K หรือ ⌘ K พิมพ์ชื่อ โรงเรียน หรือเลขประจำตัวสอบ แล้วกด Enter เพื่อค้นหาทุกปี</p>
                <h3>ตรวจใบสมัคร</h3>
                <p>เลือกผู้สมัครในรายการ ตรวจยอดและหลักฐานก่อนยืนยัน หากพบปัญหาให้ระบุเหตุผลเพื่อแจ้งผู้สมัคร</p>
                <h3>ส่งออกรายงาน</h3>
                <p>เลือกปี วันที่บนกราฟ หรือรายการสอบ แล้วเลือกส่งออกทั้งหมดหรือตามตัวกรองเป็นไฟล์ CSV</p>
                <button className="btn primary" onClick={() => showGuide(false)}>เข้าใจแล้ว</button>
              </div>
            </Dialog>
          )}
        </div>
        <main key={contentKey} data-view={reportView} id="main-content" tabIndex="-1" inert={menuOpen}>
          {children}
          <footer className="page-footer">
            <span>© 2026 OCEC Portal</span>
            <a href="https://lin.ee/3hzFg1z" target="_blank" rel="noopener noreferrer">ศูนย์ช่วยเหลือ</a>
            <a href="https://www.flaticon.com/uicons" target="_blank" rel="noreferrer">UIcons by Flaticon</a>
          </footer>
        </main>
        {toast && (
          <div className="toast" role="status" aria-live="polite">
            <span><Icon name="check" size={16} /></span>
            <p>{toast}</p>
            <button aria-label="ปิดการแจ้งเตือน" onClick={() => setToast('')}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
      </div>
    </ReportContext.Provider>
  );
}
