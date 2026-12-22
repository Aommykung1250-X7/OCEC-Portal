import { useEffect, useRef, useState } from 'react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

export function SlipPdf({ source, fileName, onViewed }) {
  const canvas = useRef(null);
  const [original, setOriginal] = useState('');
  const [pdf, setPdf] = useState(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState('loading');
  const viewed = useRef(onViewed);
  useEffect(() => { viewed.current = onViewed; }, [onViewed]);

  useEffect(() => {
    let stopped = false;
    let task;
    let url;
    async function load() {
      setPdf(null);
      setOriginal('');
      setStatus('loading');
      const response = await fetch(source, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('PDF unavailable');
      const data = await response.arrayBuffer();
      if (stopped) return;
      url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
      setOriginal(url);
      const { GlobalWorkerOptions, getDocument } = await import('pdfjs-dist');
      if (stopped) return;
      GlobalWorkerOptions.workerSrc = workerUrl;
      task = getDocument({ data, isEvalSupported: false, maxImageSize: 24000000 });
      const doc = await task.promise;
      if (!stopped) setPdf(doc);
    }
    load().catch(() => { if (!stopped) setStatus('error'); });
    return () => {
      stopped = true;
      task?.destroy();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, retry]);

  useEffect(() => {
    if (!pdf) return;
    let stopped = false;
    let render;
    async function draw() {
      setStatus('loading');
      const sheet = await pdf.getPage(page);
      if (stopped) return;
      const size = sheet.getViewport({ scale: 1 });
      const scale = Math.min(1600 * zoom / 100 / size.width, 4096 / Math.max(size.width, size.height));
      const viewport = sheet.getViewport({ scale });
      const target = canvas.current;
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = sheet.render({ canvasContext: target.getContext('2d'), viewport });
      await render.promise;
      if (!stopped) {
        setStatus('ready');
        viewed.current?.();
      }
    }
    draw().catch(() => { if (!stopped) setStatus('error'); });
    return () => { stopped = true; render?.cancel(); };
  }, [pdf, page, zoom]);

  return <section className="w-full min-w-0" aria-label="ตัวอย่างสลิป PDF">
    <div className="flex flex-wrap items-center justify-center gap-3 p-2 text-sm text-blue-800">
      <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>ก่อนหน้า</button>
      <span>หน้า {page} / {pdf?.numPages || '…'}</span>
      <button type="button" disabled={!pdf || page >= pdf.numPages} onClick={() => setPage(page + 1)}>ถัดไป</button>
      <button type="button" aria-label="ย่อ PDF" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>−</button>
      <span>{zoom}%</span>
      <button type="button" aria-label="ขยาย PDF" disabled={zoom >= 250} onClick={() => setZoom(zoom + 25)}>+</button>
      {original && <>
        <a href={original} target="_blank" rel="noopener noreferrer">เปิดต้นฉบับ</a>
        <a href={original} download={fileName || 'slip.pdf'}>ดาวน์โหลด</a>
      </>}
    </div>
    {status === 'loading' && <p role="status">กำลังแสดง PDF…</p>}
    {status === 'error' && <p role="alert">เปิดตัวอย่าง PDF ไม่สำเร็จ <button type="button" onClick={() => setRetry(retry + 1)}>ลองใหม่</button></p>}
    <div className="max-h-[60dvh] overflow-auto bg-slate-100">
      <canvas ref={canvas} hidden={status !== 'ready'} aria-label={`สลิปหน้า ${page}`}
        className="mx-auto h-auto max-w-none" style={{ width: zoom + '%' }} />
    </div>
  </section>;
}
