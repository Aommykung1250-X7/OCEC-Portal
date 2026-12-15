import { compareCompetitionYearsDescending, formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { useState } from "react";
import { Button, Icon, PageHeading } from "../../components/ui/index.jsx";
import { routeUrlFor } from "../../routes.js";
import { getApplicationCompetitionFormat } from "../applications/applicationUtils.js";

function exportApplications(applications) {
  const csvCell = (value) => {
    const text = String(value ?? "");
    const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const rows = applications.map(item => [
    item.id, item.candidate, item.school, item.exam, item.year, item.submitted, item.status, item.totalPayment,
  ]);
  const headers = ["เลขที่ใบสมัคร", "ชื่อ", "โรงเรียน", "รายการสอบ", "ปี", "วันที่สมัคร", "สถานะ", "ยอดชำระ"];
  const csv = [headers, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "ocec-applications.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const bangkokDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Bangkok", dateStyle: "short" });

function ApplicationTrend({ applications }) {
  const [range, setRange] = useState(14);
  const days = Array.from({ length: range }, (_, index) => ({
    date: bangkokDay.format(new Date(Date.now() - (range - index - 1) * 86400000)),
    self: 0,
    school: 0,
  }));
  const index = new Map(days.map(day => [day.date, day]));
  for (const application of applications) {
    const submitted = new Date(application.submitted);
    if (!application.submitted || !Number.isFinite(submitted.getTime())) continue;
    const day = index.get(bangkokDay.format(submitted));
    if (day) day[application.source === "school" ? "school" : "self"] += 1;
  }
  const max = Math.max(1, ...days.map(day => Math.max(day.self, day.school)));
  return <section className="surface admin-insight-card admin-live-trend" aria-labelledby="admin-trend-title">
    <div className="section-heading">
      <h2 id="admin-trend-title">แนวโน้มการสมัคร</h2>
      <select aria-label="ช่วงเวลาแนวโน้มการสมัคร" value={range} onChange={event => setRange(Number(event.target.value))}>
        {[7, 14, 30].map(count => <option key={count} value={count}>{count} วันล่าสุด</option>)}
      </select>
    </div>
    <p className="admin-live-legend"><span>รายบุคคล</span><span>โรงเรียน</span></p>
    <svg className="admin-trend-plot" viewBox="0 0 560 160" role="img" aria-label="จำนวนใบสมัครรายวัน แยกรายบุคคลและโรงเรียน">
      {[20, 60, 100, 140].map(y => <line key={y} x1="12" x2="548" y1={y} y2={y} stroke="#dce7f6" strokeDasharray="4 4" />)}
      {["self", "school"].map((series, index) => {
        const points = days.map((day, dayIndex) => [12 + dayIndex * 536 / (days.length - 1), 140 - 120 * day[series] / max]);
        const color = index ? "#13ad98" : "#205bf1";
        return <g key={series}>
          <polygon points={`12,140 ${points.map(point => point.join(",")).join(" ")} 548,140`} fill={color} opacity=".09" />
          <polyline points={points.map(point => point.join(",")).join(" ")} stroke={color} strokeWidth="3" strokeLinejoin="round" fill="none" />
        </g>;
      })}
    </svg>
    <ol className="sr-only">{days.map(day => <li key={day.date} className="admin-live-day">
      {day.date} รายบุคคล {day.self} โรงเรียน {day.school}
    </li>)}</ol>
    <div className="admin-trend-dates" aria-hidden="true">
      {[0, Math.floor(days.length / 2), days.length - 1].map(index => <span key={index}>{days[index].date.slice(8)}/{days[index].date.slice(5, 7)}</span>)}
    </div>
  </section>;
}

const competitionColors = ["#205bf1", "#13ad98", "#ffac32", "#fa7785", "#82c4f6"];

function CompetitionShare({ counts }) {
  const entries = Object.entries(counts).sort((left, right) => right[1] - left[1]);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  let offset = 0;
  const shares = entries.map(([name, count], index) => {
    const start = offset;
    offset += count / total * 100;
    return { name, count, start, end: offset, color: competitionColors[index % competitionColors.length] };
  });
  const gradient = shares.map(({ color, start, end }) => `${color} ${start}% ${end}%`).join(", ");
  return <section className="surface admin-insight-card admin-live-trend" aria-labelledby="admin-competition-title">
    <div className="section-heading"><h2 id="admin-competition-title">สัดส่วนตามรายการสอบ</h2></div>
    {total ? <div className="admin-competition-share">
      <div className="admin-share-ring" aria-hidden="true" style={{ background: `conic-gradient(${gradient})` }}>
        <span><strong>{total.toLocaleString("th-TH")}</strong> รายการสมัคร</span>
      </div>
      <ul>{shares.map(({ name, count, color }) => <li key={name}>
        <span><i style={{ background: color }} />{name}</span>
        <strong>{count.toLocaleString("th-TH")} · {Math.round(count / total * 100)}%</strong>
      </li>)}</ul>
    </div> : <p>ยังไม่มีข้อมูลการสมัคร</p>}
  </section>;
}

export function AdminHomePage({ applications, examCatalog, resultWorkflows, navigate, resultPublished, backendEnabled }) {
  const pendingPaymentsFor = (item) => (item.paymentRecords || []).filter((payment) => payment.status === "pending");
  const pendingApps = applications.filter((item) => item.status === "pending" || pendingPaymentsFor(item).length);
  const confirmedApps = applications.filter((item) => item.status === "confirmed");
  const finalApps = applications.filter((item) => item.kind === "Final");
  const issueApps = applications.filter((item) => item.slipIssue);
  const resultIssueCount = Object.values(resultWorkflows || {}).reduce((count, workflow) => count
    + (workflow.issueCount ?? ((workflow.rows || []).filter((row) => row.matchStatus !== "matched").length || Number(Boolean(workflow.hasConflict && !workflow.conflictResolved)))), 0);
  const finalIdsWaiting = finalApps.filter((item) => !item.finalId).length;
  const openRounds = examCatalog.filter((item) => item.isOpen);
  const paperlessCount = applications.filter((item) => (item.competitions || []).some((competition) => getApplicationCompetitionFormat(item, competition) === "Online")).length;
  const competitionCounts = applications.reduce((counts, item) => {
    (item.competitions || []).forEach((competition) => { counts[competition.short || competition.name] = (counts[competition.short || competition.name] || 0) + 1; });
    return counts;
  }, {});
  const tasks = [
    { id: "admin-review", icon: "file", tone: "amber", title: "ตรวจสลิป", detail: "", count: pendingApps.length },
    { id: "admin-results", icon: "info", tone: "violet", title: "รายการผลสอบที่ต้องตรวจ", detail: "", count: resultIssueCount },
    { id: "admin-results", icon: "award", tone: "violet", title: resultPublished ? "ดูผลสอบที่ประกาศแล้ว" : "เตรียมผลสอบ", detail: "", count: resultPublished ? 0 : 1 },
    { id: "admin-final-ids", icon: "users", tone: "blue", title: "นำเข้าเลขประจำตัวสอบรอบ Final", detail: `${finalIdsWaiting} รายการยังไม่มีเลข`, count: finalIdsWaiting },
    { id: "admin-sheets", icon: "sync", tone: "blue", title: "คิวอีเมลและ Google Sheets", detail: "", count: null },
  ];
  const byYear = Object.values(examCatalog.reduce((groups, item) => {
    const year = formatGregorianCompetitionYear(item.year);
    groups[year] ||= { year, open: 0, total: 0 };
    groups[year].total += 1;
    groups[year].open += item.isOpen ? 1 : 0;
    return groups;
  }, {})).sort((left, right) => compareCompetitionYearsDescending(left.year, right.year));
  const pendingStatusCount = applications.filter((item) => item.status === "pending").length;
  const otherStatusCount = Math.max(0, applications.length - confirmedApps.length - pendingStatusCount);
  const confirmedSlice = applications.length ? confirmedApps.length / applications.length * 100 : 0;
  const pendingSlice = applications.length ? pendingStatusCount / applications.length * 100 : 0;
  const openAdminPage = (event, target) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(target);
  };

  return (
    <div className="page-stack admin-home-page gap-5 [&_.eyebrow]:text-[11px] [&_.eyebrow]:tracking-[.105em] [&_.eyebrow]:text-[#1d39a8] [&_.section-heading_h2]:text-[19px] [&_.section-heading_h2]:text-[#0f1b44] [&_.page-description]:text-[#5a6782]">
      <div className="admin-home-intro grid gap-[17px]">
        <PageHeading className="!mb-0 !min-h-0 !p-0 [&::before]:hidden [&_h1]:mt-1 [&_h1]:text-[clamp(27px,2.5vw,36px)] [&_h1]:font-semibold [&_h1]:tracking-normal [&_h1]:text-[#0f1b44] [&_.eyebrow]:text-[#1d39a8] [&_.page-description]:text-[#5a6782] max-[600px]:items-start [&_.heading-action_.button]:w-full [&_.heading-action_.button]:justify-center" eyebrow={backendEnabled ? undefined : "โหมดตัวอย่าง"} title="ภาพรวมผู้ดูแลระบบ" action={<Button icon="download" disabled={!applications.length} onClick={() => exportApplications(applications)}>ส่งออกรายงาน</Button>} />
        <nav className="admin-home-nav flex w-fit max-w-full gap-[3px] overflow-x-auto rounded-full border border-[#e2e8f4] bg-white p-[5px] shadow-[0_5px_18px_rgba(15,27,68,.04)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="ทางลัดสำหรับผู้ดูแลระบบ">
          <a href={routeUrlFor("admin-home")} className="active inline-flex min-h-9 shrink-0 items-center rounded-full bg-[#1d39a8] px-[17px] text-xs font-medium text-white no-underline whitespace-nowrap" aria-current="page">ภาพรวม</a>
          <a href={routeUrlFor("admin-review")} className="inline-flex min-h-9 shrink-0 items-center rounded-full px-[17px] text-xs font-medium text-[#5a6782] no-underline whitespace-nowrap hover:bg-[#eef3fc] hover:text-[#1d39a8]" onClick={(event) => openAdminPage(event, "admin-review")}>ตรวจใบสมัคร</a>
          <a href={routeUrlFor("admin-round")} className="inline-flex min-h-9 shrink-0 items-center rounded-full px-[17px] text-xs font-medium text-[#5a6782] no-underline whitespace-nowrap hover:bg-[#eef3fc] hover:text-[#1d39a8]" onClick={(event) => openAdminPage(event, "admin-round")}>รอบสอบ</a>
          <a href={routeUrlFor("admin-results")} className="inline-flex min-h-9 shrink-0 items-center rounded-full px-[17px] text-xs font-medium text-[#5a6782] no-underline whitespace-nowrap hover:bg-[#eef3fc] hover:text-[#1d39a8]" onClick={(event) => openAdminPage(event, "admin-results")}>ผลสอบ</a>
          <a href={routeUrlFor("admin-sheets")} className="inline-flex min-h-9 shrink-0 items-center rounded-full px-[17px] text-xs font-medium text-[#5a6782] no-underline whitespace-nowrap hover:bg-[#eef3fc] hover:text-[#1d39a8]" onClick={(event) => openAdminPage(event, "admin-sheets")}>คิวระบบ</a>
        </nav>
      </div>
      <div className="admin-live-metrics">
        {[
          ["ใบสมัครทั้งหมด", applications.length, "file", "all"],
          ["ยืนยันแล้ว", confirmedApps.length, "check", "confirmed"],
          ["รอตรวจสลิป", pendingApps.length, "clock", "pending"],
          ["สลิปมีปัญหา", issueApps.length, "info", "issue"],
        ].map(([label, count, icon, status]) => <article className={`admin-live-metric is-${status}`} key={status}>
          <span><Icon name={icon} size={19} />{label}</span>
          <strong>{count.toLocaleString("th-TH")}</strong>
        </article>)}
      </div>
      <div className="admin-insight-grid grid grid-cols-2 gap-[14px] max-[1050px]:grid-cols-1">
        <ApplicationTrend applications={applications} />
        <CompetitionShare counts={competitionCounts} />
      </div>
      <div className="admin-insight-grid grid gap-[14px]">
        <section className="surface admin-insight-card min-h-[290px] rounded-[20px] border border-[#e2e8f4] p-[21px_23px] shadow-[0_6px_22px_rgba(15,27,68,.04)] max-[600px]:min-h-0 max-[600px]:p-[18px_16px]" aria-labelledby="admin-status-title">
          <div className="section-heading"><div><h2 id="admin-status-title">สถานะใบสมัคร</h2></div><span className="admin-insight-total">ทั้งหมด {applications.length.toLocaleString("th-TH")}</span></div>
          <div className="admin-status-body flex items-center justify-around gap-[26px] py-3 max-[600px]:gap-[15px]">
            <div className="admin-status-chart grid size-[178px] shrink-0 place-items-center rounded-full max-[600px]:size-[136px]" role="img" aria-label={`ยืนยันแล้ว ${confirmedApps.length} บันทึกใบสมัคร ${pendingStatusCount} สถานะอื่น ${otherStatusCount}`} style={{ background: applications.length ? `conic-gradient(#1d39a8 0 ${confirmedSlice}%, #f59e0b ${confirmedSlice}% ${confirmedSlice + pendingSlice}%, #cbd5e1 ${confirmedSlice + pendingSlice}% 100%)` : "#cbd5e1" }}><div className="grid size-[132px] content-center justify-items-center rounded-full bg-white max-[600px]:size-[102px]"><strong className="text-[30px] font-semibold leading-[1.2] text-[#0f1b44] tabular-nums max-[600px]:text-2xl">{applications.length.toLocaleString("th-TH")}</strong><span className="text-[11px] text-[#5a6782]">ใบสมัคร</span></div></div>
            <div className="admin-status-legend grid min-w-[140px] flex-1 gap-[15px] max-[600px]:min-w-0"><div className="flex items-center gap-2 text-xs text-[#5a6782]"><i className="status-confirmed-dot size-[9px] shrink-0 rounded-full bg-[#1d39a8]" /><span>ยืนยันแล้ว</span><strong className="ml-auto text-[13px] font-semibold text-[#0f1b44]">{confirmedApps.length.toLocaleString("th-TH")}</strong></div><div className="flex items-center gap-2 text-xs text-[#5a6782]"><i className="status-pending-dot size-[9px] shrink-0 rounded-full bg-[#f59e0b]" /><span>บันทึกใบสมัคร</span><strong className="ml-auto text-[13px] font-semibold text-[#0f1b44]">{pendingStatusCount.toLocaleString("th-TH")}</strong></div><div className="flex items-center gap-2 text-xs text-[#5a6782]"><i className="status-other-dot size-[9px] shrink-0 rounded-full bg-[#cbd5e1]" /><span>สถานะอื่น</span><strong className="ml-auto text-[13px] font-semibold text-[#0f1b44]">{otherStatusCount.toLocaleString("th-TH")}</strong></div></div>
          </div>
        </section>
      </div>
      <div className="admin-home-grid grid grid-cols-[minmax(0,1.2fr)_minmax(330px,1fr)] gap-[14px] max-[1050px]:grid-cols-1">
        <section className="surface admin-queue-card rounded-[20px] border border-[#e2e8f4] p-[23px] shadow-[0_6px_22px_rgba(15,27,68,.04)] max-[600px]:p-[18px_16px]">
          <div className="section-heading"><div><h2>รายการที่ต้องดำเนินการ</h2></div><Button variant="text" icon="arrow" onClick={() => navigate("admin-review")}>เปิดคิวตรวจสอบ</Button></div>
          {tasks.length ? <div className="admin-task-list mt-[11px] grid">{tasks.map((task) => (
            <button className="flex min-h-16 items-center gap-2.5 border-0 border-t border-[#e8eef8] bg-transparent px-0.5 py-2 text-left hover:bg-[#f6f9ff]" key={task.title} onClick={() => navigate(task.id, task.targetId)}><span className={`task-icon task-${task.tone} grid size-[34px] shrink-0 place-items-center rounded-[9px]`}><Icon name={task.icon} /></span><span className="flex min-w-0 flex-1 flex-col gap-[3px]"><strong className="text-xs text-[#0f1b44]">{task.title}</strong>{task.detail ? <small className="text-xs text-[#5a6782]">{task.detail}</small> : null}</span>{task.count === null ? null : <span className="task-count grid size-[25px] shrink-0 place-items-center rounded-[7px] bg-[#eef3fc] text-xs font-semibold text-[#1d39a8]">{String(task.count).padStart(2, "0")}</span>}</button>
          ))}</div> : <div className="admin-clear-state"><span><Icon name="check" /></span><div><strong>ไม่มีรายการที่ต้องดำเนินการ</strong></div></div>}
        </section>
        <section className="surface round-status-card rounded-[20px] border border-[#e2e8f4] p-[23px] shadow-[0_6px_22px_rgba(15,27,68,.04)] max-[600px]:p-[18px_16px]">
          <div className="section-heading"><div><h2>สถานะรับสมัคร</h2></div><span className={openRounds.length ? "schedule-open" : "closed-badge"}>{openRounds.length ? `เปิด ${openRounds.length} รายการ` : "ปิดรับสมัคร"}</span></div>
          <div className="admin-round-summary-list">{byYear.map((group) => <div className="admin-round-summary flex items-center justify-between gap-3 rounded-[14px] border border-[#e6ecf8] bg-[#f8fafe] p-3" key={group.year}><div><strong>รายการสอบปี {group.year}</strong><small>{group.open} รอบเปิดรับสมัคร · รวม {group.total} รอบสอบ</small></div><span>{group.open ? <i className="online-dot" /> : <i className="offline-dot" />}{group.open ? "เปิดรับสมัคร" : "รอเปิดรับสมัคร"}</span></div>)}</div>
          <div className="round-status-rows"><div><span><Icon name="users" />ใบสมัครออนไลน์</span><strong>{paperlessCount} รายการ</strong></div><div><span><Icon name="grid" />ผลสอบรอบ HEAT</span><strong>{resultPublished ? "ประกาศแล้ว" : "รอเตรียมฉบับร่าง"}</strong></div><div><span><Icon name="building" />ศูนย์สอบ</span><strong>{examCatalog.some((item) => item.isOpen) ? "จำกัดตามรอบที่เปิดรับสมัคร" : "สามารถแก้ไขได้"}</strong></div></div>
          <Button variant="outline" className="button-full" onClick={() => navigate("admin-round")}>ตั้งค่ารอบสอบและศูนย์</Button>
        </section>
      </div>
      <section className="surface admin-exception-queue rounded-[20px] border border-[#e2e8f4] p-[23px] shadow-[0_6px_22px_rgba(15,27,68,.04)] max-[600px]:p-[18px_16px]"><div className="section-heading"><div><h2>ใบสมัครที่ต้องตรวจสอบ</h2></div><span className="conflict-count">{issueApps.length} รายการ</span></div>{issueApps.length ? <div className="admin-exception-list">{issueApps.map((item) => <button type="button" className="admin-exception-row" key={item.id} onClick={() => navigate("admin-review", item.id)}><span className="task-icon task-amber"><Icon name="file" /></span><span><strong>{item.candidate}</strong><small>{item.exam} · {item.school}</small><em>{item.slipIssue}</em></span><span>เปิดใบสมัคร <Icon name="arrow" size={14} /></span></button>)}</div> : <div className="admin-clear-state"><span><Icon name="check" /></span><div><strong>ไม่มีใบสมัครที่มีปัญหา</strong></div></div>}</section>
      <section className="surface sync-banner flex items-center gap-[11px] rounded-[20px] border border-[#e2e8f4] px-[19px] py-4 shadow-[0_6px_22px_rgba(15,27,68,.04)]"><span className="sync-banner-icon"><Icon name="sync" /></span><div className="flex-1"><strong>สถานะอีเมลและ Google Sheets</strong></div><Button variant="text" onClick={() => navigate("admin-sheets")}>ดูสถานะ</Button></section>
    </div>
  );
}
