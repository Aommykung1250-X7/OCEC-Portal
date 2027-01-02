import { useEffect, useState } from "react";

export function usePublishedTargets(backendEnabled) {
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
  return { publishedTargets, roundLoadError };
}
