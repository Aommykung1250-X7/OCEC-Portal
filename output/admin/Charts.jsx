import React, { useState } from 'react';
import { Files, CircleCheck, Clock3, FileWarning, ChevronDown } from 'lucide-react';
import { date, fmt, sources } from './data.js';

const metrics = [
  ['all', 'ใบสมัครทั้งหมด', Files],
  ['confirmed', 'ยืนยันแล้ว', CircleCheck],
  ['pending', 'รอตรวจสลิป', Clock3],
  ['issue', 'สลิปมีปัญหา', FileWarning],
];
function line(values, w, h, max) {
  const dx = w / (values.length - 1);
  const ys = values.map((v) => h - (v * h) / max);
  return ys.reduce((d, y, i) => {
    if (!i) return 'M0 ' + y;
    const mid = (i - 0.5) * dx;
    return d + ' C' + mid + ' ' + ys[i - 1] + ' ' + mid + ' ' + y + ' ' + i * dx + ' ' + y;
  }, '');
}

export function Metrics({ year, rows, open }) {
  return (
    <section className="metrics" aria-label="สรุปสถานะใบสมัคร">
      {metrics.map(([key, title, Icon]) => {
        const list = key === 'all' ? rows : rows.filter((r) => r.status === key);
        const daily = Array.from({ length: 10 }, (_, i) => list.filter((r) => r.day === 9 - i).length);
        const path = line(daily, 100, 36, Math.max(...daily, 1));
        return (
          <button
            key={key}
            onClick={() => open({ status: key })}
            className={'metric ' + key}
            aria-label={title + ' ' + fmt(list.length) + ' ใบ'}
          >
            <span className="metric-title">
              <span>
                <Icon size={19} />
              </span>
              {title}
            </span>
            <strong>{fmt(list.length)}</strong>
            <span className="today">
              {year === 2026 ? 'วันนี้' : '15 ธ.ค.'} <b>{fmt(daily.at(-1))}</b> ใบ
            </span>
            <svg className="spark" viewBox="0 -3 100 48" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id={key} x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="currentColor" stopOpacity=".24" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={path + ' L100 45 L0 45Z'} fill={'url(#' + key + ')'} />
              <path
                d={path}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </button>
        );
      })}
    </section>
  );
}

export function Trend({ rows, year, open }) {
  const [range, setRange] = useState(14);
  const [focus, setFocus] = useState(null);
  const [hidden, hide] = useState(-1);
  const days = Array.from({ length: range }, (_, i) => range - 1 - i);
  const series = sources.map((source) =>
    days.map((day) => rows.filter((r) => r.day === day && r.source === source).length),
  );
  const max = Math.ceil(Math.max(...series.flat()) / 20) * 20;
  const x = (i) => (i * 100) / (range - 1) + '%';
  const y = (value) => (1 - value / max) * 100 + '%';
  const labels =
    range === 14
      ? [0, 2, 4, 6, 8, 10, 13]
      : range === 30
        ? [0, 5, 10, 15, 20, 25, 29]
        : days.map((_, i) => i);
  return (
    <section className="panel trend">
      <div className="panel-head">
        <h2>แนวโน้มการสมัคร</h2>
        <label className="select small">
          <select
            aria-label="ช่วงเวลากราฟ"
            value={range}
            onChange={(e) => {
              setRange(+e.target.value);
              setFocus(null);
            }}
          >
            {[7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} วันล่าสุด
              </option>
            ))}
          </select>
          <ChevronDown size={15} />
        </label>
      </div>
      <div className="series-keys">
        {sources.map((source, s) => (
          <button key={source} aria-pressed={s !== hidden} onClick={() => hide(hidden === s ? -1 : s)}>
            <i />
            {source}
          </button>
        ))}
      </div>
      <div className="graph" onMouseLeave={() => setFocus(null)}>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} style={{ top: i * 25 + '%' }} className="gridline">
            <span>{((4 - i) * max) / 4}</span>
          </div>
        ))}
        <svg className="curves" viewBox="0 0 600 190" preserveAspectRatio="none" aria-hidden="true">
          {series.map((vals, s) => {
            if (hidden === s) return null;
            const d = line(vals, 600, 190, max);
            const color = s ? '#12b99c' : '#2463f3';
            return (
              <g key={s}>
                <defs>
                  <linearGradient id={'area' + s} x1="0" x2="0" y1="0" y2="1">
                    <stop stopColor={color} stopOpacity={s ? 0.13 : 0.23} />
                    <stop offset="1" stopColor={color} stopOpacity=".012" />
                  </linearGradient>
                </defs>
                <path d={d + ' L600 190 L0 190Z'} fill={'url(#area' + s + ')'} />
                <path
                  className="series-line"
                  d={d}
                  fill="none"
                  stroke={color}
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </svg>
        {labels.map((i) => (
          <span className="tick" key={i} style={{ left: x(i) }}>
            {date(days[i], year)}
          </span>
        ))}
        {days.map((day, i) => (
          <button
            className="hit"
            key={day}
            style={{ left: x(i), width: 100 / (range - 1) + '%' }}
            tabIndex={i === (focus ?? range - 1) ? 0 : -1}
            onFocus={() => setFocus(i)}
            onBlur={() => setFocus(null)}
            onMouseEnter={() => setFocus(i)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                e.currentTarget.parentNode
                  .querySelectorAll('.hit')
                  [i + (e.key === 'ArrowLeft' ? -1 : 1)]?.focus();
              }
            }}
            aria-label={date(day, year) + ' ' + sources.map((v, s) => v + ' ' + series[s][i]).join(' ')}
            onClick={() => open({ day, source: hidden === -1 ? 'all' : sources[1 - hidden] })}
          />
        ))}
        {focus !== null && <div className="marker" style={{ left: x(focus) }} />}
        {series.map(
          (vals, s) =>
            s !== hidden && (
              <i
                key={s}
                className={'point p' + s}
                style={{ left: x(focus ?? range - 1), top: y(vals[focus ?? range - 1]) }}
              />
            ),
        )}
        {focus !== null && (
          <div
            className="tip"
            style={{
              left: x(focus),
              transform: 'translateX(' + (focus < range * 0.3 ? 0 : focus > range * 0.7 ? -100 : -50) + '%)',
            }}
          >
            <strong>
              {date(days[focus], year)} {year}
            </strong>
            {series.map(
              (vals, s) =>
                s !== hidden && (
                  <span key={s}>
                    <i />
                    {sources[s]}
                    <b>{vals[focus]}</b>
                  </span>
                ),
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function Breakdown({ rows, open, exams }) {
  const [active, setActive] = useState(null);
  const counts = exams.map(
    (exam) => rows.filter((r) => r.competitions.some((c) => c.short === exam.name)).length,
  );
  const total = counts.reduce((sum, n) => sum + n, 0);
  const pct = (i) => (counts[i] / (total || 1)) * 100;
  // Round cumulative shares so the displayed integers add to 100%.
  const shares = counts.map((_, i) =>
    Math.round((counts.slice(0, i + 1).reduce((a, v) => a + v, 0) * 100) / (total || 1)),
  );
  return (
    <section className="panel breakdown">
      <div className="panel-head">
        <h2>สัดส่วนตามรายการสอบ</h2>
      </div>
      <div className="distribution">
        <div className="ring">
          <svg viewBox="0 0 200 200" aria-hidden="true">
            {exams.map(({ name, color }, i) => {
              const start = (counts.slice(0, i).reduce((a, v) => a + v, 0) / (total || 1)) * 100;
              return (
                <circle
                  key={name}
                  r="84"
                  cx="100"
                  cy="100"
                  fill="none"
                  pathLength="100"
                  stroke={color}
                  strokeWidth={active === i ? 31 : 26}
                  transform="rotate(-90 100 100)"
                  strokeDasharray={Math.max(0, pct(i) - 0.6) + ' 100'}
                  strokeDashoffset={-start - 0.3}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onClick={() => open({ exam: name })}
                  style={{ opacity: active == null || active === i ? 1 : 0.32 }}
                />
              );
            })}
          </svg>
          <div>
            <strong>{fmt(active === null ? total : counts[active])}</strong>
            <span>
              {active === null ? (total === rows.length ? 'ใบสมัคร' : 'รายการ') : exams[active].name}
            </span>
          </div>
        </div>
        <div className="exam-legend">
          {exams.map(({ name, color }, i) => (
            <button
              key={name}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              onClick={() => open({ exam: name })}
            >
              <i style={{ background: color }} />
              {name}
              <b>{fmt(counts[i])}</b>
              <span>{shares[i] - (shares[i - 1] || 0)}%</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
