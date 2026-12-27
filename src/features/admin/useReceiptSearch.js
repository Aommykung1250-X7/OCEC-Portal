import { useEffect, useState } from 'react';

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export function useReceiptSearch(query, version, enabled, refreshApplications) {
  const [result, setResult] = useState(null);
  const value = query.replace(/^เลขอ้างอิงคำขอ[:：]?/, '').replace(/\s/g, '').replace(/[‐‑–—]/g, '-').toLowerCase();
  const id = enabled && uuid.test(value) ? value : '';
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    async function check() {
      try {
        const response = await fetch('/api/admin/registration-queue/' + id, { signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const receipt = await response.json();
        // The admin may have opened the list before this submission was saved.
        if (receipt.status === 'completed') await refreshApplications(signal);
        if (signal.aborted) return;
        setResult({ id, version, receipt });
        if (['pending', 'processing'].includes(receipt.status)) timer = setTimeout(check, 3000);
      } catch {
        if (!signal.aborted) setResult({ id, version, receipt: { status: 'error' } });
      }
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, version, refreshApplications]);
  if (!id) {
    const looksLikeReference = query.startsWith('เลขอ้างอิงคำขอ') || /^[a-z0-9]{8}(?:-[a-z0-9]{4}){3}-[a-z0-9]{8,14}$/.test(value);
    return enabled && looksLikeReference ? { status: 'not_found' } : null;
  }
  return result?.id === id && result.version === version ? result.receipt : { status: 'loading' };
}
