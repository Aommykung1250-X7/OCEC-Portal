import { randomUUID } from 'node:crypto';
import { normalizeResultGrade, normalizeResultName, normalizeResultNumber, normalizeResultText } from '../shared/resultMatching.js';

function identityKey(entry) {
  return `${normalizeResultName(entry.name)}\u001f${normalizeResultText(entry.school)}\u001f${normalizeResultGrade(entry.grade)}`;
}

/**
 * Prevent cross-version identity hijacking when a new result version is prepared.
 * - Preserves `old.personId` automatically ONLY when:
 *   (a) entry already came from a version clone (same personId & not colliding with another person's number), OR
 *   (b) exam_no AND normalized (name, school, grade) uniquely match 1-to-1 with a previous entry.
 * - Flags `REUSED_NUMBER` if exam_no matches a previous entry whose name differs (e.g., new child reused old exam number!).
 * - Flags `CHANGED_NUMBER` if normalized (name, school, grade) matches a previous entry with a different exam_no.
 * - Never lets an unverified client personId silently inherit another person's history or rights!
 */
export function resolveContinuity(previous, entries = [], links = []) {
  const nextList = Array.isArray(entries) ? entries.map((e) => ({ ...e })) : [];
  if (!previous || !Array.isArray(previous.entries) || previous.entries.length === 0) {
    return { entries: nextList, issues: [], candidates: [] };
  }

  const prevEntries = previous.entries;
  const prevByPerson = new Map(prevEntries.map((p) => [p.personId, p]));
  const prevByNo = new Map();
  const prevByIdentity = new Map();
  for (const p of prevEntries) {
    const noKey = normalizeResultNumber(p.no);
    prevByNo.set(noKey, [...(prevByNo.get(noKey) || []), p]);
    const idKey = identityKey(p);
    prevByIdentity.set(idKey, [...(prevByIdentity.get(idKey) || []), p]);
  }

  const linkByNewPerson = new Map();
  for (const l of Array.isArray(links) ? links : []) {
    if (l?.newPersonId && (l.decision === 'same_person' || l.decision === 'new_person')) {
      linkByNewPerson.set(l.newPersonId, l);
    }
  }

  const issues = [];
  const candidates = [];
  const claimedOldIds = new Map(); // oldPersonId -> newEntryIndex
  const resolved = nextList.map((e) => ({ ...e }));

  const assignOldId = (idx, oldEntry, source) => {
    const prevClaimer = claimedOldIds.get(oldEntry.personId);
    if (prevClaimer !== undefined && prevClaimer !== idx) {
      issues.push({
        code: 'DUPLICATE_CONTINUITY_LINK',
        oldPersonId: oldEntry.personId,
        newPersonIds: [nextList[prevClaimer].personId, nextList[idx].personId],
        message: `มีผู้เข้าสอบมากกว่าหนึ่งรายผูกกับบุคคลเดิม (${oldEntry.no} · ${oldEntry.name})`,
      });
      return;
    }
    claimedOldIds.set(oldEntry.personId, idx);
    resolved[idx].personId = oldEntry.personId;
    if (oldEntry.legacyResultId) resolved[idx].legacyResultId = oldEntry.legacyResultId;
    resolved[idx].continuitySource = source;
  };

  for (let i = 0; i < nextList.length; i += 1) {
    const entry = nextList[i];
    const noKey = normalizeResultNumber(entry.no);
    const idKey = identityKey(entry);
    const explicit = linkByNewPerson.get(entry.personId);

    // 1) Explicit admin continuity decision takes precedence
    if (explicit) {
      if (explicit.decision === 'same_person') {
        const targetPrev = prevByPerson.get(explicit.oldPersonId);
        if (!targetPrev) {
          issues.push({
            code: 'INVALID_CONTINUITY_LINK',
            newPersonId: entry.personId,
            oldPersonId: explicit.oldPersonId,
            message: `ไม่พบบุคคลเดิม (${explicit.oldPersonId}) สำหรับยืนยันความต่อเนื่อง`,
          });
        } else {
          assignOldId(i, targetPrev, 'admin_linked');
        }
      } else if (explicit.decision === 'new_person') {
        // Guarantee a brand-new personId distinct from any previous personId!
        if (prevByPerson.has(entry.personId)) {
          resolved[i].personId = randomUUID();
        }
        resolved[i].continuitySource = 'admin_new_person';
      }
      continue;
    }

    // 2) Cloned entry carrying previous personId directly (still verify exam_no wasn't hijacked from a DIFFERENT old person!)
    if (prevByPerson.has(entry.personId)) {
      const samePrev = prevByPerson.get(entry.personId);
      const otherOldWithSameNo = (prevByNo.get(noKey) || []).find((p) => p.personId !== samePrev.personId);
      if (normalizeResultName(entry.name) !== normalizeResultName(samePrev.name)
        || normalizeResultNumber(entry.no) !== normalizeResultNumber(samePrev.no)) {
        issues.push({
          code: 'CHANGED_IDENTITY', newPersonId: entry.personId, oldPersonId: samePrev.personId,
          previousEntry: samePrev, nextEntry: entry,
          message: 'ชื่อหรือเลขสอบเปลี่ยนไป โปรดยืนยันตัวบุคคลก่อนคงบัญชีและสิทธิ์เดิม',
        });
      } else if (otherOldWithSameNo) {
        issues.push({
          code: 'REUSED_NUMBER',
          newPersonId: entry.personId,
          oldPersonId: otherOldWithSameNo.personId,
          no: entry.no,
          previousEntry: otherOldWithSameNo,
          nextEntry: entry,
          message: `เลขสอบ ${entry.no} เคยเป็นของ ${otherOldWithSameNo.name} ในฉบับก่อนหน้า โปรดยืนยันว่าเป็นคนเดิมหรือคนใหม่`,
        });
        candidates.push({ type: 'REUSED_NUMBER', newPersonId: entry.personId, oldPersonId: otherOldWithSameNo.personId, previousEntry: otherOldWithSameNo, nextEntry: entry });
      } else {
        assignOldId(i, samePrev, 'cloned');
      }
      continue;
    }

    // 3) Check exam_no match against previous version
    const prevNoMatches = prevByNo.get(noKey) || [];
    if (prevNoMatches.length === 1) {
      const prev = prevNoMatches[0];
      const sameName = normalizeResultName(prev.name) === normalizeResultName(entry.name);
      const sameSchool = normalizeResultText(prev.school) === normalizeResultText(entry.school);
      const sameGrade = normalizeResultGrade(prev.grade) === normalizeResultGrade(entry.grade);
      if (sameName && sameSchool && sameGrade) {
        assignOldId(i, prev, 'auto_exact');
      } else {
        // Different name/details on the SAME exam number -> MUST stop and ask admin!
        issues.push({
          code: 'REUSED_NUMBER',
          newPersonId: entry.personId,
          oldPersonId: prev.personId,
          no: entry.no,
          previousEntry: prev,
          nextEntry: entry,
          message: `เลขประจำตัวสอบ ${entry.no} ในฉบับเดิมคือ "${prev.name}" แต่ฉบับใหม่คือ "${entry.name}" โปรดยืนยันว่าเป็นคนเดิมหรือคนใหม่`,
        });
        candidates.push({ type: 'REUSED_NUMBER', newPersonId: entry.personId, oldPersonId: prev.personId, previousEntry: prev, nextEntry: entry });
      }
      continue;
    }

    // 4) Different exam number, check if exact same normalized (name, school, grade) existed in previous version
    const prevIdMatches = prevByIdentity.get(idKey) || [];
    if (prevIdMatches.length === 1) {
      const prev = prevIdMatches[0];
      issues.push({
        code: 'CHANGED_NUMBER',
        newPersonId: entry.personId,
        oldPersonId: prev.personId,
        no: entry.no,
        previousEntry: prev,
        nextEntry: entry,
        message: `พบ "${entry.name}" ตรงกับฉบับเดิมแต่เปลี่ยนเลขสอบ (${prev.no} → ${entry.no}) โปรดยืนยันว่าเป็นคนเดิมหรือคนใหม่`,
      });
      candidates.push({ type: 'CHANGED_NUMBER', newPersonId: entry.personId, oldPersonId: prev.personId, previousEntry: prev, nextEntry: entry });
    }
  }

  return { entries: resolved, issues, candidates };
}
