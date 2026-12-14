import { useEffect, useRef, useState } from 'react';

export function useRegistrationDraft(ownerId, key, snapshot, restore, onStepSaved, prepareSnapshot) {
  const identity = ownerId && key ? `${ownerId}/${key}` : '';
  const endpoint = key ? `/api/registration-drafts/${encodeURIComponent(key)}` : '';
  const serialized = identity ? JSON.stringify(snapshot) : '';
  const step = snapshot.step;
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const onStepSavedRef = useRef(onStepSaved);
  onStepSavedRef.current = onStepSaved;
  const prepareSnapshotRef = useRef(prepareSnapshot);
  prepareSnapshotRef.current = prepareSnapshot;
  const [load, setLoad] = useState(null);
  const [status, setStatus] = useState('idle');
  const [attempt, setAttempt] = useState(0);
  const [retrySave, setRetrySave] = useState(0);
  const sessionRef = useRef(null);

  useEffect(() => {
    if (!identity) return;
    const controller = new AbortController();
    const session = { identity, saved: null, revision: null, pending: false, submitting: false };
    sessionRef.current = session;
    setStatus('idle');
    fetch(endpoint, { signal: controller.signal, credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Draft load failed');
        const { draft } = await response.json();
        if (controller.signal.aborted) return;
        if (draft) {
          session.revision = draft.revision;
          restoreRef.current(draft.snapshot);
        }
        setLoad({ identity, attempt, ok: true });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ identity, attempt, ok: false });
      });
    return () => {
      controller.abort();
      clearTimeout(session.timer);
      sessionRef.current = null;
    };
  }, [identity, endpoint, attempt]);

  const matchesLoad = load?.identity === identity && load?.attempt === attempt;
  const ready = Boolean(identity && matchesLoad && load.ok);

  useEffect(() => {
    const session = sessionRef.current;
    if (!ready || session?.identity !== identity) return;
    if (session.saved === null) {
      session.saved = serialized;
      session.savedStep = step;
    }
    session.pending = session.saved !== serialized;
    if (!session.pending || session.submitting || session.inFlight) return;
    session.timer = setTimeout(() => {
      let saved = false;
      session.inFlight = (async () => {
        const prepared = await prepareSnapshotRef.current?.(snapshot) ?? snapshot;
        if (sessionRef.current !== session || session.submitting) return;
        const response = await fetch(endpoint, {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ revision: session.revision, snapshot: prepared }),
        });
        if (!response.ok) {
          if (sessionRef.current === session) setStatus(response.status === 409 ? 'conflict' : 'error');
          return;
        }
        const { draft } = await response.json();
        const stepChanged = step !== session.savedStep;
        session.revision = draft.revision;
        session.saved = prepared === snapshot ? serialized : JSON.stringify(prepared);
        session.savedStep = step;
        saved = true;
        if (sessionRef.current === session) {
          setStatus('idle');
          if (stepChanged && !session.submitting) onStepSavedRef.current?.();
        }
      })().catch(() => {
        if (sessionRef.current === session) setStatus('error');
      }).finally(() => {
        session.inFlight = null;
        if (saved && sessionRef.current === session) setRetrySave((current) => current + 1);
      });
    }, 400);
    return () => clearTimeout(session.timer);
  }, [ready, identity, endpoint, serialized, step, retrySave]);

  useEffect(() => {
    if (!ready) return;
    function warnIfSaving(event) {
      const session = sessionRef.current;
      if (session?.pending && !session.submitting) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', warnIfSaving);
    return () => window.removeEventListener('beforeunload', warnIfSaving);
  }, [ready]);

  async function submit(onSubmit, values) {
    const session = sessionRef.current;
    if (!ready || !session) return onSubmit(values);
    session.submitting = true;
    clearTimeout(session.timer);
    let outcome;
    try {
      await session.inFlight;
      outcome = await onSubmit({ ...values, registrationDraftKey: key });
      return outcome;
    } finally {
      if (outcome?.ok !== true && sessionRef.current === session) {
        session.submitting = false;
        setRetrySave((current) => current + 1);
      }
    }
  }

  return {
    loading: Boolean(identity && !matchesLoad),
    loadFailed: Boolean(identity && matchesLoad && !load.ok),
    retryLoad: () => setAttempt((current) => current + 1),
    retrySave: () => setRetrySave((current) => current + 1),
    status: ready ? status : 'idle',
    submit,
  };
}
