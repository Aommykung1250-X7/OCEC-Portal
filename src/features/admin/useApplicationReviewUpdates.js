import { useEffect, useEffectEvent } from 'react';

export function useApplicationReviewUpdates(active, refreshApplications) {
  const refreshCurrentPage = useEffectEvent(refreshApplications);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let source;
    let reconnectTimer;
    let refreshTimer = null;
    let refreshing = false;
    let refreshNeeded = false;

    function scheduleRefresh(delay = 150) {
      refreshNeeded = true;
      if (refreshing || refreshTimer !== null || controller.signal.aborted) return;
      refreshTimer = window.setTimeout(refresh, delay);
    }

    async function refresh() {
      refreshTimer = null;
      refreshing = true;
      refreshNeeded = false;
      let retryDelay;
      try {
        await refreshCurrentPage(controller.signal);
      } catch {
        refreshNeeded = true;
        retryDelay = 5000;
      } finally {
        refreshing = false;
        if (refreshNeeded) scheduleRefresh(retryDelay);
      }
    }

    function connect() {
      source = new EventSource('/api/admin/applications/events');
      // Refresh on open too, to catch events missed while disconnected.
      source.onopen = source.onmessage = () => scheduleRefresh();
      source.onerror = () => {
        if (!controller.signal.aborted && source.readyState === EventSource.CLOSED) {
          reconnectTimer = window.setTimeout(connect, 5000);
        }
      };
    }

    connect();
    return () => {
      source.close();
      controller.abort();
      window.clearTimeout(refreshTimer);
      window.clearTimeout(reconnectTimer);
    };
  }, [active]);
}
