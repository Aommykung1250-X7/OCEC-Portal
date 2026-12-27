import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeading } from '../../components/ui/index.jsx';
import { ResultImport } from './ResultImport.jsx';
import { ResultReview } from './ResultReview.jsx';
import { ResultSummary } from './ResultSummary.jsx';
import { ResultHistory } from './ResultHistory.jsx';
import { fetchLatestDraft, fetchRoundVersions } from './resultDraftApi.js';
import './result-workflow.css';

export function AdminResultsWorkspace({
  examCatalog = [],
  competitionCatalog = [],
  scope = {},
  onScopeChange,
  onResultsPublished,
  notify,
}) {
  const initialUrlState = useMemo(() => {
    if (typeof window === 'undefined') return { round: '', step: 'import' };
    const params = new URLSearchParams(window.location.search);
    return {
      round: params.get('round') || '',
      step: params.get('step') || 'import',
    };
  }, []);

  const [step, setStep] = useState(initialUrlState.step); // 'import' | 'review' | 'summary' | 'history'
  const [activeDraft, setActiveDraft] = useState(null);
  const [activeReview, setActiveReview] = useState(null);
  const [existingDraft, setExistingDraft] = useState(null);
  const [existingReview, setExistingReview] = useState(null);
  const [versions, setVersions] = useState([]);
  const [baseVersionId, setBaseVersionId] = useState(null);

  const selectedRoundId = scope?.resultRound || initialUrlState.round || '';
  const selectedRound = useMemo(
    () => examCatalog.find((r) => r.id === selectedRoundId) || null,
    [examCatalog, selectedRoundId],
  );

  // Sync URL query params so reloading on Step 2–4 restores the exact round & open draft cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (selectedRoundId) url.searchParams.set('round', selectedRoundId);
    else url.searchParams.delete('round');
    if (step && step !== 'import') url.searchParams.set('step', step);
    else url.searchParams.delete('step');
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }, [selectedRoundId, step]);

  // Propagate URL round into parent scope if parent scope wasn't set yet
  useEffect(() => {
    if (initialUrlState.round && !scope?.resultRound) {
      onScopeChange?.((curr) => ({ ...curr, resultRound: initialUrlState.round }));
    }
  }, [initialUrlState.round, scope?.resultRound, onScopeChange]);

  const refreshRoundContext = useCallback(async (roundId) => {
    if (!roundId) {
      setExistingDraft(null);
      setExistingReview(null);
      setVersions([]);
      return;
    }
    const [latestRes, verRes] = await Promise.all([
      fetchLatestDraft(roundId).catch(() => ({ draft: null, review: null })),
      fetchRoundVersions(roundId).catch(() => ({ versions: [] })),
    ]);
    const latestDraft = latestRes.draft || null;
    const latestReview = latestRes.review || null;
    setExistingDraft(latestDraft);
    setExistingReview(latestReview);
    setVersions(verRes.versions || []);
    if (latestDraft && (step === 'review' || step === 'summary')) {
      setActiveDraft((curr) => (curr && curr.id === latestDraft.id ? curr : latestDraft));
      setActiveReview((curr) => (curr ? curr : latestReview));
    }
  }, [step]);

  useEffect(() => {
    refreshRoundContext(selectedRoundId);
  }, [selectedRoundId, refreshRoundContext]);

  function handleSelectRound(nextRoundId) {
    onScopeChange?.((curr) => ({ ...curr, resultRound: nextRoundId }));
    setActiveDraft(null);
    setActiveReview(null);
    setBaseVersionId(null);
    setStep('import');
  }

  function handleDraftReady(draft, review) {
    setActiveDraft(draft);
    setActiveReview(review);
    setExistingDraft(draft);
    setExistingReview(review);
    setStep('review');
  }

  function handleResumeDraft() {
    if (!existingDraft) return;
    setActiveDraft(existingDraft);
    setActiveReview(existingReview);
    setStep('review');
  }

  function handleDraftUpdated(draft, review) {
    setActiveDraft(draft);
    setActiveReview(review);
    setExistingDraft(draft);
    setExistingReview(review);
  }

  async function handlePublished(version) {
    setActiveDraft(null);
    setActiveReview(null);
    setBaseVersionId(null);
    await refreshRoundContext(selectedRoundId);
    await onResultsPublished?.(version);
    setStep('history');
  }

  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ระบบประกาศผลสอบและสิทธิ์รอบถัดไป"
        title="จัดการผลสอบ (Import · Review · Publish)"
      />

      <nav className="res-stepper" aria-label="ขั้นตอนการจัดการผลสอบ">
        <button
          type="button"
          className={`res-step-btn${step === 'import' ? ' is-active' : ''}`}
          onClick={() => setStep('import')}
        >
          1. นำเข้าไฟล์
        </button>
        <button
          type="button"
          className={`res-step-btn${step === 'review' ? ' is-active' : ''}`}
          disabled={!activeDraft}
          onClick={() => setStep('review')}
        >
          2–3. ตรวจสอบและจับคู่
        </button>
        <button
          type="button"
          className={`res-step-btn${step === 'summary' ? ' is-active' : ''}`}
          disabled={!activeDraft}
          onClick={() => setStep('summary')}
        >
          4. สรุปและประกาศผล
        </button>
        <button
          type="button"
          className={`res-step-btn${step === 'history' ? ' is-active' : ''}`}
          disabled={!selectedRound}
          onClick={() => setStep('history')}
        >
          ประวัติเวอร์ชันและผูกบัญชี ({versions.length})
        </button>
      </nav>

      {step === 'import' ? (
        <ResultImport
          rounds={examCatalog}
          selectedRoundId={selectedRoundId}
          onSelectRound={handleSelectRound}
          existingDraft={existingDraft}
          versions={versions}
          baseVersionId={baseVersionId}
          onClearBaseVersion={() => setBaseVersionId(null)}
          onResumeDraft={handleResumeDraft}
          onOpenHistory={() => setStep('history')}
          onDraftReady={handleDraftReady}
          notify={notify}
        />
      ) : null}

      {step === 'review' && activeDraft ? (
        <ResultReview
          draft={activeDraft}
          reviewData={activeReview}
          onDraftUpdated={handleDraftUpdated}
          onGoSummary={() => setStep('summary')}
          onBackToImport={() => setStep('import')}
          notify={notify}
        />
      ) : null}

      {step === 'summary' && activeDraft ? (
        <ResultSummary
          draft={activeDraft}
          examCatalog={examCatalog}
          competitionCatalog={competitionCatalog}
          onDraftUpdated={handleDraftUpdated}
          onPublished={handlePublished}
          onBackToReview={() => setStep('review')}
          notify={notify}
        />
      ) : null}

      {step === 'history' ? (
        <ResultHistory
          round={selectedRound}
          onCloneToDraft={handleDraftReady}
          onStartNewImportFromVersion={(versionId) => {
            setBaseVersionId(versionId);
            setStep('import');
          }}
          onBackToImport={() => setStep('import')}
          notify={notify}
        />
      ) : null}
    </div>
  );
}
