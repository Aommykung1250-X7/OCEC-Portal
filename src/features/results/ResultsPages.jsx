import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Field, GoogleMark, Icon } from "../../components/ui/index.jsx";
import { ResultsCardSkeleton } from "../../components/ui/Skeleton.jsx";
import { formatThaiDate, getExamRoundType } from "../../examUtils.js";
import { formatCompetitionRoundTitle, formatGregorianCompetitionYear, getCompetitionDisplayMeta } from "../../competitionDisplay.js";
import {
  getBangkokTodayISO,
  isFinalConfirmationWindowOpen,
  isFinalEligibleAward,
} from "../applications/applicationUtils.js";
import { nextExamRoundType } from "../../../shared/examProgression.js";

const ROUND_DISPLAY = {
  HEAT: "Heat",
  FINAL: "Final",
  FINAL_X: "Final X",
};

function formatResultExamSummary(metaShort, item, sourceRoundLabel) {
  const short = String(metaShort || item.competitionTitle || "").trim();
  const roundUpper = String(sourceRoundLabel || "Heat").trim().toUpperCase();
  const year = formatGregorianCompetitionYear(item.year);
  return [short, roundUpper, year].filter(Boolean).join(" ");
}

function getAwardTone(award) {
  const value = String(award || "").toLowerCase();
  if (value.includes("gold") || value.includes("1st") || (value.includes("ทอง") && !value.includes("ทองแดง"))) return "gold";
  if (value.includes("silver") || value.includes("2nd") || value.includes("เงิน")) return "silver";
  if (value.includes("bronze") || value.includes("3rd") || value.includes("ทองแดง")) return "bronze";
  return "merit";
}

function getDisplayAwardAndTone(item) {
  if (item?.status === "no_award") return { label: "ไม่ได้รับรางวัล", tone: "no-award" };
  if (item?.status === "absent") return { label: "ขาดสอบ", tone: "absent" };
  return { label: item?.award || "—", tone: getAwardTone(item?.award) };
}

export function PublicResultCard({
  item,
  examCatalog = [],
  competitionCatalog = [],
  backendEnabled = false,
  previewOnly = false,
  children = null,
}) {
  const comp = competitionCatalog.find((c) => c.id === item.competitionId);
  const meta = getCompetitionDisplayMeta(item, comp);
  const nextRound = resolveNextRound(item, examCatalog, backendEnabled);
  const sourceRoundLabel = ROUND_DISPLAY[item.roundType] || item.round || "Heat";
  const examSummary = formatResultExamSummary(meta.short, item, sourceRoundLabel);
  const { label: awardLabel, tone: awardTone } = getDisplayAwardAndTone(item);

  return (
    <article
      className="pc-result-individual-card"
      data-result-item-id={item.applicationItemId || ""}
      data-result-person-id={item.personId || ""}
      data-competition-id={item.competitionId || ""}
      data-round-type={item.roundType || ""}
      data-year={String(item.year || "")}
    >
      <div className="pc-result-card-top">
        <span className="pc-result-round-badge">
          {examSummary}
        </span>
        <span className="pc-result-status-chip">
          {previewOnly ? "ตัวอย่างก่อนประกาศ" : "ประกาศผลแล้ว"}
        </span>
      </div>

      <h3 className="pc-result-candidate-name">
        {item.candidateName || item.candidate}
      </h3>
      {item.candidateNameTh ? (
        <p className="pc-result-candidate-th">{item.candidateNameTh}</p>
      ) : null}

      <dl className="pc-result-meta-grid">
        <div className="pc-result-meta-candidate">
          <dt>เลขประจำตัวสอบ</dt>
          <dd className="pc-results-mono">{item.candidateNo || item.examNumber || "—"}</dd>
        </div>
        <div>
          <dt>รายการสอบ</dt>
          <dd>{examSummary}</dd>
        </div>
        <div>
          <dt>ระดับชั้น</dt>
          <dd>{item.grade || "—"}</dd>
        </div>
        {item.schoolName || item.school ? (
          <div>
            <dt>โรงเรียน</dt>
            <dd>{item.schoolName || item.school}</dd>
          </div>
        ) : null}
      </dl>

      <div className={`pc-result-award-box is-${awardTone}`}>
        <span className="pc-result-award-round">
          {examSummary}
        </span>
        <div className="pc-result-award-row">
          <strong className="pc-result-award-value">{awardLabel}</strong>
        </div>
        <span className="pc-result-award-elig">
          {getEligibilityCardCopy(item, nextRound)}
        </span>
      </div>
      {children}
    </article>
  );
}

function getDemoNextRound(row, examCatalog = []) {
  const sourceRoundType = row.roundType || "HEAT";
  const targetRoundType = nextExamRoundType(row.competitionId, sourceRoundType);
  const eligible = Boolean(
    targetRoundType
    && row.eligibleForFinal !== false
    && isFinalEligibleAward(row.award, row.competitionId, sourceRoundType),
  );
  if (!eligible) {
    return {
      eligible: false,
      canApply: false,
      status: targetRoundType ? "ineligible" : "terminal",
      targetRoundType,
      targetRoundId: null,
      targetRoundTitle: "",
      openDate: null,
      closeDate: null,
      actionLabel: "",
      reason: "",
      availableTargetRounds: [],
    };
  }
  const targetLabel = targetRoundType === "FINAL_X" ? "Final X" : "Final";
  const today = getBangkokTodayISO();
  const matching = (examCatalog || []).filter((exam) => exam.competitionId === row.competitionId
    && String(exam.year) === String(row.year)
    && getExamRoundType(exam) === targetRoundType);
  const openRounds = matching.filter((exam) => isFinalConfirmationWindowOpen(exam, today));
  if (openRounds.length) {
    const primary = openRounds[0];
    return {
      eligible: true,
      canApply: true,
      status: "open",
      targetRoundType,
      targetRoundId: primary.id,
      targetRoundTitle: primary.title || "",
      openDate: primary.openDate || null,
      closeDate: primary.closeDate || null,
      actionLabel: targetRoundType === "FINAL_X" ? "สมัครสอบ Final X" : "สมัครสอบ Final",
      reason: "",
      availableTargetRounds: openRounds.map((exam) => ({
        roundId: exam.id,
        title: exam.title || "",
        roundType: targetRoundType,
        openDate: exam.openDate || null,
        closeDate: exam.closeDate || null,
      })),
    };
  }
  const upcoming = matching.find((exam) => !exam.finalManuallyClosed && (!exam.openDate || today < exam.openDate));
  if (upcoming) {
    return {
      eligible: true,
      canApply: false,
      status: "not_open_yet",
      targetRoundType,
      targetRoundId: upcoming.id,
      targetRoundTitle: upcoming.title || "",
      openDate: upcoming.openDate || null,
      closeDate: upcoming.closeDate || null,
      actionLabel: "",
      reason: `รอบ ${targetLabel} ยังไม่เปิดรับสมัคร`,
      availableTargetRounds: [],
    };
  }
  const closed = matching.find((exam) => exam.finalManuallyClosed || (exam.closeDate && today > exam.closeDate));
  if (closed) {
    return {
      eligible: true,
      canApply: false,
      status: "closed",
      targetRoundType,
      targetRoundId: closed.id,
      targetRoundTitle: closed.title || "",
      openDate: closed.openDate || null,
      closeDate: closed.closeDate || null,
      manuallyClosed: Boolean(closed.finalManuallyClosed),
      actionLabel: "",
      reason: closed.finalManuallyClosed ? `ปิดรับสมัครรอบ ${targetLabel} ชั่วคราว` : `ปิดรับสมัครรอบ ${targetLabel} แล้ว`,
      availableTargetRounds: [],
    };
  }
  return {
    eligible: true,
    canApply: false,
    status: "not_open_yet",
    targetRoundType,
    targetRoundId: null,
    targetRoundTitle: "",
    openDate: null,
    closeDate: null,
    actionLabel: "",
    reason: `รอบ ${targetLabel} ยังไม่เปิดรับสมัคร`,
    availableTargetRounds: [],
  };
}

function resolveNextRound(row, examCatalog, backendEnabled) {
  if (backendEnabled && row?.nextRound) return row.nextRound;
  return row?.nextRound || getDemoNextRound(row, examCatalog);
}

function buildContinueReturnTo(candidateNo, examRoundId, applicationItemId, targetRoundId, personId = "") {
  const params = new URLSearchParams();
  if (candidateNo) params.set("candidateNo", String(candidateNo));
  if (examRoundId) params.set("examRoundId", String(examRoundId));
  if (applicationItemId) params.set("continueItem", String(applicationItemId));
  else if (personId) params.set("continuePerson", String(personId));
  if (targetRoundId) params.set("targetRound", String(targetRoundId));
  const query = params.toString();
  return query ? `/results?${query}` : "/results";
}

function getEligibilityCardCopy(row, nextRound) {
  if (row?.status === "absent") return "ขาดสอบ";
  if (row?.status === "no_award") return row.roundType === "HEAT" ? "ไม่เข้าเกณฑ์สมัครรอบ Final" : "ประกาศผลอย่างเป็นทางการ";
  if (nextRound?.eligible) {
    return nextRound.targetRoundType === "FINAL_X"
      ? "ผ่านเกณฑ์เข้าร่วมรอบ Final X"
      : "ผ่านเกณฑ์เข้าร่วมรอบ Final";
  }
  if (row.roundType === "HEAT") return "ไม่เข้าเกณฑ์สมัครรอบ Final";
  return "ประกาศผลอย่างเป็นทางการ";
}

export function PublicResultsPage({
  resultRows = [],
  examCatalog = [],
  competitionCatalog = [],
  backendEnabled = false,
  authProfile = null,
  authChecked = true,
  catalogLoaded = true,
  onContinueFinal,
  onSignIn,
  demoProfile,
}) {
  const initialParams = useMemo(() => {
    if (typeof window === "undefined") return { candidateNo: "", examRoundId: "", continueItem: "", continuePerson: "", targetRound: "" };
    const params = new URLSearchParams(window.location.search);
    return {
      candidateNo: String(params.get("candidateNo") || "").trim(),
      examRoundId: String(params.get("examRoundId") || "").trim(),
      continueItem: String(params.get("continueItem") || "").trim(),
      continuePerson: String(params.get("continuePerson") || "").trim(),
      targetRound: String(params.get("targetRound") || "").trim(),
    };
  }, []);

  const [examNumberInput, setExamNumberInput] = useState(initialParams.candidateNo);
  const [selectedExamRoundId, setSelectedExamRoundId] = useState(initialParams.examRoundId);
  const [publishedTargets, setPublishedTargets] = useState(null);
  const [roundLoadError, setRoundLoadError] = useState('');
  useEffect(() => {
    if (!backendEnabled) return undefined;
    let controller;
    async function refresh() {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const response = await fetch('/api/results/filters', { signal, cache: 'no-store' });
        if (!response.ok) throw new Error('โหลดรายการที่ประกาศผลไม่สำเร็จ');
        const payload = await response.json();
        if (!signal.aborted) {
          setPublishedTargets(payload.filters?.targets || []);
          setRoundLoadError('');
        }
      } catch (error) {
        if (!signal.aborted) setRoundLoadError(error.message);
      }
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller?.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [backendEnabled]);
  const publishedRounds = useMemo(() => {
    const rounds = new Map();
    for (const row of backendEnabled ? publishedTargets || [] : resultRows) {
      if (!row.targetId || rounds.has(row.targetId)) continue;
      const competition = competitionCatalog.find((entry) => entry.id === row.competitionId);
      const short = row.shortName || getCompetitionDisplayMeta({ competitionId: row.competitionId, title: row.competitionTitle }, competition).short;
      rounds.set(row.targetId, formatCompetitionRoundTitle(short, row));
    }
    return [...rounds];
  }, [backendEnabled, publishedTargets, resultRows, competitionCatalog]);
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [matchedCards, setMatchedCards] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [inputError, setInputError] = useState("");

  // Card-bound continuation & verification state
  const [selectedTargetRounds, setSelectedTargetRounds] = useState({});
  const [checkingCardKey, setCheckingCardKey] = useState("");
  const [verifyCard, setVerifyCard] = useState(null);
  const [verifyTargetRoundId, setVerifyTargetRoundId] = useState("");
  const [verifyMode, setVerifyMode] = useState("account");
  const [verifyNotice, setVerifyNotice] = useState("");
  const [phoneLast4, setPhoneLast4] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState("");
  const [schoolVerifiedKey, setSchoolVerifiedKey] = useState("");
  const [bindingGrant, setBindingGrant] = useState(false);

  // Authorized choices for the logged-in user (including bound school grants after OAuth return)
  const [authorizedChoices, setAuthorizedChoices] = useState([]);
  const [pendingContinue, setPendingContinue] = useState(() => (
    initialParams.continueItem || initialParams.continuePerson
      ? { itemId: initialParams.continueItem, personId: initialParams.continuePerson, targetRoundId: initialParams.targetRound }
      : null
  ));

  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef(null);
  const autoContinueHandledRef = useRef(false);
  const resultRowsRef = useRef(resultRows);
  resultRowsRef.current = resultRows;

  const cardKeyFor = (item) => `${item.personId || item.applicationItemId || item.applicationId}:${item.targetId || item.roundType}`;

  const fetchEligibilityChoices = useCallback(async (signal) => {
    if (!backendEnabled || !authProfile) return [];
    const response = await fetch("/api/applications/final-eligibility", {
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "ไม่สามารถตรวจสอบสิทธิ์สมัครรอบถัดไปได้");
    return payload.choices || [];
  }, [backendEnabled, authProfile]);

  const runExactSearch = useCallback(async (rawCandidateNo, examRoundId, { updateUrl = true } = {}) => {
    if (!examRoundId) {
      setInputError("กรุณาเลือกรายการสอบ");
      return [];
    }
    const trimmed = String(rawCandidateNo ?? "").trim();
    if (!trimmed) {
      setInputError("กรุณากรอกเลขประจำตัวสอบ");
      return [];
    }
    setInputError("");
    setSearchError("");
    setVerifyCard(null);
    setVerifyError("");
    setVerifyNotice("");
    setPhoneLast4("");
    setSchoolVerifiedKey("");

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    setSubmittedQuery(trimmed);
    setHasSearched(true);

    if (updateUrl && typeof window !== "undefined") {
      const nextParams = new URLSearchParams(window.location.search);
      nextParams.set("candidateNo", trimmed);
      nextParams.set("examRoundId", examRoundId);
      nextParams.delete("continueItem");
      nextParams.delete("continuePerson");
      nextParams.delete("targetRound");
      window.history.replaceState(null, "", `/results?${nextParams.toString()}`);
    }

    if (!backendEnabled) {
      const targetUpper = trimmed.toUpperCase();
      const rows = (resultRowsRef.current || []).filter(
        (row) => row.targetId === examRoundId && String(row.candidateNo || row.examNumber || "").trim().toUpperCase() === targetUpper,
      );
      setMatchedCards(rows);
      setSearchLoading(false);
      return rows;
    }

    setSearchLoading(true);
    try {
      const params = new URLSearchParams({ candidateNo: trimmed, examRoundId });
      const response = await fetch(`/api/results?${params.toString()}`, { signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      if (seq !== requestSeqRef.current || controller.signal.aborted) return [];
      if (!response.ok) throw new Error(payload.error || "ไม่สามารถค้นหาผลสอบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง");
      const rows = (payload.results || []).filter((row) => row.targetId === examRoundId);
      setMatchedCards(rows);
      return rows;
    } catch (error) {
      if (seq !== requestSeqRef.current || controller.signal.aborted) return [];
      setMatchedCards([]);
      setSearchError(error?.message || "ไม่สามารถค้นหาผลสอบได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง");
      return [];
    } finally {
      if (seq === requestSeqRef.current) setSearchLoading(false);
    }
  }, [backendEnabled]);

  // Run initial exact search if ?candidateNo=... is present in the URL (e.g., return from Google Login or link from My Applications).
  useEffect(() => {
    if (!initialParams.candidateNo || !initialParams.examRoundId) return undefined;
    runExactSearch(initialParams.candidateNo, initialParams.examRoundId, { updateUrl: false });
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [initialParams.candidateNo, initialParams.examRoundId, runExactSearch]);

  // Cleanup any in-flight search request on unmount.
  useEffect(() => () => {
    abortControllerRef.current?.abort();
  }, []);

  // Load current user's eligible choices (and handle automatic continuation after Google Login return).
  useEffect(() => {
    if (!backendEnabled || !authChecked) return undefined;
    if (!authProfile) {
      setAuthorizedChoices([]);
      return undefined;
    }
    const controller = new AbortController();
    fetchEligibilityChoices(controller.signal)
      .then((choices) => {
        if (controller.signal.aborted) return;
        setAuthorizedChoices(choices);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAuthorizedChoices([]);
      });
    return () => controller.abort();
  }, [backendEnabled, authChecked, authProfile, fetchEligibilityChoices]);

  // Auto-continue to the exact card's Final/Final X form when returning from Google Login with ?continueItem=...
  useEffect(() => {
    if (!backendEnabled || !pendingContinue || !authChecked || !catalogLoaded || autoContinueHandledRef.current) return;
    if (!authProfile) return;

    let cancelled = false;
    (async () => {
      try {
        const choices = await fetchEligibilityChoices();
        if (cancelled) return;
        setAuthorizedChoices(choices);
        const matched = choices.find((choice) => (
          (pendingContinue.personId && choice.personId === pendingContinue.personId)
          || (pendingContinue.itemId && choice.sourceApplicationItemId === pendingContinue.itemId)
        ) && (!pendingContinue.targetRoundId || choice.item.roundId === pendingContinue.targetRoundId));

        const cleanContinueQuery = () => {
          if (typeof window !== "undefined") {
            const cleanedParams = new URLSearchParams(window.location.search);
            cleanedParams.delete("continueItem");
            cleanedParams.delete("continuePerson");
            cleanedParams.delete("targetRound");
            const qs = cleanedParams.toString();
            window.history.replaceState(null, "", qs ? `/results?${qs}` : "/results");
          }
        };

        if (matched && typeof onContinueFinal === "function") {
          autoContinueHandledRef.current = true;
          setPendingContinue(null);
          cleanContinueQuery();
          onContinueFinal(matched);
          return;
        }

        // Logged-in account is NOT authorized for this card: stop auto-continue and show card verification panel.
        if (hasSearched && !searchLoading) {
          autoContinueHandledRef.current = true;
          setPendingContinue(null);
          cleanContinueQuery();
          const card = matchedCards.find((row) => (
            (pendingContinue.personId && row.personId === pendingContinue.personId)
            || (pendingContinue.itemId && row.applicationItemId === pendingContinue.itemId)
          ));
          if (card) {
            const nextRound = resolveNextRound(card, examCatalog, backendEnabled);
            setVerifyCard(card);
            setVerifyTargetRoundId(pendingContinue.targetRoundId || nextRound.targetRoundId || "");
            setVerifyMode("account");
            setVerifyError("");
            setVerifyNotice(
              card.versioned && !card.schoolVerification
                ? `บัญชี Google ที่เข้าสู่ระบบอยู่ (${authProfile.email}) ยังไม่ได้ผูกเป็นเจ้าของผลสอบนี้ กรุณาเข้าสู่ระบบด้วยบัญชีที่ยืนยันไว้ หรือติดต่อเจ้าหน้าที่ OCEC เพื่อผูกบัญชีเจ้าของผลสอบ`
                : `บัญชี Google ที่เข้าสู่ระบบอยู่ (${authProfile.email}) ไม่มีสิทธิ์เข้าถึงใบสมัครต้นทางของผลสอบนี้ กรุณาเข้าสู่ระบบด้วยบัญชีที่ใช้สมัครรอบก่อนหน้า หรือยืนยันตัวตนสำหรับผู้สมัครแบบกลุ่มด้วยเลข 4 ตัวท้ายของหมายเลขโทรศัพท์`,
            );
          }
        }
      } catch {
        // Ignore transient errors; user can click the card button to retry.
      }
    })();

    return () => { cancelled = true; };
  }, [
    backendEnabled,
    pendingContinue,
    authChecked,
    catalogLoaded,
    authProfile,
    hasSearched,
    searchLoading,
    matchedCards,
    examCatalog,
    fetchEligibilityChoices,
    onContinueFinal,
  ]);

  function getChosenTargetRoundId(item, nextRound) {
    const key = cardKeyFor(item);
    return selectedTargetRounds[key] || nextRound?.targetRoundId || nextRound?.availableTargetRounds?.[0]?.roundId || "";
  }

  async function handleSearchSubmit(event) {
    event.preventDefault();
    if (verifyBusy || bindingGrant || checkingCardKey) return;
    await runExactSearch(examNumberInput, selectedExamRoundId);
  }

  function changeExamRound(event) {
    setSelectedExamRoundId(event.target.value);
    abortControllerRef.current?.abort();
    requestSeqRef.current += 1;
    setSearchLoading(false);
    setHasSearched(false);
    setMatchedCards([]);
    setSubmittedQuery("");
    setSearchError("");
    setInputError("");
    setVerifyCard(null);
    setPendingContinue(null);
    window.history.replaceState(null, "", "/results");
  }

  async function handleCardApplyClick(item) {
    const nextRound = resolveNextRound(item, examCatalog, backendEnabled);
    if (!nextRound.eligible || !nextRound.canApply) return;
    const targetRoundId = getChosenTargetRoundId(item, nextRound);
    const key = cardKeyFor(item);
    setVerifyError("");
    setVerifyNotice("");
    setPhoneLast4("");
    setSchoolVerifiedKey("");

    if (!backendEnabled) {
      setVerifyCard(item);
      setVerifyTargetRoundId(targetRoundId);
      setVerifyMode("account");
      setVerifyNotice("โหมดตัวอย่างเป็นแบบอ่านอย่างเดียว โปรดเปิดใช้งาน Portal API เพื่อยืนยันสิทธิ์และสมัครสอบจริง");
      return;
    }

    if (authProfile) {
      setCheckingCardKey(key);
      try {
        const choices = await fetchEligibilityChoices();
        setAuthorizedChoices(choices);
        const matched = choices.find((choice) => (
          (item.personId && choice.personId === item.personId)
          || (item.applicationItemId && choice.sourceApplicationItemId === item.applicationItemId)
        ) && (!targetRoundId || choice.item.roundId === targetRoundId));
        if (matched && typeof onContinueFinal === "function") {
          onContinueFinal(matched);
          return;
        }
        setVerifyCard(item);
        setVerifyTargetRoundId(targetRoundId);
        setVerifyMode("account");
        setVerifyNotice(
          item.versioned && !item.schoolVerification
            ? `บัญชีที่เข้าสู่ระบบอยู่ (${authProfile.email}) ยังไม่พบสิทธิ์สำหรับผลสอบนี้ กรุณาเข้าสู่ระบบด้วยบัญชีที่ยืนยันไว้ หรือติดต่อเจ้าหน้าที่ OCEC เพื่อผูกบัญชีเจ้าของผลสอบ`
            : `บัญชีที่เข้าสู่ระบบอยู่ (${authProfile.email}) ยังไม่พบสิทธิ์สำหรับผลสอบนี้ กรุณาเข้าสู่ระบบด้วยบัญชีที่ใช้สมัครรอบก่อนหน้า หรือยืนยันตัวตนสำหรับผู้สมัครแบบกลุ่ม`,
        );
      } catch (error) {
        setVerifyCard(item);
        setVerifyTargetRoundId(targetRoundId);
        setVerifyMode("account");
        setVerifyError(error?.message || "ไม่สามารถตรวจสอบสิทธิ์ได้ กรุณาลองใหม่อีกครั้ง");
      } finally {
        setCheckingCardKey("");
      }
      return;
    }

    setVerifyCard(item);
    setVerifyTargetRoundId(targetRoundId);
    setVerifyMode("account");
  }

  async function handleSchoolVerify(event, item, targetRoundId) {
    event.preventDefault();
    if (!backendEnabled) {
      setVerifyError("โหมดตัวอย่างไม่รองรับการยืนยันสิทธิ์จริง");
      return;
    }
    const candidateName = String(item.candidateName || item.candidate || "").trim();
    const digits = phoneLast4.replace(/\D/g, "").slice(0, 4);
    if (digits.length !== 4) {
      setVerifyError("กรุณากรอกเลข 4 ตัวท้ายของหมายเลขโทรศัพท์ให้ครบ 4 หลัก");
      return;
    }
    setVerifyBusy(true);
    setVerifyError("");
    try {
      const response = await fetch("/api/public/final-eligibility/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          candidateName,
          finalRoundId: targetRoundId,
          phoneLast4: digits,
          ...(item.versioned ? {resultPersonId:item.personId} : item.applicationItemId ? { sourceApplicationItemId: item.applicationItemId } : {}),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถยืนยันสิทธิ์ Final ได้");
      setSchoolVerifiedKey(cardKeyFor(item));
      setVerifyNotice("");
    } catch (error) {
      setVerifyError(error?.message || "ไม่สามารถยืนยันสิทธิ์ Final ได้");
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleContinueWithCurrentAccount(item, targetRoundId) {
    if (!backendEnabled || !authProfile) return;
    setBindingGrant(true);
    setVerifyError("");
    try {
      const response = await fetch("/api/applications/final-eligibility/bind-grant", {
        method: "POST",
        credentials: "same-origin",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "ไม่สามารถยืนยันสิทธิ์ด้วยบัญชีนี้ได้");
      const choices = result.choices || [];
      setAuthorizedChoices(choices);
      const matched = choices.find((choice) => (item.versioned ? choice.personId === item.personId : choice.sourceApplicationItemId === item.applicationItemId)
        && (!targetRoundId || choice.item.roundId === targetRoundId))
        || (!item.versioned && !item.applicationItemId ? choices.find((choice) => choice.schoolGrant && choice.item.roundId === targetRoundId) : null);
      if (!matched) throw new Error("ไม่พบสิทธิ์ที่ยืนยันสำหรับรายการนี้ โปรดลองยืนยันตัวตนอีกครั้ง");
      onContinueFinal?.(matched);
    } catch (error) {
      setVerifyError(error?.message || "ไม่สามารถยืนยันสิทธิ์ด้วยบัญชีนี้ได้");
    } finally {
      setBindingGrant(false);
    }
  }

  function startGoogleSignInForCard(item, targetRoundId, { schoolFlow = false } = {}) {
    if (!backendEnabled) {
      onSignIn?.(demoProfile);
      return;
    }
    const returnTo = buildContinueReturnTo(item.candidateNo || item.examNumber || submittedQuery, item.targetId, item.applicationItemId, targetRoundId, item.personId || "");
    const params = new URLSearchParams({ returnTo });
    if (schoolFlow) params.set("flow", "final");
    window.location.assign(`/api/auth/google/start?${params.toString()}`);
  }

  // Verified school-grant choices returned after legacy /final/confirm or /results OAuth callback without query string
  const verifiedSchoolChoices = useMemo(
    () => authorizedChoices.filter((choice) => choice.schoolGrant),
    [authorizedChoices],
  );

  return (
    <div className="pc-results-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">ผลสอบและยืนยันสิทธิ์</p>
          <h1>ตรวจสอบผลสอบ <span className="pc-results-nowrap">และสมัครรอบ FINAL</span></h1>
          <p className="pc-results-lead">เลือกรายการสอบและกรอกเลขประจำตัวสอบเพื่อดูผลสอบ และเริ่มสมัครรอบ Final / Final X จากผลสอบ</p>
        </header>

        <form className="pc-results-card pc-results-search-form" onSubmit={handleSearchSubmit} noValidate>
          <div className="pc-results-field">
            <label htmlFor="results-exam-round">รายการสอบ</label>
            <div className={`pc-results-select-wrap${backendEnabled && publishedTargets === null ? " is-loading" : ""}`}>
              <select id="results-exam-round" value={selectedExamRoundId} onChange={changeExamRound} disabled={Boolean(verifyBusy || bindingGrant || checkingCardKey)} required>
                <option value="">{roundLoadError || (backendEnabled && publishedTargets === null ? "กำลังโหลดรายการสอบ…" : catalogLoaded && !publishedRounds.length ? "ยังไม่มีรายการที่ประกาศผล" : "เลือกรายการสอบ รอบ และปี")}</option>
                {publishedRounds.map(([roundId, label]) => <option key={roundId} value={roundId}>{label}</option>)}
              </select>
            </div>
          </div>
          <label className="pc-results-field pc-results-field-full">
            <span>เลขประจำตัวสอบ</span>
            <div className="pc-results-search-row">
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                spellCheck="false"
                value={examNumberInput}
                onChange={(event) => {
                  setExamNumberInput(event.target.value);
                  if (inputError) setInputError("");
                }}
                placeholder="กรอกเลขประจำตัวสอบให้ครบทุกหลัก"
              />
              <button
                type="submit"
                className="pc-results-submit-btn pc-results-search-btn"
                aria-busy={searchLoading}
                disabled={Boolean(verifyBusy || bindingGrant || checkingCardKey)}
              >
                {searchLoading ? "กำลังค้นหา..." : "ค้นหา"}
              </button>
            </div>
            <small className="pc-results-field-hint">
              ระบบค้นหาแบบตรงเลขประจำตัวสอบ สามารถกด Enter เพื่อค้นหาได้
            </small>
          </label>
          {inputError ? <p className="pc-results-error" role="alert">{inputError}</p> : null}
        </form>

        {authProfile && verifiedSchoolChoices.length > 0 && !hasSearched ? (
          <section className="pc-results-verified-banner" aria-label="สิทธิ์ที่ยืนยันแล้ว">
            <div className="pc-results-verified-head">
              <span className="pc-results-verified-icon"><Icon name="check" size={18} /></span>
              <div>
                <strong>ยืนยันสิทธิ์เรียบร้อยแล้ว พร้อมสมัครสอบรอบถัดไป</strong>
                <small>บัญชี Google: {authProfile.email}</small>
              </div>
            </div>
            <div className="pc-results-verified-list">
              {verifiedSchoolChoices.map((choice) => {
                const targetLabel = choice.item.roundType === "FINAL_X" ? "Final X" : "Final";
                return (
                  <div className="pc-results-verified-item" key={`${choice.sourceHeatApplicationId}-${choice.item.roundId}`}>
                    <div>
                      <strong>{[choice.applicant.firstNameEn, choice.applicant.middleNameEn, choice.applicant.lastNameEn].filter(Boolean).join(" ")}</strong>
                      <small>
                        {choice.item.competition} · ปี {formatGregorianCompetitionYear(choice.item.year)}
                        {choice.item.sourceExamNumber ? ` · เลขสอบ ${choice.item.sourceExamNumber}` : ""}
                      </small>
                    </div>
                    <Button icon="arrow" onClick={() => onContinueFinal?.(choice)}>
                      สมัครสอบ {targetLabel}
                    </Button>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {searchLoading ? (
          <ResultsCardSkeleton query={submittedQuery} />
        ) : searchError ? (
          <section className="pc-results-empty-card pc-results-error-card" role="alert">
            <span className="pc-results-empty-icon is-error"><Icon name="info" size={20} /></span>
            <strong>ค้นหาผลสอบไม่สำเร็จ</strong>
            <small>{searchError}</small>
            <button
              type="button"
              className="pc-results-reset-btn"
              onClick={() => runExactSearch(submittedQuery || examNumberInput, selectedExamRoundId, { updateUrl: false })}
            >
              ลองค้นหาอีกครั้ง
            </button>
          </section>
        ) : hasSearched ? (
          matchedCards.length > 0 ? (
            <section className="pc-results-cards-section" aria-live="polite">
              <div className="pc-results-section-head">
                <h2>
                  {matchedCards.length > 1
                    ? `พบผลสอบ ${matchedCards.length} รายการสำหรับเลขประจำตัวสอบ ${submittedQuery}`
                    : `ผลสอบสำหรับเลขประจำตัวสอบ ${submittedQuery}`}
                </h2>
                {matchedCards.length > 1 ? (
                  <p className="pc-results-multi-hint">
                    เลขประจำตัวสอบนี้ตรงกับหลายรายการหรือหลายรอบ กรุณาตรวจสอบรายการ ปี และรอบก่อนกดสมัครจากการ์ดที่ต้องการ
                  </p>
                ) : null}
              </div>

              <div className="pc-results-card-list">
                {matchedCards.map((item) => {
                  const key = cardKeyFor(item);
                  const comp = competitionCatalog.find((c) => c.id === item.competitionId);
                  const meta = getCompetitionDisplayMeta(item, comp);
                  const nextRound = resolveNextRound(item, examCatalog, backendEnabled);
                  const chosenTargetRoundId = getChosenTargetRoundId(item, nextRound);
                  const isVerifyOpen = verifyCard && cardKeyFor(verifyCard) === key;
                  const targetLabel = nextRound.targetRoundType === "FINAL_X" ? "Final X" : "Final";
                  const sourceRoundLabel = ROUND_DISPLAY[item.roundType] || item.round || "Heat";
                  const examSummary = formatResultExamSummary(meta.short, item, sourceRoundLabel);
                  const isSchoolVerified = schoolVerifiedKey === key;
                  const allowLegacySchoolVerify = !item.versioned || item.schoolVerification;

                  return (
                    <PublicResultCard
                      key={key}
                      item={item}
                      examCatalog={examCatalog}
                      competitionCatalog={competitionCatalog}
                      backendEnabled={backendEnabled}
                    >
                      {nextRound.eligible ? (
                        <div className="pc-result-card-action">
                          {nextRound.status === "open" && nextRound.canApply ? (
                            <>
                              {nextRound.availableTargetRounds?.length > 1 ? (
                                <label className="pc-results-field pc-result-target-select">
                                  <span>เลือกรอบสอบปลายทาง</span>
                                  <div className="pc-results-select-wrap">
                                    <select
                                      value={chosenTargetRoundId}
                                      onChange={(event) => setSelectedTargetRounds((current) => ({ ...current, [key]: event.target.value }))}
                                    >
                                      {nextRound.availableTargetRounds.map((round) => (
                                        <option key={round.roundId} value={round.roundId}>
                                          {round.title} · {round.roundType === "FINAL_X" ? "Final X" : "Final"}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </label>
                              ) : null}
                              <button
                                type="button"
                                className="pc-results-submit-btn pc-result-apply-btn"
                                disabled={checkingCardKey === key}
                                onClick={() => handleCardApplyClick(item)}
                              >
                                {checkingCardKey === key
                                  ? "กำลังตรวจสอบสิทธิ์..."
                                  : (nextRound.actionLabel || `สมัครสอบ ${targetLabel}`)}
                              </button>
                              {nextRound.closeDate ? (
                                <small className="pc-result-action-note">
                                  เปิดรับสมัครถึงวันที่ {formatThaiDate(nextRound.closeDate)}
                                </small>
                              ) : null}
                            </>
                          ) : nextRound.status === "claimed" ? (
                            <div className="pc-result-next-status is-claimed" role="status">
                              <Icon name="check" size={16} />
                              <div>
                                <strong>{nextRound.reason || `ใช้สิทธิ์สมัครรอบ ${targetLabel} แล้ว`}</strong>
                                <small>ผลสอบนี้ถูกใช้สิทธิ์สมัครรอบถัดไปแล้ว ไม่สามารถสมัครซ้ำได้</small>
                              </div>
                            </div>
                          ) : nextRound.status === "not_open_yet" ? (
                            <div className="pc-result-next-status is-waiting" role="status">
                              <Icon name="clock" size={16} />
                              <div>
                                <strong>{nextRound.reason || `รอบ ${targetLabel} ยังไม่เปิดรับสมัคร`}</strong>
                                <small>
                                  {nextRound.openDate
                                    ? `กำหนดเปิดรับสมัครวันที่ ${formatThaiDate(nextRound.openDate)}`
                                    : "โปรดติดตามกำหนดเปิดรับสมัครจาก OCEC"}
                                </small>
                              </div>
                            </div>
                          ) : (
                            <div className="pc-result-next-status is-closed" role="status">
                              <Icon name="lock" size={16} />
                              <div>
                                <strong>{nextRound.reason || `ปิดรับสมัครรอบ ${targetLabel} แล้ว`}</strong>
                                <small>
                                  {nextRound.closeDate && !nextRound.manuallyClosed
                                    ? `ปิดรับสมัครเมื่อวันที่ ${formatThaiDate(nextRound.closeDate)}`
                                    : "ไม่สามารถสมัครสอบรอบนี้ได้ในขณะนี้"}
                                </small>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : null}

                      {isVerifyOpen ? (
                        <div className="pc-card-verify-panel" role="region" aria-label={`ยืนยันสิทธิ์ ${meta.short} ${sourceRoundLabel}`}>
                          <div className="pc-card-verify-head">
                            <div>
                              <strong>ยืนยันสิทธิ์เพื่อสมัครสอบ {targetLabel}</strong>
                              <small>
                                {examSummary} · เลขประจำตัวสอบ {item.candidateNo}
                              </small>
                            </div>
                            <button
                              type="button"
                              className="pc-card-verify-close"
                              aria-label="ปิดหน้าต่างยืนยันสิทธิ์"
                              onClick={() => {
                                setVerifyCard(null);
                                setVerifyError("");
                                setVerifyNotice("");
                                setPhoneLast4("");
                                setSchoolVerifiedKey("");
                              }}
                            >
                              <Icon name="close" size={16} />
                            </button>
                          </div>

                          {verifyNotice ? (
                            <div className="pc-card-verify-notice" role="status">
                              <Icon name="info" size={16} />
                              <span>{verifyNotice}</span>
                            </div>
                          ) : null}

                          {allowLegacySchoolVerify ? (
                            <div className="pc-card-verify-tabs" role="tablist" aria-label="วิธียืนยันสิทธิ์">
                              <button
                                type="button"
                                role="tab"
                                aria-selected={verifyMode === "account"}
                                className={`pc-card-verify-tab${verifyMode === "account" ? " is-active" : ""}`}
                                onClick={() => { setVerifyMode("account"); setVerifyError(""); }}
                              >
                                สมัครด้วยบัญชีตนเอง
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={verifyMode === "school"}
                                className={`pc-card-verify-tab${verifyMode === "school" ? " is-active" : ""}`}
                                onClick={() => { setVerifyMode("school"); setVerifyError(""); }}
                              >
                                สมัครแบบกลุ่ม
                              </button>
                            </div>
                          ) : null}

                          {verifyError ? <p className="pc-results-error" role="alert">{verifyError}</p> : null}

                          {verifyMode === "account" || !allowLegacySchoolVerify ? (
                            <div className="pc-card-verify-body" role="tabpanel">
                              <p className="pc-card-verify-desc">
                                {authProfile
                                  ? `หากคุณสมัครรอบ ${sourceRoundLabel} ด้วยบัญชี Google อื่น กรุณาเข้าสู่ระบบด้วยบัญชีเจ้าของใบสมัครเพื่อดึงข้อมูลเดิมมาสมัครสอบ ${targetLabel}`
                                  : `เข้าสู่ระบบด้วยบัญชี Google เดียวกับที่ใช้สมัครรอบ ${sourceRoundLabel} เพื่อเปิดข้อมูลส่วนตัวและสมัครสอบ ${targetLabel}`}
                              </p>
                              <Button
                                variant="outline"
                                onClick={() => startGoogleSignInForCard(item, verifyTargetRoundId || chosenTargetRoundId, { schoolFlow: false })}
                              >
                                <GoogleMark />
                                <span>{authProfile ? "เข้าสู่ระบบด้วยบัญชี Google อื่น" : "เข้าสู่ระบบ Google เพื่อสมัครต่อ"}</span>
                              </Button>
                            </div>
                          ) : (
                            <div className="pc-card-verify-body" role="tabpanel">
                              {isSchoolVerified ? (
                                <div className="pc-card-verified-box">
                                  <p className="pc-card-verified-title">
                                    <Icon name="check" size={16} />
                                    <strong>ยืนยันหมายเลขโทรศัพท์แล้ว</strong>
                                  </p>
                                  <p className="pc-card-verify-desc">
                                    {authProfile
                                      ? `เลือกดำเนินการต่อด้วยบัญชี ${authProfile.email} หรือเปลี่ยนบัญชี Google สำหรับใบสมัครรอบ ${targetLabel}`
                                      : `โปรดเข้าสู่ระบบด้วยบัญชี Google ที่ต้องการใช้เป็นเจ้าของใบสมัครรอบ ${targetLabel}`}
                                  </p>
                                  <div className="pc-card-verified-actions">
                                    {authProfile ? (
                                      <>
                                        <Button
                                          icon="arrow"
                                          disabled={bindingGrant}
                                          onClick={() => handleContinueWithCurrentAccount(item, verifyTargetRoundId || chosenTargetRoundId)}
                                        >
                                          {bindingGrant ? "กำลังเปิดแบบฟอร์ม..." : `ดำเนินการต่อด้วยบัญชี ${authProfile.email}`}
                                        </Button>
                                        <Button
                                          variant="outline"
                                          disabled={bindingGrant}
                                          onClick={() => startGoogleSignInForCard(item, verifyTargetRoundId || chosenTargetRoundId, { schoolFlow: true })}
                                        >
                                          เข้าสู่ระบบ Google บัญชีอื่นแล้วสมัคร
                                        </Button>
                                      </>
                                    ) : (
                                      <Button
                                        icon="arrow"
                                        onClick={() => startGoogleSignInForCard(item, verifyTargetRoundId || chosenTargetRoundId, { schoolFlow: true })}
                                      >
                                        เข้าสู่ระบบ Google แล้วสมัคร
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <form className="pc-card-verify-form" onSubmit={(event) => handleSchoolVerify(event, item, verifyTargetRoundId || chosenTargetRoundId)}>
                                  <p className="pc-card-verify-desc">
                                    สำหรับผู้สมัครแบบกลุ่มในรอบก่อนหน้า กรุณากรอกเลข 4 ตัวท้ายของหมายเลขโทรศัพท์ที่ใช้สมัครเพื่อยืนยันตัวตน
                                  </p>
                                  <Field label="เลข 4 ตัวท้ายของหมายเลขโทรศัพท์" required>
                                    <input
                                      inputMode="numeric"
                                      pattern="[0-9]{4}"
                                      maxLength={4}
                                      value={phoneLast4}
                                      onChange={(event) => {
                                        setPhoneLast4(event.target.value.replace(/\D/g, "").slice(0, 4));
                                        setVerifyError("");
                                      }}
                                      placeholder="••••"
                                      required
                                    />
                                  </Field>
                                  <Button type="submit" icon="shield" disabled={verifyBusy || phoneLast4.length !== 4}>
                                    {verifyBusy ? "กำลังยืนยัน..." : "ยืนยันตัวตน"}
                                  </Button>
                                </form>
                              )}
                            </div>
                          )}
                        </div>
                      ) : null}
                    </PublicResultCard>
                  );
                })}
              </div>
            </section>
          ) : (
            <section className="pc-results-empty-card results-empty-state" aria-live="polite">
              <span className="pc-results-empty-icon"><Icon name="search" size={20} /></span>
              <strong>ไม่พบผลสอบสำหรับเลขประจำตัวสอบ “{submittedQuery}”</strong>
              <small>กรุณาตรวจสอบเลขประจำตัวสอบให้ครบทุกหลัก (รวมถึงเลขศูนย์นำหน้า) หรือรายการสอบอาจยังไม่ประกาศผลอย่างเป็นทางการ</small>
              <button
                type="button"
                className="pc-results-reset-btn"
                onClick={() => {
                  setExamNumberInput("");
                  setSubmittedQuery("");
                  setHasSearched(false);
                  setMatchedCards([]);
                  setSearchError("");
                  setInputError("");
                  setVerifyCard(null);
                  if (typeof window !== "undefined") window.history.replaceState(null, "", "/results");
                }}
              >
                ล้างคำค้นหา
              </button>
            </section>
          )
        ) : (
          <section className="pc-results-guide-card" aria-label="ขั้นตอนการตรวจผลและสมัครรอบถัดไป">
            <h2>ขั้นตอนตรวจสอบผลและสมัครรอบถัดไป</h2>
            <ol className="pc-results-guide-steps">
              <li>
                <span>01</span>
                <div>
                  <strong>เลือกรายการสอบและกรอกเลขประจำตัวสอบ</strong>
                  <small>เลือกรอบและปีให้ตรงกับที่สอบ แล้วกรอกเลขให้ครบทุกหลักรวมถึงเลขศูนย์นำหน้า</small>
                </div>
              </li>
              <li>
                <span>02</span>
                <div>
                  <strong>กดสมัครรอบถัดไปจากการ์ดผลสอบ</strong>
                  <small>ผู้ผ่านเกณฑ์ Heat กด “สมัครสอบ Final” และผู้ผ่านเกณฑ์ BBB Final กด “สมัครสอบ Final X”</small>
                </div>
              </li>
              <li>
                <span>03</span>
                <div>
                  <strong>ยืนยันสิทธิ์และส่งใบสมัคร</strong>
                  <small>เข้าสู่ระบบ Google (หรือยืนยันเลข 4 ตัวท้ายสำหรับผู้สมัครแบบกลุ่ม) แล้วตรวจสอบข้อมูลและเลือกระดับชั้นรอบใหม่</small>
                </div>
              </li>
            </ol>
          </section>
        )}

        <p className="pc-results-footnote">
          ผลสอบที่แสดงเป็นข้อมูลจากประกาศอย่างเป็นทางการเท่านั้น<br />
          การเปิดข้อมูลส่วนตัวและสมัครรอบถัดไปต้องผ่านการเข้าสู่ระบบและยืนยันสิทธิ์ทุกครั้ง
        </p>
      </div>
    </div>
  );
}
