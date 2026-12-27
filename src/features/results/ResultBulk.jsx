import { useState } from 'react';
import { Button } from '../../components/ui/index.jsx';
import { RESULT_STATUS_LABELS } from '../../../shared/resultColumns.js';
import { normalizeResultName, normalizeResultText, normalizeResultGrade } from '../../../shared/resultMatching.js';
import { previewBulkAction } from '../../../shared/resultDecisions.js';

const labels = {school:'โรงเรียน',grade:'ระดับชั้น',format:'รูปแบบสอบ',center:'ศูนย์สอบ'};

export function bulkCandidate(item, roster, awards) {
  const r = roster.get(item.rosterIds[0]);
  const a = awards.get(item.awardIds[0]);
  if (item.kind === 'unmatched') return {id:item.id,r,a};
  if (!['conflict','exact'].includes(item.kind) || !r || !a || r.no !== a.no
      || normalizeResultName(r.name) !== normalizeResultName(a.name)
      || (normalizeResultText(r.school) !== normalizeResultText(a.school)
        && normalizeResultGrade(r.grade) !== normalizeResultGrade(a.grade))) return null;
  return {id:item.id,r,a};
}

export function ResultBulk({rows, selected, select, draft, actions, apply}) {
  const [mode,setMode] = useState('no_award');
  const [columns,setColumns] = useState(Object.keys(labels));
  const [reason,setReason] = useState('');
  const [preview,setPreview] = useState(null);
  const [page,setPage] = useState(0);
  const pairing = mode === 'roster' || mode === 'awards';
  const targets = rows.filter(({r,a})=>pairing ? r && a : mode === 'exclude' ? !r || !a : r && !a);
  const picked = targets.filter(row=>selected.has(row.id));
  const choose = value => {select(new Set());setMode(value);};
  function prepare() {
    const batch = picked.map(({r,a})=>{
      if (mode==='exclude') return {op:'exclude',rowId:(r||a).id,reason:reason.trim()};
      if (!pairing) return {op:'status',rosterId:r.id,status:mode};
      const fields = {};
      for (const k of Object.keys(labels)) {
        const before = r[k] || a[k] || '';
        fields[k] = columns.includes(k) ? ((mode==='awards'?a:r)[k] || before) : before;
      }
      return {op:'pair',rosterId:r.id,awardId:a.id,prefer:'roster',fields};
    });
    const result = previewBulkAction(draft,actions,batch);
    setPage(0);
    setPreview({batch,issues:result.newIssues,rows:picked});
  }
  if (!rows.length) return null;
  return <section className="res-flow">
    <div className="res-actions-row">
      <select aria-label="การแก้ไขหลายรายการ" value={mode} onChange={e=>choose(e.target.value)}>
        <option value="no_award">ไม่ได้รับรางวัล</option><option value="pending">รอผล</option>
        <option value="absent">ขาดสอบ</option><option value="exclude">ตัดแถวที่พบฝั่งเดียว</option>
        <option value="roster">เลือกข้อมูลจากรายชื่อ</option><option value="awards">เลือกข้อมูลจากไฟล์รางวัล</option>
      </select>
      <Button variant="outline" onClick={()=>select(new Set(targets.map(t=>t.id)))}>เลือกทั้งหมดตามตัวกรอง ({targets.length})</Button>
      <Button variant="outline" onClick={()=>select(new Set())}>ล้างที่เลือก</Button>
      <Button disabled={!picked.length || (mode==='exclude'&&!reason.trim()) || (pairing&&!columns.length)} onClick={prepare}>ตรวจสอบที่เลือก ({picked.length})</Button>
    </div>
    {pairing ? <div className="res-actions-row">
      {Object.entries(labels).map(([k,label])=><label key={k}><input type="checkbox" checked={columns.includes(k)}
        onChange={()=>setColumns(prev=>prev.includes(k)?prev.filter(x=>x!==k):[...prev,k])}/>{label}</label>)}
      <small>ใช้ได้เฉพาะคู่ที่เลขและชื่อตรงกัน ช่องที่ไม่ได้เลือกใช้รายชื่อเป็นหลัก รางวัลมาจากไฟล์รางวัลเสมอ</small>
    </div> : mode==='exclude' ? <input placeholder="เหตุผลที่ตัดออก" value={reason} onChange={e=>setReason(e.target.value)}/> :
      <small>ตั้งสถานะเฉพาะแถวที่พบในรายชื่อฝั่งเดียว เลือกคำสั่งก่อนเลือกแถว</small>}
    {preview && <div className="res-modal-backdrop" role="dialog" aria-modal="true" aria-label="ตรวจสอบการแก้ไขหลายรายการ">
      <div className="res-modal">
        <strong>ตรวจสอบ {preview.batch.length} รายการ</strong>
        {preview.rows.slice(page*20,page*20+20).map(({id,r,a},i)=>{
          const action=preview.batch[page*20+i];
          return <div className="res-side-box" key={id}>
            <strong>{(r||a).no} · {(r||a).name}</strong>
            {pairing ? Object.entries(labels).map(([k,label])=><div key={k}>{label} {r[k]||'—'} / {a[k]||'—'} → {action.fields[k]||'—'}</div>)
              : <div>{a?.award || 'ยังไม่ระบุ'} → {RESULT_STATUS_LABELS[mode] || 'ตัดออก · '+reason}</div>}
          </div>;
        })}
        {preview.issues.slice(0,5).map((issue,i)=><p role="alert" key={i}>{issue.message}</p>)}
        <div className="res-actions-row">
          {page>0 && <Button onClick={()=>setPage(page-1)}>ก่อนหน้า</Button>}
          {(page+1)*20<preview.batch.length && <Button onClick={()=>setPage(page+1)}>ถัดไป</Button>}
          <Button variant="outline" onClick={()=>setPreview(null)}>ยกเลิก</Button>
          <Button disabled={preview.issues.length>0} onClick={()=>{apply(preview.batch);setPreview(null);setReason('');}}>ยืนยันแก้ไข {preview.batch.length} รายการ</Button>
        </div>
      </div>
    </div>}
  </section>;
}
