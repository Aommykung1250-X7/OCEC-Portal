import { useEffect, useState } from 'react';
import { fields } from '../../../shared/reportFields.js';
import { Dialog } from './AdminRecords.jsx';

export function TemplateLibrary({ send, close, useTemplate, deleted }) {
  const [items, setItems] = useState(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    send('/templates', null, controller.signal)
      .then(({ templates }) => setItems(templates))
      .catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [send]);
  const visible = items?.filter(t => t.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Dialog title="รูปแบบที่บันทึก" close={close}>
      <div className="oc-report oc-templates">
        <p>แอดมินทุกคนในทีมเรียกใช้ แก้ไข และลบรูปแบบเหล่านี้ได้</p>
        <input type="search" aria-label="ค้นหารูปแบบ" placeholder="ค้นหารูปแบบ" value={query}
          onChange={e => setQuery(e.target.value)} />
        {error ? <p role="alert">{error}</p> : !items ? <p>กำลังโหลดรูปแบบ…</p> :
          !visible.length && <p>{items.length ? 'ไม่พบรูปแบบที่ค้นหา' : 'ยังไม่มีรูปแบบที่บันทึก'}</p>}
        {visible?.map(item => (
          <section className="oc-template-item" key={item.id}>
            <strong>{item.name}</strong>
            <details>
              <summary>{item.columns.length} คอลัมน์</summary>
              <ColumnList columns={item.columns} />
            </details>
            <div className="oc-row">
              <button className="btn primary small" onClick={() => useTemplate(item, false)}>เรียกใช้รูปแบบนี้</button>
              <button className="btn small" onClick={() => useTemplate(item, true)}>แก้ไข</button>
              <button className="oc-remove" onClick={() => setRemoving(item)}>ลบ</button>
            </div>
          </section>
        ))}
        {removing && <TemplateConfirmation send={send} item={removing} remove close={() => setRemoving(null)}
          done={() => {
            setItems(items.filter(t => t.id !== removing.id));
            deleted(removing);
            setRemoving(null);
          }} />}
      </div>
    </Dialog>
  );
}

function ColumnList({ columns }) {
  return <ol>{columns.map(key => <li key={key}>{fields[key]}</li>)}</ol>;
}

export function TemplateConfirmation({ send, item, remove = false, close, done }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    setBusy(true);
    try {
      const { id, revision, name, columns } = item;
      const saved = await send(id ? '/templates/' + id : '/templates',
        remove ? { revision } : { name, columns, revision }, undefined, remove ? 'DELETE' : id ? 'PUT' : 'POST');
      done(saved);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Dialog title={remove ? 'ยืนยันการลบรูปแบบ' : 'ยืนยันการบันทึกรูปแบบ'} close={() => !busy && close()}>
      <div className="oc-report oc-templates">
        <strong>{item.name}</strong>
        <p>{remove ? 'รูปแบบนี้จะถูกลบสำหรับทุกคนในทีม' :
          item.id ? 'การเปลี่ยนแปลงนี้จะมีผลกับทุกคนในทีม' : 'ทีมจะใช้คอลัมน์ตามลำดับนี้ร่วมกัน โดยไม่บันทึกตัวกรอง'}</p>
        <div>คอลัมน์ที่เลือกทั้งหมด {item.columns.length} รายการ</div>
        <ColumnList columns={item.columns} />
        {error && <p role="alert">{error}</p>}
        <div className="oc-row">
          <button className="btn" disabled={busy} onClick={close}>ยกเลิก</button>
          <button className="btn primary" disabled={busy} onClick={confirm}>
            {remove ? 'ยืนยันการลบ' : 'ยืนยันการบันทึก'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
