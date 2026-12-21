export function UploadProgress({ progress, label }) {
  if (!progress) return null;
  const { percent, retry, waiting } = progress;
  const status = waiting ? `กำลังลองใหม่ครั้งที่ ${retry} จาก 3`
    : percent === 100 ? 'กำลังยืนยันไฟล์' : percent === 0 ? 'กำลังเตรียมไฟล์' : 'กำลังอัปโหลด';
  return (
    <div className="mt-2 grid gap-1 text-sm text-ocec-brand">
      <div className="flex justify-between gap-2">
        <span role="status">{label} · {status}</span>
        <span className="tabular-nums">{percent}%</span>
      </div>
      <progress aria-label={label} className="h-2 w-full overflow-hidden rounded-full accent-blue-600" max="100" value={percent} />
    </div>
  );
}
