import { createHash } from 'node:crypto';
import { MAX_RESULT_ROWS, cleanCellText, normalizeAwardCell, normalizeFormatCell } from '../shared/resultColumns.js';
import { review } from '../shared/resultDecisions.js';
import { canonicalGradeLabel } from '../shared/resultMatching.js';
import { getPool, transaction } from './db.js';
import { resultModeFor } from './resultMode.js';

export const MAX_PART_ROWS = 500;
export const MAX_PART_BYTES = 1024 * 1024;

function fail(message, statusCode = 400, extra = {}) {
  return Object.assign(new Error(message), { statusCode, ...extra });
}

function assertDraftEnabled(roundId) {
  const mode = resultModeFor(roundId);
  if (mode === 'off') {
    throw fail('ระบบจัดการฉบับร่างผลสอบถูกปิดใช้งานสำหรับรอบนี้', 403, { code: 'RESULT_MODE_OFF' });
  }
}

function hydrateSourceRow(dbRow) {
  const row = {
    id: dbRow.row_id,
    side: dbRow.side,
    line: dbRow.line,
    no: dbRow.exam_no,
    name: dbRow.name,
    school: dbRow.school,
    grade: dbRow.grade,
  };
  if (dbRow.roster_item_ref) row.itemId = dbRow.roster_item_ref;
  if (dbRow.format) row.format = dbRow.format;
  if (dbRow.center) row.center = dbRow.center;
  if (dbRow.award !== null && dbRow.award !== undefined && dbRow.award !== '') row.award = dbRow.award;
  return row;
}

export async function loadDraft(client, draftId, { lock = false } = {}) {
  const draftRes = await client.query(
    `SELECT d.*, r.competition_id, r.year, r.round_type, r.title AS round_title,
            c.short_name AS competition_short, c.name AS competition_name
     FROM result_drafts d
     JOIN exam_rounds r ON r.id = d.exam_round_id
     JOIN competitions c ON c.id = r.competition_id
     WHERE d.id = $1
     ${lock ? 'FOR UPDATE OF d' : ''}`,
    [draftId],
  );
  if (!draftRes.rowCount) throw fail('ไม่พบฉบับร่างผลสอบที่ระบุ', 404, { code: 'DRAFT_NOT_FOUND' });
  const row = draftRes.rows[0];
  const sourceRes = await client.query(
    `SELECT row_id, side, line, exam_no, name, school, grade, format, center, award, roster_item_ref
     FROM result_draft_source_rows
     WHERE draft_id = $1
     ORDER BY side, line`,
    [draftId],
  );
  const partsRes = await client.query(
    `SELECT side, count(*)::int AS parts, coalesce(sum(row_count), 0)::int AS rows
     FROM result_draft_parts
     WHERE draft_id = $1
     GROUP BY side`,
    [draftId],
  );
  const partCounts = { roster: { parts: 0, rows: 0 }, awards: { parts: 0, rows: 0 } };
  for (const p of partsRes.rows) partCounts[p.side] = { parts: p.parts, rows: p.rows };

  return {
    id: row.id,
    roundId: row.exam_round_id,
    competitionId: row.competition_id,
    competitionShort: row.competition_short,
    competitionName: row.competition_name,
    roundTitle: row.round_title,
    year: row.year,
    roundType: row.round_type,
    coverage: row.coverage,
    status: row.status,
    revision: row.revision,
    baseVersionId: row.base_version_id || null,
    files: {
      roster: {
        fileName: row.roster_file_name,
        sheetName: row.roster_sheet_name,
        expectedRows: row.roster_expected_rows,
        mapping: row.roster_mapping || {},
        uploadedParts: partCounts.roster.parts,
        uploadedRows: partCounts.roster.rows,
      },
      awards: {
        fileName: row.awards_file_name,
        sheetName: row.awards_sheet_name,
        expectedRows: row.awards_expected_rows,
        mapping: row.awards_mapping || {},
        uploadedParts: partCounts.awards.parts,
        uploadedRows: partCounts.awards.rows,
      },
    },
    clonedEntries: Array.isArray(row.cloned_entries) ? row.cloned_entries : [],
    rows: sourceRes.rows.map(hydrateSourceRow),
    decisions: Array.isArray(row.decisions) ? row.decisions : [],
    continuityLinks: Array.isArray(row.continuity_links) ? row.continuity_links : [],
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createResultDraft({ roundId, coverage, files = {}, baseVersionId = null }, adminId) {
  assertDraftEnabled(roundId);
  if (coverage !== 'all' && coverage !== 'winners') {
    throw fail('กรุณาเลือกว่าไฟล์ผลรางวัลมีเฉพาะผู้ได้รับรางวัล (winners) หรือครบทุกคน (all)');
  }
  const rosterMeta = files?.roster || {};
  const awardsMeta = files?.awards || {};
  const rosterExpected = Number(rosterMeta.rowCount ?? rosterMeta.expectedRows ?? 0);
  const awardsExpected = Number(awardsMeta.rowCount ?? awardsMeta.expectedRows ?? 0);
  if (!Number.isInteger(rosterExpected) || rosterExpected < 0 || rosterExpected > MAX_RESULT_ROWS) {
    throw fail(`จำนวนแถวไฟล์รายชื่อต้องอยู่ระหว่าง 0 ถึง ${MAX_RESULT_ROWS}`);
  }
  if (!Number.isInteger(awardsExpected) || awardsExpected < 0 || awardsExpected > MAX_RESULT_ROWS) {
    throw fail(`จำนวนแถวไฟล์ผลรางวัลต้องอยู่ระหว่าง 0 ถึง ${MAX_RESULT_ROWS}`);
  }

  return transaction(async (client) => {
    const roundRes = await client.query(
      'SELECT id, competition_id, year, round_type FROM exam_rounds WHERE id = $1 AND active = true',
      [roundId],
    );
    if (!roundRes.rowCount) throw fail('ไม่พบรอบสอบที่ระบุในแค็ตตาล็อก', 404);

    const headRes = await client.query('SELECT current_version_id FROM result_heads WHERE exam_round_id = $1', [roundId]);
    const currentHeadId = headRes.rows[0]?.current_version_id || null;
    const effectiveBaseVersionId = baseVersionId === undefined ? currentHeadId : baseVersionId;
    if (effectiveBaseVersionId) {
      const verRes = await client.query(
        'SELECT id FROM result_versions WHERE id = $1 AND exam_round_id = $2',
        [effectiveBaseVersionId, roundId],
      );
      if (!verRes.rowCount) throw fail('baseVersionId ไม่ตรงกับรอบสอบนี้', 400);
    }

    const inserted = await client.query(
      `INSERT INTO result_drafts(
         exam_round_id, coverage, status, revision, base_version_id,
         roster_file_name, awards_file_name, roster_sheet_name, awards_sheet_name,
         roster_expected_rows, awards_expected_rows, roster_mapping, awards_mapping,
         created_by, updated_by
       ) VALUES ($1,$2,'uploading',1,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$12)
       RETURNING id`,
      [
        roundId,
        coverage,
        effectiveBaseVersionId,
        cleanCellText(rosterMeta.fileName || ''),
        cleanCellText(awardsMeta.fileName || ''),
        cleanCellText(rosterMeta.sheetName || ''),
        cleanCellText(awardsMeta.sheetName || ''),
        rosterExpected,
        awardsExpected,
        JSON.stringify(rosterMeta.mapping || {}),
        JSON.stringify(awardsMeta.mapping || {}),
        adminId,
      ],
    );
    return loadDraft(client, inserted.rows[0].id);
  });
}

function sanitizePartRow(side, rawRow) {
  if (!rawRow || typeof rawRow !== 'object') throw fail('รูปแบบแถวข้อมูลไม่ถูกต้อง');
  const line = Number(rawRow.line);
  if (!Number.isInteger(line) || line < 2) throw fail(`เลขแถวไม่ถูกต้อง: ${rawRow.line}`);
  const no = cleanCellText(rawRow.no);
  const name = cleanCellText(rawRow.name);
  const school = cleanCellText(rawRow.school);
  const grade = canonicalGradeLabel(cleanCellText(rawRow.grade));
  const format = normalizeFormatCell(rawRow.format || '');
  const center = cleanCellText(rawRow.center || '');
  const award = side === 'awards' ? normalizeAwardCell(rawRow.award || '') : '';
  if (!no || !name || !school || !grade) {
    throw fail(`แถว ${line} ขาดข้อมูลบังคับ (เลขสอบ ชื่อ โรงเรียน หรือระดับชั้น)`);
  }
  if (side === 'awards' && !award) {
    throw fail(`แถว ${line} ฝั่งผลรางวัลต้องมีรางวัลหรือสถานะ`);
  }
  const out = { id: `${side}:${line}`, side, line, no, name, school, grade };
  if (side === 'roster' && rawRow.itemId) out.itemId = cleanCellText(rawRow.itemId).toLowerCase();
  if (format) out.format = format;
  if (center) out.center = center;
  if (side === 'awards') out.award = award;
  return out;
}

export async function putDraftPart({ draftId, side, partIndex, rows }, adminId) {
  if (side !== 'roster' && side !== 'awards') throw fail('side ต้องเป็น roster หรือ awards');
  if (!Number.isInteger(partIndex) || partIndex < 0) throw fail('partIndex ไม่ถูกต้อง');
  if (!Array.isArray(rows) || rows.length > MAX_PART_ROWS) {
    throw fail(`แต่ละส่วนส่งได้ไม่เกิน ${MAX_PART_ROWS} แถว`, 400);
  }
  const serialized = JSON.stringify(rows);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_PART_BYTES) {
    throw fail('ขนาดข้อมูลต่อส่วนเกิน 1 MiB', 413);
  }
  const sanitized = rows.map((row) => sanitizePartRow(side, row));
  const canonicalJson = JSON.stringify(sanitized);
  const contentHash = createHash('sha256').update(canonicalJson).digest('hex');

  return transaction(async (client) => {
    const draftRes = await client.query(
      'SELECT id, exam_round_id, status FROM result_drafts WHERE id = $1 FOR UPDATE',
      [draftId],
    );
    if (!draftRes.rowCount) throw fail('ไม่พบฉบับร่างผลสอบ', 404);
    const draft = draftRes.rows[0];
    assertDraftEnabled(draft.exam_round_id);

    const existing = await client.query(
      'SELECT content_hash, row_count FROM result_draft_parts WHERE draft_id = $1 AND side = $2 AND part_index = $3 FOR UPDATE',
      [draftId, side, partIndex],
    );
    if (existing.rowCount) {
      if (existing.rows[0].content_hash === contentHash) {
        return { draftId, side, partIndex, rowCount: existing.rows[0].row_count, idempotent: true };
      }
      if (draft.status !== 'uploading') {
        throw fail('ฉบับร่างนี้อัปโหลดเสร็จสิ้นแล้ว ไม่สามารถเขียนทับส่วนข้อมูลเดิมด้วยเนื้อหาใหม่ได้', 409);
      }
    } else if (draft.status !== 'uploading') {
      throw fail('ฉบับร่างนี้อัปโหลดเสร็จสิ้นแล้ว ไม่สามารถเพิ่มส่วนข้อมูลใหม่ได้', 409);
    }

    const totalOtherRes = await client.query(
      'SELECT coalesce(sum(row_count), 0)::int AS total FROM result_draft_parts WHERE draft_id = $1 AND side = $2 AND part_index <> $3',
      [draftId, side, partIndex],
    );
    if (totalOtherRes.rows[0].total + sanitized.length > MAX_RESULT_ROWS) {
      throw fail(`จำนวนแถวรวมฝั่ง ${side} เกิน ${MAX_RESULT_ROWS.toLocaleString('en-US')} แถว`, 400, { code: 'MAX_ROWS_EXCEEDED' });
    }

    const minLine = sanitized.length ? Math.min(...sanitized.map((r) => r.line)) : 0;
    const maxLine = sanitized.length ? Math.max(...sanitized.map((r) => r.line)) : 0;
    await client.query(
      `INSERT INTO result_draft_parts(draft_id, side, part_index, content_hash, row_count, min_line, max_line, rows, updated_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,now())
       ON CONFLICT (draft_id, side, part_index) DO UPDATE SET
         content_hash = excluded.content_hash,
         row_count = excluded.row_count,
         min_line = excluded.min_line,
         max_line = excluded.max_line,
         rows = excluded.rows,
         updated_by = excluded.updated_by,
         updated_at = now()`,
      [draftId, side, partIndex, contentHash, sanitized.length, minLine, maxLine, canonicalJson, adminId],
    );
    return { draftId, side, partIndex, rowCount: sanitized.length, idempotent: false };
  });
}

export async function completeDraftUpload(draftId, adminId) {
  return transaction(async (client) => {
    const draftRes = await client.query(
      'SELECT * FROM result_drafts WHERE id = $1 FOR UPDATE',
      [draftId],
    );
    if (!draftRes.rowCount) throw fail('ไม่พบฉบับร่างผลสอบ', 404);
    const meta = draftRes.rows[0];
    assertDraftEnabled(meta.exam_round_id);
    if (meta.status === 'published') throw fail('ฉบับร่างนี้ถูกประกาศผลแล้ว', 409);

    if (meta.status === 'open') {
      const existingDraft = await loadDraft(client, draftId);
      return { draft: existingDraft, review: review(existingDraft, existingDraft.decisions) };
    }

    const partsRes = await client.query(
      'SELECT side, part_index, row_count, rows FROM result_draft_parts WHERE draft_id = $1 ORDER BY side, part_index',
      [draftId],
    );

    const bySide = { roster: [], awards: [] };
    const seenIndices = { roster: [], awards: [] };
    for (const part of partsRes.rows) {
      seenIndices[part.side].push(part.part_index);
      const list = Array.isArray(part.rows) ? part.rows : [];
      bySide[part.side].push(...list);
    }

    for (const side of ['roster', 'awards']) {
      const indices = seenIndices[side];
      for (let i = 0; i < indices.length; i += 1) {
        if (indices[i] !== i) {
          throw fail(`ส่วนข้อมูลฝั่ง ${side} ไม่ต่อเนื่อง (ขาด part ${i})`, 400, { code: 'INCOMPLETE_PARTS' });
        }
      }
      const expected = side === 'roster' ? meta.roster_expected_rows : meta.awards_expected_rows;
      if (expected > 0 && bySide[side].length !== expected) {
        throw fail(`จำนวนแถวฝั่ง ${side} ไม่ครบตามที่แจ้ง (${bySide[side].length}/${expected})`, 400, { code: 'ROW_COUNT_MISMATCH' });
      }
      if (bySide[side].length > MAX_RESULT_ROWS) {
        throw fail(`จำนวนแถวฝั่ง ${side} เกิน ${MAX_RESULT_ROWS}`, 400, { code: 'MAX_ROWS_EXCEEDED' });
      }
      const seenLines = new Set();
      for (const row of bySide[side]) {
        if (seenLines.has(row.line)) {
          throw fail(`พบเลขแถวซ้ำ ${row.line} ในฝั่ง ${side}`, 400, { code: 'DUPLICATE_LINE' });
        }
        seenLines.add(row.line);
      }
    }

    if (bySide.roster.length === 0 && bySide.awards.length === 0) {
      throw fail('ไม่พบข้อมูลแถวจากไฟล์รายชื่อหรือไฟล์ผลรางวัล', 400);
    }

    await client.query('DELETE FROM result_draft_source_rows WHERE draft_id = $1', [draftId]);
    const allRows = [...bySide.roster, ...bySide.awards];
    // Batch insert in chunks of 500 for fast PostgreSQL execution even at 20,000 rows!
    for (let offset = 0; offset < allRows.length; offset += 500) {
      const chunk = allRows.slice(offset, offset + 500);
      const params = [];
      const tuples = chunk.map((r, idx) => {
        const b = idx * 12;
        params.push(draftId, r.id, r.side, r.line, r.no, r.name, r.school, r.grade, r.format || null, r.center || null, r.award || null, r.itemId || null);
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12})`;
      });
      await client.query(
        `INSERT INTO result_draft_source_rows(draft_id, row_id, side, line, exam_no, name, school, grade, format, center, award, roster_item_ref)
         VALUES ${tuples.join(',')}`,
        params,
      );
    }

    await client.query(
      `UPDATE result_drafts
       SET status = 'open',
           roster_expected_rows = $2,
           awards_expected_rows = $3,
           revision = revision + 1,
           updated_by = $4,
           updated_at = now()
       WHERE id = $1`,
      [draftId, bySide.roster.length, bySide.awards.length, adminId],
    );

    const completed = await loadDraft(client, draftId);
    return { draft: completed, review: review(completed, completed.decisions) };
  });
}

export async function getDraftWithReview(draftId) {
  const draft = await loadDraft(getPool(), draftId);
  return { draft, review: review(draft, draft.decisions) };
}

export async function getLatestDraftForRound(roundId) {
  const res = await getPool().query(
    `SELECT id FROM result_drafts
     WHERE exam_round_id = $1 AND status IN ('open', 'uploading')
     ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, updated_at DESC
     LIMIT 1`,
    [roundId],
  );
  if (!res.rowCount) return null;
  const draft = await loadDraft(getPool(), res.rows[0].id);
  return { draft, review: review(draft, draft.decisions) };
}

export async function patchDraftDecisions({ draftId, revision, actions, continuityLinks }, adminId) {
  if (!Number.isInteger(revision) || revision < 1) throw fail('กรุณาระบุ revision ปัจจุบันของฉบับร่าง');
  if (actions !== undefined && !Array.isArray(actions)) throw fail('actions ต้องเป็นรายการคำสั่ง');
  if (continuityLinks !== undefined && !Array.isArray(continuityLinks)) throw fail('continuityLinks ต้องเป็นรายการ');

  return transaction(async (client) => {
    const draft = await loadDraft(client, draftId, { lock: true });
    assertDraftEnabled(draft.roundId);
    if (draft.status !== 'open') {
      throw fail(draft.status === 'published' ? 'ฉบับร่างนี้ถูกประกาศผลแล้ว' : 'ฉบับร่างยังอัปโหลดไม่เสร็จสมบูรณ์', 409);
    }
    if (draft.revision !== revision) {
      throw fail('ฉบับร่างถูกแก้ไขโดยผู้ดูแลท่านอื่นหรือหน้าต่างอื่น กรุณาโหลดข้อมูลล่าสุดแล้วลองใหม่', 409, {
        code: 'REVISION_CONFLICT',
        currentRevision: draft.revision,
      });
    }

    const nextDecisions = actions !== undefined ? actions : draft.decisions;
    const nextContinuityLinks = actions !== undefined && JSON.stringify(actions) !== JSON.stringify(draft.decisions)
      ? [] : (continuityLinks ?? draft.continuityLinks);
    const reviewed = review(draft, nextDecisions);

    // Block saving structurally invalid duplicate source usage or invalid action references
    const fatalCodes = new Set(['INVALID_ACTION', 'INVALID_STATUS', 'DUPLICATE_SOURCE_ROW']);
    const fatal = reviewed.issues.find((i) => fatalCodes.has(i.code));
    if (fatal) {
      throw fail(fatal.message, 400, { code: fatal.code, issues: reviewed.issues });
    }

    const updated = await client.query(
      `UPDATE result_drafts
       SET decisions = $2::jsonb,
           continuity_links = $3::jsonb,
           revision = revision + 1,
           updated_by = $4,
           updated_at = now()
       WHERE id = $1
       RETURNING revision, updated_at`,
      [draftId, JSON.stringify(nextDecisions), JSON.stringify(nextContinuityLinks), adminId],
    );

    const freshDraft = {
      ...draft,
      decisions: nextDecisions,
      continuityLinks: nextContinuityLinks,
      revision: updated.rows[0].revision,
      updatedBy: adminId,
      updatedAt: updated.rows[0].updated_at,
    };
    return { draft: freshDraft, review: reviewed };
  });
}

export async function getColumnTemplate(competitionId, side) {
  if (side !== 'roster' && side !== 'awards') throw fail('side ต้องเป็น roster หรือ awards');
  const res = await getPool().query(
    'SELECT competition_id, side, mapping, updated_at FROM result_column_templates WHERE competition_id = $1 AND side = $2',
    [competitionId, side],
  );
  if (!res.rowCount) return null;
  return {
    competitionId: res.rows[0].competition_id,
    side: res.rows[0].side,
    mapping: res.rows[0].mapping || {},
    updatedAt: res.rows[0].updated_at,
  };
}

const ALLOWED_TEMPLATE_KEYS = new Set(['itemId', 'no', 'name', 'firstName', 'middleName', 'lastName', 'school', 'grade', 'award', 'format', 'center']);

export async function saveColumnTemplate(competitionId, side, mapping, adminId) {
  if (side !== 'roster' && side !== 'awards') throw fail('side ต้องเป็น roster หรือ awards');
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
    throw fail('รูปแบบการจับคู่คอลัมน์ไม่ถูกต้อง');
  }
  const cleanMapping = {};
  for (const [k, v] of Object.entries(mapping)) {
    if (!ALLOWED_TEMPLATE_KEYS.has(k)) continue;
    const cleaned = cleanCellText(v);
    if (cleaned) cleanMapping[k] = cleaned.slice(0, 120);
  }
  const compRes = await getPool().query('SELECT id FROM competitions WHERE id = $1', [competitionId]);
  if (!compRes.rowCount) throw fail('ไม่พบรายการแข่งขัน', 404);

  const saved = await getPool().query(
    `INSERT INTO result_column_templates(competition_id, side, mapping, updated_by, updated_at)
     VALUES ($1,$2,$3::jsonb,$4,now())
     ON CONFLICT (competition_id, side) DO UPDATE SET
       mapping = excluded.mapping,
       updated_by = excluded.updated_by,
       updated_at = now()
     RETURNING competition_id, side, mapping, updated_at`,
    [competitionId, side, JSON.stringify(cleanMapping), adminId],
  );
  return {
    competitionId: saved.rows[0].competition_id,
    side: saved.rows[0].side,
    mapping: saved.rows[0].mapping,
    updatedAt: saved.rows[0].updated_at,
  };
}
