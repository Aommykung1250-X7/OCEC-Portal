import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Icon } from '../../components/ui/index.jsx';
import { RESULT_STATUS_LABELS } from '../../../shared/resultColumns.js';
import {
  bindOwner,
  cloneVersion,
  exportCheckedResultsWorkbook,
  fetchRoundOwnerBindings,
  fetchRoundVersions,
  fetchVersionById,
  searchOwnerUsers,
} from './resultDraftApi.js';

function formatBangkokDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

export function ResultHistory({
  round,
  onCloneToDraft,
  onStartNewImportFromVersion,
  onBackToImport,
  notify,
}) {
  const [versionsData, setVersionsData] = useState({ currentVersionId: null, versions: [] });
  const [currentVersion, setCurrentVersion] = useState(null);
  const [bindings, setBindings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyAction, setBusyAction] = useState('');

  // Owner binding panel state
  const [entrySearch, setEntrySearch] = useState('');
  const [bindingTarget, setBindingTarget] = useState(null);
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [applicationItemId, setApplicationItemId] = useState('');
  const [bindReason, setBindReason] = useState('');
  const [bindBusy, setBindBusy] = useState(false);

  const loadAll = useCallback(async () => {
    if (!round?.id) return;
    setLoading(true);
    setError('');
    try {
      const [verRes, ownerRes] = await Promise.all([
        fetchRoundVersions(round.id),
        fetchRoundOwnerBindings(round.id),
      ]);
      setVersionsData(verRes);
      setBindings(ownerRes.owners || []);
      if (verRes.currentVersionId) {
        const detail = await fetchVersionById(verRes.currentVersionId);
        setCurrentVersion(detail.version || null);
      } else {
        setCurrentVersion(null);
      }
    } catch (err) {
      setError(err?.message || 'โหลดประวัติเวอร์ชันผลสอบไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [round?.id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!bindingTarget) return undefined;
    let cancelled = false;
    searchOwnerUsers(userQuery)
      .then((res) => { if (!cancelled) setUserResults(res.users || []); })
      .catch(() => { if (!cancelled) setUserResults([]); });
    return () => { cancelled = true; };
  }, [bindingTarget, userQuery]);

  const bindingByPersonId = useMemo(
    () => new Map(bindings.map((b) => [b.personId, b])),
    [bindings],
  );

  const filteredCurrentEntries = useMemo(() => {
    const entries = currentVersion?.entries || [];
    const q = entrySearch.trim().toLowerCase();
    if (!q) return entries.slice(0, 50);
    return entries.filter((e) =>
      String(e.no || '').toLowerCase().includes(q)
      || String(e.name || '').toLowerCase().includes(q)
      || String(e.school || '').toLowerCase().includes(q)
      || String(e.grade || '').toLowerCase().includes(q)).slice(0, 50);
  }, [currentVersion?.entries, entrySearch]);

  async function handleExportVersion(versionSummary) {
    setBusyAction(`export:${versionSummary.id}`);
    try {
      const detail = await fetchVersionById(versionSummary.id);
      const v = detail.version;
      await exportCheckedResultsWorkbook({
        entries: v.entries,
        competitionId: round.competitionId,
        roundType: round.roundType,
        roundTitle: round.title,
        year: round.year,
        versionNumber: v.number,
      });
      notify?.(`ดาวน์โหลด Excel ฉบับที่ ${v.number} เรียบร้อย`);
    } catch (err) {
      notify?.(err?.message || 'ส่งออกไฟล์ไม่สำเร็จ');
    } finally {
      setBusyAction('');
    }
  }

  async function handleClone(versionSummary) {
    setBusyAction(`clone:${versionSummary.id}`);
    try {
      const cloned = await cloneVersion(versionSummary.id);
      notify?.(`สร้างฉบับร่างสำหรับแก้ไขจากฉบับที่ ${versionSummary.number} แล้ว`);
      onCloneToDraft?.(cloned.draft, cloned.review);
    } catch (err) {
      notify?.(err?.message || 'สร้างฉบับร่างไม่สำเร็จ');
    } finally {
      setBusyAction('');
    }
  }

  async function handleConfirmBind(event) {
    event.preventDefault();
    if (!bindingTarget || !selectedUserId || !bindReason.trim()) return;
    setBindBusy(true);
    try {
      await bindOwner({
        examRoundId: round.id,
        personId: bindingTarget.personId,
        userId: selectedUserId,
        reason: bindReason.trim(),
        ...(applicationItemId.trim() ? { applicationItemId: applicationItemId.trim() } : {}),
      });
      notify?.(`ผูกบัญชีเจ้าของผลสอบให้ ${bindingTarget.no} (${bindingTarget.name}) เรียบร้อย`);
      setBindingTarget(null);
      setSelectedUserId('');
      setApplicationItemId('');
      setBindReason('');
      await loadAll();
    } catch (err) {
      notify?.(err?.message || 'ผูกบัญชีเจ้าของผลสอบไม่สำเร็จ');
    } finally {
      setBindBusy(false);
    }
  }

  if (!round) {
    return (
      <section className="res-card">
        <p style={{ margin: 0 }}>กรุณาเลือกรอบสอบในขั้นตอนที่ 1 ก่อนดูประวัติเวอร์ชัน</p>
        <Button variant="outline" onClick={onBackToImport}>กลับขั้นตอนนำเข้าไฟล์</Button>
      </section>
    );
  }

  return (
    <div className="res-flow">
      <section className="res-card">
        <div className="res-card-head">
          <div>
            <h2>ประวัติเวอร์ชันผลสอบ · {round.title}</h2>
            <small style={{ color: '#486581' }}>
              ทุกการประกาศผลเก็บเป็นเวอร์ชันถาวร ไม่มีปุ่มลบข้อมูล หากต้องแก้ไขให้สร้างฉบับใหม่พร้อมเหตุผล
            </small>
          </div>
          <Button variant="outline" onClick={onBackToImport}>← กลับขั้นตอนนำเข้าไฟล์</Button>
        </div>

        {loading ? <p role="status">กำลังโหลดประวัติเวอร์ชัน...</p> : null}
        {error ? <div className="res-banner is-danger" role="alert">{error}</div> : null}

        {!loading && versionsData.versions.length === 0 ? (
          <div className="res-banner is-info">
            ยังไม่มีการประกาศผลสอบในระบบเวอร์ชันสำหรับรอบนี้
          </div>
        ) : (
          <div className="res-flow">
            {versionsData.versions.map((v) => {
              const isCurrent = v.id === versionsData.currentVersionId;
              return (
                <article className="res-case-card" key={v.id}>
                  <div className="res-toolbar">
                    <div className="res-actions-row">
                      <span className={`res-pill ${isCurrent ? 'is-exact' : 'is-neutral'}`}>
                        ฉบับที่ {v.number}{isCurrent ? ' (ฉบับปัจจุบัน)' : ''}
                      </span>
                      <strong>{formatBangkokDateTime(v.publishedAt)}</strong>
                      <span style={{ color: '#486581' }}>โดย {v.actorName || v.actorEmail || 'ผู้ดูแลระบบ'}</span>
                    </div>
                    <div className="res-actions-row">
                      <Button
                        variant="outline"
                        disabled={busyAction === `export:${v.id}`}
                        onClick={() => handleExportVersion(v)}
                      >
                        ส่งออก Excel
                      </Button>
                      {isCurrent ? (
                        <>
                          <Button
                            variant="outline"
                            disabled={busyAction === `clone:${v.id}`}
                            onClick={() => handleClone(v)}
                          >
                            แก้ไขรายคน
                          </Button>
                          <Button onClick={() => onStartNewImportFromVersion?.(v.id)}>
                            นำเข้าไฟล์ชุดใหม่
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div style={{ fontSize: 13.5, color: '#334e68' }}>
                    {v.reason ? <div>เหตุผล: <strong>{v.reason}</strong></div> : null}
                    <div>
                      ผู้เข้าสอบจริง: <strong>{v.summary?.total ?? 0}</strong> ·
                      ผ่านเกณฑ์รอบถัดไป: <strong>{v.summary?.eligible ?? 0}</strong> ·
                      ได้รับรางวัล: {v.summary?.awarded ?? 0} · ไม่ได้รับรางวัล: {v.summary?.noAward ?? 0} · ขาดสอบ: {v.summary?.absent ?? 0}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {currentVersion ? (
        <section className="res-card">
          <div className="res-card-head">
            <div>
              <h3>ผูกบัญชีเจ้าของผลสอบ (ฉบับปัจจุบัน v{currentVersion.number})</h3>
              <small style={{ color: '#486581' }}>
                ระบบไม่ผูกบัญชีจากชื่อหรืออีเมลในไฟล์อัตโนมัติ แอดมินต้องยืนยันตัวตนและระบุเหตุผลก่อนผูกบัญชีเพื่อให้ผู้เข้าสอบเห็นผลส่วนตัวและใช้สิทธิ์สมัครรอบถัดไป
              </small>
            </div>
            <div className="res-field" style={{ minWidth: 220 }}>
              <input
                type="search"
                aria-label="ค้นหาผู้เข้าสอบเพื่อผูกบัญชี"
                placeholder="ค้นหาเลขสอบ ชื่อ โรงเรียน..."
                value={entrySearch}
                onChange={(e) => setEntrySearch(e.target.value)}
              />
            </div>
          </div>

          <div className="res-table-scroll">
            <table className="res-table">
              <thead>
                <tr>
                  <th>เลขสอบ</th>
                  <th>ชื่อ-นามสกุล</th>
                  <th>ระดับชั้น / โรงเรียน</th>
                  <th>รางวัล / สถานะ</th>
                  <th>บัญชีเจ้าของผลสอบ</th>
                  <th>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {filteredCurrentEntries.map((entry) => {
                  const bound = bindingByPersonId.get(entry.personId);
                  return (
                    <tr key={entry.personId}>
                      <td className="res-mono">{entry.no}</td>
                      <td><strong>{entry.name}</strong></td>
                      <td>{entry.grade} · {entry.school}</td>
                      <td>
                        {entry.status === 'awarded'
                          ? <strong>{entry.award}</strong>
                          : (RESULT_STATUS_LABELS[entry.status] || entry.status)}
                      </td>
                      <td>
                        {bound ? (
                          <div>
                            <span className="res-pill is-exact">{bound.userEmail}</span>
                            <div style={{ fontSize: 12, color: '#486581', marginTop: 2 }}>{bound.reason}</div>
                          </div>
                        ) : (
                          <span className="res-pill is-neutral">ยังไม่ผูกบัญชี</span>
                        )}
                      </td>
                      <td>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setBindingTarget(entry);
                            setUserQuery('');
                            setSelectedUserId(bound?.userId || '');
                            setApplicationItemId(bound?.applicationItemId || '');
                            setBindReason('');
                          }}
                        >
                          {bound ? 'เปลี่ยนบัญชี' : 'ผูกบัญชี'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {bindingTarget ? (
        <div className="res-modal-backdrop" role="dialog" aria-modal="true" aria-label="ผูกบัญชีเจ้าของผลสอบ">
          <form className="res-modal" onSubmit={handleConfirmBind}>
            <h3 style={{ margin: 0 }}>ผูกบัญชีเจ้าของผลสอบ</h3>
            <div className="res-side-box">
              <div>เลขสอบ: <span className="res-mono">{bindingTarget.no}</span></div>
              <div>ชื่อ-นามสกุล: <strong>{bindingTarget.name}</strong></div>
              <div>ระดับชั้น: {bindingTarget.grade} · โรงเรียน: {bindingTarget.school}</div>
              {bindingTarget.award ? <div>รางวัล: <strong>{bindingTarget.award}</strong></div> : null}
            </div>

            <div className="res-field">
              <label htmlFor="owner-user-search">ค้นหาบัญชีผู้ใช้ในระบบ (อีเมลหรือชื่อ)</label>
              <input
                id="owner-user-search"
                type="search"
                placeholder="พิมพ์อีเมลหรือชื่อบัญชี Google..."
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
              />
            </div>

            <div className="res-field">
              <label htmlFor="owner-user-select">เลือกบัญชีเจ้าของผลสอบ *</label>
              <select
                id="owner-user-select"
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                required
              >
                <option value="">— เลือกบัญชีผู้ใช้ —</option>
                {userResults.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.email})
                  </option>
                ))}
              </select>
            </div>

            <div className="res-field">
              <label htmlFor="owner-app-item">รหัสรายการใบสมัครเดิม (Application Item UUID — เว้นว่างได้สำหรับ Walk-in)</label>
              <input
                id="owner-app-item"
                type="text"
                placeholder="เว้นว่างหากเป็นผู้เข้าสอบ Walk-in หรือไม่มีใบสมัครเดิม"
                value={applicationItemId}
                onChange={(e) => setApplicationItemId(e.target.value)}
              />
            </div>

            <div className="res-field">
              <label htmlFor="owner-bind-reason">เหตุผลและหลักฐานการยืนยันตัวตน *</label>
              <input
                id="owner-bind-reason"
                type="text"
                placeholder="เช่น ตรวจบัตรนักเรียนและยืนยันอีเมลผู้ปกครองทางโทรศัพท์"
                value={bindReason}
                onChange={(e) => setBindReason(e.target.value)}
                required
              />
            </div>

            <div className="res-actions-row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="outline" onClick={() => setBindingTarget(null)}>ยกเลิก</Button>
              <Button type="submit" disabled={bindBusy || !selectedUserId || !bindReason.trim()}>
                <Icon name="check" size={16} />
                <span>{bindBusy ? 'กำลังบันทึก...' : 'ยืนยันผูกบัญชีเจ้าของผลสอบ'}</span>
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
