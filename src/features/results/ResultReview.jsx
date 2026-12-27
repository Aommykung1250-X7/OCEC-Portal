import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Icon } from '../../components/ui/index.jsx';
import { ResultBulk, bulkCandidate } from './ResultBulk.jsx';
import { review as evaluateReview } from '../../../shared/resultDecisions.js';
import { RESULT_STATUS_LABELS } from '../../../shared/resultColumns.js';
import {
  exportCheckedResultsWorkbook,
  fetchDraftById,
  patchDraft,
} from './resultDraftApi.js';

const KIND_LABELS = {
  conflict: 'ขัดแย้ง',
  duplicate: 'ซ้ำ',
  suggested: 'ใกล้เคียง',
  unmatched: 'พบฝั่งเดียว',
  exact: 'ตรงกัน',
};

const PAGE_SIZE = 40;

function fieldDiffSet(item) {
  return new Set(item?.diffs || []);
}

export function ResultReview({
  draft,
  reviewData,
  onDraftUpdated,
  onGoSummary,
  onBackToImport,
  notify,
}) {
  const [actions, setActions] = useState(() => (Array.isArray(draft?.decisions) ? draft.decisions : []));
  const [activeTab, setActiveTab] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [saveState, setSaveState] = useState('saved'); // 'saved' | 'saving' | 'dirty' | 'conflict' | 'error'
  const [saveError, setSaveError] = useState('');
  const [expandedCaseId, setExpandedCaseId] = useState('');
  const [customFields, setCustomFields] = useState({});
  const [manualPairTargets, setManualPairTargets] = useState({});
  const [reasonInputs, setReasonInputs] = useState({});
  const [selectedRosterIds, setSelectedRosterIds] = useState(() => new Set());
  const undoPoints = useRef([]);
  const currentActions = useRef(actions);
  const [editingEntry, setEditingEntry] = useState(null);

  const revisionRef = useRef(draft?.revision || 1);
  const saveChainRef = useRef(Promise.resolve());
  const pendingCountRef = useRef(0);

  // Sync whenever a brand new draft ID is loaded
  useEffect(() => {
    setActions(Array.isArray(draft?.decisions) ? draft.decisions : []);
    currentActions.current = draft?.decisions || [];
    undoPoints.current = [];
    revisionRef.current = draft?.revision || 1;
    setSaveState('saved');
    setSaveError('');
    setSelectedRosterIds(new Set());
    setExpandedCaseId('');
    setEditingEntry(null);
  }, [draft?.id]);

  // Warn user on browser close/reload when unsaved or in-flight
  useEffect(() => {
    if (saveState !== 'saving' && saveState !== 'dirty') return undefined;
    const handler = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [saveState]);

  const localReview = useMemo(() => {
    if (!draft) return reviewData || { cases: [], entries: [], issues: [], changes: [] };
    return evaluateReview(draft, actions);
  }, [draft, actions, reviewData]);

  const rosterById = useMemo(
    () => new Map((draft?.rows || []).filter((r) => r.side === 'roster').map((row) => [row.id, row])),
    [draft?.rows],
  );
  const awardById = useMemo(
    () => new Map((draft?.rows || []).filter((r) => r.side === 'awards').map((row) => [row.id, row])),
    [draft?.rows],
  );

  // Serialized save queue so rapid clicks never collide with our own revision!
  const enqueueSave = useCallback((nextActions) => {
    if (!draft?.id) return;
    pendingCountRef.current += 1;
    setSaveState('saving');
    setSaveError('');

    saveChainRef.current = saveChainRef.current
      .catch(() => {})
      .then(async () => {
        try {
          const result = await patchDraft(draft.id, {
            revision: revisionRef.current,
            actions: nextActions,
          });
          revisionRef.current = result.draft.revision;
          onDraftUpdated?.(result.draft, result.review);
          pendingCountRef.current = Math.max(0, pendingCountRef.current - 1);
          if (pendingCountRef.current === 0) {
            setSaveState('saved');
          }
        } catch (error) {
          pendingCountRef.current = 0;
          if (error?.status === 409 || error?.code === 'REVISION_CONFLICT') {
            setSaveState('conflict');
            setSaveError(error.message || 'ฉบับร่างถูกแก้ไขจากหน้าต่างอื่น กรุณาโหลดข้อมูลล่าสุด');
          } else {
            setSaveState('error');
            setSaveError(error?.message || 'บันทึกฉบับร่างไม่สำเร็จ');
          }
        }
      });
  }, [draft?.id, onDraftUpdated]);

  function commitActions(updater, undo = false) {
    const previous = currentActions.current;
    if (!undo) undoPoints.current.push(previous.length);
    const next = updater(previous);
    currentActions.current = next;
    setActions(next);
    setSelectedRosterIds(new Set());
    enqueueSave(next);
  }

  function undoLast() {
    let length = undoPoints.current.pop() ?? actions.length - 1;
    const group = actions[length]?.batchId;
    while (group && length > 0 && actions[length-1].batchId === group) length--;
    commitActions(prev => prev.slice(0,length), true);
  }

  async function handleReloadLatest() {
    if (!draft?.id) return;
    try {
      const fresh = await fetchDraftById(draft.id);
      revisionRef.current = fresh.draft.revision;
      currentActions.current = fresh.draft.decisions || [];
      undoPoints.current = [];
      setActions(Array.isArray(fresh.draft.decisions) ? fresh.draft.decisions : []);
      onDraftUpdated?.(fresh.draft, fresh.review);
      setSaveState('saved');
      setSaveError('');
      notify?.('โหลดฉบับร่างล่าสุดจากเซิร์ฟเวอร์แล้ว');
    } catch (error) {
      notify?.(error?.message || 'โหลดฉบับร่างไม่สำเร็จ');
    }
  }

  // Remaining unmatched rows (for manual search-to-pair dropdowns)
  const unmatchedRosterRows = useMemo(() => {
    const out = [];
    for (const c of localReview.cases) {
      if (!c.resolved && c.kind === 'unmatched' && c.rosterIds.length === 1 && c.awardIds.length === 0) {
        const row = rosterById.get(c.rosterIds[0]);
        if (row) out.push(row);
      }
    }
    return out;
  }, [localReview.cases, rosterById]);

  const unmatchedAwardRows = useMemo(() => {
    const out = [];
    for (const c of localReview.cases) {
      if (!c.resolved && c.kind === 'unmatched' && c.awardIds.length === 1 && c.rosterIds.length === 0) {
        const row = awardById.get(c.awardIds[0]);
        if (row) out.push(row);
      }
    }
    return out;
  }, [localReview.cases, awardById]);

  const unresolvedCount = localReview.issues.length;

  // Group counts for filter tabs
  const counts = useMemo(() => {
    const map = { all: 0, conflict: 0, duplicate: 0, suggested: 0, unmatched: 0, exact: 0 };
    for (const c of localReview.cases) {
      if (c.resolved && c.kind !== 'exact') continue;
      map.all += 1;
      if (Object.hasOwn(map, c.kind)) map[c.kind] += 1;
    }
    return map;
  }, [localReview.cases]);

  const filteredCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localReview.cases.filter((c) => {
      if (c.resolved && c.kind !== 'exact') return false;
      if (activeTab !== 'all' && activeTab !== 'entries' && c.kind !== activeTab) return false;
      if (!q) return true;
      const rows = [
        ...c.rosterIds.map((id) => rosterById.get(id)),
        ...c.awardIds.map((id) => awardById.get(id)),
      ].filter(Boolean);
      return rows.some((r) =>
        String(r.no || '').toLowerCase().includes(q)
        || String(r.name || '').toLowerCase().includes(q)
        || String(r.school || '').toLowerCase().includes(q)
        || String(r.grade || '').toLowerCase().includes(q)
        || String(r.award || '').toLowerCase().includes(q));
    });
  }, [localReview.cases, activeTab, search, rosterById, awardById]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localReview.entries.filter((e) => {
      if (!q) return true;
      return String(e.no || '').toLowerCase().includes(q)
        || String(e.name || '').toLowerCase().includes(q)
        || String(e.school || '').toLowerCase().includes(q)
        || String(e.grade || '').toLowerCase().includes(q)
        || String(e.award || '').toLowerCase().includes(q);
    });
  }, [localReview.entries, search]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, search]);

  const bulkRows = useMemo(()=>filteredCases.map(c=>bulkCandidate(c,rosterById,awardById)).filter(Boolean),
    [filteredCases,rosterById,awardById]);
  const selectable = new Map(bulkRows.map(row=>[row.id,row]));
  function selector(item) {
    const pair = selectable.get(item.id);
    if (!pair) return null;
    const row = pair.r || pair.a;
    return <input type="checkbox" aria-label={`เลือก ${row.no} ${row.name}`} checked={selectedRosterIds.has(item.id)}
      onChange={()=>setSelectedRosterIds(prev=>{
        const next = new Set(prev);
        if (!next.delete(item.id)) next.add(item.id);
        return next;
      })}/>;
  }

  const totalItems = activeTab === 'entries' ? filteredEntries.length : filteredCases.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageCases = filteredCases.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const pageEntries = filteredEntries.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Action helpers
  function applyPair(rosterId, awardId, prefer = 'roster', overrides = null, awardOverride = '', reason = '') {
    commitActions((prev) => [
      ...prev,
      {
        op: 'pair',
        rosterId,
        awardId,
        prefer,
        ...(overrides ? { fields: overrides } : {}),
        ...(awardOverride ? { awardOverride } : {}),
        ...(reason ? { reason } : {}),
      },
    ]);
    setExpandedCaseId('');
  }

  function applyRejectPair(rosterId, awardId) {
    commitActions((prev) => [...prev, { op: 'rejectPair', rosterId, awardId }]);
  }

  function applySeparate(side, rowIds) {
    commitActions((prev) => [...prev, { op: 'separate', side, rowIds }]);
  }

  function applyStatus(rosterId, status) {
    commitActions((prev) => [...prev, { op: 'status', rosterId, status }]);
  }

  function applySpecial(awardId, reason) {
    const trimmed = String(reason || '').trim();
    if (!trimmed) {
      notify?.('กรุณาระบุเหตุผลก่อนเพิ่มเป็นกรณีพิเศษ');
      return;
    }
    commitActions((prev) => [...prev, { op: 'special', awardId, reason: trimmed }]);
  }

  function applyExclude(rowId, reason) {
    const trimmed = String(reason || '').trim();
    if (!trimmed) {
      notify?.('กรุณาระบุเหตุผลก่อนตัดรายการออก');
      return;
    }
    commitActions((prev) => [...prev, { op: 'exclude', rowId, reason: trimmed }]);
  }

  function saveEntryEdit(event) {
    event.preventDefault();
    if (!editingEntry) return;
    const trimmedReason = String(editingEntry.reason || '').trim();
    if (!trimmedReason) {
      notify?.('กรุณาระบุเหตุผลการแก้ไขข้อมูล');
      return;
    }
    commitActions((prev) => [
      ...prev,
      {
        op: 'edit',
        personId: editingEntry.personId,
        values: {
          no: editingEntry.no,
          name: editingEntry.name,
          school: editingEntry.school,
          grade: editingEntry.grade,
          format: editingEntry.format,
          center: editingEntry.center,
          status: editingEntry.status,
          ...(editingEntry.status === 'awarded' ? {award: editingEntry.award} : {}),
        },
        reason: trimmedReason,
      },
    ]);
    setEditingEntry(null);
    notify?.('บันทึกการแก้ไขข้อมูลรายคนแล้ว');
  }

  async function handleExportExcel() {
    await exportCheckedResultsWorkbook({
      entries: localReview.entries,
      competitionId: draft.competitionId,
      roundType: draft.roundType,
      roundTitle: draft.roundTitle,
      year: draft.year,
    });
    notify?.('ดาวน์โหลดไฟล์ Excel ที่ตรวจแล้วเรียบร้อย');
  }

  function renderSideDetails(label, row, diffs) {
    if (!row) return null;
    const mark = (field, value) => (
      diffs.has(field)
        ? <span className="res-diff-mark">{value || '—'}</span>
        : <span>{value || '—'}</span>
    );
    return (
      <div className="res-side-box">
        <h4>{label} · แถว {row.line}</h4>
        <div>เลขสอบ: <span className="res-mono">{mark('no', row.no)}</span></div>
        <div>ชื่อ-นามสกุล: {mark('name', row.name)}</div>
        <div>โรงเรียน: {mark('school', row.school)}</div>
        <div>ระดับชั้น: {mark('grade', row.grade)}</div>
        {row.award ? <div>รางวัล: <strong>{row.award}</strong></div> : null}
        {row.format ? <div>รูปแบบสอบ: {row.format}</div> : null}
        {row.center ? <div>ศูนย์สอบ: {row.center}</div> : null}
      </div>
    );
  }

  return (
    <div className="res-flow">
      <section className="res-card">
        <div className="res-toolbar">
          <div>
            <h2 style={{ margin: 0, fontSize: 18 }}>
              ขั้นตอนที่ 2–3 · ตรวจสอบและจับคู่ผลสอบ
            </h2>
            <small style={{ color: '#486581' }}>
              {draft.roundTitle} · ไฟล์รางวัล: {draft.coverage === 'winners' ? 'เฉพาะผู้ได้รางวัล (winners)' : 'ครบทุกคน (all)'}
            </small>
          </div>
          <div className="res-actions-row">
            <span
              className={`res-pill ${unresolvedCount === 0 ? 'is-exact' : 'is-conflict'}`}
              data-testid="unresolved-counter"
            >
              รอตรวจสอบ {unresolvedCount}
            </span>
            <span
              className={`res-pill ${saveState === 'saved' ? 'is-exact' : saveState === 'conflict' || saveState === 'error' ? 'is-conflict' : 'is-suggested'}`}
              role="status"
              data-testid="save-status"
            >
              {saveState === 'saving'
                ? 'กำลังบันทึก...'
                : saveState === 'saved'
                  ? 'บันทึกแล้ว'
                  : saveState === 'conflict'
                    ? 'ข้อมูลขัดแย้ง (409)'
                    : saveState === 'error'
                      ? 'บันทึกไม่สำเร็จ'
                      : 'ยังไม่ได้บันทึก'}
            </span>
            <Button variant="outline" onClick={() => enqueueSave(actions)} disabled={saveState === 'saving'}>
              บันทึกฉบับร่าง
            </Button>
            <Button variant="outline" onClick={handleExportExcel}>
              ส่งออก Excel ที่ตรวจแล้ว
            </Button>
            <Button variant="outline" disabled={!actions.length || saveState==='saving'} onClick={undoLast}>ย้อนการแก้ไขล่าสุด</Button>
            <Button onClick={onGoSummary} disabled={saveState!=='saved'}>
              ไปสรุปและประกาศผล →
            </Button>
          </div>
        </div>

        {saveState === 'conflict' ? (
          <div className="res-banner is-danger" role="alert">
            <span>{saveError}</span>
            <Button variant="outline" onClick={handleReloadLatest}>โหลดข้อมูลล่าสุด</Button>
          </div>
        ) : saveError ? (
          <div className="res-banner is-danger" role="alert">{saveError}</div>
        ) : null}

        {activeTab !== 'entries' && <ResultBulk rows={bulkRows} selected={selectedRosterIds} select={setSelectedRosterIds}
          draft={draft} actions={actions} apply={batch=>{
            const batchId = crypto.randomUUID();
            commitActions(prev=>[...prev,...batch.map(action=>({...action,batchId}))]);
          }}/>}
        <div className="res-toolbar">
          <div className="res-tabs" role="tablist" aria-label="กลุ่มรายการตรวจสอบ">
            {[
              ['all', `ทั้งหมด (${counts.all})`],
              ['conflict', `ขัดแย้ง (${counts.conflict})`],
              ['duplicate', `ซ้ำ (${counts.duplicate})`],
              ['suggested', `ใกล้เคียง (${counts.suggested})`],
              ['unmatched', `พบฝั่งเดียว (${counts.unmatched})`],
              ['exact', `ตรงกัน (${counts.exact})`],
              ['entries', `รายการที่ตรวจแล้ว (${localReview.entries.length})`],
            ].map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                className={`res-tab${activeTab === tabId ? ' is-active' : ''}`}
                onClick={() => setActiveTab(tabId)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="res-field" style={{ minWidth: 220 }}>
            <input
              type="search"
              aria-label="ค้นหาเลขสอบ ชื่อ โรงเรียน หรือระดับชั้น"
              placeholder="ค้นหาเลขสอบ ชื่อ โรงเรียน..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      </section>

      {activeTab === 'entries' ? (
        <section className="res-card">
          <div className="res-table-scroll">
            <table className="res-table">
              <thead>
                <tr>
                  <th>เลขสอบ</th>
                  <th>ชื่อ-นามสกุล</th>
                  <th>โรงเรียน</th>
                  <th>ระดับชั้น</th>
                  <th>รางวัล / สถานะ</th>
                  <th>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {pageEntries.map((entry) => (
                  <tr key={entry.personId}>
                    <td className="res-mono">{entry.no}</td>
                    <td>
                      <strong>{entry.name}</strong>
                      {entry.special ? <span className="res-pill is-suggested" style={{ marginLeft: 6 }}>พิเศษ</span> : null}
                      {entry.edited ? <span className="res-pill is-unmatched" style={{ marginLeft: 6 }}>แก้ไขแล้ว</span> : null}
                    </td>
                    <td>{entry.school}</td>
                    <td>{entry.grade}</td>
                    <td>
                      {entry.status === 'awarded'
                        ? <strong>{entry.award}</strong>
                        : <span className="res-pill is-neutral">{RESULT_STATUS_LABELS[entry.status] || entry.status}</span>}
                    </td>
                    <td>
                      <Button
                        variant="outline"
                        onClick={() => setEditingEntry({
                          personId: entry.personId,
                          no: entry.no,
                          name: entry.name,
                          school: entry.school,
                          grade: entry.grade,
                          format: entry.format || '',
                          center: entry.center || '',
                          status: entry.status,
                          award: entry.award || '',
                          reason: '',
                        })}
                      >
                        แก้ไข
                      </Button>
                    </td>
                  </tr>
                ))}
                {pageEntries.length === 0 ? (
                  <tr><td colSpan={6} style={{ textAlign: 'center', color: '#486581', padding: 24 }}>ไม่พบรายการที่ตรงกับคำค้นหา</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="res-flow">
          {pageCases.length === 0 ? (
            <section className="res-card" style={{ textAlign: 'center', padding: 28 }}>
              <strong>ไม่มีรายการในหมวดนี้</strong>
              <small style={{ color: '#486581' }}>
                {unresolvedCount === 0
                  ? 'ตรวจครบทุกรายการแล้ว สามารถไปขั้นตอนสรุปและประกาศผลได้ทันที'
                  : 'ลองเลือกแท็บอื่นหรือล้างคำค้นหา'}
              </small>
            </section>
          ) : pageCases.map((item) => {
            const diffs = fieldDiffSet(item);
            const rosterRows = item.rosterIds.map((id) => rosterById.get(id)).filter(Boolean);
            const awardRows = item.awardIds.map((id) => awardById.get(id)).filter(Boolean);
            const isExpanded = expandedCaseId === item.id;
            const reasonText = reasonInputs[item.id] || '';

            if (item.kind === 'exact') {
              const r = rosterRows[0];
              const a = awardRows[0];
              return (
                <article className="res-case-card" key={item.id}>
                  <div className="res-toolbar">
                    <div className="res-actions-row">
                      {selector(item)}<span className="res-pill is-exact">ตรงกัน</span>
                      <span className="res-mono">{r?.no}</span>
                      <strong>{r?.name}</strong>
                      <span style={{ color: '#486581' }}>{r?.school} · {r?.grade}</span>
                      <strong style={{ color: '#103b73' }}>{a?.award}</strong>
                    </div>
                  </div>
                </article>
              );
            }

            if (item.kind === 'conflict' || item.kind === 'suggested') {
              const r = rosterRows[0];
              const a = awardRows[0];
              const currentCustom = customFields[item.id] || {
                no: r?.no || a?.no || '',
                name: r?.name || a?.name || '',
                school: r?.school || a?.school || '',
                grade: r?.grade || a?.grade || '',
                awardOverride: '',
                reason: '',
              };
              return (
                <article className="res-case-card" key={item.id} data-case-kind={item.kind}>
                  <div className="res-toolbar">
                    <div className="res-actions-row">
                      {selector(item)}<span className={`res-pill is-${item.kind}`}>{KIND_LABELS[item.kind]}</span>
                      <strong>{item.reasons?.[0] || 'ข้อมูลสองฝั่งต่างกัน'}</strong>
                    </div>
                  </div>
                  <div className="res-compare-grid">
                    {renderSideDetails('ไฟล์รายชื่อ (Roster)', r, diffs)}
                    {renderSideDetails('ไฟล์ผลรางวัล (Awards)', a, diffs)}
                  </div>
                  <div className="res-actions-row">
                    <Button onClick={() => applyPair(r.id, a.id, 'roster')}>
                      ใช้ข้อมูลจากไฟล์รายชื่อ
                    </Button>
                    <Button variant="outline" onClick={() => applyPair(r.id, a.id, 'awards')}>
                      ใช้ข้อมูลจากไฟล์ผลรางวัล
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setExpandedCaseId(isExpanded ? '' : item.id);
                        if (!customFields[item.id]) {
                          setCustomFields((curr) => ({ ...curr, [item.id]: currentCustom }));
                        }
                      }}
                    >
                      เลือกทีละช่อง
                    </Button>
                    <Button variant="outline" onClick={() => applyRejectPair(r.id, a.id)}>
                      คนละคน (แยกคู่)
                    </Button>
                  </div>
                  {isExpanded ? (
                    <div className="res-side-box" style={{ background: '#ffffff' }}>
                      <div className="res-grid-2">
                        <div className="res-field">
                          <label>เลขประจำตัวสอบ</label>
                          <input
                            type="text"
                            value={currentCustom.no}
                            onChange={(e) => setCustomFields((c) => ({ ...c, [item.id]: { ...currentCustom, no: e.target.value } }))}
                          />
                        </div>
                        <div className="res-field">
                          <label>ชื่อ-นามสกุล</label>
                          <input
                            type="text"
                            value={currentCustom.name}
                            onChange={(e) => setCustomFields((c) => ({ ...c, [item.id]: { ...currentCustom, name: e.target.value } }))}
                          />
                        </div>
                        <div className="res-field">
                          <label>โรงเรียน</label>
                          <input
                            type="text"
                            value={currentCustom.school}
                            onChange={(e) => setCustomFields((c) => ({ ...c, [item.id]: { ...currentCustom, school: e.target.value } }))}
                          />
                        </div>
                        <div className="res-field">
                          <label>ระดับชั้น</label>
                          <input
                            type="text"
                            value={currentCustom.grade}
                            onChange={(e) => setCustomFields((c) => ({ ...c, [item.id]: { ...currentCustom, grade: e.target.value } }))}
                          />
                        </div>
                        <div className="res-field">
                          <label>เปลี่ยนรางวัล (เว้นว่างหากใช้ {a?.award})</label>
                          <input
                            type="text"
                            placeholder={a?.award || ''}
                            value={currentCustom.awardOverride}
                            onChange={(e) => setCustomFields((c) => ({ ...c, [item.id]: { ...currentCustom, awardOverride: e.target.value } }))}
                          />
                        </div>
                        <div className="res-field">
                          <label>เหตุผล {currentCustom.awardOverride ? '*' : '(ไม่บังคับ)'}</label>
                          <input
                            type="text"
                            value={currentCustom.reason}
                            onChange={(e) => setCustomFields((c) => ({ ...c, [item.id]: { ...currentCustom, reason: e.target.value } }))}
                          />
                        </div>
                      </div>
                      <div className="res-actions-row">
                        <Button
                          onClick={() => {
                            if (currentCustom.awardOverride.trim() && !currentCustom.reason.trim()) {
                              notify?.('การแก้รางวัลต้องระบุเหตุผล');
                              return;
                            }
                            applyPair(
                              r.id,
                              a.id,
                              'roster',
                              {
                                no: currentCustom.no,
                                name: currentCustom.name,
                                school: currentCustom.school,
                                grade: currentCustom.grade,
                              },
                              currentCustom.awardOverride.trim(),
                              currentCustom.reason.trim(),
                            );
                          }}
                        >
                          ยืนยันจับคู่ด้วยค่าที่กำหนด
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            }

            if (item.kind === 'duplicate') {
              const dupSide = rosterRows.length > 1 ? 'roster' : 'awards';
              const dupRows = dupSide === 'roster' ? rosterRows : awardRows;
              return (
                <article className="res-case-card" key={item.id} data-case-kind="duplicate">
                  <div className="res-toolbar">
                    <div className="res-actions-row">
                      <span className="res-pill is-duplicate">ซ้ำ</span>
                      <strong>{item.reasons?.[0] || 'พบเลขประจำตัวสอบซ้ำในไฟล์เดียวกัน'}</strong>
                    </div>
                    <Button onClick={() => applySeparate(dupSide, dupRows.map((r) => r.id))}>
                      แยกเป็นคนละคน (ดำเนินการรายแถว)
                    </Button>
                  </div>
                  <div className="res-grid-2">
                    {dupRows.map((row) => (
                      <div className="res-side-box" key={row.id}>
                        <h4>{dupSide === 'roster' ? 'รายชื่อ' : 'ผลรางวัล'} · แถว {row.line}</h4>
                        <div>เลขสอบ: <span className="res-mono">{row.no}</span></div>
                        <div>ชื่อ: {row.name}</div>
                        <div>โรงเรียน: {row.school} · ชั้น: {row.grade}</div>
                        {row.award ? <div>รางวัล: <strong>{row.award}</strong></div> : null}
                        <div className="res-actions-row">
                          <input
                            type="text"
                            placeholder="เหตุผลหากตัดแถวซ้ำนี้ออก..."
                            value={reasonInputs[row.id] || ''}
                            onChange={(e) => setReasonInputs((c) => ({ ...c, [row.id]: e.target.value }))}
                            style={{ flex: 1, minHeight: 34, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                          />
                          <Button variant="outline" onClick={() => applyExclude(row.id, reasonInputs[row.id])}>
                            ตัดแถวนี้ออก
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              );
            }

            // Unmatched single-side case
            const isRosterOnly = rosterRows.length > 0 && awardRows.length === 0;
            const singleRow = isRosterOnly ? rosterRows[0] : awardRows[0];
            if (!singleRow) return null;

            return (
              <article className="res-case-card" key={item.id} data-case-kind="unmatched">
                <div className="res-toolbar">
                  <div className="res-actions-row">
                    {selector(item)}
                    <span className="res-pill is-unmatched">
                      {isRosterOnly ? 'พบเฉพาะรายชื่อ' : 'พบเฉพาะไฟล์รางวัล'}
                    </span>
                    <span className="res-mono">{singleRow.no}</span>
                    <strong>{singleRow.name}</strong>
                    <span style={{ color: '#486581' }}>
                      {singleRow.school} · {singleRow.grade}
                      {singleRow.award ? ` · รางวัล: ${singleRow.award}` : ''}
                    </span>
                  </div>
                </div>

                {isRosterOnly ? (
                  <div className="res-actions-row">
                    <Button variant="outline" onClick={() => applyStatus(singleRow.id, 'no_award')}>
                      ไม่ได้รับรางวัล
                    </Button>
                    <Button variant="outline" onClick={() => applyStatus(singleRow.id, 'absent')}>
                      ขาดสอบ
                    </Button>
                    <Button variant="outline" onClick={() => applyStatus(singleRow.id, 'pending')}>
                      รอผลตรวจสอบ
                    </Button>
                    {unmatchedAwardRows.length > 0 ? (
                      <>
                        <select
                          aria-label={`จับคู่ ${singleRow.no} กับไฟล์รางวัล`}
                          value={manualPairTargets[item.id] || ''}
                          onChange={(e) => setManualPairTargets((c) => ({ ...c, [item.id]: e.target.value }))}
                          style={{ minHeight: 36, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                        >
                          <option value="">จับคู่กับแถวรางวัล...</option>
                          {unmatchedAwardRows.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.no} · {a.name || '(ไม่มีชื่อ)'} · {a.award}
                            </option>
                          ))}
                        </select>
                        <Button
                          disabled={!manualPairTargets[item.id]}
                          onClick={() => applyPair(singleRow.id, manualPairTargets[item.id], 'roster')}
                        >
                          จับคู่
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <div className="res-actions-row">
                    {unmatchedRosterRows.length > 0 ? (
                      <>
                        <select
                          aria-label={`จับคู่รางวัล ${singleRow.no} กับรายชื่อ`}
                          value={manualPairTargets[item.id] || ''}
                          onChange={(e) => setManualPairTargets((c) => ({ ...c, [item.id]: e.target.value }))}
                          style={{ minHeight: 36, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                        >
                          <option value="">จับคู่กับรายชื่อ...</option>
                          {unmatchedRosterRows.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.no} · {r.name} · {r.grade}
                            </option>
                          ))}
                        </select>
                        <Button
                          disabled={!manualPairTargets[item.id]}
                          onClick={() => applyPair(manualPairTargets[item.id], singleRow.id, 'roster')}
                        >
                          จับคู่
                        </Button>
                      </>
                    ) : null}
                    <input
                      type="text"
                      placeholder="เหตุผล (เช่น Walk-in หน้าห้องสอบ)..."
                      value={reasonText}
                      onChange={(e) => setReasonInputs((c) => ({ ...c, [item.id]: e.target.value }))}
                      style={{ minWidth: 200, minHeight: 36, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                    />
                    <Button onClick={() => applySpecial(singleRow.id, reasonText)}>
                      เพิ่มเป็นกรณีพิเศษ
                    </Button>
                    <Button variant="outline" onClick={() => applyExclude(singleRow.id, reasonText)}>
                      ตัดออก
                    </Button>
                  </div>
                )}

                {isRosterOnly ? (
                  <div className="res-actions-row">
                    <input
                      type="text"
                      placeholder="เหตุผลหากต้องการตัดรายการนี้ออก..."
                      value={reasonText}
                      onChange={(e) => setReasonInputs((c) => ({ ...c, [item.id]: e.target.value }))}
                      style={{ minWidth: 220, minHeight: 34, padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                    />
                    <Button variant="outline" onClick={() => applyExclude(singleRow.id, reasonText)}>
                      ตัดออก
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {totalPages > 1 ? (
        <div className="res-toolbar">
          <small style={{ color: '#486581' }}>
            หน้า {safePage} / {totalPages} (ทั้งหมด {totalItems.toLocaleString()} รายการ)
          </small>
          <div className="res-actions-row">
            <Button variant="outline" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              ← ก่อนหน้า
            </Button>
            <Button variant="outline" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              ถัดไป →
            </Button>
          </div>
        </div>
      ) : null}

      <div className="res-toolbar">
        <Button variant="outline" onClick={onBackToImport}>← กลับขั้นตอนนำเข้าไฟล์</Button>
        <Button onClick={onGoSummary}>ไปขั้นตอนสรุปและประกาศผล →</Button>
      </div>

      {editingEntry ? (
        <div className="res-modal-backdrop" role="dialog" aria-modal="true" aria-label="แก้ไขผลสอบรายคน">
          <form className="res-modal" onSubmit={saveEntryEdit}>
            <h3 style={{ margin: 0 }}>แก้ไขข้อมูลผลสอบรายคน</h3>
            <div className="res-grid-2">
              <div className="res-field">
                <label>เลขประจำตัวสอบ</label>
                <input type="text" value={editingEntry.no} onChange={(e) => setEditingEntry((c) => ({ ...c, no: e.target.value }))} required />
              </div>
              <div className="res-field">
                <label>ชื่อ-นามสกุล</label>
                <input type="text" value={editingEntry.name} onChange={(e) => setEditingEntry((c) => ({ ...c, name: e.target.value }))} required />
              </div>
              <div className="res-field">
                <label>โรงเรียน</label>
                <input type="text" value={editingEntry.school} onChange={(e) => setEditingEntry((c) => ({ ...c, school: e.target.value }))} required />
              </div>
              <div className="res-field">
                <label>ระดับชั้น</label>
                <input type="text" value={editingEntry.grade} onChange={(e) => setEditingEntry((c) => ({ ...c, grade: e.target.value }))} required />
              </div>
              <div className="res-field">
                <label>สถานะ</label>
                <select value={editingEntry.status} onChange={(e) => setEditingEntry((c) => ({ ...c, status: e.target.value }))}>
                  <option value="awarded">ได้รับรางวัล</option>
                  <option value="no_award">ไม่ได้รับรางวัล</option>
                  <option value="absent">ขาดสอบ</option>
                  <option value="pending">รอผลตรวจสอบ</option>
                </select>
              </div>
              {editingEntry.status === 'awarded' ? (
                <div className="res-field">
                  <label>รางวัล</label>
                  <input type="text" value={editingEntry.award} onChange={(e) => setEditingEntry((c) => ({ ...c, award: e.target.value }))} required />
                </div>
              ) : null}
            </div>
            <div className="res-field">
              <label>เหตุผลการแก้ไข *</label>
              <input
                type="text"
                placeholder="เช่น สะกดชื่อผิดตามใบคำร้อง / แก้คะแนนตามคณะกรรมการ"
                value={editingEntry.reason}
                onChange={(e) => setEditingEntry((c) => ({ ...c, reason: e.target.value }))}
                required
              />
            </div>
            <div className="res-actions-row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="outline" onClick={() => setEditingEntry(null)}>ยกเลิก</Button>
              <Button type="submit">บันทึกการแก้ไข</Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
