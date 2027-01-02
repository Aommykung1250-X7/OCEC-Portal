import { isRegistrationEmail } from "../../../shared/registrationEmail.js";
import { englishNameErrors } from "../../../shared/englishNames.js";
import { formatGregorianCompetitionYear, getCompetitionDisplayMeta, formatCompetitionRoundTitle } from "../../competitionDisplay.js";
import { FinalBookingSummary } from './FinalBookingSummary.jsx';
import { useState } from "react";
import { Button, Field, Icon, PageHeading, StatusBadge } from "../../components/ui/index.jsx";
import { FORM_SCHOOLS } from "../../schoolCatalog.js";
import { SchoolField } from "./SchoolField.jsx";
import { FinalShirtSection } from "./FinalShirtSection.jsx";
import { formatThaiDate } from "../../examUtils.js";
import { getApplicationResultState } from "../../application-results.js";
import {
  EXAM_ROUND_LABELS,
  HEAT_PHOTO_DESCRIPTION,
  getApplicantEditValues,
  getApplicationCenterSummary,
  getApplicationCompetitionCenter,
  getApplicationCompetitionExamEmail,
  getApplicationCompetitionFormat,
  getApplicationEditDeadline,
  getApplicationFormatSummary,
  getApplicationPhone,
  getCertificatePhotoAvailability,
  getEligibleFinalRounds,
  getApplicationRoundType,
  isApplicationEditable,
  isFinalEligibleAward,
} from "./applicationUtils.js";

function applicationTitle(application) {
  return (application.competitions || []).map(item => formatCompetitionRoundTitle(
    getCompetitionDisplayMeta({competitionId:item.id,title:item.name},{short:item.short}).short,
    {roundType:item.roundType || getApplicationRoundType(application),year:item.year || application.year}
  )).join(", ") || application.exam;
}
function groupTitle(group) { return applicationTitle({year:group.year,competitions:[group.competition]}); }

function ResultLookupLink({ competition }) {
  return <a className="application-result-link" href={`/results?examRoundId=${encodeURIComponent(competition.roundId)}`}>
    ตรวจผลที่นี่ <Icon name="arrow" size={13} />
  </a>;
}

function ApplicationCard({ application, publicRoundIds, onOpen, resultRows = [], examCatalog = [], today, authProfile, hasFinalApplication = false }) {
  const examItems = (application.competitions || []).map(item => {
    const roundType = item.roundType || getApplicationRoundType(application);
    const round = examCatalog.find(exam => exam.id === item.roundId)
      || examCatalog.find(exam => exam.competitionId === item.id && String(exam.year) === String(application.year) && getApplicationRoundType({roundType: exam.roundType}) === roundType);
    const short = getCompetitionDisplayMeta({competitionId:item.id || item.competitionId,title:item.name},{short:item.short}).short;
    const title = [short, roundType.replaceAll("_", " "), formatGregorianCompetitionYear(round?.year || application.year)].filter(Boolean).join(" ");
    const date = round?.examDate || item.examDate;
    const start = round?.examStartTime || item.examStartTime;
    const end = round?.examEndTime || item.examEndTime;
    return {key:item.applicationItemId || item.id,title,date,time:start ? [start.slice(0,5),end?.slice(0,5)].filter(Boolean).join("–") + " น." : "ยังไม่กำหนดเวลา"};
  });
  const resultState = getApplicationResultState(application, resultRows, today, publicRoundIds);
  const resultStageLabel = resultState?.status === "waiting"
    ? (resultState.items.some(item => item.canLookup) ? "ประกาศผลบางรายการแล้ว" : "รอประกาศผลการสอบ")
    : resultState?.status === "published" ? "ประกาศผลแล้ว" : "";
  return (
    <article className={"application-card"}>
      <div className="application-card-header flex flex-wrap items-start gap-2.5">
        <div className="candidate-avatar">{application.candidate.split(" ").map((part) => part[0]).slice(0, 2).join("")}</div>
        <div className="application-card-title min-w-0 flex-1">
          <p className="application-kind">{examItems.map(item => item.title).join(", ") || application.exam}</p>
          <h3>{application.candidate}</h3>
          <p>{application.school}</p>
        </div>
        <div className="application-card-status-group ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1.5">
          {resultStageLabel ? <span className={`application-result-stage ${resultState.status === "published" ? "is-published" : "is-waiting"}`}><span className="status-dot" aria-hidden="true" />{resultStageLabel}</span> : <StatusBadge status={application.status} />}
        </div>
      </div>
      <div className="application-meta-grid grid grid-cols-[1.1fr_.9fr_.8fr] gap-2 my-4 border-y border-[#eef1f5] py-3 max-[600px]:grid-cols-2">
        <div className="min-w-0 flex flex-col gap-1">
          <span>รายการสอบ</span>
          <strong>{application.exam}</strong>
        </div>
        <div className="min-w-0 flex flex-col gap-1">
          <span>เลขประจำตัวสอบ</span>
          <strong>{application.kind === "Final" ? (application.finalId || "รอจัดสรรเลขประจำตัวสอบ") : (application.heatId || "รอจัดสรรเลขประจำตัวสอบ")}</strong>
        </div>
        <div className="min-w-0 flex flex-col gap-1 max-[600px]:col-span-full">
          <span>วันที่และเวลาสอบ</span>
          {examItems.length ? examItems.map(item => <strong key={item.key}>{examItems.length > 1 && <small>{item.title}<br /></small>}{formatThaiDate(item.date)}<br />{item.time}</strong>) : <strong>ยังไม่กำหนด</strong>}
        </div>
      </div>
      {resultStageLabel ? <div className="grid gap-[7px] -mt-0.5 mb-[13px]" aria-label="ผลการสอบแยกรายการ">
        {resultState.items.map(({ competition, result, status, canLookup }) => {
          const outcome = result ? (typeof result.eligibleForFinal === "boolean" ? result.eligibleForFinal : result.result ? result.result === "pass" : isFinalEligibleAward(result.award, competition.id)) : null;
          const competitionName = competition.short || competition.name || competition.id;
          return <div className="application-card-result-row flex min-w-0 items-center justify-between gap-x-3 gap-y-2 rounded-[9px] border border-[#e9edf3] bg-[#fbfcfe] px-2.5 py-[9px] max-[600px]:flex-col max-[600px]:items-start" key={competition.applicationItemId || competition.id}>
            <strong>{competitionName}{competition.grade ? ` · ${competition.grade}` : ""}</strong>
            {canLookup ? <span className="flex flex-wrap items-center gap-2">
              {resultState.status !== "published" && <span className="application-result-published">ประกาศผลแล้ว</span>}
              <ResultLookupLink competition={competition} />
            </span> : result ? <span className="flex min-w-0 flex-wrap items-center justify-end gap-[5px] max-[600px]:justify-start"><span className="application-result-published">ประกาศผลสอบ</span><span className={`application-result-outcome ${outcome ? "is-passed" : "is-not-passed"}`}>{outcome ? "ผ่านการสอบรอบ HEAT" : "ไม่ผ่านการสอบรอบ HEAT"}</span></span>
              : status === "waiting" ? <span className="application-result-outcome is-waiting">รอประกาศผลการสอบ</span>
                : <span className="application-result-upcoming">ยังไม่ถึงกำหนดสอบ</span>}
          </div>;
        })}
      </div> : null}
      <div className="flex items-center justify-between gap-2">
        <div className="grid min-w-0 flex-1 gap-1">
          <span className="muted-inline"><Icon name="building" size={15} />{getApplicationCenterSummary(application)}</span>
          <span className="muted-inline"><Icon name="phone" size={15} />{getApplicationPhone(application)}</span>
        </div>
        <Button variant="text" className="min-h-[34px] text-xs" icon="arrow" onClick={onOpen}>ดูรายละเอียด</Button>
      </div>
    </article>
  );
}

function getSchoolApplicationGroups(applications) {
  const schoolGroups = new Map();
  applications.filter((application) => application.source === "school" && application.batchId).forEach((application) => {
    (application.competitions || []).forEach((competition) => {
      const key = `${application.batchId}:${competition.roundId || `${competition.id}:${competition.roundType}:${application.year}`}`;
      const group = schoolGroups.get(key) || { key, batchId: application.batchId, name: application.groupName || application.school, competition, year: application.year, rows: [] };
      group.rows.push({ application, competition });
      schoolGroups.set(key, group);
    });
  });
  return [...schoolGroups.values()].map((group) => {
    const schools = [...new Set(group.rows.map(({ application }) => application.school?.trim()).filter(Boolean))];
    const school = schools.length > 1 ? `${schools.length} โรงเรียน` : schools[0];
    const total = group.rows[0].application.invoiceTotal;
    const summary = [group.name, school !== group.name && school, total != null && `ยอดทั้งกลุ่ม ฿${Number(total).toLocaleString()}`].filter(Boolean).join(" · ");
    return { ...group, summary };
  });
}

export function SchoolApplicationGroupPage({ applications, groupKey, navigate }) {
  const group = getSchoolApplicationGroups(applications).find((item) => item.key === groupKey);
  if (!group) {
    return (
      <div className="pc-results-wrap pc-service-wrap pc-apps-page">
        <div className="pc-results-container">
          <header className="pc-results-header pc-service-header-row">
            <div>
              <p className="pc-results-eyebrow">ใบสมัครของฉัน</p>
              <h1>ไม่พบข้อมูลชุดใบสมัคร</h1>
            </div>
            <button type="button" className="pc-service-outline-btn" onClick={() => navigate("applications")}>
              <Icon name="arrow" size={15} className="pc-icon-flip" />
              <span>กลับไปยังใบสมัครของฉัน</span>
            </button>
          </header>
        </div>
      </div>
    );
  }
  return (
    <div className="pc-results-wrap pc-service-wrap pc-apps-page">
      <div className="pc-results-container">
        <header className="pc-results-header pc-service-header-row">
          <div>
            <p className="pc-results-eyebrow">สมัครแบบกลุ่ม · ปีการศึกษา {formatGregorianCompetitionYear(group.year)}</p>
            <h1>{groupTitle(group)}</h1>
            <p className="pc-results-lead">{group.summary} · ผู้สมัคร {group.rows.length} คน</p>
          </div>
          <button type="button" className="pc-service-outline-btn" onClick={() => navigate("applications")}>
            <Icon name="arrow" size={15} className="pc-icon-flip" />
            <span>กลับไปยังใบสมัครของฉัน</span>
          </button>
        </header>
        <section className="pc-results-card surface school-application-detail" aria-label="รายชื่อผู้สมัครแบบกลุ่ม">
          <div className="school-application-detail-heading">
            <span className="school-application-card-icon"><Icon name="users" size={23} /></span>
            <div><strong>รายชื่อผู้สมัคร</strong><small>{group.competition.short} · {EXAM_ROUND_LABELS[group.competition.roundType] || "HEAT"} · {group.rows.length} คน</small></div>
          </div>
          <div className="school-application-table-wrap">
            <table className="school-application-table">
              <thead><tr><th>เลขประจำตัวสอบ</th><th>ชื่อผู้สมัคร</th><th>ระดับชั้น</th><th>หมายเลขโทรศัพท์</th><th>สถานะ</th><th><span className="sr-only">รายละเอียด</span></th></tr></thead>
              <tbody>{group.rows.map(({ application, competition }) => (
                <tr key={`${application.id}:${competition.applicationItemId || competition.id}`}>
                  <td data-label="เลขประจำตัวสอบ"><strong className="mono-number">{competition.examNumber || "รอจัดสรรเลขประจำตัวสอบ"}</strong></td>
                  <td data-label="ชื่อผู้สมัคร"><strong>{application.candidate}</strong><small className="block">{application.school}</small></td>
                  <td data-label="ระดับชั้น">{competition.grade || "—"}</td>
                  <td data-label="หมายเลขโทรศัพท์">{getApplicationPhone(application) || "—"}</td>
                  <td data-label="สถานะ"><StatusBadge status={application.status} /></td>
                  <td><button type="button" className="school-application-open" onClick={() => navigate("application-detail", application.id)} aria-label={`ดูใบสมัครของ ${application.candidate}`}>ดูรายละเอียด <Icon name="arrow" size={15} /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

export function ApplicationsPage({ applications, publicRoundIds, navigate, resultRows = [], examCatalog = [], today, authProfile }) {
  const [filter, setFilter] = useState("ทั้งหมด");
  const filters = ["ทั้งหมด", "บันทึกใบสมัคร", "อนุมัติแล้ว"];
  const matchesFilter = (application) => filter === "ทั้งหมด" || (filter === "บันทึกใบสมัคร" ? application.status === "pending" : application.status === "confirmed");
  const visibleSchoolGroups = getSchoolApplicationGroups(applications).filter((group) => group.rows.some(({ application }) => matchesFilter(application)));
  const visibleIndividuals = applications.filter((application) => !(application.source === "school" && application.batchId) && matchesFilter(application));
  const visibleCount = visibleSchoolGroups.length + visibleIndividuals.length;
  return (
    <div className="pc-results-wrap pc-service-wrap pc-apps-page">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">บัญชีของฉัน</p>
          <h1>ใบสมัครของฉัน</h1>
          <p className="pc-results-lead">ตรวจสอบสถานะและรายละเอียดใบสมัครของคุณ</p>
        </header>
        <div className="pc-apps-toolbar flex items-center justify-between gap-4 max-[600px]:flex-col max-[600px]:items-start max-[600px]:gap-2.5">
          <div className="pc-apps-filter-group inline-flex flex-wrap items-center gap-1 rounded-[12px] border border-[#e2e8f4] bg-white p-1 shadow-[0_2px_8px_rgba(15,27,68,0.03)]" role="group" aria-label="กรองตามสถานะใบสมัคร">
            {filters.map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={filter === item}
                className={filter === item
                  ? "min-h-[36px] min-w-[74px] rounded-[9px] border border-[#c7d6f5] bg-[#eef3fc] px-3 text-[13px] font-semibold text-[#1d39a8] transition-colors"
                  : "min-h-[36px] min-w-[74px] rounded-[9px] border border-transparent bg-transparent px-3 text-[13px] font-medium text-[#5a6782] transition-colors hover:bg-[#f6f8fc] hover:text-[#0f1b44]"}
                onClick={() => setFilter(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <span className="pc-apps-count text-[13px] font-medium text-[#5a6782]">พบ {visibleCount} รายการ</span>
        </div>
        <div className="pc-apps-grid grid grid-cols-1 gap-4 min-[760px]:grid-cols-2">
          {visibleSchoolGroups.map((group) => (
            <button type="button" className="school-application-card" key={group.key} onClick={() => navigate("school-application-group", group.key)} aria-label={`ดูผู้สมัคร ${group.competition.name || group.competition.short} รอบ ${EXAM_ROUND_LABELS[group.competition.roundType] || "HEAT"} ${group.summary} ${group.rows.length} คน`}>
              <span className="school-application-card-summary">
                <span className="school-application-card-icon"><Icon name="users" size={23} /></span>
                <span className="school-application-card-heading"><small>สมัครแบบกลุ่ม · ปีการศึกษา {formatGregorianCompetitionYear(group.year)}</small><strong>{group.competition.name || group.competition.short}</strong><span>{groupTitle(group)}</span></span>
                <span className="school-application-card-count"><strong>{group.rows.length}</strong><small>คน</small></span>
                <span className="school-application-card-school"><Icon name="building" size={17} /><span>{group.summary}</span></span>
                <span className="school-application-card-action">ดูรายชื่อ <Icon name="arrow" size={15} /></span>
              </span>
            </button>
          ))}
          {visibleIndividuals.map((application) => (
            <ApplicationCard
              key={application.id}
              application={application}
              onOpen={() => navigate("application-detail", application.id)}
              publicRoundIds={publicRoundIds}
              resultRows={resultRows}
              examCatalog={examCatalog}
              today={today}
              authProfile={authProfile}
              hasFinalApplication={applications.some((item) => item.kind === "Final" && item.sourceHeatId === application.id)}
            />
          ))}
          {visibleCount === 0 ? (
            <div className="pc-results-empty-card empty-inline application-list-empty col-span-full">
              <span className="pc-results-empty-icon"><Icon name="file" size={20} /></span>
              <strong>{filter === "ทั้งหมด" ? "ยังไม่มีใบสมัครในบัญชีนี้" : "ไม่พบใบสมัครตามสถานะที่เลือก"}</strong>
              <small>{filter === "ทั้งหมด" ? "เมื่อคุณส่งใบสมัครสอบ ข้อมูลและสถานะจะแสดงที่หน้านี้" : "ลองเปลี่ยนตัวกรองสถานะเพื่อดูใบสมัครรายการอื่น"}</small>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function EditApplicationPage({ application, onSave, onSaveCertificatePhoto, navigate, examCatalog, publicAccess = false, publicCredentials = null }) {
  const [form, setForm] = useState(() => {
    const values = getApplicantEditValues(application);
    const custom = values.school && (values.school === application.studentInformation?.certificateSchoolName || !FORM_SCHOOLS.includes(values.school));
    return {
      ...values,
      school: custom ? "Other" : values.school,
      certificateSchoolName: custom ? values.school : "",
      templatePublicationOptOut: Boolean(application.templatePublicationOptOut),
    };
  });
  const school = form.school === "Other" ? form.certificateSchoolName.trim() : form.school.trim();
  const [attempted, setAttempted] = useState(false);
  const issues = englishNameErrors(form);
  if (!form.school) issues.school = "กรุณาเลือกโรงเรียน";
  if (form.school === "Other" && !school) issues.certificateSchoolName = "กรุณากรอกชื่อโรงเรียนภาษาอังกฤษ";
  if (!isRegistrationEmail(form.email.trim())) issues.email = "กรุณากรอกอีเมลติดต่อให้ถูกต้อง";
  if (form.phone.replace(/\D/g, "").length < 4) issues.phone = "กรุณากรอกหมายเลขโทรศัพท์อย่างน้อย 4 หลัก";
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const editDeadline = getApplicationEditDeadline(application, examCatalog);
  const editable = isApplicationEditable(application, examCatalog);
  const updateField = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError("");
    setSaved(false);
  };
  const editReason = application.status === "pending"
    ? "ใบสมัครอยู่ในสถานะบันทึกใบสมัครและเจ้าหน้าที่กำลังตรวจสอบข้อมูล คุณสามารถตรวจสอบสถานะได้ แต่ยังไม่สามารถแก้ไขข้อมูลได้"
    : !application.canEdit
      ? "ยังไม่อนุญาตให้แก้ไขข้อมูลในใบสมัครนี้"
      : !editDeadline
        ? "ยังไม่ได้กำหนดวันปิดรับการแก้ไขสำหรับรอบนี้"
        : "พ้นกำหนดแก้ไขข้อมูลแล้ว";

  const publicationPreference = (
    <div className="grid gap-2">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-5 shrink-0" checked={form.templatePublicationOptOut}
          disabled={!editable || saving} onChange={(event) => updateField("templatePublicationOptOut", event.target.checked)} />
        ไม่ประสงค์ให้เผยแพร่เทมเพลตแสดงความยินดีบนช่องทางสาธารณะ
      </label>
      <small>เปลี่ยนตัวเลือกนี้แล้วกดบันทึกการแก้ไขได้โดยไม่ต้องอัปโหลดรูปใหม่</small>
    </div>
  );

  async function submit(event) {
    event.preventDefault();
    if (!editable || saving) return;
    setAttempted(true);
    if (Object.keys(issues).length) {
      const target = event.currentTarget;
      requestAnimationFrame(() => target.querySelector('[aria-invalid="true"]')?.focus());
      return;
    }
    const nameParts = { firstName: form.firstName.trim(), middleName: form.middleName?.trim() || "", lastName: form.lastName.trim() };
    const { templatePublicationOptOut, ...student } = form;
    const studentInformation = { ...application.studentInformation, ...student, ...nameParts, school,
      certificateSchoolName: form.school === "Other" ? school : "", email: form.email.trim(), phone: form.phone.trim() };
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const result = await onSave(application.id, {
        candidate: [nameParts.firstName, nameParts.middleName, nameParts.lastName].filter(Boolean).join(" "),
        nameParts,
        school,
        contactEmail: form.email.trim(),
        phone: form.phone.trim(),
        phoneLast4: form.phone.replace(/\D/g, "").slice(-4),
        studentInformation,
        ...(templatePublicationOptOut !== Boolean(application.templatePublicationOptOut) ? { templatePublicationOptOut } : {}),
      }, publicCredentials);
      if (result?.error) setError(result.error);
      else if (result?.ok) setSaved(true);
    } catch (saveError) {
      setError(saveError?.message || "บันทึกการแก้ไขไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setSaving(false);
    }
  }

  const field = (key) => (event) => updateField(key, event.target.value);
  const inputsDisabled = !editable || saving;
  const competitionNames = application.competitions?.map((item) => item.short || item.name).filter(Boolean).join(", ");
  const examNames = applicationTitle(application);

  return (
    <div className="pc-results-wrap pc-service-wrap user-edit-application-page">
      <div className="pc-results-container">
        <header className="pc-results-header pc-service-header-row">
          <div>
            <p className="pc-results-eyebrow">{publicAccess ? "แก้ไขใบสมัคร" : "ใบสมัครของฉัน · แก้ไขใบสมัคร"}</p>
            <h1>แก้ไขข้อมูลใบสมัคร</h1>
            <p className="pc-results-lead">{application.candidate} · {application.exam}</p>
          </div>
          <button
            type="button"
            className="pc-service-outline-btn"
            onClick={() => navigate(publicAccess ? "check-status" : "application-detail", application.id)}
          >
            <Icon name="arrow" size={15} className="pc-icon-flip" />
            <span>{publicAccess ? "กลับไปตรวจสอบสถานะ" : "กลับไปยังใบสมัคร"}</span>
          </button>
        </header>

        {publicAccess ? (
          <ol className="pc-edit-steps" aria-label="ขั้นตอนการแก้ไขใบสมัคร">
            <li className="pc-edit-step is-done">
              <span className="pc-edit-step-num"><Icon name="check" size={13} /></span>
              <span>ยืนยันตัวตน</span>
            </li>
            <li className={`pc-edit-step ${saved ? "is-done" : "is-current"}`} aria-current={saved ? undefined : "step"}>
              <span className="pc-edit-step-num">{saved ? <Icon name="check" size={13} /> : "2"}</span>
              <span>ตรวจสอบและแก้ไขข้อมูล</span>
            </li>
            <li className={`pc-edit-step${saved ? " is-done" : ""}`} aria-current={saved ? "step" : undefined}>
              <span className="pc-edit-step-num">{saved ? <Icon name="check" size={13} /> : "3"}</span>
              <span>บันทึกการเปลี่ยนแปลง</span>
            </li>
          </ol>
        ) : null}

        <div className="pc-edit-meta-strip">
          <StatusBadge status={application.status} />
          <span className={`pc-edit-window-pill${editable ? " is-open" : " is-locked"}`}>
            <Icon name={editable ? "calendar" : "lock"} size={14} />
            <span>{editable ? `เปิดให้แก้ไขถึง ${formatThaiDate(editDeadline)}` : "ปิดการแก้ไขชั่วคราว"}</span>
          </span>
        </div>

        {!editable ? (
          <div className="pc-service-notice is-warning notice-amber" role="status">
            <Icon name="lock" size={18} />
            <div>
              <strong>ขณะนี้ไม่สามารถแก้ไขใบสมัครนี้ได้</strong>
              <p>{editReason}</p>
            </div>
          </div>
        ) : null}

        <form className="pc-edit-form user-edit-form" onSubmit={submit} noValidate>
          <section className="pc-results-card pc-edit-section">
            <div className="pc-service-section-head">
              <span className="pc-service-section-icon"><Icon name="user" size={18} /></span>
              <div>
                <h2>ข้อมูลผู้เข้าสอบ</h2>
                <p>ชื่อภาษาอังกฤษ ชื่อภาษาไทย และโรงเรียนที่ปรากฏในใบสมัคร</p>
              </div>
            </div>
            <div className="pc-edit-field-grid">
              <Field error={attempted && issues.firstName} className="pc-service-field" label="ชื่อจริงภาษาอังกฤษ" required>
                <input value={form.firstName} disabled={inputsDisabled} autoComplete="given-name" onChange={field("firstName")} />
              </Field>
              <Field error={attempted && issues.lastName} className="pc-service-field" label="นามสกุลภาษาอังกฤษ" required>
                <input value={form.lastName} disabled={inputsDisabled} autoComplete="family-name" onChange={field("lastName")} />
              </Field>
              <Field
                className="pc-service-field"
                label="ชื่อภาษาไทย"
                hint={form.thaiFirstName ? undefined : "ไม่พบชื่อภาษาไทยในใบสมัครเดิม โปรดระบุชื่อภาษาไทย"}
              >
                <input value={form.thaiFirstName} disabled={inputsDisabled} onChange={field("thaiFirstName")} placeholder="ชื่อจริงภาษาไทย" />
              </Field>
              <Field
                className="pc-service-field"
                label="นามสกุลภาษาไทย"
                hint={form.thaiLastName ? undefined : "ไม่พบนามสกุลภาษาไทยในใบสมัครเดิม โปรดระบุนามสกุลภาษาไทย"}
              >
                <input value={form.thaiLastName} disabled={inputsDisabled} onChange={field("thaiLastName")} placeholder="นามสกุลภาษาไทย" />
              </Field>
              <SchoolField className="pc-service-field pc-edit-field-full" error={attempted && issues.school}
                value={form.school} disabled={inputsDisabled} onChange={value => updateField("school", value)} />
              {form.school === "Other" && (
                <Field className="pc-service-field pc-edit-field-full" label="School Name in English / ชื่อโรงเรียน" required
                  error={attempted && issues.certificateSchoolName} hint="ระบุชื่อโรงเรียนเป็นภาษาอังกฤษสำหรับแสดงบนเกียรติบัตร">
                  <input value={form.certificateSchoolName} placeholder="ระบุชื่อโรงเรียนเป็นภาษาอังกฤษ" maxLength={255}
                    disabled={inputsDisabled} onChange={field("certificateSchoolName")} />
                </Field>
              )}
            </div>
          </section>

          <section className="pc-results-card pc-edit-section">
            <div className="pc-service-section-head">
              <span className="pc-service-section-icon"><Icon name="phone" size={18} /></span>
              <div>
                <h2>ข้อมูลติดต่อ</h2>
                <p>อีเมลและหมายเลขโทรศัพท์ที่ใช้รับการแจ้งเตือนและยืนยันตัวตน</p>
              </div>
            </div>
            <div className="pc-edit-field-grid">
              <Field error={attempted && issues.email}
                className="pc-service-field"
                label="อีเมลติดต่อผู้เข้าสอบ"
                required
                hint="ใช้รับอีเมลสรุปใบสมัครและผลการตรวจสอบหลักฐานการชำระเงิน"
              >
                <input type="email" value={form.email} disabled={inputsDisabled} autoComplete="email" onChange={field("email")} />
              </Field>
              <Field error={attempted && issues.phone} className="pc-service-field" label="หมายเลขโทรศัพท์" required>
                <input type="tel" inputMode="tel" autoComplete="tel" value={form.phone} disabled={inputsDisabled} onChange={field("phone")} placeholder="0812345678" />
              </Field>
            </div>
          </section>

          <section className="pc-results-card pc-edit-section">
            <div className="pc-service-section-head">
              <span className="pc-service-section-icon"><Icon name="building" size={18} /></span>
              <div>
                <h2>ที่อยู่จัดส่งเอกสาร</h2>
                <p>ที่อยู่สำหรับจัดส่งเอกสารหรือเกียรติบัตร (หากมี)</p>
              </div>
            </div>
            <div className="pc-edit-field-grid">
              <Field className="pc-service-field pc-edit-field-full" label="ที่อยู่ (บ้านเลขที่ / หมู่บ้าน / ถนน)">
                <input value={form.address1} disabled={inputsDisabled} autoComplete="street-address" onChange={field("address1")} placeholder="ระบุบ้านเลขที่ หมู่บ้าน และถนน" />
              </Field>
              <Field className="pc-service-field pc-edit-field-full" label="อาคาร / ซอย / รายละเอียดเพิ่มเติม">
                <input value={form.address2} disabled={inputsDisabled} onChange={field("address2")} placeholder="หากมี" />
              </Field>
              <Field className="pc-service-field" label="ตำบล / แขวง">
                <input autoComplete="address-level3" value={form.subdistrict ?? ""} disabled={inputsDisabled} onChange={field("subdistrict")} />
              </Field>
              <Field className="pc-service-field" label="เขต / อำเภอ">
                <input value={form.city} disabled={inputsDisabled} onChange={field("city")} />
              </Field>
              <Field className="pc-service-field" label="จังหวัด">
                <input value={form.province} disabled={inputsDisabled} autoComplete="address-level1" onChange={field("province")} />
              </Field>
              <Field className="pc-service-field" label="รหัสไปรษณีย์">
                <input value={form.postalCode} disabled={inputsDisabled} inputMode="numeric" autoComplete="postal-code" onChange={field("postalCode")} />
              </Field>
            </div>
          </section>

          {onSaveCertificatePhoto ? (
            <CertificatePhotoSection application={application}
              availability={getCertificatePhotoAvailability(application, examCatalog)}
              onSave={(photo) => onSaveCertificatePhoto(application.id, photo, publicCredentials)}>
              {publicationPreference}
            </CertificatePhotoSection>
          ) : (
            <section className="surface grid gap-3 p-4">
              <h3>รูปนักเรียน</h3>
              {publicationPreference}
            </section>
          )}

          <section className="pc-results-card pc-edit-section pc-edit-locked-card">
            <div className="pc-service-section-head">
              <span className="pc-service-section-icon is-muted"><Icon name="lock" size={18} /></span>
              <div>
                <h2>ข้อมูลที่ไม่สามารถแก้ไขหลังอนุมัติ</h2>
                <p>รายละเอียดรายการสอบ ระดับชั้น รูปแบบการสอบ และศูนย์สอบไม่สามารถแก้ไขได้ด้วยตนเอง</p>
              </div>
            </div>
            <dl className="pc-result-meta-grid pc-edit-locked-summary">
              <div>
                <dt>รายการสอบ</dt>
                <dd>{examNames || "—"}</dd>
              </div>
              <div>
                <dt>ระดับชั้น</dt>
                <dd>{application.grade || "—"}</dd>
              </div>
              <div>
                <dt>รูปแบบรวม</dt>
                <dd>{getApplicationFormatSummary(application) || "—"}</dd>
              </div>
              <div>
                <dt>ศูนย์สอบ</dt>
                <dd>{getApplicationCenterSummary(application) || "—"}</dd>
              </div>
            </dl>
            <div className="pc-edit-locked-list">
              {(application.competitions || []).map((competition) => (
                <div className="pc-edit-locked-item" key={competition.id}>
                  <strong>{competition.short || competition.name}</strong>
                  <span>{competition.grade || "ไม่ระบุระดับชั้น"}</span>
                  <span>{getApplicationCompetitionFormat(application, competition) === "Online" ? "Online Exam" : "Paper-Based"}</span>
                  <small>{getApplicationCompetitionCenter(application, competition) || "—"}</small>
                </div>
              ))}
            </div>
            <div className="pc-service-notice is-info">
              <Icon name="info" size={17} />
              <div>
                <strong>ต้องการแก้ไขข้อมูลที่ไม่สามารถแก้ไขได้ด้วยตนเองหรือไม่?</strong>
                <p>
                  หากประสงค์แก้ไขรายการสอบ ระดับชั้น รูปแบบการสอบ หรือศูนย์สอบ โปรดติดต่อผู้ดูแลระบบผ่าน LINE Official Account{" "}
                  <a className="pc-service-inline-link" href="https://lin.ee/3hzFg1z" target="_blank" rel="noopener noreferrer">
                    OCEC_Thailand <Icon name="arrow" size={13} />
                  </a>
                </p>
              </div>
            </div>
          </section>

          {error ? (
            <div className="pc-results-error pc-service-alert" role="alert">
              <Icon name="info" size={16} />
              <span>{error}</span>
            </div>
          ) : null}

          {saved ? (
            <div className="pc-service-notice is-success pc-edit-saved-notice" role="status">
              <Icon name="check" size={18} />
              <div>
                <strong>บันทึกการแก้ไขข้อมูลเรียบร้อยแล้ว</strong>
                <p>ข้อมูลใบสมัครได้รับการอัปเดตแล้ว โดยสถานะใบสมัครยังคงเดิม</p>
              </div>
            </div>
          ) : null}

          {editable ? (
            <div className="pc-results-card pc-edit-footer">
              <p className="pc-edit-footer-note">
                <Icon name="info" size={15} />
                <span>แก้ไขได้ถึง {formatThaiDate(editDeadline)} · การแก้ไขข้อมูลจะไม่เปลี่ยนสถานะใบสมัครกลับเป็น “บันทึกใบสมัคร”</span>
              </p>
              <div className="pc-edit-footer-actions">
                <button
                  type="button"
                  className="pc-service-outline-btn"
                  disabled={saving}
                  onClick={() => navigate(publicAccess ? "check-status" : "application-detail", application.id)}
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="pc-results-submit-btn pc-edit-save-btn"
                  disabled={saving}
                  aria-busy={saving}
                >
                  <Icon name={saving ? "sync" : "check"} size={17} />
                  <span>{saving ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}</span>
                </button>
              </div>
            </div>
          ) : null}
        </form>
      </div>
    </div>
  );
}

const submittedDateTime = new Intl.DateTimeFormat("th-TH", {
  calendar: "gregory", dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok",
});

function formatApplicationSubmittedAt(value) {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? (value || "—") : submittedDateTime.format(date);
}

const schoolEmailStatus = {
  completed: "ส่งแล้ว",
  failed: "ส่งไม่สำเร็จ",
  pending: "รอส่ง",
  running: "กำลังส่ง",
};

export function ApplicationDetailPage({ application, publicRoundIds, schoolApplicants = [], navigate, resultRows = [], examCatalog, today, authProfile, hasFinalApplication = false, onSaveCertificatePhoto, finalShirtImages, onSaveShirtSizes }) {
  if (!application) {
    return (
      <div className="pc-results-wrap pc-service-wrap pc-app-detail-page">
        <div className="pc-results-container">
          <div className="pc-results-empty-card surface empty-state">
            <span className="pc-results-empty-icon"><Icon name="file" size={20} /></span>
            <strong>ไม่พบใบสมัครที่เลือก</strong>
            <button type="button" className="pc-service-outline-btn mt-4" onClick={() => navigate("applications")}>
              <Icon name="arrow" size={15} className="pc-icon-flip" />
              <span>กลับไปยังใบสมัครของฉัน</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
  const canEdit = isApplicationEditable(application, examCatalog);
  const applicationResults = resultRows.filter((result) => result.applicationId === application.id);
  const certificatePhotoAvailability = getCertificatePhotoAvailability(application, examCatalog, today);
  const studentInformation = application.studentInformation || {};
  const submittedLabel = formatApplicationSubmittedAt(application.submitted);
  const pendingNotice = application.status === "pending" ? (
    <div className="pc-service-notice is-warning notice notice-amber mb-0"><Icon name="clock" size={18} /><div><strong>สถานะ: บันทึกใบสมัคร</strong><p>เจ้าหน้าที่กำลังตรวจสอบข้อมูลและหลักฐานการชำระเงิน คุณสามารถตรวจสอบสถานะได้ แต่ยังไม่สามารถแก้ไขข้อมูลได้</p></div></div>
  ) : null;
  const applicantAddress = [studentInformation.address1, studentInformation.address2, studentInformation.subdistrict, studentInformation.city, studentInformation.province, studentInformation.postalCode].filter(Boolean).join(", ");
  const lookupItems = getApplicationResultState(application, resultRows, today, publicRoundIds)?.items.filter(item => item.canLookup) || [];
  const hasPublishedResults = applicationResults.length > 0 || lookupItems.length > 0;
  const resultSummary = applicationResults.length
    ? applicationResults.map((result) => `${result.competitionTitle} ${EXAM_ROUND_LABELS[result.roundType] || result.roundType}: ${result.award || (result.result === "pass" ? "ผ่าน" : "ไม่ผ่าน")}`).join(" · ")
    : lookupItems.length ? lookupItems.map(({competition}) => competition.short || competition.name).join(", ") + " ประกาศผลแล้ว" : "ยังไม่มีการประกาศผล";
  return (
    <div className="pc-results-wrap pc-service-wrap pc-app-detail-page">
      <div className="pc-results-container">
        <header className="pc-results-header pc-service-header-row">
          <div>
            <p className="pc-results-eyebrow">{applicationTitle(application)}</p>
            <h1>รายละเอียดใบสมัคร</h1>
            <p className="pc-results-lead">{application.candidate + " · " + application.school}</p>
          </div>
          <button type="button" className="pc-service-outline-btn" onClick={() => navigate("applications")}>
            <Icon name="arrow" size={15} className="pc-icon-flip" />
            <span>กลับไปยังใบสมัครของฉัน</span>
          </button>
        </header>
        <div className="grid grid-cols-[minmax(0,1fr)_304px] items-start gap-[18px] max-[960px]:grid-cols-1">
          <div className="grid gap-4">
            {application.groupName && <p className="break-words">ชื่อกลุ่ม · {application.groupName}</p>}
            {schoolApplicants.length ? pendingNotice : null}
            {schoolApplicants.length > 1 ? (
              <Field label="เลือกผู้เข้าสอบ" className="pc-results-card p-4">
                <select value={application.id} onChange={(event) => navigate("application-detail", event.target.value, "", undefined, { preserveScroll: true })}>
                  {schoolApplicants.map((applicant) => <option key={applicant.id} value={applicant.id}>{applicant.candidate}</option>)}
                </select>
              </Field>
            ) : null}
            <section className="pc-results-card surface detail-summary grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 p-5 max-[600px]:grid-cols-[auto_minmax(0,1fr)]">
              <div className="detail-avatar">{application.candidate.split(" ").map((part) => part[0]).slice(0, 2).join("")}</div>
              <div className="detail-ident min-w-0"><span className="application-kind">{applicationTitle(application)}</span><h2>{application.candidate}</h2><p>{application.school}</p></div>
              <div className="max-[600px]:col-span-full max-[600px]:justify-self-start"><StatusBadge status={application.status} /></div>
              <div className="exam-number-box"><span>เลขประจำตัวสอบ</span><strong>{application.kind === "Final" ? (application.finalId || "รอจัดสรรเลขประจำตัวสอบ") : (application.heatId || "รอจัดสรรเลขประจำตัวสอบ")}</strong></div>
            </section>
            {schoolApplicants.length ? null : pendingNotice}
            <section className="pc-results-card surface detail-section p-6 max-[600px]:p-[18px]">
              <div className="section-heading"><div><p className="eyebrow">ข้อมูลใบสมัคร</p><h2>ข้อมูลผู้เข้าสอบ</h2></div>{canEdit ? <Button variant="outline" icon="edit" onClick={() => navigate("edit-application", application.id)}>แก้ไขข้อมูล</Button> : null}</div>
              <div className="detail-info-grid grid grid-cols-2 gap-x-5 gap-y-4 mt-[18px] max-[600px]:grid-cols-1 max-[600px]:gap-y-3">
                <div><span>ชื่อภาษาอังกฤษ</span><strong>{application.candidate}</strong></div>
                <div><span>ชื่อภาษาไทย</span><strong>{[studentInformation.thaiFirstName, studentInformation.thaiLastName].filter(Boolean).join(" ") || "ยังไม่ได้ระบุ"}</strong></div>
                <div><span>โรงเรียน</span><strong>{application.school}</strong></div>
                <div><span>ระดับชั้น</span><strong>{application.grade}</strong></div>
                <div><span>รูปแบบการสอบ</span><strong>{getApplicationFormatSummary(application)}</strong></div>
                <div><span>ศูนย์สอบ</span><strong>{getApplicationCenterSummary(application)}</strong></div>
                <div><span>อีเมลติดต่อ</span><strong>{application.contactEmail}</strong></div>
                <div><span>หมายเลขโทรศัพท์</span><strong>{getApplicationPhone(application)}</strong></div>
                <div><span>ที่อยู่</span><strong>{applicantAddress || "ไม่มีข้อมูลที่อยู่"}</strong></div>
                <div><span>วันที่ส่งใบสมัคร</span><strong>{submittedLabel}</strong></div>
                <div><span>สถานะผลสอบ</span><strong>{resultSummary}</strong>
                  {lookupItems.map(({competition}) => <div key={competition.applicationItemId || competition.roundId}>
                    {lookupItems.length > 1 && (competition.short || competition.name)} <ResultLookupLink competition={competition} />
                  </div>)}
                </div>
              </div>
              <div className="detail-competition-list">{(application.competitions || []).map((competition) => { const online = getApplicationCompetitionFormat(application, competition) === "Online"; const examEmail = getApplicationCompetitionExamEmail(application, competition); return <div className="detail-competition-item" key={competition.id}><strong>{competition.short || competition.name}</strong><span>{competition.grade || "ไม่ระบุระดับชั้น"}</span><span>{online ? "Online Exam" : "Paper-Based"}</span><small>{getApplicationCompetitionCenter(application, competition) || "—"}</small>{online ? <small>อีเมลเข้าสอบ: {examEmail || "ยังไม่ได้ระบุ"}</small> : null}</div>; })}</div>
            </section>
            {(application.competitions || []).map(competition=><FinalBookingSummary key={competition.applicationItemId || competition.id} competition={competition}/>)}
            {(application.status === "confirmed" || (["FINAL","FINAL_X"].includes(getApplicationRoundType(application)) && ["pending","slip_issue"].includes(application.status))) ? (() => {
              const primaryFinalComp = (application.competitions || []).find((item) => ["FINAL", "FINAL_X"].includes(item.roundType || getApplicationRoundType(application)));
              const matchingRound = (examCatalog || []).find((exam) => exam.id === primaryFinalComp?.roundId);
              const hasRoundShirtImages = Boolean(matchingRound?.shirtImages && Object.keys(matchingRound.shirtImages).length);
              const resolvedShirtImages = hasRoundShirtImages ? matchingRound.shirtImages : finalShirtImages;
              const resolvedRoundId = hasRoundShirtImages ? matchingRound.id : "";
              return (
                <CertificatePhotoSection key={application.id} application={application} availability={certificatePhotoAvailability} onSave={(certificatePhoto) => onSaveCertificatePhoto(application.id, certificatePhoto)}>
                  <FinalShirtSection key={application.id} application={application} availability={certificatePhotoAvailability} roundId={resolvedRoundId} images={resolvedShirtImages} onSave={(items) => onSaveShirtSizes(application.id, items)} />
                </CertificatePhotoSection>
              );
            })() : null}
          </div>
          <aside className="pc-results-card surface timeline-card p-5 max-[960px]:order-[-1]">
            <p className="eyebrow">ความคืบหน้า</p><h2>ติดตามสถานะใบสมัคร</h2>
            <div className="timeline grid gap-0 my-5 mb-[15px] max-[960px]:grid-cols-3 max-[960px]:gap-2 max-[960px]:mb-2.5 max-[600px]:grid-cols-1">
              <div className="timeline-item timeline-done relative flex min-h-[54px] items-start gap-[9px] max-[960px]:min-h-[45px]"><span><Icon name="check" size={13} /></span><div className="flex flex-col gap-[3px] pt-px"><strong>ส่งใบสมัครแล้ว</strong><small>{submittedLabel}</small></div></div>
              <div className={"timeline-item relative flex min-h-[54px] items-start gap-[9px] max-[960px]:min-h-[45px] " + (application.status === "confirmed" ? "timeline-done" : "timeline-current")}><span>{application.status === "confirmed" ? <Icon name="check" size={13} /> : "2"}</span><div className="flex flex-col gap-[3px] pt-px"><strong>{application.status === "confirmed" ? "ผู้สมัครตรวจสอบและยืนยันข้อมูลแล้ว" : "บันทึกใบสมัครแล้ว · รอตรวจข้อมูลและหลักฐาน"}</strong><small>{application.status === "confirmed" ? "ตรวจสอบเรียบร้อย" : "เจ้าหน้าที่กำลังตรวจสอบข้อมูลและหลักฐานการชำระเงิน"}</small></div></div>
              <div className={"timeline-item relative flex min-h-[54px] items-start gap-[9px] max-[960px]:min-h-[45px] " + (hasPublishedResults ? "timeline-done" : "")}><span>{hasPublishedResults ? <Icon name="check" size={13} /> : "3"}</span><div className="flex flex-col gap-[3px] pt-px"><strong>ประกาศผลสอบ</strong><small>{hasPublishedResults ? resultSummary : "รอประกาศผลการสอบ"}</small></div></div>
            </div>
            <div className="timeline-contact flex items-start gap-[7px] rounded-[10px] border border-[#e2e8f4] bg-[#f6f8fc] p-3 text-xs leading-[1.55] text-[#455675]">
              <Icon name="mail" size={16} className="shrink-0" />
              {schoolApplicants.length ? (
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <strong>ผู้รับอีเมลแจ้งเตือน</strong>
                  <ul className="m-0 mt-2 grid max-h-44 list-none gap-2 overflow-y-auto overscroll-contain p-0 pr-2" aria-label="รายชื่อผู้รับอีเมล" tabIndex={schoolApplicants.length > 3 ? 0 : undefined}>
                    {schoolApplicants.map(({ id, candidate, submissionEmail }) => (
                      <li key={id}>
                        <strong className="block">{candidate}</strong>
                        {submissionEmail ? <span className="block">{submissionEmail.recipient}</span> : null}
                        <small>{schoolEmailStatus[submissionEmail?.status] || "ไม่มีข้อมูลการส่ง"}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : <span>แจ้งเตือนส่งไปที่<br /><strong>{application.contactEmail}</strong></span>}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

function CertificatePhotoSection({ application, availability, onSave, children }) {
  const photo = application.certificatePhoto;
  const hasPhoto = Boolean(photo?.url || application.hasCertificatePhoto);
  const isFinal = ["FINAL","FINAL_X"].includes(getApplicationRoundType(application));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const availabilityMessage = application.status !== "confirmed"
    ? "เปลี่ยนรูปได้หลังอนุมัติและอยู่ในช่วงแก้ไขข้อมูลเท่านั้น"
    : availability.editDeadline
    ? `จัดการรูปได้ในช่วงแก้ไขข้อมูลใบสมัครถึงวันที่ ${formatThaiDate(availability.editDeadline)}`
    : "ขณะนี้อยู่นอกช่วงแก้ไขข้อมูลใบสมัคร";
  async function choosePhoto(file) {
    setError("");
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setError("กรุณาเลือกไฟล์รูปภาพ JPG, PNG หรือ WebP");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("ไฟล์รูปภาพต้องมีขนาดไม่เกิน 10 MB");
      return;
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
      reader.readAsDataURL(file);
    }).catch((readError) => {
      setError(readError.message || "ไม่สามารถอ่านไฟล์รูปภาพได้");
      return "";
    });
    if (dataUrl) {
      setBusy(true);
      try { await onSave({ fileName: file.name, mimeType: file.type, dataBase64: dataUrl.split(",")[1] || "" }); }
      catch (uploadError) { setError(uploadError?.message || "ไม่สามารถอัปโหลดรูปภาพได้"); }
      finally { setBusy(false); }
    }
  }
  return (
    <section className="surface certificate-photo-section">
      <div className="certificate-photo-copy"><span className="certificate-photo-icon"><Icon name="image" /></span><div><p className="eyebrow">{isFinal ? "รูปที่ส่งพร้อมใบสมัคร Final / Final X" : "ช่วงแก้ไขข้อมูลใบสมัคร"}</p><h2>{isFinal ? "รูปสำหรับจัดทำเกียรติบัตร" : "รูปนักเรียน (ไม่บังคับ)"}</h2><p>{isFinal ? "เปลี่ยนรูปได้เมื่อใบสมัครได้รับอนุมัติและยังอยู่ในช่วงแก้ไขข้อมูล" : HEAT_PHOTO_DESCRIPTION}</p><small>รองรับ JPG, PNG หรือ WebP · ไม่เกิน 10 MB · จัดเก็บใน Google Drive</small></div></div>
      {hasPhoto ? <>
        <div className="certificate-photo-preview">{photo?.url && <img src={photo.url} alt={`รูปนักเรียนของ ${application.candidate}`} />}<span><strong>{photo?.name || "รูปนักเรียน"}</strong><small>อัปโหลดแล้ว{availability.canUpload ? (isFinal ? " · เลือกเปลี่ยนรูปได้" : " · เลือกเปลี่ยนหรือลบรูปได้") : ""}</small></span>{availability.canUpload ? <label className="button button-outline certificate-photo-change"><Icon name="upload" size={16} /><span>{busy ? "กำลังอัปโหลด…" : "เปลี่ยนรูปภาพ"}</span><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} /></label> : null}{availability.canRemove ? <Button type="button" variant="text" icon="close" className="certificate-photo-remove" disabled={busy} onClick={async () => {
          setBusy(true);
          setError("");
          try { await onSave(null); }
          catch (removeError) { setError(removeError?.message || "ลบรูปนักเรียนไม่สำเร็จ"); }
          finally { setBusy(false); }
        }}>ลบรูป</Button> : null}</div>
        {!availability.canUpload ? <div className="notice notice-amber"><Icon name="lock" /><div><strong>ไม่สามารถแก้ไขรูปได้</strong><p>{availabilityMessage}</p></div></div> : null}
      </> : availability.canUpload ? <label className="file-drop file-drop-inline certificate-photo-upload"><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} /><span className="file-drop-icon"><Icon name="upload" /></span><span className="file-drop-copy"><strong>{busy ? "กำลังอัปโหลดรูปภาพ…" : (isFinal ? "เพิ่มรูปภาพสำหรับเกียรติบัตร" : "เพิ่มรูปนักเรียน (ไม่บังคับ)")}</strong><small>รูปจะถูกจัดเก็บในโฟลเดอร์ Google Drive ตามรายการสอบและรอบ</small></span><span className="file-select-label">เลือกไฟล์</span></label> : <div className="notice notice-amber"><Icon name="lock" /><div><strong>ไม่สามารถอัปโหลดรูปได้</strong><p>{availabilityMessage}</p></div></div>}
      {error ? <p className="inline-error certificate-photo-error" role="alert"><Icon name="info" size={15} />{error}</p> : null}
      {children}
    </section>
  );
}
