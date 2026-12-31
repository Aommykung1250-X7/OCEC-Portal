import { useEffect, useRef, useState } from "react";
import { Medal } from "lucide-react";
import { getAwardTone } from "../results/awardTone.js";
import { Button, Icon } from "../../components/ui/index.jsx";
import { formatGregorianCompetitionYear } from "../../competitionDisplay.js";

const messages = {
  contact_admin: "กรุณาตรวจสอบเลขประจำตัวสอบ ชื่อภาษาอังกฤษ และบัญชีอีกครั้ง หากยังยืนยันสิทธิ์ไม่ได้ กรุณาติดต่อแอดมิน",
  already_claimed: "ใช้สิทธิ์สมัครรอบนี้แล้ว กรุณาตรวจสอบใบสมัครของฉัน",
};

export function FinalRegistrationEntry({ rounds, navigate, onConfirmed, tempLinkToken }) {
  const [target, setTarget] = useState("");
  const round = rounds.find(item => item.id === target);
  const [examNo, setExamNo] = useState("");
  const [candidateName, setCandidateName] = useState("");
  const [verified, setVerified] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const request = useRef(null);
  const source = round?.roundType === "FINAL_X" ? "FINAL" : "HEAT";
  const canApply = verified?.status === "verified" && Boolean(verified.sourceResultRightId && verified.sourceResultVersionId);

  function reset(id) {
    request.current?.abort();
    setBusy(false);
    setTarget(id);
    setVerified(null);
    setConfirmed(false);
    setError("");
    setExamNo("");
    setCandidateName("");
  }
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => { if (target && !round) reset(""); }, [target, round]);

  async function check(event) {
    event.preventDefault();
    if (!round || busy || !examNo.trim() || !candidateName.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/applications/final-eligibility/lookup", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ targetRoundId: target, examNo: examNo.trim(), candidateName: candidateName.trim(), ...(tempLinkToken && {tempLinkToken}) }),
      });
      if (response.status === 401) return window.location.reload();
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (["verified", "ineligible"].includes(result.status) && result.targetRoundId === target) setVerified(result);
      else setError(messages[result.status] || messages.contact_admin);
    } catch {
      if (!controller.signal.aborted) setError("ตรวจสอบสิทธิ์ไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (round && canApply && confirmed) return onConfirmed(verified, round);
  return <section className="surface registration-login-gate final-entry gap-4">
    <span className="registration-login-icon"><Icon name="award" size={22} /></span>
    <p className="eyebrow">OCEC FINAL</p>
    <h1>{!verified ? "สมัครสอบรอบ FINAL" : canApply ? "ยืนยันข้อมูลผู้เข้าสอบ" : "ข้อมูลผู้เข้าสอบ"}</h1>
    {!rounds.length ? <>
      <p>ขณะนี้ไม่มีรายการสอบรอบ FINAL ที่เปิดรับสมัคร</p>
      <Button onClick={() => navigate("home")}>กลับหน้าแรก</Button>
    </> : verified ? <>
      <p>{round?.title} · {round?.roundType.replace("_", " ")} {formatGregorianCompetitionYear(round?.year)}</p>
      <div className="w-full break-words rounded-xl bg-slate-50 p-5">
        <p>เลขประจำตัวสอบ {source} <strong>{verified.sourceExamNumber}</strong></p>
        <h2 className="my-2 text-lg font-bold">{[verified.firstNameEn, verified.middleNameEn, verified.lastNameEn].filter(Boolean).join(" ")}</h2>
        <div className={`pc-result-award-box is-${getAwardTone(verified.award)}`}>
          <span className="pc-result-award-round">{verified.resultStatus ? "ผลสอบ" : "รางวัลที่ได้รับ"}</span>
          <strong className="pc-result-award-value">
            {!verified.resultStatus && <Medal size={28} aria-hidden="true" />}
            {verified.resultStatus === "absent" ? "ขาดสอบ" : verified.resultStatus === "no_award" ? "ไม่ได้รับรางวัล" : verified.award}
          </strong>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Button variant="outline" onClick={() => reset(target)}>ย้อนกลับ</Button>
        {canApply && <Button onClick={() => setConfirmed(true)}>ยืนยันและสมัครสอบ</Button>}
      </div>
    </> : <form className="registration-form grid w-full min-w-0 gap-4 text-left" onSubmit={check}>
      <label className="grid min-w-0 gap-2">เลือกรายการสอบ
        <select aria-label="เลือกรายการสอบ" value={target} onChange={e => reset(e.target.value)} required>
          <option value="">เลือกรายการสอบ</option>
          {rounds.map(item => <option key={item.id} value={item.id}>{item.title} · {item.roundType.replace("_", " ")} {formatGregorianCompetitionYear(item.year)}</option>)}
        </select>
      </label>
      {round && <>
        <label className="grid gap-2">เลขประจำตัวสอบ {source}
          <input type="text" required maxLength={120} autoComplete="off" value={examNo} disabled={busy}
            onChange={e => { setExamNo(e.target.value); setError(""); }} />
        </label>
        <label className="grid gap-2">ชื่อและนามสกุลภาษาอังกฤษ
          <input type="text" required maxLength={255} autoComplete="off" value={candidateName} disabled={busy}
            placeholder="กรอกชื่อเต็มตามประกาศผล" onChange={e => { setCandidateName(e.target.value); setError(""); }} />
        </label>
        {error && <p className="registration-error" role="alert">{error}</p>}
        <Button type="submit" disabled={busy || !examNo.trim() || !candidateName.trim()}>{busy ? "กำลังตรวจสอบ…" : "ตรวจสอบสิทธิ์"}</Button>
      </>}
    </form>}
  </section>;
}
