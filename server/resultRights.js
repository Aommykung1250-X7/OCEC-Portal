import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { isEligibleForNextRound, nextExamRoundType } from '../shared/examProgression.js';
import { enqueueIntegrationJob } from './integrationQueue.js';
import { expandAcademicYearValues } from './publicVisibility.js';

function fail(message, statusCode = 409, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

export async function findTargetRoundsForSource(client, { competitionId, year, roundType }) {
  const targetRoundType = nextExamRoundType(competitionId, roundType);
  if (!targetRoundType) return [];
  const expanded = expandAcademicYearValues([year]);
  const years = expanded.length ? expanded : [String(year || '')];
  const res = await client.query(
    `SELECT id, competition_id, year, round_type, title, open_date, close_date,
            schedule_confirmed, manual_open_override, final_manually_closed
     FROM exam_rounds
     WHERE active = true
       AND competition_id = $1
       AND year = ANY($2::text[])
       AND round_type = $3
     ORDER BY id`,
    [competitionId, years, targetRoundType],
  );
  return res.rows;
}

/**
 * Ensures progression rights exist for target rounds created or opened AFTER source results were published.
 */
export async function ensureResultRightsForOpenTargets(client) {
  await client.query(`
    INSERT INTO result_rights (
      person_id, source_round_id, source_version_id, target_round_id,
      competition_id, academic_year, target_round_type,
      exam_no, candidate_name, school_name, grade_label, format, center, award, state
    )
    SELECT e.person_id, h.exam_round_id, h.current_version_id, target.id,
           source.competition_id,
           CASE WHEN source.year ~ '^[0-9]{4}$' AND (source.year)::integer >= 2400
                THEN ((source.year)::integer - 543)::text ELSE source.year END,
           target.round_type,
           e.exam_no, e.name, e.school, e.grade, e.format, e.center, e.award, 'available'
    FROM result_heads h
    JOIN result_entries e ON e.version_id = h.current_version_id
    JOIN exam_rounds source ON source.id = h.exam_round_id AND source.active = true
    JOIN exam_rounds target ON target.competition_id = source.competition_id
      AND target.active = true
      AND (CASE WHEN target.year ~ '^[0-9]{4}$' AND (target.year)::integer >= 2400 THEN ((target.year)::integer - 543)::text ELSE target.year END)
        = (CASE WHEN source.year ~ '^[0-9]{4}$' AND (source.year)::integer >= 2400 THEN ((source.year)::integer - 543)::text ELSE source.year END)
      AND (
        (source.round_type = 'HEAT' AND target.round_type = 'FINAL')
        OR (source.competition_id = 'bbb' AND source.round_type = 'FINAL' AND target.round_type = 'FINAL_X')
      )
    WHERE e.status = 'awarded' AND e.eligible_for_next = true
    ON CONFLICT (person_id, target_round_id) DO NOTHING
  `);
}

function entryIsEligible(entry, competitionId, roundType) {
  return Boolean(
    entry
    && entry.status === 'awarded'
    && isEligibleForNextRound(entry.award, competitionId, roundType),
  );
}

/**
 * Preview progression rights impact BEFORE publishing `next`.
 */
export async function previewRights(client, previous, next) {
  const competitionId = next.competitionId;
  const roundType = next.roundType;
  const year = formatGregorianCompetitionYear(next.year) || String(next.year || '');
  const targetRoundType = nextExamRoundType(competitionId, roundType);
  if (!targetRoundType) return [];

  const targetRounds = await findTargetRoundsForSource(client, { competitionId, year, roundType });
  const existingRes = await client.query(
    `SELECT * FROM result_rights
     WHERE source_round_id = $1
     ORDER BY person_id, target_round_id`,
    [next.roundId],
  );
  const existingByPersonTarget = new Map();
  for (const row of existingRes.rows) {
    existingByPersonTarget.set(`${row.person_id}::${row.target_round_id}`, row);
  }

  const nextEntries = Array.isArray(next.entries) ? next.entries : [];
  const nextByPerson = new Map(nextEntries.map((e) => [e.personId, e]));
  const impacts = [];

  for (const target of targetRounds) {
    for (const entry of nextEntries) {
      const eligible = entryIsEligible(entry, competitionId, roundType);
      const existing = existingByPersonTarget.get(`${entry.personId}::${target.id}`);

      if (eligible && (!existing || existing.state === 'revoked')) {
        impacts.push({
          kind: 'added',
          personId: entry.personId,
          rightId: existing?.id || null,
          targetRoundId: target.id,
          targetRoundTitle: target.title,
          state: existing?.state || 'new',
          requiresAck: false,
          before: existing ? { award: existing.award, grade: existing.grade_label, no: existing.exam_no, state: existing.state } : null,
          after: { award: entry.award, grade: entry.grade, no: entry.no, name: entry.name },
          message: `ให้สิทธิ์สมัคร ${target.title} (${entry.no} · ${entry.name} · ${entry.award})`,
        });
      } else if (eligible && existing) {
        const changed = existing.exam_no !== entry.no
          || existing.grade_label !== entry.grade
          || existing.award !== entry.award
          || existing.candidate_name !== entry.name;
        if (changed) {
          impacts.push({
            kind: 'changed',
            personId: entry.personId,
            rightId: existing.id,
            targetRoundId: target.id,
            targetRoundTitle: target.title,
            state: existing.state,
            claimedApplicationId: existing.claimed_application_id || null,
            claimedItemId: existing.claimed_item_id || null,
            requiresAck: false,
            before: { award: existing.award, grade: existing.grade_label, no: existing.exam_no, name: existing.candidate_name },
            after: { award: entry.award, grade: entry.grade, no: entry.no, name: entry.name },
            message: existing.state === 'claimed'
              ? `ข้อมูลสิทธิ์ที่ใช้ไปแล้วมีการเปลี่ยนแปลง (${entry.no} · ${entry.name})`
              : `ปรับปรุงข้อมูลสิทธิ์ (${entry.no} · ${entry.name})`,
          });
        }
      } else if (!eligible && existing && existing.state !== 'revoked' && !existing.ack_reason) {
        impacts.push({
          kind: 'revoked',
          personId: entry.personId,
          rightId: existing.id,
          targetRoundId: target.id,
          targetRoundTitle: target.title,
          state: existing.state,
          claimedApplicationId: existing.claimed_application_id || null,
          claimedItemId: existing.claimed_item_id || null,
          requiresAck: existing.state === 'claimed',
          before: { award: existing.award, grade: existing.grade_label, no: existing.exam_no, name: existing.candidate_name },
          after: { award: entry.award || '', status: entry.status, grade: entry.grade, no: entry.no, name: entry.name },
          message: existing.state === 'claimed'
            ? `สิทธิ์ของ ${existing.candidate_name} (${existing.exam_no}) ถูกใช้สมัครรอบถัดไปแล้ว ต้องยืนยันคงใบสมัครเดิมพร้อมเหตุผล`
            : `เพิกถอนสิทธิ์ที่ยังไม่ถูกใช้ของ ${existing.candidate_name} (${existing.exam_no})`,
        });
      }
    }

    // Also detect existing rights whose person was removed completely from `next`
    for (const existing of existingRes.rows) {
      if (existing.target_round_id !== target.id) continue;
      if (existing.state === 'revoked' || existing.ack_reason) continue;
      if (nextByPerson.has(existing.person_id)) continue;
      impacts.push({
        kind: 'revoked',
        personId: existing.person_id,
        rightId: existing.id,
        targetRoundId: target.id,
        targetRoundTitle: target.title,
        state: existing.state,
        claimedApplicationId: existing.claimed_application_id || null,
        claimedItemId: existing.claimed_item_id || null,
        requiresAck: existing.state === 'claimed',
        before: { award: existing.award, grade: existing.grade_label, no: existing.exam_no, name: existing.candidate_name },
        after: null,
        message: existing.state === 'claimed'
          ? `ผู้เข้าสอบ ${existing.candidate_name} (${existing.exam_no}) ถูกลบจากผลฉบับใหม่แต่ใช้สิทธิ์สมัครต่อแล้ว ต้องยืนยันคงใบสมัครเดิมพร้อมเหตุผล`
          : `เพิกถอนสิทธิ์ที่ยังไม่ถูกใช้ของ ${existing.candidate_name} (${existing.exam_no})`,
      });
    }
  }

  return impacts;
}

/**
 * Atomically synchronize `result_rights` inside `publishVersion`'s transaction.
 * - Throws `{ code: 'CLAIMED_RIGHT_CHANGED' }` (409) if an already-claimed right becomes ineligible without explicit ack!
 * - NEVER deletes or cancels an already-submitted next-round application!
 * - Only queues progression mail for entries that already have an admin-verified owner binding in `result_owners`!
 */
export async function syncRights(client, previous, next, ack = [], { actorId = null } = {}) {
  const competitionId = next.competitionId;
  const roundType = next.roundType;
  const academicYear = formatGregorianCompetitionYear(next.year) || String(next.year || '');
  const targetRoundType = nextExamRoundType(competitionId, roundType);
  if (!targetRoundType) return { openedFinalRounds: 0, added: 0, updated: 0, revoked: 0, acknowledged: 0 };

  const ackMap = new Map();
  for (const item of Array.isArray(ack) ? ack : []) {
    const reason = String(item?.reason || '').trim();
    if (item?.rightId && reason) ackMap.set(item.rightId, reason);
  }

  // Lock existing rights for this source round in deterministic order to prevent deadlocks
  const existingRes = await client.query(
    `SELECT * FROM result_rights
     WHERE source_round_id = $1
     ORDER BY person_id, target_round_id
     FOR UPDATE`,
    [next.roundId],
  );
  const existingByKey = new Map(existingRes.rows.map((r) => [`${r.person_id}::${r.target_round_id}`, r]));

  // Find (and refresh is_open on) target rounds
  const expandedYears = expandAcademicYearValues([next.year]);
  const roundYears = expandedYears.length ? expandedYears : [String(next.year || '')];
  const nextEntries = Array.isArray(next.entries) ? next.entries : [];
  const hasAnyEligible = nextEntries.some((e) => entryIsEligible(e, competitionId, roundType));

  let targetRounds = await findTargetRoundsForSource(client, { competitionId, year: next.year, roundType });
  let openedFinalRounds = 0;
  if (hasAnyEligible && targetRounds.length) {
    const openedRes = await client.query(
      `UPDATE exam_rounds final SET is_open = (
          final.schedule_confirmed = true
          AND NOT final.final_manually_closed
          AND final.open_date IS NOT NULL
          AND final.close_date IS NOT NULL
          AND (
            (now() AT TIME ZONE 'Asia/Bangkok')::date BETWEEN final.open_date AND final.close_date
            OR (final.manual_open_override = true AND (now() AT TIME ZONE 'Asia/Bangkok')::date <= final.close_date)
          )
        ), updated_at = now()
       WHERE final.active = true
         AND final.competition_id = $1
         AND final.year = ANY($2::text[])
         AND final.round_type = $3
       RETURNING final.id, final.is_open`,
      [competitionId, roundYears, targetRoundType],
    );
    openedFinalRounds = openedRes.rows.filter((r) => r.is_open).length;
    targetRounds = await findTargetRoundsForSource(client, { competitionId, year: next.year, roundType });
  }

  // Load verified owners for this source round (to queue progression mail ONLY for verified owners!)
  const ownersRes = await client.query(
    'SELECT person_id, user_id FROM result_owners WHERE exam_round_id = $1 AND active = true',
    [next.roundId],
  );
  const ownerByPerson = new Map(ownersRes.rows.map((r) => [r.person_id, r.user_id]));

  const nextByPerson = new Map(nextEntries.map((e) => [e.personId, e]));
  const unackedClaimed = [];
  let added = 0;
  let updated = 0;
  let revoked = 0;
  let acknowledged = 0;

  // 1) Validate & handle revocations / claimed impacts first
  for (const existing of existingRes.rows) {
    const nextEntry = nextByPerson.get(existing.person_id);
    const stillEligible = entryIsEligible(nextEntry, competitionId, roundType);
    if (stillEligible || existing.ack_reason) continue;

    if (existing.state === 'claimed') {
      const ackReason = ackMap.get(existing.id);
      if (!ackReason) {
        unackedClaimed.push({
          rightId: existing.id,
          personId: existing.person_id,
          examNo: existing.exam_no,
          candidateName: existing.candidate_name,
          claimedApplicationId: existing.claimed_application_id,
          claimedItemId: existing.claimed_item_id,
        });
      }
    }
  }

  if (unackedClaimed.length > 0) {
    throw fail(
      `พบสิทธิ์ที่ถูกใช้สมัครรอบถัดไปแล้วได้รับผลกระทบ ${unackedClaimed.length} รายการ กรุณาตรวจสอบและยืนยันคงใบสมัครเดิมพร้อมระบุเหตุผลก่อนประกาศผล`,
      409,
      { code: 'CLAIMED_RIGHT_CHANGED', affectedRights: unackedClaimed },
    );
  }

  // 2) Apply revocations (and acknowledged claimed-right annotations without deleting applications!)
  for (const existing of existingRes.rows) {
    const nextEntry = nextByPerson.get(existing.person_id);
    const stillEligible = entryIsEligible(nextEntry, competitionId, roundType);
    if (stillEligible || existing.ack_reason) continue;

    if (existing.state === 'available') {
      await client.query(
        `UPDATE result_rights
         SET state = 'revoked',
             source_version_id = $2,
             revoked_reason = $3,
             updated_at = now()
         WHERE id = $1`,
        [existing.id, next.id, next.reason || 'ผลสอบฉบับใหม่ไม่เข้าเกณฑ์รอบถัดไป'],
      );
      revoked += 1;
    } else if (existing.state === 'claimed') {
      const ackReason = ackMap.get(existing.id);
      await client.query(
        `UPDATE result_rights
         SET source_version_id = $2,
             ack_reason = $3,
             ack_by = $4,
             ack_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [existing.id, next.id, ackReason, actorId],
      );
      await client.query(
        `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
         VALUES ($1,'result_right',$2,'acknowledge_claimed_right_change',$3::jsonb)`,
        [
          actorId,
          existing.id,
          JSON.stringify({
            versionId: next.id,
            claimedApplicationId: existing.claimed_application_id,
            claimedItemId: existing.claimed_item_id,
            reason: ackReason,
          }),
        ],
      );
      acknowledged += 1;
    }
  }

  // 3) Upsert rights for all eligible entries across all matching target rounds
  for (const target of targetRounds) {
    for (const entry of nextEntries) {
      if (!entryIsEligible(entry, competitionId, roundType)) continue;
      const existing = existingByKey.get(`${entry.personId}::${target.id}`);
      let rightId;
      if (!existing) {
        const ins = await client.query(
          `INSERT INTO result_rights (
             person_id, source_round_id, source_version_id, target_round_id,
             competition_id, academic_year, target_round_type,
             exam_no, candidate_name, school_name, grade_label, format, center, award, state
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'available')
           RETURNING id`,
          [
            entry.personId,
            next.roundId,
            next.id,
            target.id,
            competitionId,
            academicYear,
            targetRoundType,
            entry.no,
            entry.name,
            entry.school,
            entry.grade,
            entry.format || null,
            entry.center || null,
            entry.award,
          ],
        );
        rightId = ins.rows[0].id;
        added += 1;
      } else {
        const nextState = existing.state === 'claimed' ? 'claimed' : 'available';
        await client.query(
          `UPDATE result_rights
           SET source_version_id = $2,
               exam_no = $3,
               candidate_name = $4,
               school_name = $5,
               grade_label = $6,
               format = $7,
               center = $8,
               award = $9,
               state = $10,
               ack_reason = NULL, ack_at = NULL, ack_by = NULL,
               revoked_reason = CASE WHEN $10 = 'available' THEN NULL ELSE revoked_reason END,
               updated_at = now()
           WHERE id = $1`,
          [
            existing.id,
            next.id,
            entry.no,
            entry.name,
            entry.school,
            entry.grade,
            entry.format || null,
            entry.center || null,
            entry.award,
            nextState,
          ],
        );
        rightId = existing.id;
        updated += 1;
      }

      // Queue progression mail ONLY if an explicit verified owner binding exists and right is still available
      const ownerUserId = ownerByPerson.get(entry.personId);
      if (ownerUserId && (!existing || existing.state !== 'claimed')) {
        await enqueueIntegrationJob(
          client,
          'gmail.send',
          { resultRightId: rightId, resultVersionId: next.id, ownerUserId },
          `progression-right:${rightId}:${ownerUserId}`,
        );
      }
    }
  }

  return { openedFinalRounds, added, updated, revoked, acknowledged };
}
