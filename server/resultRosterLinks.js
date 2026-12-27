import {normalizeResultName, normalizeResultText} from '../shared/resultMatching.js';

const key = row => [normalizeResultName(row.name), normalizeResultText(row.school)].join('\u001f');
function repeated(rows, getKey) {
  const seen = new Set(), duplicates = new Set();
  for (const row of rows) {
    const value = getKey(row);
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return duplicates;
}

// References never participate in scoring or eligibility. Missing/ambiguous IDs require manual verification.
export async function rosterLinks(client, draft, entries, previous) {
  const roster = draft.rows.filter(r => r.side === 'roster');
  if (!roster.some(r => r.itemId)) return [];
  const { rows } = await client.query(
    `SELECT ai.id, a.id application_id,a.source,a.owner_user_id, u.is_active,
            concat_ws(' ',ap.first_name_en,ap.middle_name_en,ap.last_name_en) name, ap.school_name school
       FROM application_items ai JOIN applications a ON a.id=ai.application_id
       JOIN applicants ap ON ap.id=a.applicant_id LEFT JOIN users u ON u.id=a.owner_user_id
      WHERE ai.exam_round_id=$1 AND a.status='approved' AND a.deleted_at IS NULL`,[draft.roundId]);
  const { rows: used } = await client.query(
    `SELECT person_id,application_item_id item FROM result_owners WHERE exam_round_id=$1 AND active
     UNION ALL SELECT person_id,item_id FROM result_school_links WHERE exam_round_id=$1`,[draft.roundId]);
  const boundPeople = new Set(used.map(r=>r.person_id));
  const boundItems = new Set(used.map(r=>r.item));
  const old = new Map((previous?.entries || []).map(e=>[e.personId,e]));
  const byItem = new Map(rows.map(r=>[r.id,r]));
  const bySource = new Map(roster.map(r=>[r.id,r]));
  const duplicateItems = repeated(roster,r=>r.itemId);
  const ambiguous = new Set([...repeated(rows,key),...repeated(roster,key),...repeated(entries,key)]);
  const links = [];
  for (const entry of entries) {
    const source = entry.sourceIds.map(id=>bySource.get(id)).find(Boolean);
    const item = byItem.get(source?.itemId);
    if (!item || entry.special || boundPeople.has(entry.personId) || boundItems.has(item.id)
        || duplicateItems.has(item.id) || ambiguous.has(key(entry))
        || key(source)!==key(item) || key(entry)!==key(item)
        || (old.has(entry.personId) && key(old.get(entry.personId))!==key(entry))) continue;
    if (item.source !== 'school' && (!['self','final'].includes(item.source) || !item.is_active)) continue;
    links.push({person:entry.personId,item:item.id,application:item.application_id,
      school:item.source==='school',owner:item.source==='school'?null:item.owner_user_id});
  }
  return links;
}

export async function saveRosterLinks(client, roundId, links, actorId) {
  if (!links.length) return;
  await client.query(`
    WITH links AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(person uuid,item uuid,application uuid,school boolean,owner uuid)
    ), schools AS (
      INSERT INTO result_school_links(exam_round_id,person_id,item_id)
      SELECT $2,person,item FROM links WHERE school ON CONFLICT DO NOTHING
    ), owners AS (
      INSERT INTO result_owners(exam_round_id,person_id,user_id,application_item_id,application_id,bound_by,reason)
      SELECT $2,person,owner,item,application,$3,'ตรวจสอบรหัสรายการสมัคร ชื่อ และโรงเรียนตรงกัน'
      FROM links WHERE NOT school ON CONFLICT DO NOTHING RETURNING *
    )
    INSERT INTO result_owner_audit(exam_round_id,person_id,new_user_id,application_item_id,actor_user_id,reason)
    SELECT exam_round_id,person_id,user_id,application_item_id,bound_by,reason FROM owners`,
    [JSON.stringify(links),roundId,actorId]);
}
