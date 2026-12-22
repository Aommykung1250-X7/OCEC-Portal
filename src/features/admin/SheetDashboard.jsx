import { useState } from 'react';
import {
  Files,
  CheckCircle2,
  Clock3,
  AlertCircle,
  RefreshCw,
  CalendarDays,
  HardDrive,
  ListChecks,
  ChevronDown,
} from 'lucide-react';
import './workspace.css';

const metrics = [
  ['total', 'ต้องซิงค์', Files],
  ['synced', 'ซิงค์สำเร็จ', CheckCircle2],
  ['waiting', 'รอดำเนินการ', Clock3],
  ['failed', 'พบปัญหา', AlertCircle],
];
const fmt = (n) => Number(n).toLocaleString('th-TH');
function Filter({ value, change, label, options, Icon }) {
  return (
    <label className="oc-filter">
      <Icon size={18} />
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        <option value="">{label}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <ChevronDown size={16} />
    </label>
  );
}
export function SheetDashboard({ data, refresh, enabled }) {
  const [year, setYear] = useState('');
  const [exam, setExam] = useState('');
  const [busy, setBusy] = useState('');
  const [message, say] = useState('');
  const { rounds = [], storage } = data?.copies || {};
  const byYear = rounds.filter((r) => !year || r.year === year);
  const rows = byYear.filter((r) => !exam || r.short_name === exam);
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const percent = sum('total') ? Math.floor((sum('synced') * 10000) / sum('total')) / 100 : 0;
  const offline = !!data && (!data.workspace?.connected || data.workspace?.health === 'reconnect');
  async function check(repair) {
    setBusy(repair ? 'repair' : 'check');
    say('');
    try {
      const response = await fetch('/api/admin/integrations/sheets/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, competition: exam, repair }),
      });
      const d = await response.json();
      if (!response.ok) throw Error(d.error || 'ตรวจสอบไม่สำเร็จ');
      say(
        'ตรงกัน ' +
          d.matched +
          ' · ตกหล่น ' +
          d.missing +
          ' · ข้อมูลเก่า ' +
          d.outdated +
          ' · ต้องตรวจเอง ' +
          d.conflict +
          (repair ? ' · เพิ่มเข้าคิว ' + d.queued : ''),
      );
      await refresh();
    } catch (e) {
      say(e.message);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="oc-copy">
      <div className="oc-row">
        <h1>Google Sheets</h1>
        <strong className={'oc-badge ' + (offline ? 'warn' : '')}>
          {!data
            ? 'กำลังตรวจสอบ'
            : offline
              ? 'ต้องเชื่อมต่อใหม่'
              : data.workspace?.health === 'healthy'
                ? 'เชื่อมต่อแล้ว'
                : data.workspace?.health === 'checking'
                  ? 'กำลังตรวจสอบ'
                  : 'ตรวจสอบการเชื่อมต่อ'}
        </strong>
        <button onClick={refresh} disabled={!enabled || !!busy}>
          <RefreshCw size={16} />
          รีเฟรช
        </button>
      </div>
      <p>สำเนาใบสมัครที่อนุมัติแล้ว · นับแยกตามรายการสอบ · ส่งออกรายงานจากฐานข้อมูลได้ทันที</p>
      {offline && (
        <div className="oc-note">
          ระบบยังรับใบสมัครได้ งานที่รอ Google จะดำเนินการต่อหลังเชื่อมบัญชีเดิมอีกครั้ง <a href="#oc-connect">ไปที่การเชื่อมต่อ</a>
        </div>
      )}
      <div className="oc-row">
        <Filter
          Icon={CalendarDays}
          label="ทุกปีการศึกษา"
          value={year}
          change={(v) => {
            setYear(v);
            setExam('');
            say('');
          }}
          options={[...new Map(rounds.map((r) => [r.year, 'ปีการศึกษา ' + r.displayYear]))]}
        />
        <Filter
          Icon={ListChecks}
          label="ทุกรายการสอบ"
          value={exam}
          change={(v) => {
            setExam(v);
            say('');
          }}
          options={[...new Set(byYear.map((r) => r.short_name))].map((v) => [v, v])}
        />
      </div>
      <div className="oc-metrics">
        {metrics.map(([key, label, Icon]) => (
          <article key={key} className={'oc-' + key}>
            <span>
              <Icon size={23} />
            </span>
            <div>
              {label}
              <strong>{data?.copies ? fmt(sum(key)) : '—'}</strong>
            </div>
          </article>
        ))}
      </div>
      <section className="oc-card">
        <div className="oc-row">
          <h2>ความครบถ้วนของข้อมูล</h2>
          <b>{sum('total') ? percent + '%' : '—'}</b>
        </div>
        <progress value={percent} max="100" aria-label="ความครบถ้วนของข้อมูล" />
        <p>อิงจากประวัติซิงค์และการตรวจชีตล่าสุด · ระบบตรวจทุก 6 ชั่วโมง</p>
        <div className="oc-preview">
          <table>
            <thead>
              <tr>
                <th>รายการสอบ</th>
                <th>ต้องซิงค์</th>
                <th>สำเร็จ</th>
                <th>รอ</th>
                <th>ปัญหา</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.short_name} {r.round_type.replace('_', ' ')} {r.displayYear}
                    <small>
                      {r.checked_at
                        ? 'ตรวจล่าสุด ' +
                          new Date(r.checked_at).toLocaleString('th-TH-u-ca-gregory', { timeZone: 'Asia/Bangkok' })
                        : 'ยังไม่ได้ตรวจเทียบ'}
                    </small>
                  </td>
                  {metrics.map(([k]) => (
                    <td key={k} className={r[k] ? 'oc-' + k : ''}>
                      {fmt(r[k])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p>{data?.copies ? 'ยังไม่มีรายการที่อนุมัติในขอบเขตนี้' : 'กำลังโหลดข้อมูล…'}</p>}
        <div className="oc-row oc-actions">
          {[false, true].map((repair) => (
            <button
              key={String(repair)}
              disabled={!enabled || !!busy || offline || !rows.length}
              onClick={() => check(repair)}
            >
              <RefreshCw size={16} />
              {busy === (repair ? 'repair' : 'check')
                ? 'กำลังตรวจสอบ…'
                : repair
                  ? 'ซิงค์รายการตกหล่น'
                  : 'ตรวจสอบความครบถ้วน'}
            </button>
          ))}
        </div>
        {message && <p role="status">{message}</p>}
      </section>
      {storage && (
        <section className="oc-card">
          <div className="oc-row">
            <HardDrive size={22} />
            <h2>ไฟล์ชั่วคราวของใบสมัคร</h2>
            <b>
              {(Number(storage.bytes) / 1048576).toFixed(2)} MB · {fmt(storage.files)} ไฟล์
            </b>
          </div>
          <p>
            รอย้ายไป Drive {storage.transferring} · เก็บไว้ตรวจสลิป {storage.held} · รอลบ {storage.cleaning} · พบปัญหา{' '}
            {storage.failed}
          </p>
        </section>
      )}
      <span id="oc-connect" />
    </div>
  );
}
