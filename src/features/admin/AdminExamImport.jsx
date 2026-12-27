import { useState } from 'react';
import { AdminYearSelect } from './AdminYearSelect.jsx';
import {
  CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Download, FileCheck2, FileSpreadsheet,
  GraduationCap, Medal, UploadCloud,
} from 'lucide-react';
import { PageHeading } from '../../components/ui/index.jsx';
import { compareCompetitionYearsDescending, formatGregorianCompetitionYear, getCompetitionDisplayMeta } from '../../competitionDisplay.js';
import { getExamRoundType } from '../../examUtils.js';
import { downloadWorkbook } from '../../excel.js';
import { examLogo, fmt } from './adminReport.js';

const roundNames = { HEAT: 'Heat', FINAL: 'Final', FINAL_X: 'Final X' };
const roundOrder = Object.keys(roundNames);
const pageSize = 12;
const columns = ['CANDIDATE NO', 'GRADE', 'SCHOOL NAME', 'CANDIDATE NAME'];

function inScope(round, scope) {
  return (!scope.year || formatGregorianCompetitionYear(round.year) === scope.year)
    && Boolean(scope.competitionId) && round.competitionId === scope.competitionId;
}

function roundLabel(round) {
  return getCompetitionDisplayMeta(round).short + ' · ' + roundNames[getExamRoundType(round)] + ' ' + formatGregorianCompetitionYear(round.year);
}

function MatchTable({ rows, final, renderAction }) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const matched = rows.filter(row => row.matchStatus === 'matched');
  const issues = rows.filter(row => row.matchStatus !== 'matched');
  const visible = filter === 'matched' ? matched : filter === 'issues' ? issues : rows;
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  const start = current * pageSize;
  return <>
    <div className="import-filters" role="group" aria-label="กรองสถานะการจับคู่">
      {[
        ['all', 'ทั้งหมด', rows.length],
        ['matched', 'จับคู่แล้ว', matched.length],
        ['issues', 'ต้องตรวจ', issues.length],
      ].map(([value, label, count]) => (
        <button key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(0); }}>
          {label} {fmt(count)}
        </button>
      ))}
    </div>
    {visible.length ? <div className="import-table" key={filter + current}>
      <table>
        <thead><tr>
          <th>เลขสอบ</th><th>ผู้สมัคร</th><th>โรงเรียน</th><th>ระดับชั้น</th>
          {!final && <th>รางวัล</th>}<th>สถานะ</th>{final && <th>ดำเนินการ</th>}
        </tr></thead>
        <tbody>{visible.slice(start, start + pageSize).map(row => (
          <tr key={row.id}>
            <td data-label="เลขสอบ" className="mono-number">{row.candidateNo}</td>
            <td data-label="ผู้สมัคร">{row.candidateName}</td><td data-label="โรงเรียน">{row.schoolName}</td><td data-label="ระดับชั้น">{row.grade || '—'}</td>
            {!final && <td data-label="รางวัล">{row.award}</td>}
            <td data-label="สถานะ">{row.matchStatus === 'matched'
              ? <span className="match-status match-ok">จับคู่แล้ว</span>
              : final ? <span className="match-status match-wait">{row.matchNote || 'ต้องตรวจ'}</span> : renderAction(row)}</td>
            {final && <td data-label="ดำเนินการ">{renderAction(row)}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div> : <p role="status">ไม่มีรายการในตัวกรองนี้</p>}
    {lastPage > 0 && <div className="import-pages">
      <span>{fmt(start + 1)}–{fmt(Math.min(start + pageSize, visible.length))} จาก {fmt(visible.length)} รายการ</span>
      <button aria-label="ก่อนหน้า" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={17} /></button>
      <button aria-label="ถัดไป" disabled={current === lastPage} onClick={() => setPage(current + 1)}><ChevronRight size={17} /></button>
    </div>}
  </>;
}

export function AdminExamImport({
  final = false, navigate, notify, examCatalog, scope, onScopeChange, target, applications,
  workflow, busy, loading, locked, onFile, onCommit, renderAction, children, filePanel, reviewPanel, settingsActions, workspaceBody,
}) {
  const years = [...new Set(examCatalog.map(round => formatGregorianCompetitionYear(round.year)).filter(Boolean))]
    .sort(compareCompetitionYearsDescending);
  const exams = new Map(examCatalog.map(round => [round.competitionId, getCompetitionDisplayMeta(round).short]));
  const options = examCatalog.filter(round => inScope(round, scope) && (!final || getExamRoundType(round) !== 'HEAT'))
    .sort((a, b) => compareCompetitionYearsDescending(a.year, b.year) || a.title.localeCompare(b.title, 'th')
      || roundOrder.indexOf(getExamRoundType(a)) - roundOrder.indexOf(getExamRoundType(b)));
  const labels = new Map();
  for (const round of options) {
    const label = roundLabel(round);
    labels.set(label, (labels.get(label) || 0) + 1);
  }
  function optionLabel(round) {
    const label = roundLabel(round);
    if (labels.get(label) > 1) return label + ' · ' + round.id;
    return scope.year && scope.competitionId ? roundNames[getExamRoundType(round)] : label;
  }
  const confirmed = target ? applications.filter(app => app.status === 'confirmed'
    && app.competitions?.some(item => item.roundId === target.id)).length : 0;
  const logo = target && examLogo(target.competitionId);
  const headers = final ? columns : [...columns, 'AWARD'];
  const action = final ? 'บันทึกเลขประจำตัวสอบ' : 'ประกาศผลสอบ';
  const rows = workflow?.rows || [];
  const disabled = !target || !inScope(target, scope) || busy || loading || locked;
  const canCommit = !disabled && workflow?.id && rows.length && rows.every(row => row.matchStatus === 'matched');

  function change(patch) {
    const next = { ...scope, ...patch };
    for (const key of ['resultRound', 'finalRound']) {
      if (!examCatalog.some(round => round.id === next[key] && inScope(round, next))) next[key] = '';
    }
    onScopeChange(next);
  }

  async function template() {
    try {
      await downloadWorkbook([{ name: 'Import', rows: [headers] }],
        final ? 'ocec-final-ids-template.xlsx' : 'ocec-results-template.xlsx');
    } catch (error) {
      notify(error?.message || 'ดาวน์โหลดไฟล์ตัวอย่างไม่สำเร็จ');
    }
  }

  return <div className="page-stack admin-import-workspace">
    <PageHeading title="นำเข้าข้อมูลสอบ" description="เลือกประเภทข้อมูลและรอบสอบ แล้วตรวจสอบรายชื่อก่อนยืนยัน"
      action={<AdminYearSelect years={years} value={scope.year} disabled={busy} onChange={year => change({ year })} />} />
    <section className="surface import-panel">
      <nav aria-label="นำเข้าข้อมูลสอบ" className="admin-import-tabs">
        <button aria-pressed={!final} disabled={busy} onClick={() => final && navigate('admin-results')}><Medal size={20} />ผลสอบ</button>
        <button aria-pressed={final} disabled={busy} onClick={() => !final && navigate('admin-final-ids')}><GraduationCap size={20} />เลขประจำตัว Final</button>
      </nav>
      {workspaceBody ?? <>
      <div className="import-pair">
        <div className="import-settings">
          <div className="exam-import-filters">
            <label>รายการสอบ
              <span className="import-select">
                <select value={scope.competitionId} disabled={busy} onChange={e => change({ competitionId: e.target.value })}>
                  <option value="">เลือกรายการสอบ</option>
                  {[...exams].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
                </select>
                <ChevronDown className="import-chevron" size={15} aria-hidden="true" />
              </span>
            </label>
            <label>รอบสอบ
              <span className="import-select">
                <select id={final ? undefined : 'result-round-select'} aria-label={final ? 'เลือกรายการสอบและรอบ Final' : 'เลือกรายการสอบและรอบเพื่อนำเข้าผลสอบ'}
                  value={target?.id || ''} disabled={busy || !options.length}
                  onChange={e => change({ [final ? 'finalRound' : 'resultRound']: e.target.value })}>
                  <option value="">{scope.competitionId ? 'เลือกรอบสอบ' : 'เลือกรายการสอบก่อน'}</option>
                  {options.map(round => <option key={round.id} value={round.id}>
                    {optionLabel(round)}
                  </option>)}
                </select>
                <ChevronDown className="import-chevron" size={15} aria-hidden="true" />
              </span>
            </label>
          </div>
          <div className="selected-exam" role="status">
            {logo ? <img src={logo} alt="" /> : <CalendarDays size={26} />}
            {target ? <div><strong>{roundLabel(target)}</strong><p>ยืนยันใบสมัครแล้ว {fmt(confirmed)} คน</p></div>
              : !scope.competitionId ? 'เลือกรายการสอบและรอบสอบก่อนอัปโหลดไฟล์'
              : options.length ? 'เลือกรอบสอบก่อนอัปโหลดไฟล์' : 'ยังไม่มีรอบสอบที่ตรงกับตัวเลือกนี้'}
          </div>
          {settingsActions}
        </div>
        {filePanel ?? <div className="import-file">
          <div className="import-file-head">
            <h2>{final ? 'ไฟล์เลขประจำตัวสอบ' : 'ไฟล์ผลสอบ'}</h2>
            <button onClick={template}><Download size={16} />ดาวน์โหลดไฟล์ตัวอย่าง</button>
          </div>
          <label className={'results-import-file-drop' + (disabled ? ' file-disabled' : '')}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              if (!disabled) onFile(e.dataTransfer.files[0]);
            }}>
            {locked ? <CheckCircle2 size={30} /> : <UploadCloud size={30} />}
            <span className="file-drop-copy"><strong>
              {loading ? 'กำลังโหลดสถานะ…' : busy ? 'กำลังอ่านและจับคู่…' : locked ? action + 'แล้ว'
                : workflow?.fileName || 'ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์'}
            </strong></span>
            <span className="file-select-label">{locked ? 'ล็อกชุดข้อมูลนี้แล้ว' : 'Excel (.xlsx) หรือ CSV ขนาดไม่เกิน 25 MB'}</span>
            <input type="file" aria-label="นำเข้าไฟล์" disabled={disabled} accept=".xlsx,.csv"
              onChange={e => { onFile(e.target.files[0]); e.target.value = ''; }} />
          </label>
        </div>}
      </div>
      {reviewPanel ?? <section className="import-review">
        <div className="import-review-head">
          <h2><FileCheck2 size={20} />ตรวจสอบการจับคู่</h2>
          <button disabled={!canCommit} onClick={onCommit}><Check size={17} />{locked ? action + 'แล้ว' : action}</button>
        </div>
        {loading ? <p role="status">กำลังโหลดสถานะการนำเข้า…</p> : rows.length ? <>
          <MatchTable key={target.id + workflow.id} rows={rows} final={final} renderAction={renderAction} />
          {children}
        </> : <div className="import-empty">
          <FileSpreadsheet size={32} />
          <h3>{locked ? 'ไม่พบรายชื่อในรอบนี้' : final ? 'จับคู่ด้วยชื่อผู้สมัครและโรงเรียน' : 'จับคู่ด้วยเลขประจำตัวสอบ'}</h3>
          <p>เริ่มจากไฟล์ตัวอย่างของรอบนี้ หรือเตรียมคอลัมน์ดังนี้</p>
          <div>{headers.map(c => <span key={c}>{c}</span>)}</div>
        </div>}
      </section>}
      </>}
    </section>
  </div>;
}
