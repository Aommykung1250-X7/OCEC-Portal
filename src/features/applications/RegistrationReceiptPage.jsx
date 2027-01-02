import { useEffect, useState } from 'react';
import { ArrowRight, Camera, CircleCheck, Clock3, AlertCircle, UserRound } from 'lucide-react';
import { ReceiptCardSkeleton } from '../../components/ui/Skeleton.jsx';

export function RegistrationReceiptPage({ id, authProfile, authChecked = true, onSignIn, onOpen }) {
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

  if (!authChecked || (authProfile && !receipt && !problem)) {
    return <ReceiptCardSkeleton id={id} />;
  }

  const complete = receipt?.status === 'completed';
  const failed = receipt?.status === 'failed';
  const applicationId = receipt?.result?.application?.id || receipt?.result?.batch?.applicationIds?.[0];
  const Marker = !authProfile ? UserRound : problem || failed ? AlertCircle : complete ? CircleCheck : Clock3;
  return (
    <div className="pc-results-wrap pc-service-wrap">
      <section className="registration-receipt" aria-labelledby="receipt-title">
        <Marker aria-hidden="true" size={56} color={failed || problem ? '#bf5016' : complete ? '#059669' : '#1954e9'} />
        <h1 id="receipt-title">
          {!authProfile ? 'ตรวจสอบคำขอส่งใบสมัคร' : complete ? 'ส่งใบสมัครสำเร็จ' : failed ? 'บันทึกใบสมัครไม่สำเร็จ' : 'รับคำขอแล้ว กำลังดำเนินการ'}
        </h1>
        {authProfile && receipt && !failed && !problem && (
          <p className="receipt-reminder">
            <Camera size={23} aria-hidden="true" />
            <strong>กรุณาบันทึกหน้าจอหน้านี้เพื่อเป็นหลักฐานการสมัครสอบ</strong>
          </p>
        )}
        <p className="receipt-reference">เลขอ้างอิงคำขอ <strong>{id}</strong></p>
        {!authProfile ? (
          <button className="pc-results-submit-btn" onClick={onSignIn}>เข้าสู่ระบบด้วย Google</button>
        ) : (
          <div aria-live="polite">
            {problem ? <p>{problem}</p> : complete ? (
              <>
                <p>ระบบจะทยอยส่งอีเมลยืนยันตามคิว ซึ่งอาจใช้เวลาสักครู่</p>
                <p>กรุณาตรวจสอบอีเมลยืนยันในกล่องจดหมายเข้า</p>
                <p>หากไม่พบ โปรดตรวจสอบโฟลเดอร์จดหมายขยะ <strong>(Spam หรือ Junk Mail)</strong></p>
              </>
            ) : failed ? (
              <p>{receipt.error}</p>
            ) : (
              <p>ปิดหน้านี้ได้โดยไม่ต้องกดส่งซ้ำ เก็บลิงก์นี้ไว้กลับมาตรวจสอบสถานะ</p>
            )}
          </div>
        )}
        {applicationId && !problem ? <button className="pc-results-submit-btn" onClick={() => onOpen(applicationId)}>ดูรายละเอียดใบสมัคร <ArrowRight aria-hidden="true" size={19} /></button> : null}
      </section>
    </div>
  );
}
