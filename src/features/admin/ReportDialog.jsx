import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Download, GripVertical, History, Save, X } from 'lucide-react';
import { fields, groups, presets, RESULT_ROSTER } from '../../../shared/reportFields.js';
import { clearFilters, reviewFilters } from './adminReport.js';
import { Dialog } from './AdminRecords.jsx';
import { TemplateLibrary, TemplateConfirmation } from './ReportTemplates.jsx';
import './workspace.css';

const root = '/api/admin/reports';
const initial = 'สรุปใบสมัคร';
const date = (d) => new Date(d).toLocaleString('th-TH-u-ca-gregory', { timeZone: 'Asia/Bangkok' });
async function send(action, options, signal, method = 'POST') {
  const response = await fetch(root + action, {
    signal,
    cache: 'no-store',
    ...(options && {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
    }),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'ไม่สามารถสร้างรายงานได้');
  return action === '/download' ? response.blob() : response.json();
}
function Select({ label, values, value, change }) {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {Object.entries(values).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
}
const choices = (items) => Object.fromEntries(items.map((i) => [i, i]));
export function ReportDialog({ report, years, applications, close }) {
  const [scope, setScope] = useState('all');
  const [config, set] = useState({
    ...presets[initial],
    name: initial,
    format: 'xlsx',
    filters: { ...clearFilters, year: report.year || '' },
  });
  const [meta, setMeta] = useState({ templates: [], history: [] });
  const [name, setName] = useState('');
  const [library, setLibrary] = useState(false);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [notice, setNotice] = useState('');
  const nameInput = useRef(null);
  const [history, showHistory] = useState(false);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const drag = useRef(null);
  const { columns, filters, mode } = config;
  const isRoster = config.name === RESULT_ROSTER;
  const ready = preview?.config === config;
  const refresh = () =>
    send('')
      .then(setMeta)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    if (!columns.length) return;
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const data = await send('/preview', config, controller.signal);
        if (controller.signal.aborted) return;
        setPreview({ ...data, config });
        setError('');
        if (waiting && !data.queue.pending) {
          setWaiting(false);
          if (data.total) void download('xlsx', true);
        } else if (data.queue.pending) timer = setTimeout(load, 4000);
      } catch (e) {
        if (!controller.signal.aborted) {
          setWaiting(false);
          setError(e.message);
        }
      }
    }
    timer = setTimeout(load, 250);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [config, waiting]);
  function update(changes) {
    setWaiting(false);
    setError('');
    set((c) => ({ ...c, ...changes }));
  }
  function filter(key, value) {
    setScope('custom');
    update({ filters: { ...filters, [key]: value } });
  }
  function choose(value) {
    if (selected && value === selected.name) return applyTemplate(selected);
    setSelected(null);
    setEditing(false);
    setName('');
    setNotice('');
    if (value === 'กำหนดเอง') return update({ name: value, awardsOnly: false });
    const p = Object.hasOwn(presets, value) ? presets[value] : meta.templates.find((t) => t.name === value);
    if (!p) return;
    setScope('custom');
    update({
      name: value,
      ...(value === RESULT_ROSTER ? {format:'xlsx'} : {}),
      columns: p.columns,
      mode: p.mode,
      split: !!p.split,
      awardsOnly: !!p.awardsOnly,
      filters: {
        ...filters,
        round: p.round || 'all',
        status: p.status || 'all',
        ...(value === RESULT_ROSTER && { source: 'all' }),
      },
    });
  }
  function selectColumns(next) {
    setNotice('');
    update({ columns: next, name: 'กำหนดเอง' });
  }
  function move(i, to) {
    if (i < 0 || to < 0 || to >= columns.length) return;
    const next = [...columns];
    next.splice(to, 0, ...next.splice(i, 1));
    selectColumns(next);
  }
  function applyTemplate(item, edit = false) {
    setLibrary(false);
    showHistory(false);
    setSelected(item);
    setEditing(edit);
    setName(edit ? item.name : '');
    setNotice('');
    update({ columns: item.columns, name: item.name });
    if (edit) requestAnimationFrame(() => nameInput.current?.focus());
  }
  function requestSave(overwrite) {
    setWaiting(false);
    setConfirmation({
      ...(overwrite ? selected : {}),
      name: name.trim(),
      columns: [...columns],
    });
  }
  async function download(format, wait = false) {
    setBusy(true);
    try {
      const file = await send('/download', {
        ...config,
        format,
        split: format === 'xlsx' && !!config.split,
        wait,
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = 'OCEC-' + (filters.year || 'all') + '-' + config.name + '.' + format;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const exams = [...new Set(applications.flatMap((a) => a.competitions.map((c) => c.short)))].sort();
  return (
    <Dialog title="ส่งออกรายงาน" close={close}>
      <div className="oc-report">
        <div className="oc-row">
          <span>ข้อมูลจากฐานข้อมูลโดยตรง {ready && ' · ' + date(preview.asOf)}</span>
          <button className="btn small" onClick={() => { setWaiting(false); setLibrary(true); }}>
            รูปแบบที่บันทึก
          </button>
          <button className="btn small" onClick={() => showHistory(!history)}>
            <History />
            {history ? 'กลับไปสร้างรายงาน' : 'ประวัติการส่งออก'}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {library && <TemplateLibrary send={send} close={() => setLibrary(false)} useTemplate={applyTemplate}
          deleted={item => {
            if (item.id === selected?.id) {
              setSelected(null);
              setEditing(false);
              setName('');
              setNotice('');
              update({ name: 'กำหนดเอง' });
            }
          }} />}
        {confirmation && <TemplateConfirmation send={send} item={confirmation} close={() => setConfirmation(null)}
          done={item => {
            setConfirmation(null);
            applyTemplate(item);
            setNotice('บันทึกรูปแบบให้ทีมแล้ว');
          }} />}
        {history ? (
          <div className="oc-history">
            {meta.history.length === 0 && 'ยังไม่มีประวัติการส่งออก'}
            {meta.history.map((h) => (
              <details key={h.id}>
                <summary>
                  {h.settings.name} · {h.row_count} แถว · {h.settings.format.toUpperCase()} · {h.display_name} ·{' '}
                  {date(h.created_at)}
                </summary>
                <p>
                  {Object.values(h.settings.filters)
                    .filter((v) => v && v !== 'all')
                    .join(' · ') || 'ทั้งหมด'}
                </p>
                {h.settings.columns.map((c) => fields[c]).join(' · ')}
              </details>
            ))}
          </div>
        ) : (
          <>
            <div className="oc-row oc-scope">
              {[
                ['all', 'ใบสมัครทั้งหมด'],
                ['list', 'ตามตัวกรองที่เลือก'],
              ].map(([key, label]) => (
                <label key={key}>
                  <input
                    type="radio"
                    checked={scope === key}
                    onChange={() => {
                      setScope(key);
                      update({
                        filters: {
                          ...(key === 'list' ? report.filters : clearFilters),
                          year: report.year || '',
                          ...(isRoster && { source: 'all' }),
                        },
                      });
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
            {isRoster && <p>ส่งออกเฉพาะใบสมัครที่อนุมัติและมีเลขสอบแล้ว แยกชีตตามรายการและรอบ เลือกชีตที่ตรงกับไฟล์รางวัล</p>}
            <div className={isRoster ? "oc-grid oc-roster-grid" : "oc-grid"}>
              <Select
                label="รูปแบบรายงาน"
                values={choices(['กำหนดเอง', ...Object.keys(presets), ...meta.templates.map((t) => t.name), ...(selected ? [selected.name] : [])])}
                value={config.name}
                change={choose}
              />
              {!isRoster && (
                <Select
                  label="การแยกแถว"
                  values={{ item: 'ต่อรายการสอบ', application: 'ต่อใบสมัคร', paper: 'ต่อข้อสอบเก่า' }}
                  value={mode}
                  change={(mode) => update({ mode, split: false, name: 'กำหนดเอง' })}
                />
              )}
              <Select
                label="ปีที่ส่งออก"
                values={{ '': 'ทุกปี', ...choices(years) }}
                value={filters.year}
                change={(v) => filter('year', v)}
              />
              <Select
                label="รายการสอบ"
                values={{ all: 'ทุกรายการ', ...choices(exams) }}
                value={filters.exam}
                change={(v) => filter('exam', v)}
              />
              <Select
                label="รอบสอบ"
                values={{ all: 'ทุกรอบ', Heat: 'HEAT', Final: 'FINAL', 'Final X': 'FINAL X' }}
                value={filters.round}
                change={(v) => filter('round', v)}
              />
              <Select
                label="สถานะใบสมัคร"
                values={reviewFilters}
                value={filters.status}
                change={(v) => filter('status', v)}
              />
              {!isRoster && (
                <Select
                  label="ช่องทางสมัคร"
                  values={{ all: 'ทั้งหมด', กลุ่ม: 'กลุ่ม', รายบุคคล: 'รายบุคคล' }}
                  value={filters.source}
                  change={(v) => filter('source', v)}
                />
              )}
              {['start', 'end'].map((k, i) => (
                <label key={k}>
                  {i ? 'วันสิ้นสุด' : 'วันเริ่มต้น'}
                  <input
                    type="date"
                    value={filters[k] || ''}
                    onChange={(e) => {
                      setScope('custom');
                      update({ filters: { ...filters, day: null, [k]: e.target.value } });
                    }}
                  />
                </label>
              ))}
            </div>
            {(filters.query || filters.day != null) && (
              <button
                className="btn small"
                onClick={() => update({ filters: { ...filters, query: '', day: null } })}
              >
                ล้างการค้นหาและวันที่จากรายการ {filters.query} ×
              </button>
            )}
            <div className="oc-row">
              <strong>
                เลือกคอลัมน์ · {columns.length} / {Object.keys(fields).length}
              </strong>
              <button onClick={() => selectColumns(Object.keys(fields))}>เลือกทั้งหมด</button>
              <button onClick={() => selectColumns([])}>ล้างทั้งหมด</button>
              <button onClick={() => choose(initial)}>ค่าเริ่มต้น</button>
            </div>
            <div className="oc-columns">
              <div className="oc-box">
                {Object.entries(groups).map(([group, keys]) => (
                  <section key={group}>
                    <h3>{group}</h3>
                    {Object.entries(keys).map(([k, label]) => (
                      <label key={k}>
                        <input
                          type="checkbox"
                          checked={columns.includes(k)}
                          onChange={(e) =>
                            selectColumns(e.target.checked ? [...columns, k] : columns.filter((c) => c !== k))
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </section>
                ))}
              </div>
              <div className="oc-box">
                <h3>ลำดับในไฟล์ · ลากหรือกดลูกศร</h3>
                {!columns.length && <p>เลือกคอลัมน์ที่ต้องการส่งออก</p>}
                <table aria-label="ลำดับคอลัมน์">
                  <tbody>
                    {columns.map((k, i) => (
                      <tr
                        key={k}
                        draggable
                        onDragStart={(e) => {
                          drag.current = k;
                          e.dataTransfer.setData('text/plain', k);
                        }}
                        onDragEnd={() => {
                          drag.current = null;
                        }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          move(columns.indexOf(drag.current), i);
                        }}
                      >
                        <td>
                          <GripVertical />
                          {i + 1}
                        </td>
                        <td>{fields[k]}</td>
                        <td>
                          {[
                            [ArrowUp, -1, 'ขึ้น'],
                            [ArrowDown, 1, 'ลง'],
                          ].map(([Icon, d, label]) => (
                            <button
                              key={label}
                              aria-label={'เลื่อน' + fields[k] + label}
                              disabled={!columns[i + d]}
                              onClick={() => move(i, i + d)}
                            >
                              <Icon />
                            </button>
                          ))}
                          <button
                            aria-label={'เอา' + fields[k] + 'ออก'}
                            onClick={() => selectColumns(columns.filter((c) => c !== k))}
                          >
                            <X />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {selected && <div className="oc-row">
              <strong className="break-all">{editing ? 'กำลังแก้ไข' : 'รูปแบบของทีม'} · {selected.name}</strong>
              {!editing && <button onClick={() => {
                setEditing(true);
                setName(selected.name);
                setNotice('');
                nameInput.current?.focus();
              }}>แก้ไขรูปแบบนี้</button>}
            </div>}
            <div className="oc-row">
              <input ref={nameInput} aria-label="ชื่อรูปแบบ" placeholder="ตั้งชื่อรูปแบบสำหรับทีม"
                maxLength={70} value={name} onChange={e => { setName(e.target.value); setNotice(''); }} />
              <button className="btn small" disabled={!columns.length || !name.trim() || busy}
                onClick={() => requestSave(editing)}>
                <Save />
                {editing ? 'บันทึกทับรูปแบบ' : 'บันทึกรูปแบบ'}
              </button>
              {editing && <>
                <button disabled={!columns.length || !name.trim() || name.trim() === selected.name || busy}
                  onClick={() => requestSave(false)}>บันทึกเป็นรูปแบบใหม่</button>
                <button onClick={() => applyTemplate(selected)}>ยกเลิกการแก้ไข</button>
              </>}
              {notice && <span role="status">{notice}</span>}
            </div>
            <div className="oc-row">
              <label>
                <input
                  type="checkbox"
                  checked={!!config.split}
                  disabled={mode === 'application'}
                  onChange={(e) => update({ split: e.target.checked })}
                />
                แยกแท็บ Excel ตามรายการและรอบ
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!config.awardsOnly}
                  onChange={(e) => update({ awardsOnly: e.target.checked, name: 'กำหนดเอง' })}
                />
                เฉพาะผู้มีผลรางวัลที่ประกาศแล้ว
              </label>
            </div>
            <strong>
              ตัวอย่างก่อนดาวน์โหลด{' '}
              {ready
                ? '· ' + preview.total.toLocaleString() + ' แถว · แสดงไม่เกิน 8 แถว'
                : columns.length && !error
                  ? '· กำลังอ่านข้อมูล…'
                  : ''}
            </strong>
            {ready && (
              <div className="oc-preview">
                <table>
                  <thead>
                    <tr>
                      {columns.map((k) => (
                        <th key={k}>{fields[k]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sample.map((row, i) => (
                      <tr key={i}>
                        {row.map((v, j) => (
                          <td key={j}>{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {ready && preview.queue.pending > 0 && (
              <div className="oc-note">
                ทั้งระบบมี {preview.queue.pending} คำขอรอบันทึก รวมแบบกลุ่ม {preview.queue.groups} คำขอ ·
                ไฟล์ปัจจุบันยังไม่รวมคำขอที่บันทึกไม่เสร็จ
                <button onClick={() => setWaiting(!waiting)}>
                  {waiting ? 'ยกเลิกการรอ' : 'รอคิวครบแล้วดาวน์โหลด Excel'}
                </button>
                {waiting && ' เปิดหน้าต่างนี้ไว้ระหว่างรอ'}
              </div>
            )}
            <div className="oc-row oc-footer">
              <span>
                {ready ? preview.total.toLocaleString() + ' แถว · ' : ''}
                {columns.length} คอลัมน์
              </span>
              <button
                className="btn"
                disabled={!ready || !preview.total || busy || waiting}
                onClick={() => download('csv')}
              >
                ดาวน์โหลด CSV
              </button>
              <button
                className="btn primary"
                disabled={!ready || !preview.total || busy || waiting}
                onClick={() => download('xlsx')}
              >
                <Download />
                ดาวน์โหลด Excel
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
