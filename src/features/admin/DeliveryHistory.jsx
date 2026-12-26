import { useEffect, useState } from 'react';
import { ExternalLink, History } from 'lucide-react';

const dateTime = new Intl.DateTimeFormat('th-TH-u-ca-gregory', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok',
});
const displayDay = day => day.split('-').reverse().join('/');

export function DeliveryResult({ result }) {
  return (
    <div className="delivery-result">
      <span>เพิ่มใหม่ <b>{result.inserted}</b> · ข้ามรายการเดิม <b>{result.skipped}</b></span>
      {!!result.failed && <strong role="alert">ตรวจสอบไม่สำเร็จ {result.failed} รายการ</strong>}
      {result.results.map(row => row.failed
        ? <strong key={row.competition}>{row.competition} · {row.message || "ซิงค์ไม่สำเร็จ ลองซิงค์ช่วงเดิมอีกครั้ง"}</strong>
        : <span key={row.spreadsheetUrl}>
            <a href={row.spreadsheetUrl} target="_blank" rel="noreferrer">{row.competition} {row.tab} · เพิ่ม {row.inserted} <ExternalLink size={13} /></a>
            {row.legacyUrl && <a href={row.legacyUrl} target="_blank" rel="noreferrer">ไฟล์เดิม {row.legacy} รายการ</a>}
          </span>)}
    </div>
  );
}

function nextPeriod({ startDate, endDate }) {
  const day = 86400000;
  const end = Date.parse(endDate);
  const duration = end - Date.parse(startDate) + day;
  return [end + day, end + duration].map(time => new Date(time).toISOString().slice(0, 10));
}

export function DeliveryHistory({ year, kind, refresh, onNext, disabled }) {
  const [history, setHistory] = useState([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    fetch('/api/admin/mock-sheets/history?' + new URLSearchParams({ year, kind }), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(data => { if (!controller.signal.aborted) setHistory(data.history); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [year, kind, refresh]);
  return (
    <section className="surface delivery-history">
      <h2><History size={20} /> ประวัติการซิงค์ {kind === 'mock' ? 'Mock' : 'ข้อสอบเก่า'}</h2>
      {error ? <p role="alert">โหลดประวัติไม่สำเร็จ</p> : !history.length ? <p>ยังไม่มีประวัติในปีการศึกษานี้</p> :
        <div className="delivery-log">
          {history.map(({ id, createdAt, actor, result }) => (
            <article key={id}>
              <div>
                <b>{displayDay(result.startDate)} – {displayDay(result.endDate)}</b>
                <small>{dateTime.format(new Date(createdAt))} · {actor || 'ผู้ดูแลระบบ'}</small>
                <small>{[result.competition || 'ทุกรายการสอบ', result.round?.replace('_',' ') || 'ทุกรอบ', result.grade, result.paper,
                  result.approvedOnly ? 'อนุมัติแล้ว' : 'รวมรอตรวจ'].filter(Boolean).join(' · ')}</small>
              </div>
              <DeliveryResult result={result} />
              {!result.failed && <button className="delivery-next" type="button" disabled={disabled}
                onClick={() => onNext(...nextPeriod(result))}>เลือกช่วงวันที่ถัดไป</button>}
            </article>
          ))}
        </div>}
    </section>
  );
}
