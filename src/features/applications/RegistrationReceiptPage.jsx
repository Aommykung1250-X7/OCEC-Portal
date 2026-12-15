import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/index.jsx';

export function RegistrationReceiptPage({ id, authProfile, onSignIn, onOpen }) {
  const [receipt, setReceipt] = useState(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (!authProfile) return;
    let timer;
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch(`/api/registration-queue/${encodeURIComponent(id)}`, {
          cache: 'no-store', signal: controller.signal,
        });
        if (response.status === 404) {
          setProblem('ไม่พบคำขอนี้ในบัญชีที่เข้าสู่ระบบ');
          return;
        }
        if (!response.ok) throw new Error();
        const result = (await response.json()).receipt;
        setReceipt(result);
        setProblem('');
        if (result.status === 'completed' || result.status === 'failed') return;
      } catch {
        if (controller.signal.aborted) return;
        setProblem('กำลังเชื่อมต่อใหม่ ระบบจะตรวจสอบสถานะให้อัตโนมัติ');
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 2000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [authProfile, id]);

  const complete = receipt?.status === 'completed';
  const failed = receipt?.status === 'failed';
  const applicationId = receipt?.result?.application?.id || receipt?.result?.batch?.applicationIds?.[0];
  return (
    <main className="mx-auto my-12 max-w-2xl px-4">
      <section className="rounded-3xl border border-ocec-border bg-white p-6 shadow-sm sm:p-8">
        <h1 className="text-2xl font-bold text-ocec-ink">
          {!authProfile ? 'ตรวจสอบคำขอส่งใบสมัคร' : complete ? 'ส่งใบสมัครสำเร็จ' : failed ? 'บันทึกใบสมัครไม่สำเร็จ' : 'รับคำขอแล้ว กำลังดำเนินการ'}
        </h1>
        <p className="break-all">เลขอ้างอิงคำขอ <strong>{id}</strong></p>
        {!authProfile ? (
          <Button onClick={onSignIn}>เข้าสู่ระบบด้วย Google</Button>
        ) : (
          <div aria-live="polite">
            {problem ? <p>{problem}</p> : complete ? (
              <p>ระบบบันทึกใบสมัครแล้ว และจะทยอยส่งอีเมลยืนยันให้ตามคิว</p>
            ) : failed ? (
              <p>{receipt.error}</p>
            ) : (
              <p>ปิดหน้านี้ได้โดยไม่ต้องกดส่งซ้ำ เก็บลิงก์นี้ไว้กลับมาตรวจสอบสถานะ</p>
            )}
          </div>
        )}
        {applicationId && !problem ? <Button onClick={() => onOpen(applicationId)}>ดูรายละเอียดใบสมัคร</Button> : null}
      </section>
    </main>
  );
}
