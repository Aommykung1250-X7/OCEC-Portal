import { formatGregorianCompetitionYear, getCompetitionDisplayMeta } from "../../competitionDisplay.js";
import { getExamRoundType } from "../../examUtils.js";
import { useEffect, useRef, useState } from "react";
import { Field, Icon, StatusBadge } from "../../components/ui/index.jsx";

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
          <section className="pc-results-status-card" role="status" aria-live="polite">
            <span className="pc-results-pending-icon"><Icon name="sync" size={22} /></span>
            <h2>กำลังตรวจสอบสถานะใบสมัคร…</h2>
            <p>กำลังค้นหาใบสมัครที่ตรงกับ “<strong>{submittedQuery}</strong>”</p>
          </section>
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
      label: "สมัครด้วยตัวเอง",
      description: "เปิดใบสมัครของฉัน แล้วเลือกดูรายละเอียดของใบสมัครที่ต้องการแก้ไข",
      icon: "file",
      page: "applications",
    },
    {
      label: "สมัครผ่านโรงเรียน",
      description: "ยืนยันตัวตนด้วยชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้ายตามใบสมัคร",
      icon: "users",
      page: "edit-verify",
    },
  ];

  return (
    <div className="pc-results-wrap pc-service-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">แก้ไขใบสมัคร</p>
          <h1>เลือกรูปแบบการสมัคร</h1>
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

export function EditVerifyPage({ applications, onVerified, navigate, backendEnabled }) {
  const [name, setName] = useState("");
  const [lastFour, setLastFour] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const canSubmit = !busy && name.trim().length >= 3 && lastFour.length === 4;

  async function verify(event) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length < 3 || lastFour.length !== 4) {
      setError("กรุณากรอกชื่อภาษาอังกฤษอย่างน้อย 3 ตัวอักษร และหมายเลขโทรศัพท์ 4 หลักท้ายให้ครบถ้วน");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (backendEnabled) {
        const response = await fetch("/api/public/applications/edit-access", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ candidateName: trimmedName, phoneLast4: lastFour }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อและหมายเลขโทรศัพท์แล้วดำเนินการอีกครั้ง");
        onVerified(result.application, { candidateName: result.application.candidate, phoneLast4: lastFour });
      } else {
        const match = applications.find((item) => item.candidate.toLowerCase() === trimmedName.toLowerCase() && item.phoneLast4 === lastFour);
        if (!match) throw new Error("ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้ายแล้วดำเนินการอีกครั้ง");
        onVerified(match, { candidateName: match.candidate, phoneLast4: lastFour });
      }
    } catch (requestError) {
      setError(requestError?.message || "ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อและหมายเลขโทรศัพท์แล้วดำเนินการอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pc-results-wrap pc-service-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">แก้ไขใบสมัคร</p>
          <h1>แก้ไขข้อมูลใบสมัคร</h1>
          <p className="pc-results-lead">
            ยืนยันตัวตนด้วยข้อมูลตามใบสมัครก่อนเข้าสู่แบบฟอร์มแก้ไขข้อมูลตามสิทธิ์และช่วงเวลาที่กำหนด
          </p>
        </header>

        <ol className="pc-edit-steps" aria-label="ขั้นตอนการแก้ไขใบสมัคร">
          <li className="pc-edit-step is-current" aria-current="step">
            <span className="pc-edit-step-num">1</span>
            <span>ยืนยันตัวตน</span>
          </li>
          <li className="pc-edit-step">
            <span className="pc-edit-step-num">2</span>
            <span>ตรวจสอบและแก้ไขข้อมูล</span>
          </li>
          <li className="pc-edit-step">
            <span className="pc-edit-step-num">3</span>
            <span>บันทึกการเปลี่ยนแปลง</span>
          </li>
        </ol>

        <section className="pc-results-card pc-verify-card verify-card">
          <div className="pc-service-section-head">
            <span className="pc-service-section-icon"><Icon name="shield" size={19} /></span>
            <div>
              <h2>ยืนยันตัวตนผู้เข้าสอบ</h2>
              <p>กรอกชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้ายให้ตรงกับข้อมูลในใบสมัคร</p>
            </div>
          </div>

          <form className="pc-verify-form" onSubmit={verify} noValidate>
            <div className="pc-edit-field-grid">
              <Field
                className="pc-service-field"
                label="ชื่อภาษาอังกฤษตามใบสมัคร"
                required
                hint="โปรดระบุชื่อและนามสกุลภาษาอังกฤษให้ตรงกับใบสมัคร"
              >
                <input
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (error) setError("");
                  }}
                  autoComplete="name"
                  placeholder="เช่น Nicha Srisawat"
                  minLength={3}
                  disabled={busy}
                  required
                />
              </Field>
              <Field
                className="pc-service-field"
                label="หมายเลขโทรศัพท์ 4 หลักท้าย"
                required
                hint="ใช้เลข 4 หลักสุดท้ายของหมายเลขโทรศัพท์ที่ระบุไว้ในใบสมัคร"
              >
                <input
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  value={lastFour}
                  onChange={(event) => {
                    setLastFour(event.target.value.replace(/\D/g, "").slice(0, 4));
                    if (error) setError("");
                  }}
                  placeholder="••••"
                  disabled={busy}
                  required
                />
              </Field>
            </div>

            {error ? (
              <div className="pc-results-error pc-service-alert" role="alert">
                <Icon name="info" size={16} />
                <span>{error}</span>
              </div>
            ) : null}

            <div className="pc-verify-actions">
              <button
                type="submit"
                className="pc-results-submit-btn pc-verify-submit"
                disabled={!canSubmit}
                aria-busy={busy}
              >
                <Icon name={busy ? "sync" : "shield"} size={17} />
                <span>{busy ? "กำลังตรวจสอบ…" : "ยืนยันตัวตนและค้นหาใบสมัคร"}</span>
              </button>
              <button
                type="button"
                className="pc-service-text-btn"
                onClick={() => navigate("edit-method", "")}
              >
                <Icon name="arrow" size={15} className="pc-icon-flip" />
                <span>เลือกรูปแบบการสมัครอีกครั้ง</span>
              </button>
            </div>
          </form>
        </section>

        <p className="pc-results-footnote">
          ระบบตรวจสอบชื่อและหมายเลขโทรศัพท์ 4 หลักท้ายกับข้อมูลในใบสมัคร พร้อมจำกัดจำนวนครั้งในการลองค้นหาเพื่อความปลอดภัย
        </p>
      </div>
    </div>
  );
}
