import { formatGregorianCompetitionYear, getCompetitionDisplayMeta } from "../../competitionDisplay.js";
import { formatThaiDate, getExamRoundType } from "../../examUtils.js";
import { useEffect, useRef, useState } from "react";
import { Field, Icon, StatusBadge } from "../../components/ui/index.jsx";
import { StatusCardsSkeleton } from "../../components/ui/Skeleton.jsx";

function statusExamLabel(application) {
  if (!application.competitions?.length) return application.exam || "ไม่ระบุรายการสอบ";
  return application.competitions.map(item => {
    const short = getCompetitionDisplayMeta({competitionId: item.id || item.competitionId, title:item.name}, {short:item.short}).short;
    const round = getExamRoundType({...application,...item}).replaceAll("_", " ");
    return [short, round, formatGregorianCompetitionYear(item.year || application.year)].filter(Boolean).join(" ");
  }).join(", ");
}

function statusSummaryCopy(status) {
  if (status === "confirmed") {
    return {
      tone: "confirmed",
      icon: "check",
      text: "ใบสมัครได้รับการตรวจสอบและยืนยันเรียบร้อยแล้ว",
    };
  }
  if (status === "rejected") {
    return {
      tone: "rejected",
      icon: "info",
      text: "ใบสมัครไม่ได้รับการอนุมัติ โปรดตรวจสอบรายละเอียดด้านล่าง",
    };
  }
  return {
    tone: "pending",
    icon: "clock",
    text: "เจ้าหน้าที่กำลังตรวจสอบข้อมูลใบสมัครและหลักฐานการชำระเงิน",
  };
}

export function StatusLookupPage({ applications, navigate, backendEnabled }) {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inputError, setInputError] = useState("");

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);

  useEffect(() => () => {
    abortControllerRef.current?.abort();
  }, []);

  async function runSearch(rawValue) {
    const name = String(rawValue ?? "").trim();
    if (name.length < 3) {
      setInputError("กรุณาระบุชื่อภาษาอังกฤษอย่างน้อย 3 ตัวอักษร");
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    setInputError("");
    setSubmittedQuery(name);
    setSearched(true);
    setError("");
    setBusy(true);

    try {
      if (backendEnabled) {
        const response = await fetch("/api/public/applications/status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name }),
          signal: controller.signal,
        });
        const result = await response.json().catch(() => ({}));
        if (seq !== requestSeqRef.current || controller.signal.aborted) return;
        if (!response.ok) throw new Error(result.error || "ไม่สามารถตรวจสอบสถานะใบสมัครได้");
        setResults(result.applications || []);
      } else {
        setResults(applications.filter((item) => item.candidate.toLowerCase().includes(name.toLowerCase())));
      }
    } catch (requestError) {
      if (seq !== requestSeqRef.current || controller.signal.aborted) return;
      setResults([]);
      setError(requestError?.message || "ไม่สามารถตรวจสอบสถานะใบสมัครได้");
    } finally {
      if (seq === requestSeqRef.current) setBusy(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    runSearch(query);
  }

  function clearSearch() {
    abortControllerRef.current?.abort();
    requestSeqRef.current += 1;
    setQuery("");
    setSubmittedQuery("");
    setSearched(false);
    setResults([]);
    setError("");
    setInputError("");
    setBusy(false);
  }

  return (
    <div className="pc-results-wrap pc-service-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">ตรวจสอบสถานะ</p>
          <h1>ตรวจสอบสถานะใบสมัคร</h1>
          <p className="pc-results-lead">
            ค้นหาสถานะล่าสุดของใบสมัครด้วยชื่อภาษาอังกฤษของผู้เข้าสอบได้โดยไม่ต้องเข้าสู่ระบบ
          </p>
        </header>

        <section className="pc-results-card lookup-card" aria-label="ค้นหาสถานะใบสมัคร">
          <form className="pc-results-search-form" onSubmit={handleSubmit} noValidate>
            <label className="pc-results-field pc-results-field-full">
              <span>ชื่อภาษาอังกฤษของผู้เข้าสอบ</span>
              <div className="pc-results-search-row">
                <input
                  type="text"
                  autoComplete="name"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    if (inputError) setInputError("");
                  }}
                  placeholder="Somchai Jaidee"
                  minLength={3}
                  aria-invalid={inputError ? true : undefined}
                  required
                />
                <button
                  type="submit"
                  className="pc-results-submit-btn pc-results-search-btn"
                  disabled={busy}
                  aria-busy={busy}
                >
                  <Icon name={busy ? "sync" : "search"} size={16} />
                  <span>{busy ? "กำลังตรวจสอบ…" : "ตรวจสอบสถานะ"}</span>
                </button>
              </div>
              <small className="pc-results-field-hint">
                ตัวอย่าง: Somchai Jaidee · แล้วกด Enter เพื่อค้นหา
              </small>
            </label>
            {inputError ? (
              <p className="pc-results-error pc-service-alert" role="alert">
                <Icon name="info" size={16} />
                <span>{inputError}</span>
              </p>
            ) : null}
          </form>
        </section>

        {busy ? (
          <StatusCardsSkeleton query={submittedQuery} />
        ) : error ? (
          <section className="pc-results-empty-card pc-results-error-card lookup-results" role="alert">
            <div className="empty-inline pc-service-empty-body">
              <span className="pc-results-empty-icon is-error"><Icon name="info" size={20} /></span>
              <strong>ไม่สามารถตรวจสอบสถานะใบสมัครได้</strong>
              <small>{error}</small>
            </div>
            <button
              type="button"
              className="pc-results-reset-btn"
              onClick={() => runSearch(submittedQuery || query)}
            >
              ลองค้นหาอีกครั้ง
            </button>
          </section>
        ) : searched ? (
          results.length > 0 ? (
            <section className="pc-results-cards-section lookup-results" aria-live="polite">
              <div className="pc-results-list-head">
                <h2>ผลการค้นหาสำหรับ “{submittedQuery}”</h2>
                <span className="pc-results-list-count">พบ {results.length} รายการ</span>
              </div>
              <div className="pc-status-card-list">
                {results.map((application, index) => {
                  const summary = statusSummaryCopy(application.status);
                  return (
                    <article
                      className={`pc-status-card status-result is-${summary.tone}`}
                      key={`${application.id || application.candidate}-${index}`}
                    >
                      <div className="pc-status-card-top">
                        <div className="pc-status-card-ident">
                          <h3>{application.candidate}</h3>
                          <p className="pc-status-card-exam">{statusExamLabel(application)}</p>
                        </div>
                        <StatusBadge status={application.status} />
                      </div>
                      <p className={`pc-status-summary is-${summary.tone}`}>
                        <Icon name={summary.icon} size={15} />
                        <span>{summary.text}</span>
                      </p>
                      {application.status === "rejected" && application.reason ? (
                        <div className="pc-status-reason-box status-rejected-reason" role="note">
                          <span className="pc-status-reason-label">
                            <Icon name="info" size={14} />
                            <span>เหตุผลที่ไม่อนุมัติ</span>
                          </span>
                          <p>เหตุผล: {application.reason}</p>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            </section>
          ) : (
            <section className="pc-results-empty-card lookup-results" aria-live="polite">
              <div className="empty-inline pc-service-empty-body">
                <span className="pc-results-empty-icon"><Icon name="search" size={20} /></span>
                <strong>ไม่พบใบสมัครที่ตรงกับชื่อ “{submittedQuery}”</strong>
                <small>ไม่พบใบสมัครที่ตรงกับชื่อที่ระบุ โปรดตรวจสอบการสะกดชื่อภาษาอังกฤษแล้วดำเนินการอีกครั้ง</small>
              </div>
              <button type="button" className="pc-results-reset-btn" onClick={clearSearch}>
                ล้างคำค้นหา
              </button>
            </section>
          )
        ) : (
          <section className="pc-results-guide-card pc-status-legend-card" aria-label="ความหมายของสถานะใบสมัคร">
            <h2>ความหมายของสถานะใบสมัคร</h2>
            <div className="pc-status-legend-grid">
              <div className="pc-status-legend-item">
                <StatusBadge status="pending" />
                <p>ได้รับใบสมัครแล้ว เจ้าหน้าที่อยู่ระหว่างตรวจสอบข้อมูลและหลักฐานการชำระเงิน</p>
              </div>
              <div className="pc-status-legend-item">
                <StatusBadge status="confirmed" />
                <p>ตรวจสอบข้อมูลและยืนยันใบสมัครเรียบร้อยแล้ว พร้อมเข้าสู่รอบสอบ</p>
              </div>
              <div className="pc-status-legend-item">
                <StatusBadge status="rejected" />
                <p>ใบสมัครไม่ได้รับการอนุมัติ ระบบจะแสดงเหตุผลสั้น ๆ เพื่อแจ้งให้ทราบ</p>
              </div>
            </div>
          </section>
        )}

        <section className="pc-service-cta-card">
          <div className="pc-service-cta-copy">
            <span className="pc-service-cta-icon"><Icon name="edit" size={19} /></span>
            <div>
              <strong>ต้องการแก้ไขข้อมูลใบสมัครหรือไม่?</strong>
              <p>เลือกรูปแบบที่ใช้สมัครเพื่อไปยังขั้นตอนแก้ไขข้อมูล</p>
            </div>
          </div>
          <button
            type="button"
            className="pc-service-outline-btn"
            onClick={() => navigate("edit-method", "")}
          >
            <span>ดำเนินการแก้ไข</span>
            <Icon name="arrow" size={15} />
          </button>
        </section>

        <p className="pc-results-footnote">
          หน้าค้นหานี้แสดงเฉพาะชื่อผู้เข้าสอบ รายการสอบ สถานะใบสมัคร และเหตุผลสั้น ๆ เมื่อไม่อนุมัติ
          โดยไม่แสดงบันทึกภายในหรือรายละเอียดการชำระเงิน
        </p>
      </div>
    </div>
  );
}

export function EditMethodPage({ navigate }) {
  const methods = [
    {
      label: "เข้าผ่านบัญชี Google",
      description: "เปิดใบสมัครของฉัน แล้วเลือกดูรายละเอียดของใบสมัครที่ต้องการแก้ไข",
      icon: "file",
      page: "applications",
    },
    {
      label: "ค้นหาด้วยชื่อผู้สมัคร",
      description: "ค้นหาได้ทั้งรายบุคคลและแบบกลุ่ม ใช้เลขท้ายเบอร์โทรศัพท์ 4 หลักเมื่อต้องการแก้ไข",
      icon: "users",
      page: "edit-verify",
    },
  ];

  return (
    <div className="pc-results-wrap pc-service-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">แก้ไขใบสมัคร</p>
          <h1>เลือกวิธีเข้าถึงใบสมัคร</h1>
        </header>
        <div className="grid gap-3">
          {methods.map(({ label, description, icon, page }) => (
            <section className="pc-service-cta-card" key={page}>
              <div className="pc-service-cta-copy">
                <span className="pc-service-cta-icon"><Icon name={icon} size={19} /></span>
                <p>{description}</p>
              </div>
              <button type="button" className="pc-service-outline-btn" onClick={() => navigate(page, "")}>
                <span>{label}</span>
                <Icon name="arrow" size={15} />
              </button>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

async function editRequest(path, body) {
  const response = await fetch("/api/public/applications/edit-" + path, body ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  } : {});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "ไม่สามารถดำเนินการได้ กรุณาลองใหม่");
  return data;
}

function previewExams(app) {
  return app.competitions?.length
    ? app.competitions.map(item => ({ label: statusExamLabel({ ...app, competitions: [item] }), grade: item.grade }))
    : [{ label: app.exam, grade: app.grade }];
}

export function EditVerifyPage({ applications, onVerified, navigate, backendEnabled }) {
  const [rounds, setRounds] = useState([]);
  const [round, setRound] = useState("");
  const [name, setName] = useState("");
  const [results, setResults] = useState(null);
  const [selected, setSelected] = useState(null);
  const [lastFour, setLastFour] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (backendEnabled) {
      editRequest("rounds").then(data => setRounds(data.rounds))
        .catch(() => setError("โหลดรายการสอบไม่ได้ ค้นหาด้วยชื่อได้ทุกรายการสอบ"));
    } else {
      setRounds([...new Set(applications.flatMap(previewExams).map(e => e.label))].map(label => ({ id: label, label })));
    }
    return () => { mounted.current = false; };
  }, [backendEnabled, applications]);

  const candidateName = name.trim().replace(/\s+/g, " ");
  const chosenRound = rounds.find(item => item.label.toLowerCase() === round.trim().toLowerCase());
  async function search(event) {
    event.preventDefault();
    if (busy) return;
    if (round.trim() && round.trim() !== "ทุกรายการสอบ" && !chosenRound) {
      setError("กรุณาเลือกรายการสอบจากตัวเลือก หรือล้างช่องเพื่อค้นหาทุกรายการสอบ");
      return;
    }
    setBusy(true);
    setError("");
    setResults(null);
    try {
      if (backendEnabled) {
        const data = await editRequest("search", { candidateName, roundId: chosenRound?.id });
        setResults(data.applications);
      } else {
        setResults(applications.map(app => ({ ...app, exams: previewExams(app) })).filter(app =>
          app.candidate.toLowerCase() === candidateName.toLowerCase() &&
          (!chosenRound || app.exams.some(e => e.label === chosenRound.label))));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(event) {
    event.preventDefault();
    if (busy || lastFour.length !== 4) return;
    setBusy(true);
    setError("");
    try {
      if (backendEnabled) {
        const data = await editRequest("access", { applicationId: selected.id, candidateName, phoneLast4: lastFour });
        if (mounted.current) onVerified(data.application, { accessToken: data.accessToken, expiresAt: data.expiresAt });
      } else {
        if (selected.phoneLast4 !== lastFour) throw new Error("เลขท้ายเบอร์โทรศัพท์ไม่ตรงกับใบสมัคร");
        onVerified(selected, { candidateName, phoneLast4: lastFour });
      }
    } catch (err) {
      setError(err.message);
      setLastFour("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pc-results-wrap pc-service-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">แก้ไขใบสมัคร</p>
          <h1>ค้นหาด้วยชื่อผู้สมัคร</h1>
          <p className="pc-results-lead">กรณีสมัครสอบมากกว่า 1 รายการ สามารถเลือกรายการใดรายการหนึ่ง หรือเลือก “ทุกรายการสอบ” เพื่อค้นหาใบสมัครได้</p>
        </header>
        <section className="pc-results-card pc-verify-card">
          <form className="pc-verify-form" onSubmit={search} onChange={() => { setResults(null); setError(""); }}>
            <div className="pc-edit-field-grid">
              <Field className="pc-service-field" label="รายการสอบ">
                <input type="search" list="edit-rounds" value={round} disabled={busy} onChange={e => setRound(e.target.value)}
                  placeholder="ทุกรายการสอบ" autoComplete="off" />
                <datalist id="edit-rounds">
                  <option value="ทุกรายการสอบ" />
                  {rounds.map(item => <option value={item.label} key={item.id} />)}
                </datalist>
              </Field>
              <Field className="pc-service-field" label="ชื่อ-นามสกุลภาษาอังกฤษ" required>
                <input value={name} onChange={e => setName(e.target.value)} disabled={busy} required maxLength={255}
                  placeholder="กรอกชื่อเต็ม รวมชื่อกลาง (ถ้ามี)" autoComplete="name" />
              </Field>
            </div>
            {!selected && error && <p className="pc-results-error" role="alert">{error}</p>}
            <div className="pc-verify-actions">
              <button className="pc-results-submit-btn pc-verify-submit" disabled={busy || !candidateName.includes(" ")}>
                <Icon name="search" size={17} />ค้นหาใบสมัคร
              </button>
              <button type="button" className="pc-service-text-btn" onClick={() => navigate("edit-method", "")}>กลับไปเลือกวิธีเข้าถึงใบสมัคร</button>
            </div>
          </form>
        </section>
        {busy && !selected && <StatusCardsSkeleton />}
        <div className="edit-matches" aria-live="polite">
          {results?.length === 0 && <p>ไม่พบใบสมัคร กรุณาตรวจสอบชื่อเต็มและรายการสอบอีกครั้ง</p>}
          {results?.map(app => (
            <article key={app.id} className="pc-results-card edit-match">
              <div className="edit-match-row"><h2>{app.candidate}</h2><StatusBadge status={app.status} /></div>
              <ul>{app.exams.map((exam, index) => <li key={index}>{exam.label} · {exam.grade}</li>)}</ul>
              <div className="edit-match-row">
                <p>{app.canEdit ? "แก้ไขได้ถึง " + formatThaiDate(app.editDeadline) : app.status === "pending" ? "รออนุมัติใบสมัครก่อนแก้ไข" :
                  app.status === "rejected" ? "ใบสมัครไม่ได้รับอนุมัติ" : "ยังไม่เปิดให้แก้ไขหรือพ้นกำหนดแล้ว"}</p>
                {app.canEdit && <button className="pc-results-submit-btn" onClick={() => {
                  setSelected(app); setLastFour(""); setError(""); dialog.current.showModal();
                }}>แก้ไขข้อมูล</button>}
              </div>
            </article>
          ))}
        </div>
        <dialog ref={dialog} className="edit-phone-dialog" aria-labelledby="verify-title"
          onCancel={e => { if (busy) e.preventDefault(); }} onClose={() => { setSelected(null); setError(""); setLastFour(""); }}>
          <form className="pc-verify-form" onSubmit={verify}>
            <h2 id="verify-title">ยืนยันก่อนแก้ไข</h2>
            <p>{selected?.candidate} · {selected?.exams.map(e => e.label).join(", ")}</p>
            <Field className="pc-service-field" label="หมายเลขโทรศัพท์ 4 หลักท้าย" required>
              <input type="password" inputMode="numeric" autoComplete="off" maxLength={4} autoFocus
                value={lastFour} onChange={e => { setLastFour(e.target.value.replace(/\D/g, "")); setError(""); }} disabled={busy} />
            </Field>
            <p>ใช้เบอร์ที่ระบุในใบสมัครนี้ เมื่อยืนยันแล้วมีเวลาแก้ไข 15 นาที หากกรอกผิด 5 ครั้งจะต้องรอ 15 นาที</p>
            {selected && error && <p className="pc-results-error" role="alert">{error}</p>}
            <div className="pc-verify-actions">
              <button className="pc-results-submit-btn" disabled={busy || lastFour.length !== 4}>ยืนยันตัวตน</button>
              <button type="button" className="pc-service-text-btn" disabled={busy} onClick={() => dialog.current.close()}>ยกเลิก</button>
            </div>
          </form>
        </dialog>
      </div>
    </div>
  );
}
