import { useEffect, useState } from 'react';

function openApplication(item, round, rightId = '') {
  const params = rightId ? { right: rightId, round } : { item, round };
  window.location.replace('/apply/final?' + new URLSearchParams(params));
}

export function ProgressionEntry({ item, target }) {
  const [round, setRound] = useState('');
  const [notice, setNotice] = useState('กำลังตรวจสอบสิทธิ์สมัครรอบถัดไป…');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(target ? { target } : {});
    fetch('/api/applications/progression/' + encodeURIComponent(item) + '?' + query, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.state === 'claimed') return window.location.replace('/applications/' + data.id);
        if (data.state === 'ready') return openApplication(item, data.round, data.rightId || '');
        if (data.state === 'verify') {
          setRound(data.round);
          setNotice('กรอกข้อมูลผู้เข้าสอบที่สมัครแบบกลุ่มเพื่อเปิดแบบฟอร์ม');
        } else {
          setNotice('ยังไม่สามารถสมัครจากลิงก์นี้ได้ กรุณาตรวจสอบบัญชีที่เข้าสู่ระบบและช่วงรับสมัคร หากยังไม่เปิดรับ ให้เปิดลิงก์เดิมอีกครั้งเมื่อถึงกำหนด');
        }
      }).catch(() => {
        if (!controller.signal.aborted) setNotice('ตรวจสอบลิงก์ไม่สำเร็จ กรุณาเปิดลิงก์ใหม่หรือติดต่อ OCEC');
      });
    return () => controller.abort();
  }, [item, target]);

  async function verify(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    try {
      const response = await fetch('/api/public/final-eligibility/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, sourceApplicationItemId: item, finalRoundId: round }),
      });
      if (!response.ok) throw new Error();
      const bound = await fetch('/api/applications/final-eligibility/bind-grant', { method: 'POST' });
      if (!bound.ok) throw new Error();
      openApplication(item, round);
    } catch {
      setNotice('ยืนยันสิทธิ์ไม่สำเร็จ กรุณาตรวจสอบชื่อและเบอร์โทรศัพท์ หรือติดต่อ OCEC');
      setBusy(false);
    }
  }

  return <section className="surface mx-auto grid max-w-lg gap-4 p-6">
    <h1>ยืนยันสิทธิ์สมัครรอบถัดไป</h1>
    <p role="status">{notice}</p>
    {round && <form className="grid gap-4" onSubmit={verify}>
      <label className="grid gap-2">ชื่อ-นามสกุลภาษาอังกฤษ
        <input className="rounded-xl border p-3" name="candidateName" required minLength={3} maxLength={255} />
      </label>
      <label className="grid gap-2">หมายเลขโทรศัพท์ 4 หลักท้าย
        <input className="rounded-xl border p-3" name="phoneLast4" inputMode="numeric" required pattern="[0-9]{4}" maxLength={4} />
      </label>
      <button className="pc-results-submit-btn" disabled={busy}>ยืนยันและเปิดใบสมัคร</button>
    </form>}
    <a className="pc-service-inline-link" href="/results">กลับไปดูผลสอบ</a>
  </section>;
}
