import { cleanCellText, normalizeAwardCell, normalizeFormatCell, parseAwardStatusToken } from './resultColumns.js';
import { canonicalGradeLabel, matchRows, normalizeResultNumber } from './resultMatching.js';

const VALID_ROSTER_STATUSES = new Set(['no_award', 'absent', 'pending']);
const VALID_ENTRY_STATUSES = new Set(['awarded', 'no_award', 'absent', 'pending']);

// Deterministic UUIDv5-like identifier (pure JS, works in both Node & Browser!)
function fnv1aHex(seed, salt) {
  let h = (0x811c9dc5 ^ salt) >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function stablePersonId(draftId, key) {
  const seed = `${String(draftId || 'draft')}:${String(key || '')}`;
  const p1 = fnv1aHex(seed, 0x11111111);
  const p2 = fnv1aHex(seed, 0x22222222);
  const p3 = fnv1aHex(seed, 0x33333333);
  const p4 = fnv1aHex(seed, 0x44444444);
  const raw = `${p1}${p2}${p3}${p4}`;
  const versionNibble = '5';
  const variantNibble = ((parseInt(raw[16], 16) & 0x3) | 0x8).toString(16);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${versionNibble}${raw.slice(13, 16)}-${variantNibble}${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

function resolveField(prefer, customValue, rosterValue, awardValue) {
  if (customValue !== undefined && customValue !== null && cleanCellText(customValue) !== '') {
    return cleanCellText(customValue);
  }
  if (prefer === 'awards') return cleanCellText(awardValue || rosterValue);
  return cleanCellText(rosterValue || awardValue);
}

function awardStatusAndValue(rawAward) {
  const normalized = normalizeAwardCell(rawAward);
  const token = parseAwardStatusToken(normalized);
  if (token) return { status: token, award: '' };
  return { status: normalized ? 'awarded' : 'no_award', award: normalized };
}

export function review(draft, actions = []) {
  const draftId = draft?.id || 'draft';
  const allRows = Array.isArray(draft?.rows) ? draft.rows : [];
  const clonedEntries = Array.isArray(draft?.clonedEntries) ? draft.clonedEntries : [];
  const roster = allRows.filter((r) => r.side === 'roster');
  const awards = allRows.filter((r) => r.side === 'awards');
  const rosterById = new Map(roster.map((r) => [r.id, r]));
  const awardById = new Map(awards.map((a) => [a.id, a]));
  const allById = new Map(allRows.map((r) => [r.id, r]));

  const actionList = Array.isArray(actions) ? actions : [];
  const issues = [];
  const changes = [];
  const excluded = [];



  // 1) Collect explicit structural overrides: rejectPair, separate, exclude, pair, special, status, edit
  const rejectedPairs = new Set();
  const separatedRows = new Set();
  const excludedByRowId = new Map();
  const pairedActions = [];
  const specialActions = [];
  const statusActions = new Map();
  const editActions = [];

  for (const [idx, act] of actionList.entries()) {
    if (!act || typeof act !== 'object') {
      issues.push({ code: 'INVALID_ACTION', index: idx, message: 'คำสั่งตัดสินใจไม่ถูกต้อง' });
      continue;
    }
    const op = act.op;
    if (op === 'rejectPair') {
      if (act.rosterId && act.awardId) rejectedPairs.add(`${act.rosterId}|${act.awardId}`);
    } else if (op === 'separate') {
      const ids = Array.isArray(act.rowIds) ? act.rowIds : [];
      ids.forEach((id) => separatedRows.add(id));
    } else if (op === 'exclude') {
      const rowId = act.rowId;
      const reason = cleanCellText(act.reason);
      if (!rowId || !allById.has(rowId)) {
        issues.push({ code: 'INVALID_ACTION', rowId, message: `ไม่พบแถว ${rowId || ''} ที่ต้องการตัดออก` });
        continue;
      }
      if (!reason) {
        issues.push({ code: 'MISSING_REASON', rowId, message: 'การตัดรายการออกต้องระบุเหตุผล' });
        continue;
      }
      excludedByRowId.set(rowId, { row: allById.get(rowId), reason, actionIndex: idx });
    } else if (op === 'pair') {
      pairedActions.push({ ...act, actionIndex: idx });
    } else if (op === 'special') {
      specialActions.push({ ...act, actionIndex: idx });
    } else if (op === 'status') {
      if (!act.rosterId || !rosterById.has(act.rosterId)) {
        issues.push({ code: 'INVALID_ACTION', rowId: act.rosterId, message: `ไม่พบแถวรายชื่อ ${act.rosterId || ''}` });
        continue;
      }
      if (!VALID_ROSTER_STATUSES.has(act.status)) {
        issues.push({ code: 'INVALID_STATUS', rowId: act.rosterId, message: `สถานะไม่ถูกต้อง: ${act.status}` });
        continue;
      }
      statusActions.set(act.rosterId, { ...act, actionIndex: idx });
    } else if (op === 'edit') {
      editActions.push({ ...act, actionIndex: idx });
    } else {
      issues.push({ code: 'INVALID_ACTION', index: idx, message: `ไม่รองรับคำสั่ง ${String(op || '')}` });
    }
  }

  const entries = [];
  const sourceUsage = new Map();
  const markUsed = (sourceId, label) => {
    const count = (sourceUsage.get(sourceId) || 0) + 1;
    sourceUsage.set(sourceId, count);
    if (count > 1) {
      issues.push({
        code: 'DUPLICATE_SOURCE_ROW',
        rowId: sourceId,
        message: `แถวต้นทาง ${sourceId} ถูกใช้งานมากกว่าหนึ่งครั้ง (${label})`,
      });
    }
  };

  // Record exclusions first
  for (const [rowId, info] of excludedByRowId.entries()) {
    markUsed(rowId, 'excluded');
    excluded.push({
      rowId,
      side: info.row.side,
      line: info.row.line,
      no: info.row.no,
      name: info.row.name,
      school: info.row.school,
      grade: info.row.grade,
      award: info.row.award || '',
      reason: info.reason,
    });
    changes.push({ op: 'exclude', rowId, reason: info.reason });
  }

  // Track which rows are already claimed by explicit pair/special/status actions
  const explicitPairedRosterIds = new Set();
  const explicitPairedAwardIds = new Set();

  // 2) Apply explicit `pair` actions
  for (const act of pairedActions) {
    const r = rosterById.get(act.rosterId);
    const a = awardById.get(act.awardId);
    if (!r || !a) {
      issues.push({ code: 'INVALID_ACTION', message: `ไม่พบแถวต้นทางสำหรับการจับคู่ (${act.rosterId}, ${act.awardId})` });
      continue;
    }
    if (excludedByRowId.has(r.id) || excludedByRowId.has(a.id)) {
      issues.push({ code: 'DUPLICATE_SOURCE_ROW', message: `ไม่สามารถจับคู่แถวที่ถูกตัดออกแล้ว (${r.id}, ${a.id})` });
      continue;
    }
    markUsed(r.id, 'pair');
    markUsed(a.id, 'pair');
    explicitPairedRosterIds.add(r.id);
    explicitPairedAwardIds.add(a.id);

    const prefer = act.prefer === 'awards' ? 'awards' : 'roster';
    const fields = act.fields || {};
    const no = resolveField(prefer, fields.no, r.no, a.no);
    const name = resolveField(prefer, fields.name, r.name, a.name);
    const school = resolveField(prefer, fields.school, r.school, a.school);
    const grade = canonicalGradeLabel(resolveField(prefer, fields.grade, r.grade, a.grade));
    const format = normalizeFormatCell(resolveField(prefer, fields.format, r.format || '', a.format || ''));
    const center = resolveField(prefer, fields.center, r.center || '', a.center || '');

    // Award ALWAYS comes from awards side unless explicitly overridden WITH a reason!
    let { status, award } = awardStatusAndValue(a.award);
    let edited = Boolean(Object.keys(fields).length);
    let editReason = cleanCellText(act.reason);

    if (act.awardOverride !== undefined && act.awardOverride !== null && cleanCellText(act.awardOverride) !== '') {
      const overrideResolved = awardStatusAndValue(act.awardOverride);
      if (overrideResolved.award !== award || overrideResolved.status !== status) {
        if (!editReason) {
          issues.push({ code: 'MISSING_REASON', rowId: a.id, message: 'การแก้ไขรางวัลโดยตรงต้องระบุเหตุผล' });
        }
        status = overrideResolved.status;
        award = overrideResolved.award;
        edited = true;
      }
    }

    const personId = stablePersonId(draftId, `${r.id}|${a.id}`);
    entries.push({
      personId,
      no,
      name,
      school,
      grade,
      ...(format ? { format } : {}),
      ...(center ? { center } : {}),
      ...(award ? { award } : {}),
      status,
      sourceIds: [r.id, a.id],
      special: false,
      edited,
      ...(editReason ? { editReason } : {}),
    });
    changes.push({ op: 'pair', personId, rosterId: r.id, awardId: a.id, prefer, reason: editReason });
  }

  // 3) Apply explicit `special` (award-only additions without retroactive application)
  for (const act of specialActions) {
    const a = awardById.get(act.awardId);
    if (!a) {
      issues.push({ code: 'INVALID_ACTION', rowId: act.awardId, message: `ไม่พบแถวผลรางวัล ${act.awardId || ''}` });
      continue;
    }
    const reason = cleanCellText(act.reason);
    if (!reason) {
      issues.push({ code: 'MISSING_REASON', rowId: a.id, message: 'การเพิ่มกรณีพิเศษต้องระบุเหตุผล' });
    }
    markUsed(a.id, 'special');
    explicitPairedAwardIds.add(a.id);

    const v = act.values || {};
    const { status, award } = awardStatusAndValue(v.award !== undefined ? v.award : a.award);
    const personId = stablePersonId(draftId, `special:${a.id}`);
    const format = normalizeFormatCell(v.format ?? a.format ?? '');
    const center = cleanCellText(v.center ?? a.center ?? '');
    entries.push({
      personId,
      no: cleanCellText(v.no ?? a.no),
      name: cleanCellText(v.name ?? a.name),
      school: cleanCellText(v.school ?? a.school),
      grade: canonicalGradeLabel(cleanCellText(v.grade ?? a.grade)),
      ...(format ? { format } : {}),
      ...(center ? { center } : {}),
      ...(award ? { award } : {}),
      status,
      sourceIds: [a.id],
      special: true,
      edited: Boolean(Object.keys(v).length),
      editReason: reason,
    });
    changes.push({ op: 'special', personId, awardId: a.id, reason });
  }

  // 4) Apply explicit `status` actions for roster-only rows (no_award / absent / pending)
  for (const [rosterId, act] of statusActions.entries()) {
    if (excludedByRowId.has(rosterId) || explicitPairedRosterIds.has(rosterId)) {
      issues.push({ code: 'DUPLICATE_SOURCE_ROW', rowId: rosterId, message: `แถว ${rosterId} ถูกใช้งานหรือตัดออกแล้ว` });
      continue;
    }
    const r = rosterById.get(rosterId);
    markUsed(r.id, 'status');
    explicitPairedRosterIds.add(r.id);

    const personId = stablePersonId(draftId, `roster:${r.id}`);
    const reason = cleanCellText(act.reason);
    entries.push({
      personId,
      no: r.no,
      name: r.name,
      school: r.school,
      grade: canonicalGradeLabel(r.grade),
      ...(r.format ? { format: normalizeFormatCell(r.format) } : {}),
      ...(r.center ? { center: r.center } : {}),
      status: act.status,
      sourceIds: [r.id],
      special: false,
      edited: false,
      ...(reason ? { editReason: reason } : {}),
    });
    changes.push({ op: 'status', personId, rosterId: r.id, status: act.status, reason });
  }

  // 5) Seed from cloned published entries (when editing a published version directly without uploading new files)
  for (const ce of clonedEntries) {
    entries.push({
      personId: ce.personId,
      no: ce.no,
      name: ce.name,
      school: ce.school,
      grade: canonicalGradeLabel(ce.grade),
      ...(ce.format ? { format: normalizeFormatCell(ce.format) } : {}),
      ...(ce.center ? { center: ce.center } : {}),
      ...(ce.award ? { award: ce.award } : {}),
      status: ce.status,
      sourceIds: Array.isArray(ce.sourceIds) ? [...ce.sourceIds] : [],
      special: Boolean(ce.special),
      edited: Boolean(ce.edited),
      ...(ce.editReason ? { editReason: ce.editReason } : {}),
    });
  }

  // 6) Process auto-matched cases (ONLY `exact` is auto-confirmed; all other undecided cases produce issues!)
  const available = row => !sourceUsage.has(row.id);
  const cases = matchRows(roster.filter(available), awards.filter(available));
  const effectiveCases = [];
  for (const c of cases) {
    const remainingRosterIds = c.rosterIds.filter((id) => !sourceUsage.has(id));
    const remainingAwardIds = c.awardIds.filter((id) => !sourceUsage.has(id));
    if (!remainingRosterIds.length && !remainingAwardIds.length) continue;

    if (c.kind === 'exact' && remainingRosterIds.length === 1 && remainingAwardIds.length === 1) {
      const r = rosterById.get(remainingRosterIds[0]);
      const a = awardById.get(remainingAwardIds[0]);
      if (!rejectedPairs.has(`${r.id}|${a.id}`)) {
        markUsed(r.id, 'exact');
        markUsed(a.id, 'exact');
        const { status, award } = awardStatusAndValue(a.award);
        const format = normalizeFormatCell(r.format || a.format || '');
        const center = cleanCellText(r.center || a.center || '');
        entries.push({
          personId: stablePersonId(draftId, `${r.id}|${a.id}`),
          no: r.no,
          name: r.name,
          school: r.school,
          grade: canonicalGradeLabel(r.grade),
          ...(format ? { format } : {}),
          ...(center ? { center } : {}),
          ...(award ? { award } : {}),
          status,
          sourceIds: [r.id, a.id],
          special: false,
          edited: false,
        });
        effectiveCases.push({ ...c, resolved: true });
        continue;
      }
    }

    // Check if conflict/suggested was explicitly rejected OR duplicate was separated -> split into individual unmatched rows!
    const isRejected = remainingRosterIds.length === 1 && remainingAwardIds.length === 1
      && rejectedPairs.has(`${remainingRosterIds[0]}|${remainingAwardIds[0]}`);
    const isSeparated = c.kind === 'duplicate' && [...remainingRosterIds, ...remainingAwardIds].some((id) => separatedRows.has(id));

    if (isRejected || isSeparated) {
      for (const rId of remainingRosterIds) {
        effectiveCases.push({
          id: `unmatched-r:${rId}`,
          kind: 'unmatched',
          rosterIds: [rId],
          awardIds: [],
          reasons: [isRejected ? 'แยกคู่แล้ว — รอเลือกสถานะหรือจับคู่ใหม่' : 'แยกรายการซ้ำแล้ว — รอจัดการรายคน'],
          diffs: [],
          resolved: false,
        });
        issues.push({
          code: 'UNRESOLVED_ROSTER',
          rowId: rId,
          caseId: `unmatched-r:${rId}`,
          message: `แถวรายชื่อ ${rosterById.get(rId)?.no || rId} ยังไม่ได้ตัดสินใจสถานะหรือจับคู่`,
        });
      }
      for (const aId of remainingAwardIds) {
        effectiveCases.push({
          id: `unmatched-a:${aId}`,
          kind: 'unmatched',
          rosterIds: [],
          awardIds: [aId],
          reasons: [isRejected ? 'แยกคู่แล้ว — รอเพิ่มกรณีพิเศษ จับคู่ใหม่ หรือตัดออก' : 'แยกรายการซ้ำแล้ว — รอจัดการรายคน'],
          diffs: [],
          resolved: false,
        });
        issues.push({
          code: 'UNRESOLVED_AWARD',
          rowId: aId,
          caseId: `unmatched-a:${aId}`,
          message: `แถวผลรางวัล ${awardById.get(aId)?.no || aId} ยังไม่ได้ตัดสินใจจับคู่ เพิ่มพิเศษ หรือตัดออก`,
        });
      }
      continue;
    }

    // Still unresolved problem case!
    const effectiveKind = (remainingRosterIds.length === 0 || remainingAwardIds.length === 0) && c.kind !== 'duplicate'
      ? 'unmatched'
      : c.kind;
    effectiveCases.push({
      ...c,
      kind: effectiveKind,
      rosterIds: remainingRosterIds,
      awardIds: remainingAwardIds,
      resolved: false,
    });
    const code = effectiveKind === 'duplicate'
      ? 'UNRESOLVED_DUPLICATE'
      : effectiveKind === 'conflict'
        ? 'UNRESOLVED_CONFLICT'
        : effectiveKind === 'suggested'
          ? 'UNRESOLVED_SUGGESTED'
          : remainingRosterIds.length
            ? 'UNRESOLVED_ROSTER'
            : 'UNRESOLVED_AWARD';
    issues.push({
      code,
      caseId: c.id,
      rosterIds: remainingRosterIds,
      awardIds: remainingAwardIds,
      message: c.reasons?.[0] || 'ยังมีรายการรอตรวจสอบ',
    });
  }

  // 7) Apply direct `edit` actions onto entries by `personId`
  const entryByPersonId = new Map(entries.map((e) => [e.personId, e]));
  for (const act of editActions) {
    const entry = entryByPersonId.get(act.personId);
    if (!entry) {
      issues.push({ code: 'INVALID_ACTION', personId: act.personId, message: `ไม่พบรายการบุคคล ${act.personId || ''} สำหรับแก้ไข` });
      continue;
    }
    const v = act.values || {};
    const reason = cleanCellText(act.reason);
    if (!reason) {
      issues.push({ code: 'MISSING_REASON', personId: entry.personId, message: 'การแก้ไขข้อมูลผลสอบต้องระบุเหตุผล' });
    }
    const before = { ...entry };
    if (v.no !== undefined) entry.no = cleanCellText(v.no);
    if (v.name !== undefined) entry.name = cleanCellText(v.name);
    if (v.school !== undefined) entry.school = cleanCellText(v.school);
    if (v.grade !== undefined) entry.grade = canonicalGradeLabel(cleanCellText(v.grade));
    if (v.format !== undefined) {
      const f = normalizeFormatCell(v.format);
      if (f) entry.format = f;
      else delete entry.format;
    }
    if (v.center !== undefined) {
      const cVal = cleanCellText(v.center);
      if (cVal) entry.center = cVal;
      else delete entry.center;
    }
    if (v.status !== undefined) {
      if (!VALID_ENTRY_STATUSES.has(v.status)) {
        issues.push({ code: 'INVALID_STATUS', personId: entry.personId, message: `สถานะไม่ถูกต้อง: ${v.status}` });
      } else {
        entry.status = v.status;
        if (v.status !== 'awarded') delete entry.award;
      }
    }
    if (v.award !== undefined && (v.status === undefined || v.status === 'awarded')) {
      const resolvedAward = awardStatusAndValue(v.award);
      entry.status = v.status ?? resolvedAward.status;
      if (resolvedAward.award) entry.award = resolvedAward.award;
      else delete entry.award;
    }
    if (!entry.no || !entry.name || !entry.school || !entry.grade) {
      issues.push({ code: 'MISSING_FIELD', personId: entry.personId, message: 'ข้อมูลบังคับ (เลขสอบ ชื่อ โรงเรียน ระดับชั้น) ห้ามว่าง' });
    }
    if (entry.status === 'awarded' && !entry.award) {
      issues.push({ code: 'MISSING_AWARD', personId: entry.personId, message: 'สถานะได้รับรางวัลต้องระบุชื่อรางวัล' });
    }
    entry.edited = true;
    entry.editReason = reason;
    changes.push({ op: 'edit', personId: entry.personId, before, after: { ...entry }, reason });
  }

  // 8) Enforce global 1-to-1 unique exam number across all final entries!
  const entriesByNo = new Map();
  for (const entry of entries) {
    const key = normalizeResultNumber(entry.no);
    if (!key) {
      issues.push({ code: 'MISSING_FIELD', personId: entry.personId, message: 'เลขประจำตัวสอบว่าง' });
      continue;
    }
    entriesByNo.set(key, [...(entriesByNo.get(key) || []), entry]);
  }
  for (const [noKey, group] of entriesByNo.entries()) {
    if (group.length > 1) {
      issues.push({
        code: 'NUMBER_IN_USE',
        no: noKey,
        personIds: group.map((g) => g.personId),
        message: `เลขประจำตัวสอบ ${group[0].no} ถูกใช้งานซ้ำ (${group.length} รายการ)`,
      });
    }
  }

  // 9) Ensure EVERY source row was accounted for
  const reported = new Set();
  for (const issue of issues) {
    if (issue.rowId) reported.add(issue.rowId);
    for (const id of [...(issue.rosterIds || []), ...(issue.awardIds || [])]) reported.add(id);
  }
  for (const row of allRows) {
    if (!sourceUsage.has(row.id)) {
      if (!reported.has(row.id)) {
        issues.push({
          code: row.side === 'roster' ? 'UNRESOLVED_ROSTER' : 'UNRESOLVED_AWARD',
          rowId: row.id,
          message: `แถว ${row.id} ยังไม่ได้ตัดสินใจ`,
        });
      }
    }
  }

  return { entries, issues, changes, excluded, cases: effectiveCases };
}

export function previewBulkAction(draft, existingActions = [], bulkActions = []) {
  const before = review(draft, existingActions);
  const nextActions = [...(existingActions || []), ...(bulkActions || [])];
  const after = review(draft, nextActions);
  const issueKey = issue => JSON.stringify([issue.code,issue.caseId,issue.rowId,issue.no,issue.personId]);
  const existingIssues = new Set(before.issues.map(issueKey));
  const beforeMap = new Map(before.entries.map((e) => [e.personId, e]));
  const affected = after.entries.filter((e) => {
    const prev = beforeMap.get(e.personId);
    return !prev || JSON.stringify(prev) !== JSON.stringify(e);
  });
  return {
    beforeCounts: { entries: before.entries.length, issues: before.issues.length, excluded: before.excluded.length },
    afterCounts: { entries: after.entries.length, issues: after.issues.length, excluded: after.excluded.length },
    affectedCount: affected.length + Math.max(0, after.excluded.length - before.excluded.length),
    affected,
    newIssues: after.issues.filter(issue => !existingIssues.has(issueKey(issue))),
  };
}
