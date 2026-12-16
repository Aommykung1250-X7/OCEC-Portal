import { useContext, useMemo, useRef, useState } from 'react';
import { CalendarDays, Download } from 'lucide-react';
import { formatGregorianCompetitionYear } from '../../competitionDisplay.js';
import { AdminTasks } from './AdminTasks.jsx';
import { Metrics, Trend, Breakdown } from './AdminCharts.jsx';
import { Applications, Choose, Dialog } from './AdminRecords.jsx';
import { AdminReviewDrawer } from './AdminReviewDrawer.jsx';
import { clearFilters, exportApplications, fmt, matches, reportRow } from './adminReport.js';
import { ReportContext } from './AdminNavigation.jsx';

const colors = ['#2463f3', '#12b99c', '#ffb43d', '#fb7b8c', '#7fc5ff', '#9151cc', '#12839e'];

export function AdminHomePage(props) {
  const {
    applications,
    examCatalog,
    navigate,
    expanded: routeExpanded,
    activeApplicationId,
    updatedAt,
    backendEnabled,
    mutationVersion,
    onApprove,
    onReject,
    onDelete,
    onSlipIssue,
    notify,
  } = props;
  const {
    report,
    update,
    openList,
    changeFilters,
    openDrawer,
    closeDrawer,
    drawerOrigin,
    exporting,
    setExporting,
  } = useContext(ReportContext);
  const { filters, year, page } = report;
  const [scope, setScope] = useState('all');
  const stage = useRef(null);
  const expanded = activeApplicationId ? drawerOrigin !== 'admin-home' : routeExpanded;
  const records = useMemo(() => applications.map(reportRow), [applications]);
  const rows = useMemo(() => records.filter((row) => !year || row.academicYear === year), [records, year]);
  const years = [...new Set([
    ...examCatalog.map((e) => formatGregorianCompetitionYear(e.year)),
    ...records.map((r) => r.academicYear),
  ])].filter(Boolean).sort().reverse();
  const days = [...new Set(rows.map((r) => r.day).filter(Number.isFinite))].sort((a, b) => a - b);
  if (filters.day !== null && !days.includes(filters.day)) days.unshift(filters.day);
  const names = new Set(rows.flatMap((row) => row.competitions.map((c) => c.short)));
  const exams = [...names].map((name, i) => ({ name, color: colors[i % colors.length] }));
  const list = rows.filter((row) => matches(row, filters));
  const close = () => setExporting(false);
  const selected = scope === 'all' ? rows : list;
  const actualPage = Math.min(page, Math.max(0, Math.ceil(list.length / 10) - 1));
  const fallbackApplication = activeApplicationId
    ? applications.find((item) => item.id === activeApplicationId) || null
    : null;
  const isReviewHeading = expanded && filters.status === 'pending';

  return (
    <div className="admin-home-page">
      <div className="admin-design">
        <div className="dashboard-grid">
          <div className="title">
            <div>
              <h1 aria-label={expanded ? (isReviewHeading ? 'ตรวจใบสมัคร' : 'รายการใบสมัคร') : 'ภาพรวมผู้ดูแลระบบ'}>
                {expanded ? (isReviewHeading ? 'ตรวจใบสมัคร' : 'รายการใบสมัคร') : 'ภาพรวมการสมัคร'}
              </h1>
              <p>
                {updatedAt ? 'อัปเดตล่าสุด ' + updatedAt.toLocaleString('th-TH-u-ca-gregory', {
                  dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Bangkok',
                }) + ' น.' : 'กำลังโหลดข้อมูลใบสมัคร…'}
              </p>
            </div>
            <div className="controls">
              <Choose
                label="ปีการศึกษา"
                value={year || 'all'}
                values={{ all: 'ทุกปีการศึกษา', ...Object.fromEntries(years.map((y) => [y, 'ปีการศึกษา ' + y])) }}
                onChange={(value) => update({
                  year: value === 'all' ? '' : value,
                  filters: isReviewHeading ? { ...clearFilters, status: 'pending' } : clearFilters,
                  page: 0,
                })}
              >
                <CalendarDays size={18} />
              </Choose>
              <button className="btn primary" onClick={() => setExporting(true)}>
                <Download />
                ส่งออกรายงาน
              </button>
            </div>
          </div>
          {!expanded && (
            <>
              <Metrics rows={rows} open={openList} />
              <div className="charts">
                <Trend rows={rows} open={openList} />
                <Breakdown exams={exams} rows={rows} open={openList} />
              </div>
            </>
          )}
          <Applications
            {...{ exams, days, list, filters, expanded, stage }}
            change={changeFilters}
            page={actualPage}
            setPage={(next) => update({ ...report, page: next })}
            show={(row) => openDrawer(row.id)}
            reset={() => changeFilters(clearFilters)}
            toggle={expanded ? () => { update({ ...report, filters: clearFilters, page: 0 }); navigate('admin-home', ''); } : () => openList(filters)}
          />
        </div>
        {exporting && (
          <Dialog title="ส่งออกรายงาน" close={close}>
            <div className="export">
              <p>ดาวน์โหลดข้อมูล{year ? 'ปีการศึกษา ' + year : 'ทุกปีการศึกษา'} เป็นไฟล์ CSV สำหรับเปิดใน Excel</p>
              {[['all', 'ใบสมัครทั้งหมด', rows], ['list', 'ตามตัวกรองที่เลือก', list]].map(([key, text, data]) => (
                <label key={key}>
                  <input
                    type="radio"
                    name="scope"
                    value={key}
                    checked={scope === key}
                    onChange={() => setScope(key)}
                  />
                  {text}
                  <b>{fmt(data.length)} ใบ</b>
                </label>
              ))}
              <div className="actions">
                <button className="btn" onClick={close}>ยกเลิก</button>
                <button
                  className="btn primary"
                  disabled={!selected.length}
                  onClick={() => {
                    exportApplications(selected);
                    close();
                  }}
                >
                  <Download />
                  ดาวน์โหลด CSV
                </button>
              </div>
            </div>
          </Dialog>
        )}
        {activeApplicationId ? (
          <AdminReviewDrawer
            key={activeApplicationId}
            applicationId={activeApplicationId}
            fallbackApplication={fallbackApplication}
            backendEnabled={backendEnabled}
            mutationVersion={mutationVersion}
            onApprove={onApprove}
            onReject={onReject}
            onDelete={onDelete}
            onSlipIssue={onSlipIssue}
            notify={notify}
            navigate={navigate}
            onClose={closeDrawer}
          />
        ) : null}
      </div>
      {!expanded && <AdminTasks {...props} applications={rows} />}
    </div>
  );
}
