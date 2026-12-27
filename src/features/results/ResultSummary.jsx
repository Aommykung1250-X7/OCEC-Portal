import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Icon } from '../../components/ui/index.jsx';
import { PublicResultCard } from './ResultsPages.jsx';
import {
  exportCheckedResultsWorkbook,
  fetchDraftSummary,
  patchDraft,
  publishResultDraft,
} from './resultDraftApi.js';

export function ResultSummary({
  draft,
  examCatalog = [],
  competitionCatalog = [],
  onDraftUpdated,
  onPublished,
  onBackToReview,
  notify,
}) {
  const [summaryData, setSummaryData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [publishReason, setPublishReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [ackReasons, setAckReasons] = useState({});
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [previewPersonId, setPreviewPersonId] = useState('');
  const [savingContinuity, setSavingContinuity] = useState(false);

  const loadSummary = useCallback(async () => {
    if (!draft?.id) return;
    setLoading(true);
    setLoadError('');
    try {
      const data = await fetchDraftSummary(draft.id);
      setSummaryData(data);
      const firstVisible = (data.entries || []).find((e) => e.status !== 'pending' && e.status !== 'excluded');
      setPreviewPersonId((curr) => curr || firstVisible?.personId || '');
    } catch (error) {
      setLoadError(error?.message || 'โหลดสรุปผลสอบก่อนประกาศไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [draft?.id]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, draft?.revision]);

  const visibleEntries = useMemo(
    () => (summaryData?.entries || []).filter((e) => e.status !== 'pending' && e.status !== 'excluded'),
    [summaryData?.entries],
  );

  const previewEntry = useMemo(
    () => visibleEntries.find((e) => e.personId === previewPersonId) || visibleEntries[0] || null,
    [visibleEntries, previewPersonId],
  );

  const previewCardItem = useMemo(() => {
    if (!previewEntry || !draft) return null;
    const comp = competitionCatalog.find((c) => c.id === draft.competitionId);
    return {
      personId: previewEntry.personId,
      targetId: draft.roundId,
      competitionId: draft.competitionId,
      competitionTitle: draft.roundTitle,
      shortName: draft.competitionShort || comp?.short || draft.competitionId?.toUpperCase(),
      roundType: draft.roundType,
      round: draft.roundType,
      year: draft.year,
      candidateNo: previewEntry.no,
      examNumber: previewEntry.no,
      candidateName: previewEntry.name,
      grade: previewEntry.grade,
      schoolName: previewEntry.school,
      status: previewEntry.status,
      award: previewEntry.status === 'awarded' ? previewEntry.award : '',
      eligibleForFinal: Boolean(previewEntry.eligibleForNext),
      versioned: true,
    };
  }, [previewEntry, draft, competitionCatalog]);

  async function resolveContinuityConflict(conflict, samePerson) {
    if (!draft?.id || !summaryData) return;
    setSavingContinuity(true);
    setPublishError('');
    try {
      const existingLinks = Array.isArray(summaryData.draft?.continuityLinks)
        ? summaryData.draft.continuityLinks
        : (Array.isArray(draft.continuityLinks) ? draft.continuityLinks : []);
      const filtered = existingLinks.filter(
        (l) => l.newPersonId !== conflict.newPersonId,
      );
      const nextLinks = [
        ...filtered,
        {
          newPersonId: conflict.newPersonId,
          oldPersonId: conflict.oldPersonId,
          decision: samePerson ? 'same_person' : 'new_person',
        },
      ];
      const patched = await patchDraft(draft.id, {
        revision: summaryData.draft.revision,
        continuityLinks: nextLinks,
      });
      onDraftUpdated?.(patched.draft, patched.review);
      await loadSummary();
      notify?.(samePerson ? 'ยืนยันว่าเป็นคนเดิมแล้ว' : 'ยืนยันว่าเป็นคนใหม่ (ไม่รับสิทธิ์เดิม) แล้ว');
    } catch (error) {
      setPublishError(error?.message || 'บันทึกการยืนยันความต่อเนื่องไม่สำเร็จ');
    } finally {
      setSavingContinuity(false);
    }
  }

  const requiresReason = Boolean(
    summaryData?.previous
    || (summaryData?.counts?.edited || 0) > 0,
  );
  const claimedImpacts = useMemo(
    () => (summaryData?.rightsImpact || []).filter((item) => item.requiresAck),
    [summaryData?.rightsImpact],
  );
  const missingClaimedAck = claimedImpacts.some((item) => !String(ackReasons[item.rightId] || '').trim());
  const issueCount = summaryData?.issues?.length || 0;
  const cutoverBlocked = (summaryData?.cutover?.blockers?.length || 0) > 0;
  const canClickPublish = Boolean(
    summaryData?.canPublish
    && issueCount === 0
    && !cutoverBlocked
    && confirmed
    && (!requiresReason || publishReason.trim().length > 0)
    && !missingClaimedAck
    && !publishing,
  );

  async function handlePublish() {
    if (!canClickPublish || !summaryData) return;
    setPublishing(true);
    setPublishError('');
    try {
      const ack = claimedImpacts.map((item) => ({
        rightId: item.rightId,
        reason: String(ackReasons[item.rightId] || '').trim(),
      }));
      const res = await publishResultDraft(draft.id, {
        revision: summaryData.draft.revision,
        confirm: true,
        ...(publishReason.trim() ? { reason: publishReason.trim() } : {}),
        ...(ack.length ? { ack } : {}),
      });
      notify?.(`ประกาศผลสอบฉบับที่ ${res.version.number} เรียบร้อยแล้ว`);
      onPublished?.(res.version);
    } catch (error) {
      setPublishError(error?.message || 'ประกาศผลสอบไม่สำเร็จ');
      if (error?.code === 'STALE_VERSION' || error?.code === 'REVISION_CONFLICT') {
        await loadSummary();
      }
    } finally {
      setPublishing(false);
    }
  }

  if (loading) {
    return (
      <section className="res-card">
        <p role="status" style={{ margin: 0 }}>กำลังคำนวณสรุปผลสอบและตรวจสอบสิทธิ์รอบถัดไป...</p>
      </section>
    );
  }

  if (loadError || !summaryData) {
    return (
      <section className="res-card">
        <div className="res-banner is-danger" role="alert">{loadError || 'ไม่พบข้อมูลสรุปผลสอบ'}</div>
        <div className="res-actions-row">
          <Button variant="outline" onClick={onBackToReview}>← กลับขั้นตอนตรวจสอบ</Button>
          <Button onClick={loadSummary}>ลองโหลดใหม่</Button>
        </div>
      </section>
    );
  }

  const {
    counts = {},
    changes = null,
    issues = [],
    continuityIssues = [],
    rightsImpact = [],
    previous = null,
    cutover = null,
    mode = 'publish',
  } = summaryData;

  return (
    <div className="res-flow">
      <section className="res-card">
        <div className="res-card-head">
          <div>
            <h2>ขั้นตอนที่ 4 · สรุป ตรวจสอบผลกระทบ และประกาศผลสอบ</h2>
            <small style={{ color: '#486581' }}>
              {draft.roundTitle}
              {previous ? ` · กำลังประกาศฉบับที่ ${previous.number + 1} (ต่อจากฉบับที่ ${previous.number})` : ' · ประกาศผลฉบับที่ 1'}
            </small>
          </div>
          <div className="res-actions-row">
            <Button variant="outline" onClick={onBackToReview}>← กลับไปแก้ไข</Button>
            <Button
              variant="outline"
              onClick={() => exportCheckedResultsWorkbook({
                entries: summaryData.entries,
                competitionId: draft.competitionId,
                roundType: draft.roundType,
                roundTitle: draft.roundTitle,
                year: draft.year,
              })}
            >
              ส่งออก Excel ที่ตรวจแล้ว
            </Button>
          </div>
        </div>

        {issueCount > 0 ? (
          <div className="res-banner is-danger" role="alert" data-testid="summary-issues-banner">
            <div>
              <strong>ข้อมูลที่ยังมีปัญหา {issueCount} รายการ — ไม่สามารถประกาศผลได้จนกว่าจะแก้ไขครบ</strong>
              <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                {issues.slice(0, 8).map((iss, idx) => (
                  <li key={idx}>{iss.message || iss.code}</li>
                ))}
                {issues.length > 8 ? <li>และอีก {issues.length - 8} รายการ...</li> : null}
              </ul>
            </div>
            <Button variant="outline" onClick={onBackToReview}>กลับไปจัดการรายการที่ค้าง</Button>
          </div>
        ) : (
          <div className="res-banner is-good" role="status">
            <strong>ข้อมูลที่ยังมีปัญหา 0 รายการ — พร้อมตรวจสอบและประกาศผล</strong>
          </div>
        )}

        {mode !== 'publish' ? (
          <div className="res-banner is-warn" role="status">
            โหมดระบบปัจจุบันคือ <strong>{mode}</strong> (ปิดการประกาศผลจริงชั่วคราวผ่าน RESULT_MODE)
          </div>
        ) : null}

        {cutoverBlocked ? (
          <div className="res-banner is-danger" role="alert">
            พบเงื่อนไขค้างจากผลสอบระบบเดิม ({cutover.blockers.join(', ')}) กรุณาตรวจสอบด้วย scripts/check-result-cutover.js ก่อนประกาศทับ
          </div>
        ) : null}

        <div className="res-grid-4">
          <div className="res-stat">
            <span>ผู้เข้าสอบจริง (ไม่รวมรอผล/ตัดออก)</span>
            <strong>{Number(counts.total || 0).toLocaleString()}</strong>
          </div>
          <div className="res-stat is-good">
            <span>ผ่านเกณฑ์รอบถัดไป</span>
            <strong>{Number(counts.eligible || 0).toLocaleString()}</strong>
          </div>
          <div className="res-stat">
            <span>ได้รับรางวัล / ไม่ได้รับรางวัล / ขาดสอบ</span>
            <strong>{counts.awarded || 0} / {counts.noAward || 0} / {counts.absent || 0}</strong>
          </div>
          <div className={`res-stat ${(counts.pending || 0) > 0 ? 'is-warn' : ''}`}>
            <span>รอผล (ซ่อนสาธารณะ) / ตัดออก</span>
            <strong>{counts.pending || 0} / {counts.excluded || 0}</strong>
          </div>
        </div>

        <div>
          <small style={{ color: '#486581', display: 'block', marginBottom: 8 }}>
            จำนวนตามรางวัล · แถวต้นทาง: รายชื่อ {counts.sourceRosterRows || 0} แถว / ผลรางวัล {counts.sourceAwardRows || 0} แถว
            · กรณีพิเศษ {counts.special || 0} · แก้ไขโดยแอดมิน {counts.edited || 0}
          </small>
          <div className="res-award-pills">
            {Object.entries(counts.byAward || {}).map(([award, count]) => (
              <span className="res-award-pill" key={award}>
                {award}: <strong>{Number(count || 0).toLocaleString()}</strong>
              </span>
            ))}
          </div>
        </div>
      </section>

      <p className="res-banner is-info">เมื่อประกาศ จะเชื่อมบัญชีรายบุคคลใหม่ {summaryData.autoOwners || 0} คน และเปิดให้ยืนยันแบบกลุ่ม {summaryData.schoolChecks || 0} คน แถวที่ไม่มีรหัสหรือยืนยันตัวตนไม่ได้ยังประกาศได้ ให้ตรวจเจ้าของในประวัติผลสอบ</p>
      {continuityIssues.length > 0 ? (
        <section className="res-card" data-testid="continuity-conflicts-panel">
          <div className="res-card-head">
            <h3>ตรวจสอบความต่อเนื่องข้ามเวอร์ชัน ({continuityIssues.length} รายการ)</h3>
          </div>
          {continuityIssues.map((conflict, idx) => (
            <div className="res-case-card" key={`${conflict.code}-${idx}`}>
              <div className="res-actions-row">
                <span className="res-pill is-conflict">{conflict.code}</span>
                <strong>{conflict.message}</strong>
              </div>
              <div className="res-compare-grid">
                <div className="res-side-box">
                  <h4>เวอร์ชันก่อนหน้า</h4>
                  <div>เลขสอบ: <span className="res-mono">{conflict.previousEntry?.no}</span></div>
                  <div>ชื่อ: {conflict.previousEntry?.name}</div>
                  <div>โรงเรียน: {conflict.previousEntry?.school} · ชั้น: {conflict.previousEntry?.grade}</div>
                </div>
                <div className="res-side-box">
                  <h4>ฉบับร่างใหม่</h4>
                  <div>เลขสอบ: <span className="res-mono">{conflict.nextEntry?.no}</span></div>
                  <div>ชื่อ: {conflict.nextEntry?.name}</div>
                  <div>โรงเรียน: {conflict.nextEntry?.school} · ชั้น: {conflict.nextEntry?.grade}</div>
                </div>
              </div>
              <div className="res-actions-row">
                <Button disabled={savingContinuity} onClick={() => resolveContinuityConflict(conflict, false)}>
                  ยืนยันเป็นคนใหม่ (ไม่รับสิทธิ์เดิม)
                </Button>
                <Button variant="outline" disabled={savingContinuity} onClick={() => resolveContinuityConflict(conflict, true)}>
                  ยืนยันเป็นคนเดิม (คงสิทธิ์และประวัติเดิม)
                </Button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {previous && changes ? (
        <section className="res-card">
          <div className="res-card-head">
            <h3>ความเปลี่ยนแปลงเทียบกับฉบับที่ {previous.number}</h3>
          </div>
          <div className="res-actions-row">
            <span className="res-pill is-exact">เพิ่มใหม่ {changes.added?.length || 0}</span>
            <span className="res-pill is-suggested">เปลี่ยนแปลง {changes.changed?.length || 0}</span>
            <span className="res-pill is-conflict">นำออก {changes.removed?.length || 0}</span>
          </div>
          {changes.changed?.length > 0 ? (
            <div className="res-table-scroll">
              <table className="res-table">
                <thead>
                  <tr>
                    <th>เลขสอบ</th>
                    <th>ชื่อเดิม → ใหม่</th>
                    <th>รางวัล/สถานะเดิม → ใหม่</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.changed.slice(0, 20).map((ch, idx) => (
                    <tr key={idx}>
                      <td className="res-mono">{ch.before.no} → {ch.after.no}</td>
                      <td>{ch.before.name} → {ch.after.name}</td>
                      <td>{ch.before.award || ch.before.status} → <strong>{ch.after.award || ch.after.status}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      {rightsImpact.length > 0 ? (
        <section className="res-card">
          <div className="res-card-head">
            <h3>ผลกระทบต่อสิทธิ์สมัครรอบถัดไป ({rightsImpact.length} รายการ)</h3>
          </div>
          {rightsImpact.map((impact, idx) => (
            <div className={`res-banner ${impact.requiresAck ? 'is-danger' : impact.kind === 'revoked' ? 'is-warn' : 'is-info'}`} key={`${impact.rightId || impact.personId}-${idx}`}>
              <div style={{ flex: 1 }}>
                <strong>{impact.message}</strong>
                {impact.state === 'claimed' && impact.before && (
                  <div>ใช้สิทธิ์แล้ว · {[impact.before.no, impact.before.name, impact.before.grade, impact.before.award].join(' · ')}
                    {' → '}{impact.after ? [impact.after.no, impact.after.name, impact.after.grade, impact.after.award].join(' · ') : 'ไม่มีสิทธิ์ในฉบับใหม่'}
                    {impact.claimedApplicationId && <div>ใบสมัครเดิม {impact.claimedApplicationId} จะคงอยู่</div>}
                  </div>
                )}
                {impact.requiresAck ? (
                  <div style={{ marginTop: 8 }}>
                    <small style={{ display: 'block', marginBottom: 4 }}>
                      ใบสมัครรอบถัดไปที่ส่งแล้วจะไม่ถูกยกเลิกอัตโนมัติ กรุณาระบุเหตุผลยืนยันก่อนประกาศผล:
                    </small>
                    <input
                      type="text"
                      placeholder="ระบุเหตุผลยืนยันคงใบสมัครเดิม..."
                      value={ackReasons[impact.rightId] || ''}
                      onChange={(e) => setAckReasons((c) => ({ ...c, [impact.rightId]: e.target.value }))}
                      style={{ width: '100%', minHeight: 38, padding: '6px 10px', borderRadius: 8, border: '1px solid #fca5a5' }}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {previewCardItem ? (
        <section className="res-card">
          <div className="res-card-head">
            <h3>ตัวอย่างการ์ดผลสอบที่ผู้เข้าสอบจะเห็นบนหน้าสาธารณะ</h3>
            <div className="res-field" style={{ minWidth: 240 }}>
              <select
                aria-label="เลือกผู้เข้าสอบสำหรับดูตัวอย่างการ์ด"
                value={previewEntry?.personId || ''}
                onChange={(e) => setPreviewPersonId(e.target.value)}
              >
                {visibleEntries.slice(0, 100).map((entry) => (
                  <option key={entry.personId} value={entry.personId}>
                    {entry.no} · {entry.name} ({entry.status === 'awarded' ? entry.award : entry.status})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ maxWidth: 640 }}>
            <PublicResultCard
              item={previewCardItem}
              examCatalog={examCatalog}
              competitionCatalog={competitionCatalog}
              backendEnabled={false}
              previewOnly
            />
          </div>
        </section>
      ) : null}

      <section className="res-card">
        <div className="res-card-head">
          <h3>ยืนยันการประกาศผลสอบ</h3>
        </div>
        <div className="res-field">
          <label htmlFor="publish-reason-input">
            เหตุผลการประกาศ / แก้ไขผลสอบ {requiresReason ? <span style={{ color: '#dc2626' }}>*</span> : '(ไม่บังคับสำหรับการประกาศครั้งแรก)'}
          </label>
          <input
            id="publish-reason-input"
            type="text"
            placeholder="เช่น ประกาศผลอย่างเป็นทางการจากคณะกรรมการ / แก้ไขคะแนนตามคำร้อง"
            value={publishReason}
            onChange={(e) => setPublishReason(e.target.value)}
          />
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 14 }}>
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          <span>ยืนยันว่าได้ตรวจสอบจำนวนผู้เข้าสอบ รางวัล สถานะ และผลกระทบต่อสิทธิ์รอบถัดไปเรียบร้อยแล้ว</span>
        </label>

        {publishError ? (
          <div className="res-banner is-danger" role="alert">{publishError}</div>
        ) : null}

        <div className="res-toolbar">
          <Button variant="outline" onClick={onBackToReview}>← กลับไปแก้ไข</Button>
          <Button
            disabled={!canClickPublish}
            onClick={handlePublish}
          >
            <Icon name="check" size={16} />
            <span>{publishing ? 'กำลังประกาศผลสอบ...' : 'ประกาศผลสอบ'}</span>
          </Button>
        </div>
      </section>
    </div>
  );
}
