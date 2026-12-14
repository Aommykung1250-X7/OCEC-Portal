import { useCallback, useEffect, useRef, useState } from 'react';
import { useApplicationReviewUpdates } from './useApplicationReviewUpdates.js';

async function readReviewResponse(response) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'ไม่สามารถโหลดใบสมัครได้');
  return result;
}

export function useAdminReviewQueue({ source, status, examRound, search, initialApplicationId, mutationVersion }) {
  const [query, setQuery] = useState(search);
  const [pageState, setPageState] = useState({ query, examRound, page: 1 });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);
  const [selectedId, setSelectedId] = useState(initialApplicationId || '');
  const [detail, setDetail] = useState(null);
  const requestId = useRef(0);
  const loadedUrl = useRef('');

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  const page = pageState.query === query && pageState.examRound === examRound ? pageState.page : 1;
  const url = `/api/admin/applications/queue?${new URLSearchParams({ source, status, examRound, search: query, page })}`;

  const refresh = useCallback(async (signal, background = false) => {
    const id = ++requestId.current;
    try {
      const queue = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin' }).then(readReviewResponse);
      if (signal.aborted || id !== requestId.current) return;
      const keepSelection = background && loadedUrl.current === url;
      loadedUrl.current = url;
      setError('');
      setData({ url, queue });
      if (queue.page !== page) setPageState({ query, examRound, page: queue.page });
      setSelectedId((current) => {
        if (current && (keepSelection || current === initialApplicationId || queue.applications.some((row) => row.id === current))) return current;
        return queue.applications[0]?.id || '';
      });
    } catch (reason) {
      if (signal.aborted || id !== requestId.current) return;
      setError(reason.message);
      throw reason;
    }
  }, [url, page, query, examRound, initialApplicationId]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [refresh, retryVersion, mutationVersion]);

  useApplicationReviewUpdates(true, (signal) => refresh(signal, true));

  useEffect(() => {
    if (!selectedId) return undefined;
    const controller = new AbortController();
    fetch(`/api/admin/applications/${encodeURIComponent(selectedId)}`, { signal: controller.signal, cache: 'no-store', credentials: 'same-origin' })
      .then(readReviewResponse)
      .then(({ application }) => { if (!controller.signal.aborted) setDetail({ id: selectedId, application }); })
      .catch((reason) => { if (!controller.signal.aborted) setDetail({ id: selectedId, error: reason.message }); });
    return () => controller.abort();
  }, [selectedId, mutationVersion, retryVersion]);

  return {
    queue: data?.url === url ? data.queue : null,
    examRounds: data?.queue.examRounds || [],
    pendingTotal: data?.queue.pendingTotal || 0,
    error,
    page,
    selectedId,
    selected: detail?.id === selectedId ? detail.application : null,
    detailError: detail?.id === selectedId ? detail.error : '',
    select: setSelectedId,
    changePage: (next) => { setSelectedId(''); setPageState({ query, examRound, page: next }); },
    retry: () => setRetryVersion((value) => value + 1),
  };
}
