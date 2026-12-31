import { randomUUID } from 'node:crypto';
import { completeDraftUpload, createResultDraft, putDraftPart } from '../server/resultDrafts.js';
import { syncRights, ensureResultRightsForOpenTargets } from '../server/resultRights.js';
import { publishVersion } from '../server/resultVersions.js';

export async function buildAndPublish({ roundId, adminId, rows }) {
  const d = await createResultDraft({
    roundId,
    coverage: 'all',
    files: {
      roster: { fileName: 'r.xlsx', rowCount: rows.roster.length },
      awards: { fileName: 'a.xlsx', rowCount: rows.awards.length },
    },
  }, adminId);
  await putDraftPart({ draftId: d.id, side: 'roster', partIndex: 0, rows: rows.roster }, adminId);
  await putDraftPart({ draftId: d.id, side: 'awards', partIndex: 0, rows: rows.awards }, adminId);
  const done = await completeDraftUpload(d.id, adminId);
  return publishVersion(
    { draftId: d.id, revision: done.draft.revision, actorId: adminId, confirm: true },
    (client, previous, next, ack) => syncRights(client, previous, next, ack, { actorId: adminId }),
  );
}

// Isolate versioned sources from suites that also exercise legacy publication.
export async function publishedRight(db, targetId, userId, name = 'Test Student', applicationId = null) {
  const prior=applicationId && (await db.query('SELECT id,exam_round_id FROM application_items WHERE application_id=$1',[applicationId])).rows[0];
  const sourceId = prior?.exam_round_id || randomUUID();
  const version = randomUUID();
  const person = randomUUID();
  const {rows:[source]} = prior ? await db.query('SELECT * FROM exam_rounds WHERE id=$1',[sourceId]) : await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date)
    SELECT $1,competition_id,'Published source',year,CASE WHEN round_type='FINAL_X' THEN 'FINAL' ELSE 'HEAT' END,
      current_date-20,current_date-10 FROM exam_rounds WHERE id=$2 RETURNING *`,[sourceId,targetId]);
  const award = source.competition_id==='bbb' && source.round_type==='HEAT' ? '1ST AWARD' : 'GOLD';
  await db.query('INSERT INTO result_versions(id,exam_round_id,version_number) VALUES($1,$2,1)',[version,sourceId]);
  await db.query('INSERT INTO result_heads(exam_round_id,current_version_id) VALUES($1,$2)',[sourceId,version]);
  await db.query(`INSERT INTO result_entries(version_id,exam_round_id,person_id,exam_no,name,school,grade,award,status,eligible_for_next)
    VALUES($1,$2,$3,$4,$5,'School','PRIMARY 1',$6,'awarded',true)`,[version,sourceId,person,person,name,award]);
  await db.query(`INSERT INTO result_owners(exam_round_id,person_id,user_id,bound_by,reason)
    VALUES($1,$2,$3,$3,'Verified owner fixture')`,[sourceId,person,userId]);
  if (prior) await db.query('UPDATE result_owners SET application_id=$1,application_item_id=$2 WHERE person_id=$3',[applicationId,prior.id,person]);
  await ensureResultRightsForOpenTargets(db);
  const right=(await db.query('SELECT id FROM result_rights WHERE person_id=$1 AND target_round_id=$2',[person,targetId])).rows[0];
  return {sourceResultRightId:right.id,sourceResultVersionId:version,sourceIdentity:{examNo:person,candidateName:name}};
}
