import { Button } from '../../components/ui/index.jsx';

export function RegistrationDraftNotice({ draft }) {
  if (draft.status === 'idle') return null;
  const message = draft.status === 'conflict'
    ? 'ฉบับร่างหมดอายุหรือมีการแก้ไขจากแท็บอื่น กรุณาเปิดฟอร์มใหม่'
    : 'บันทึกฉบับร่างไม่สำเร็จ';
  return (
    <div className="surface grid gap-2 rounded-xl p-3 text-sm">
      <p className="m-0 text-red-700" role="alert">{message}</p>
      {draft.status === 'error' ? <Button variant="outline" onClick={draft.retrySave}>ลองบันทึกอีกครั้ง</Button> : null}
    </div>
  );
}
