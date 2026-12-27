import { rosterLinks, saveRosterLinks } from './resultRosterLinks.js';
import { cleanCellText } from '../shared/resultColumns.js';
import { review } from '../shared/resultDecisions.js';
import { normalizeResultGrade } from '../shared/resultMatching.js';
import { summarize } from '../shared/resultSummary.js';
import { getPool, transaction } from './db.js';
import { resolveContinuity } from './resultContinuity.js';
import { loadDraft } from './resultDrafts.js';
import { resultModeFor } from './resultMode.js';

function fail(message, statusCode = 400, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

function mapVersionEntry(row) {
  return {
    id: row.id,
    personId: row.person_id,
    no: row.exam_no,
    name: row.name,
    school: row.school,
    grade: row.grade,
    gradeSortOrder: row.grade_sort_order,
    ...(row.format ? { format: row.format } : {}),
    ...(row.center ? { center: row.center } : {}),
    ...(row.award ? { award: row.award } : {}),
    status: row.status,
    eligibleForNext: Boolean(row.eligible_for_next),
    sourceIds: Array.isArray(row.source_ids) ? row.source_ids : [],
    special: Boolean(row.special),
    edited: Boolean(row.edited),
    ...(row.edit_reason ? { editReason: row.edit_reason } : {}),
    ...(row.legacy_result_id ? { legacyResultId: row.legacy_result_id } : {}),
  };
}

export async function loadPublishedVersion(client, versionId) {
  const vRes = await client.query(
    `SELECT v.*, r.competition_id, r.year, r.round_type, r.title AS round_title,
            c.short_name AS competition_short, c.name AS competition_name,
            u.display_name AS published_by_name, u.email AS published_by_email
     FROM result_versions v
     JOIN exam_rounds r ON r.id = v.exam_round_id
     JOIN competitions c ON c.id = r.competition_id
     LEFT JOIN users u ON u.id = v.published_by
     WHERE v.id = $1`,
    [versionId],
  );
  if (!vRes.rowCount) return null;
  const v = vRes.rows[0];
  const eRes = await client.query(
    `SELECT * FROM result_entries
     WHERE version_id = $1
     ORDER BY grade_sort_order, name, exam_no`,
    [versionId],
  );
  return {
    id: v.id,
    roundId: v.exam_round_id,
    competitionId: v.competition_id,
    competitionShort: v.competition_short,
    competitionName: v.competition_name,
    roundTitle: v.round_title,
    year: v.year,
    roundType: v.round_type,
    number: v.version_number,
    previousId: v.previous_version_id || null,
    draftId: v.draft_id || null,
    summary: v.summary || {},
    diff: v.diff || {},
    reason: v.reason || '',
    actorId: v.published_by,
    actorName: v.published_by_name || '',
    actorEmail: v.published_by_email || '',
    publishedAt: v.published_at,
    entries: eRes.rows.map(mapVersionEntry),
  };
}

export async function loadCurrentHeadVersion(client, examRoundId, { lock = false } = {}) {
  const headRes = await client.query(
    `SELECT current_version_id FROM result_heads WHERE exam_round_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [examRoundId],
  );
  if (!headRes.rowCount) return null;
  return loadPublishedVersion(client, headRes.rows[0].current_version_id);
}

export async function hasResultHead(client, examRoundId) {
  const res = await client.query('SELECT 1 FROM result_heads WHERE exam_round_id = $1 LIMIT 1', [examRoundId]);
  return res.rowCount > 0;
}

export async function listVersionsForRound(examRoundId) {
  const pool = getPool();
  const [headRes, versionsRes] = await Promise.all([
    pool.query('SELECT current_version_id FROM result_heads WHERE exam_round_id = $1', [examRoundId]),
    pool.query(
      `SELECT v.id, v.exam_round_id, v.version_number, v.previous_version_id, v.draft_id,
              v.summary, v.diff, v.reason, v.published_by, v.published_at,
              u.display_name AS published_by_name, u.email AS published_by_email
       FROM result_versions v
       LEFT JOIN users u ON u.id = v.published_by
       WHERE v.exam_round_id = $1
       ORDER BY v.version_number DESC`,
      [examRoundId],
    ),
  ]);
  const currentVersionId = headRes.rows[0]?.current_version_id || null;
  const currentVersion = currentVersionId ? await loadPublishedVersion(pool, currentVersionId) : null;
  return {
    roundId: examRoundId,
    currentVersionId,
    currentVersion,
    versions: versionsRes.rows.map((v) => ({
      id: v.id,
      roundId: v.exam_round_id,
      number: v.version_number,
      previousId: v.previous_version_id || null,
      draftId: v.draft_id || null,
      summary: v.summary || {},
      diff: v.diff || {},
      reason: v.reason || '',
      actorId: v.published_by,
      actorName: v.published_by_name || '',
      actorEmail: v.published_by_email || '',
      publishedAt: v.published_at,
      isCurrent: v.id === currentVersionId,
    })),
  };
}

export async function cloneVersionToDraft(versionId, adminId) {
  return transaction(async (client) => {
    const version = await loadPublishedVersion(client, versionId);
    if (!version) throw fail('ไม่พบเวอร์ชันผลสอบที่ต้องการแก้ไข', 404);
    if (resultModeFor(version.roundId) === 'off') {
      throw fail('ระบบฉบับร่างผลสอบถูกปิดใช้งานสำหรับรอบนี้', 403, { code: 'RESULT_MODE_OFF' });
    }
    const inserted = await client.query(
      `INSERT INTO result_drafts(
         exam_round_id, coverage, status, revision, base_version_id,
         roster_file_name, awards_file_name, cloned_entries, decisions, created_by, updated_by
       ) VALUES ($1,'all','open',1,$2,$3,$4,$5::jsonb,'[]'::jsonb,$6,$6)
       RETURNING id`,
      [
        version.roundId,
        version.id,
        `ฉบับแก้ไขจากเวอร์ชัน ${version.number}`,
        `ฉบับแก้ไขจากเวอร์ชัน ${version.number}`,
        JSON.stringify(version.entries),
        adminId,
      ],
    );
    const draft = await loadDraft(client, inserted.rows[0].id);
    return { draft, review: review(draft, draft.decisions) };
  });
}

async function gradeSortOrderMap(client) {
  const res = await client.query('SELECT label, sort_order FROM grade_catalog');
  const map = new Map();
  for (const row of res.rows) map.set(normalizeResultGrade(row.label), row.sort_order);
  return map;
}

export async function buildDraftSummary(client, draftId, { previewRightsHook = null, checkCutoverHook = null } = {}) {
  const draft = await loadDraft(client, draftId);
  const previous = await loadCurrentHeadVersion(client, draft.roundId);
  const baseStale = Boolean((previous?.id || null) !== (draft.baseVersionId || null));
  const reviewed = review(draft, draft.decisions);
  const continuity = resolveContinuity(previous, reviewed.entries, draft.continuityLinks);

  // Run summarize with continuity-resolved entries
  const resolvedDraft = {
    ...draft,
    rows: draft.rows,
    clonedEntries: [],
  };
  const summaryRaw = summarize(
    { id: draft.id, clonedEntries: continuity.entries, decisions: [] },
    previous,
    { competitionId: draft.competitionId, roundType: draft.roundType },
  );
  // Keep original source row counts and excluded list from the real draft review!
  const sourceRosterRows = draft.rows.filter((r) => r.side === 'roster').length;
  const sourceAwardRows = draft.rows.filter((r) => r.side === 'awards').length;
  const counts = {
    ...summaryRaw.counts,
    sourceRosterRows,
    sourceAwardRows,
    excluded: reviewed.excluded.length,
  };

  const nextPreviewVersion = {
    id: null,
    roundId: draft.roundId,
    competitionId: draft.competitionId,
    year: draft.year,
    roundType: draft.roundType,
    entries: summaryRaw.entries,
  };

  const rightsImpact = typeof previewRightsHook === 'function'
    ? await previewRightsHook(client, previous, nextPreviewVersion)
    : [];

  const cutover = (!previous && typeof checkCutoverHook === 'function')
    ? await checkCutoverHook(client, draft.roundId, draft.id)
    : { blockers: [], counts: { legacyResults: 0, legacyClaimed: 0 } };

  const links = await rosterLinks(client,draft,summaryRaw.entries,previous);
  const allIssues = [
    ...reviewed.issues,
    ...continuity.issues,
    ...(baseStale ? [{ code: 'STALE_VERSION', message: 'มีการประกาศเวอร์ชันใหม่กว่าฉบับร่างนี้แล้ว กรุณาสร้างฉบับร่างจากเวอร์ชันล่าสุด' }] : []),
    ...cutover.blockers.map((code) => ({ code, message: `ติดเงื่อนไขการย้ายรอบเก่า (${code})` })),
  ];

  return {
    draft,
    previous: previous
      ? { id: previous.id, number: previous.number, publishedAt: previous.publishedAt, reason: previous.reason }
      : null,
    counts,
    autoOwners: links.filter(l=>!l.school).length,
    schoolChecks: links.filter(l=>l.school).length,
    changes: summaryRaw.changes,
    issues: allIssues,
    reviewIssues: reviewed.issues,
    continuityIssues: continuity.issues,
    continuityCandidates: continuity.candidates,
    entries: summaryRaw.entries,
    excluded: reviewed.excluded,
    rightsImpact,
    cutover,
    canPublish: allIssues.length === 0 && resultModeFor(draft.roundId) === 'publish',
    mode: resultModeFor(draft.roundId),
  };
}

export async function publishVersion(
  { draftId, revision, actorId, reason = '', confirm = true, ack = [] },
  syncHook,
  { checkCutoverHook = null } = {},
) {
  if (typeof syncHook !== 'function') {
    throw fail('ไม่สามารถประกาศผลได้ เนื่องจากยังไม่ได้เชื่อมต่อระบบคำนวณสิทธิ์รอบถัดไป (sync hook)', 503, {
      code: 'SYNC_HOOK_REQUIRED',
    });
  }
  if (confirm !== true) {
    throw fail('กรุณายืนยันการประกาศผลสอบก่อนดำเนินการ', 400, { code: 'CONFIRM_REQUIRED' });
  }

  return transaction(async (client) => {
    const draftLookup = await client.query('SELECT exam_round_id FROM result_drafts WHERE id = $1', [draftId]);
    if (!draftLookup.rowCount) throw fail('ไม่พบฉบับร่างผลสอบ', 404, { code: 'DRAFT_NOT_FOUND' });
    const roundId = draftLookup.rows[0].exam_round_id;

    // 1) Serialize all publishes on this exam round (lock round first, then head, then draft!)
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`result:${roundId}`]);
    const roundRes = await client.query(
      `SELECT r.id, r.competition_id, r.year, r.round_type, r.title, c.short_name, c.name AS competition_name
       FROM exam_rounds r JOIN competitions c ON c.id = r.competition_id
       WHERE r.id = $1 AND r.active = true FOR UPDATE OF r`,
      [roundId],
    );
    if (!roundRes.rowCount) throw fail('ไม่พบรอบสอบที่ระบุ', 404);
    const round = roundRes.rows[0];

    if (resultModeFor(roundId) !== 'publish') {
      throw fail('โหมดปัจจุบันไม่อนุญาตให้ประกาศผลรอบนี้', 403, { code: 'PUBLISH_DISABLED' });
    }

    const previous = await loadCurrentHeadVersion(client, roundId, { lock: true });
    const draft = await loadDraft(client, draftId, { lock: true });

    if (draft.status === 'published') {
      throw fail('ฉบับร่างนี้ถูกประกาศผลไปแล้ว', 409, { code: 'ALREADY_PUBLISHED' });
    }
    if (draft.status !== 'open') {
      throw fail('ฉบับร่างยังอัปโหลดไม่เสร็จสมบูรณ์', 409, { code: 'DRAFT_NOT_OPEN' });
    }
    if (draft.revision !== revision) {
      throw fail('ฉบับร่างมีการเปลี่ยนแปลง กรุณาตรวจสอบข้อมูลล่าสุดก่อนประกาศผล', 409, {
        code: 'REVISION_CONFLICT',
        currentRevision: draft.revision,
      });
    }
    if ((previous?.id || null) !== (draft.baseVersionId || null)) {
      throw fail('มีฉบับผลสอบใหม่กว่าถูกประกาศไปแล้ว กรุณาอ้างอิงเวอร์ชันล่าสุดก่อนประกาศ', 409, {
        code: 'STALE_VERSION',
        currentVersionId: previous?.id || null,
      });
    }

    const cleanedReason = cleanCellText(reason);
    if (previous && !cleanedReason) {
      throw fail('การประกาศฉบับแก้ไขต้องระบุเหตุผลในการแก้ไข', 400, { code: 'MISSING_REASON' });
    }

    // 2) Recompute review, continuity, and summary inside the transaction
    const reviewed = review(draft, draft.decisions);
    if (reviewed.issues.length > 0) {
      throw fail(`ยังมีข้อขัดแย้งหรือรายการรอตรวจสอบอีก ${reviewed.issues.length} รายการ`, 409, {
        code: 'UNRESOLVED_ISSUES',
        issues: reviewed.issues,
      });
    }

    const continuity = resolveContinuity(previous, reviewed.entries, draft.continuityLinks);
    if (continuity.issues.length > 0) {
      throw fail(`ยังมีรายการยืนยันตัวตนข้ามเวอร์ชันค้างอีก ${continuity.issues.length} รายการ`, 409, {
        code: 'UNRESOLVED_CONTINUITY',
        issues: continuity.issues,
      });
    }

    if (!previous && typeof checkCutoverHook === 'function') {
      const cutover = await checkCutoverHook(client, roundId, draftId);
      if (cutover.blockers.length > 0) {
        throw fail(`ไม่สามารถย้ายรอบผลสอบเดิมได้จนกว่าจะจัดการข้อติดขัด: ${cutover.blockers.join(', ')}`, 409, {
          code: 'CUTOVER_BLOCKED',
          cutover,
        });
      }
    }

    const summarized = summarize(
      { id: draft.id, clonedEntries: continuity.entries, decisions: [] },
      previous,
      { competitionId: round.competition_id, roundType: round.round_type },
    );
    const sourceRosterRows = draft.rows.filter((r) => r.side === 'roster').length;
    const sourceAwardRows = draft.rows.filter((r) => r.side === 'awards').length;
    const summaryPayload = {
      ...summarized.counts,
      sourceRosterRows,
      sourceAwardRows,
      excluded: reviewed.excluded.length,
    };

    const nextVersionNumber = (previous?.number || 0) + 1;
    const versionInsert = await client.query(
      `INSERT INTO result_versions(
         exam_round_id, version_number, previous_version_id, draft_id,
         summary, diff, reason, published_by, published_at
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,now())
       RETURNING id, published_at`,
      [
        roundId,
        nextVersionNumber,
        previous?.id || null,
        draft.id,
        JSON.stringify(summaryPayload),
        JSON.stringify(summarized.changes),
        cleanedReason,
        actorId,
      ],
    );
    const versionId = versionInsert.rows[0].id;
    const publishedAt = versionInsert.rows[0].published_at;

    const gradeOrders = await gradeSortOrderMap(client);
    const entries = summarized.entries;
    for (let offset = 0; offset < entries.length; offset += 400) {
      const chunk = entries.slice(offset, offset + 400);
      const params = [];
      const tuples = chunk.map((e, idx) => {
        const b = idx * 17;
        const sortOrder = gradeOrders.get(normalizeResultGrade(e.grade)) ?? 999;
        params.push(
          versionId,
          roundId,
          e.personId,
          e.no,
          e.name,
          e.school,
          e.grade,
          sortOrder,
          e.format || null,
          e.center || null,
          e.award || '',
          e.status,
          Boolean(e.eligibleForNext),
          JSON.stringify(e.sourceIds || []),
          Boolean(e.special),
          Boolean(e.edited),
          e.editReason || '',
        );
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12},$${b + 13},$${b + 14}::jsonb,$${b + 15},$${b + 16},$${b + 17})`;
      });
      await client.query(
        `INSERT INTO result_entries(
           version_id, exam_round_id, person_id, exam_no, name, school, grade, grade_sort_order,
           format, center, award, status, eligible_for_next, source_ids, special, edited, edit_reason
         ) VALUES ${tuples.join(',')}`,
        params,
      );
    }

    const nextVersion = {
      id: versionId,
      roundId,
      competitionId: round.competition_id,
      competitionShort: round.short_name,
      competitionName: round.competition_name,
      roundTitle: round.title,
      year: round.year,
      roundType: round.round_type,
      number: nextVersionNumber,
      previousId: previous?.id || null,
      draftId: draft.id,
      summary: summaryPayload,
      diff: summarized.changes,
      reason: cleanedReason,
      actorId,
      publishedAt,
      entries,
    };

    // 3) Run progression rights sync BEFORE moving result_heads (failure rolls back everything!)
    const links = await rosterLinks(client,draft,entries,previous);
    await saveRosterLinks(client,roundId,links,actorId);
    await syncHook(client, previous, nextVersion, ack, { actorId });

    // 4) Move head pointer atomically and mark draft published
    await client.query(
      `INSERT INTO result_heads(exam_round_id, current_version_id, updated_by, updated_at)
       VALUES ($1,$2,$3,now())
       ON CONFLICT (exam_round_id) DO UPDATE SET
         current_version_id = excluded.current_version_id,
         updated_by = excluded.updated_by,
         updated_at = now()`,
      [roundId, versionId, actorId],
    );

    await client.query(
      `UPDATE result_drafts SET status = 'published', updated_by = $2, updated_at = now() WHERE id = $1`,
      [draft.id, actorId],
    );

    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
       VALUES ($1,'result_version',$2,'publish_result_version',$3::jsonb)`,
      [
        actorId,
        versionId,
        JSON.stringify({
          roundId,
          versionNumber: nextVersionNumber,
          previousVersionId: previous?.id || null,
          reason: cleanedReason,
          counts: summaryPayload,
        }),
      ],
    );

    return nextVersion;
  });
}
