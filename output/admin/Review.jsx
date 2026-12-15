import { DemoTransferSlip } from '../../src/features/admin/ReviewDialogs.jsx';
import React, { useState } from 'react';
import { Copy, PencilLine, Trash2, Check, Info, RotateCcw, ReceiptText, ZoomIn, History } from 'lucide-react';
import { fmt, date } from './data';
import { Popup } from './Common';
import { CANONICAL_GRADES } from '../../shared/competitionGrades';
import { activeRounds, afterEdit } from './model';
const AdminApplicationEditPage = React.lazy(() => import('./portal.js'));
export function Edit({ row, catalog, finish }) {
  return (
    <React.Suspense fallback={<p role="status">กำลังเปิดใบสมัคร…</p>}>
      <AdminApplicationEditPage
        key={row.id}
        application={{ ...row, exam: row.competitions.map((c) => c.short).join(', ') + ' ' + row.round }}
        onSave={async (id, patch) => finish(afterEdit(row, patch, catalog))}
        navigate={() => finish()}
        competitionFees={{}}
        examCatalog={activeRounds(catalog)}
        competitionCatalog={catalog.competitions}
        centerCatalog={catalog.centers}
        gradeCatalogEntries={CANONICAL_GRADES}
      />
    </React.Suspense>
  );
}
function Pair({ label, value, copy = false }) {
  const [copied, set] = useState('');
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {value || 'ยังไม่กำหนด'}
        {copy && value && (
          <button
            aria-label={'คัดลอก' + label}
            className="copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(value);
                set('ok');
              } catch {
                set('เลือกข้อความเพื่อคัดลอก');
              }
              setTimeout(() => set(''), 1600);
            }}
          >
            {copied === 'ok' ? <Check size={15} /> : copied || <Copy size={14} />}
          </button>
        )}
      </dd>
    </div>
  );
}
export function Detail({ row: r, decide, edit, Status }) {
  const [reason, setReason] = useState(''),
    [mode, setMode] = useState(''),
    [zoom, setZoom] = useState(false);
  const [index, choose] = useState((r.payments?.length || 1) - 1);
  const payment = r.payments?.[index] || { amount: r.fee };
  const slip = payment.slip;
  const src = slip && 'data:' + slip.mimeType + ';base64,' + slip.dataBase64;
  const receipt = (
    <div className="receipt">
      <span>
        <ReceiptText size={18} />
        ยอดตามสลิปตัวอย่าง
      </span>
      <strong>฿{fmt(payment.amount)}</strong>
      <small>
        {date(r.day, +r.year)} {r.year} · {r.time} น. · REF {r.id}
      </small>
    </div>
  );
  const confirm = {
    issue: 'แจ้งปัญหาสลิป',
    confirmed: 'ยืนยันการชำระเงิน',
    rejected: 'ปฏิเสธใบสมัคร',
    deleted: 'ลบใบสมัคร',
  };
  return (
    <div className="detail review">
      <div className="person">
        <span className="initial">{r.name[0]}</span>
        <div>
          <h3>{r.name}</h3>
          <span>
            {r.id} · {r.source}
            {r.batchId && ' · ชุด ' + r.batchId}
          </span>
        </div>
        <Status value={r.status} />
      </div>
      <div className="tools">
        <button className="btn primary" onClick={() => edit(r)}>
          <PencilLine />
          แก้ไขใบสมัคร
        </button>
        <button className="btn" onClick={() => setMode('deleted')}>
          <Trash2 />
          ลบใบสมัคร
        </button>
      </div>
      {r.reason && <p className="issue-note">{r.reason}</p>}
      <h3>ข้อมูลผู้สมัคร</h3>
      <dl>
        <Pair label="สมัครเมื่อ" value={date(r.day, +r.year) + ' ' + r.year + ' · ' + r.time + ' น.'} />
        {r.batchId && <Pair label="ชุดโรงเรียน" value={r.batchId} />}
        <Pair label="ชื่อ" value={r.nameParts?.firstName || r.candidate.split(' ')[0]} copy />
        <Pair
          label="นามสกุล"
          value={r.nameParts?.lastName || r.candidate.split(' ').slice(1).join(' ')}
          copy
        />
        <Pair label="หมายเลขโทรศัพท์" value={r.phone} copy />
        <Pair label="อีเมล" value={r.contactEmail} copy />
        <Pair label="โรงเรียน" value={r.school} />
        <Pair
          label="ที่อยู่"
          value={['address1', 'address2', 'city', 'province', 'postalCode']
            .map((k) => r.studentInformation[k])
            .filter(Boolean)
            .join(' ')}
        />
      </dl>
      <h3>รายการสอบและรูปแบบ</h3>
      {r.competitions.map((c) => (
        <dl key={c.id}>
          <Pair label={c.short + ' · ' + r.round} value={'฿' + fmt(c.fee)} />
          <Pair label="เลขประจำตัวสอบ" value={c.number} copy />
          <Pair label="ระดับชั้น" value={c.grade} />
          <Pair label="รูปแบบสอบ" value={c.format} />
          <Pair label="ศูนย์สอบ" value={c.center} />
          {c.format === 'Online' && <Pair label="อีเมลเข้าสอบ" value={c.examEmail} copy />}
          {c.packageCode && (
            <>
              <Pair
                label="แพ็กเกจ"
                value={
                  { onsite: 'Competition Only', onsite_ceremony: 'Full Student', online: 'Online' }[
                    c.packageCode
                  ]
                }
              />
              <Pair label="ไซซ์เสื้อ" value={c.shirtSize} />
              <Pair label="ผู้ติดตาม" value={String(c.guests?.length || 0) + ' คน'} />
              {c.guests?.map((g, i) => (
                <Pair
                  key={i}
                  label={'Guest ' + (i + 1)}
                  value={g.firstNameEn + ' ' + g.lastNameEn + ' · ' + g.shirtSize}
                />
              ))}
            </>
          )}
        </dl>
      ))}
      <h3>ข้อสอบเก่า</h3>
      <dl>
        <Pair label={'ข้อสอบเก่า · ' + r.pastPapers.length + ' ชุด'} value={'฿' + fmt(r.pastPapersTotal)} />
        {r.pastPapers.map((p) => (
          <small key={p.id}>{[p.title, p.detail, '฿' + fmt(p.fee)].filter(Boolean).join(' · ')}</small>
        ))}
        {!r.pastPapers.length && <p>ไม่มีรายการข้อสอบเก่า</p>}
      </dl>
      <h3>การชำระเงิน</h3>
      <dl>
        <Pair label="ค่าสมัคร" value={'฿' + fmt(r.competitions.reduce((a, c) => a + c.fee, 0))} />
        {!!r.nonRefundableAdjustment && (
          <Pair label="ส่วนต่างที่ไม่คืน" value={'฿' + fmt(r.nonRefundableAdjustment)} />
        )}
        <Pair label="ยอดรวม" value={'฿' + fmt(r.fee)} />
      </dl>
      {r.payments?.length > 1 && (
        <div className="switches">
          {r.payments.map((v, i) => (
            <button key={i} aria-pressed={index === i} onClick={() => choose(i)}>
              {i ? 'ยอดเพิ่ม ' + i : 'ยอดแรก'} · ฿{fmt(v.amount)}
            </button>
          ))}
        </div>
      )}
      <button className="zoom-slip" onClick={() => setZoom(true)}>
        {slip ? (
          <span>
            {slip.fileName} · ฿{fmt(payment.amount)}
          </span>
        ) : (
          receipt
        )}
        <ZoomIn size={19} />
      </button>
      {zoom && (
        <Popup title="หลักฐานการชำระเงิน" close={() => setZoom(false)}>
          {slip ? (
            slip.mimeType === 'application/pdf' ? (
              <iframe sandbox="" title="สลิป PDF" src={src} />
            ) : (
              <img className="slip-img" alt="สลิปยอดชำระเพิ่ม" src={src} />
            )
          ) : (
            <DemoTransferSlip
              application={{ ...r, transferDateTime: date(r.day, +r.year) + ' ' + r.year + ' · ' + r.time }}
              amount={payment.amount}
            />
          )}
        </Popup>
      )}
      <details>
        <summary>
          <History size={16} />
          ประวัติการแก้ไข · {r.history.length} ครั้ง
        </summary>
        {r.history.length ? r.history.map((h, i) => <p key={i}>{h}</p>) : <p>ยังไม่มีการแก้ไข</p>}
      </details>
      <p className="info">
        <Info size={16} />
        ข้อมูลตัวอย่าง การตรวจใบสมัครจะไม่ส่งอีเมลจริง
      </p>
      <div className="review-actions">
        {r.status === 'pending' ? (
          <>
            <button className="btn" onClick={() => setMode('rejected')}>
              ปฏิเสธ
            </button>
            <button className="btn" onClick={() => setMode('issue')}>
              แจ้งปัญหา
            </button>
            <button className="btn primary" onClick={() => setMode('confirmed')}>
              <Check />
              ยืนยันสลิป
            </button>
          </>
        ) : (
          <button className="btn" onClick={() => decide(r, 'pending')}>
            <RotateCcw />
            ส่งกลับไปรอตรวจ
          </button>
        )}
      </div>
      {mode && (
        <Popup title={confirm[mode]} close={() => setMode('')}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              decide(r, mode, reason.trim());
            }}
          >
            <p>
              {r.name} · {r.id}
            </p>
            {mode === 'confirmed' ? (
              <p>ยืนยันยอดชำระ ฿{fmt(r.payments?.at(-1)?.amount ?? r.fee)} หรือไม่</p>
            ) : (
              <>
                {mode === 'issue' && (
                  <div className="tools">
                    {['ภาพไม่ชัด', 'ยอดไม่ถูกต้อง', 'หลักฐานไม่ตรงรายการ'].map((v) => (
                      <button key={v} className="btn small" type="button" onClick={() => setReason(v)}>
                        {v}
                      </button>
                    ))}
                  </div>
                )}
                <label>
                  เหตุผล{mode === 'deleted' ? ' (ไม่บังคับ)' : ''}
                  <textarea
                    required={mode !== 'deleted'}
                    maxLength={240}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              </>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setReason('');
                  setMode('');
                }}
              >
                ยกเลิก
              </button>
              <button
                disabled={['issue', 'rejected'].includes(mode) && !reason.trim()}
                className={'btn ' + (mode === 'confirmed' ? 'primary' : 'danger')}
              >
                {mode === 'issue' ? 'บันทึกปัญหา' : confirm[mode]}
              </button>
            </div>
          </form>
        </Popup>
      )}
    </div>
  );
}
