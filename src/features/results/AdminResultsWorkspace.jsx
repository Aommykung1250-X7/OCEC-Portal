import { useCallback, useEffect, useMemo, useState } from 'react';
import { AdminExamImport } from '../admin/AdminExamImport.jsx';
import { ResultImport } from './ResultImport.jsx';
import { ResultReview } from './ResultReview.jsx';
import { ResultSummary } from './ResultSummary.jsx';
import { ResultHistory } from './ResultHistory.jsx';
import { fetchLatestDraft, fetchRoundVersions } from './resultDraftApi.js';
import './result-workflow.css';

export function AdminResultsWorkspace({
  navigate, applications = [],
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
      competitionId: params.get('competition') || '',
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

  const restoring = scope.resultRound == null && !scope.competitionId;
  const competitionId = restoring ? initialUrlState.competitionId : scope.competitionId;
  const requestedRound = restoring ? initialUrlState.round : scope.resultRound;
  const selectedRound = examCatalog.find(r => r.id === requestedRound && r.competitionId === competitionId);
  const selectedRoundId = selectedRound?.id || '';

  // Sync URL query params so reloading on Step 2–4 restores the exact round & open draft cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (competitionId) url.searchParams.set('competition', competitionId);
    else url.searchParams.delete('competition');
    if (selectedRoundId) url.searchParams.set('round', selectedRoundId);
    else url.searchParams.delete('round');
    if (step && step !== 'import') url.searchParams.set('step', step);
    else url.searchParams.delete('step');
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }, [competitionId, selectedRoundId, step]);

  useEffect(() => {
    if (restoring && competitionId && examCatalog.length) {
      onScopeChange(curr => ({ ...curr, competitionId, resultRound: selectedRoundId }));
    }
    if (examCatalog.length && !selectedRoundId) setStep('import');
  }, [restoring, competitionId, selectedRoundId, examCatalog, onScopeChange]);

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

  function changeScope(next) {
    onScopeChange(next);
    if (next.resultRound === selectedRoundId) return;
    setExistingDraft(null);
    setExistingReview(null);
    setVersions([]);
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

  const shell = {
    applications, navigate, notify, examCatalog, scope: {...scope, competitionId, resultRound:selectedRoundId},
    target:selectedRound, onScopeChange:changeScope,
  };
  if (step === 'import') return (
    <ResultImport
      key={selectedRoundId}
      shell={shell}
      existingDraft={existingDraft}
      versions={versions}
      baseVersionId={baseVersionId}
      onClearBaseVersion={() => setBaseVersionId(null)}
      onResumeDraft={handleResumeDraft}
      onOpenHistory={() => setStep('history')}
      onDraftReady={handleDraftReady}
      notify={notify}
    />
  );

  return <AdminExamImport {...shell} workspaceBody={<>
      <nav className="import-filters" aria-label="ขั้นตอนการจัดการผลสอบ">
        <button
          type="button"
          aria-pressed={step === 'import'}
          onClick={() => setStep('import')}
        >
          1. นำเข้าไฟล์
        </button>
        <button
          type="button"
          aria-pressed={step === 'review'}
          disabled={!activeDraft}
          onClick={() => setStep('review')}
        >
          2. ตรวจสอบและจับคู่
        </button>
        <button
          type="button"
          aria-pressed={step === 'summary'}
          disabled={!activeDraft}
          onClick={() => setStep('summary')}
        >
          3. สรุปและประกาศผล
        </button>
        <button
          type="button"
          aria-pressed={step === 'history'}
          disabled={!selectedRound}
          onClick={() => setStep('history')}
        >
          ประวัติเวอร์ชันและผูกบัญชี ({versions.length})
        </button>
      </nav>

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
  </>} />;
}
