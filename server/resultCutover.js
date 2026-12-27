import { review } from '../shared/resultDecisions.js';
import { loadDraft } from './resultDrafts.js';

/**
 * Inspects whether a round that already has legacy published results or claimed invitations
 * can safely cut over to a versioned `result_heads` head without opening duplicate rights
 * or leaving active verification grants / unlinked claims behind.
 * Never returns or prints PII.
 */
export async function checkCutover(client, roundId, draftId = null) {
  const headRes = await client.query('SELECT current_version_id FROM result_heads WHERE exam_round_id = $1', [roundId]);
  const legacyResultsRes = await client.query(
    `SELECT count(*)::int AS n
     FROM results res
     JOIN application_items ai ON ai.id = res.application_item_id
     WHERE ai.exam_round_id = $1 AND res.published_at IS NOT NULL`,
    [roundId],
  );
  const legacyClaimedRes = await client.query(
    `SELECT fi.id, fi.heat_application_item_id, fi.final_exam_round_id, fi.claimed_application_id
     FROM final_invitations fi
     JOIN application_items ai ON ai.id = fi.heat_application_item_id
     WHERE ai.exam_round_id = $1 AND fi.claimed_application_id IS NOT NULL`,
    [roundId],
  );
  const activeGrantsRes = await client.query(
    `SELECT count(*)::int AS n
     FROM final_verification_grants fg
     JOIN application_items ai ON ai.id = fg.heat_application_item_id
     WHERE ai.exam_round_id = $1 AND fg.claimed_at IS NULL AND fg.expires_at > now()`,
    [roundId],
  );
  const legacyDraftsRes = await client.query(
    `SELECT count(*)::int AS n
     FROM result_import_batches
     WHERE exam_round_id = $1 AND status = 'draft'`,
    [roundId],
  );

  const blockers = [];
  const legacyResults = legacyResultsRes.rows[0].n;
  const legacyClaimed = legacyClaimedRes.rowCount;
  const activeGrants = activeGrantsRes.rows[0].n;
  const legacyDrafts = legacyDraftsRes.rows[0].n;
  let draftEntries = 0;

  if (headRes.rowCount) {
    // Already cut over to versioned results
    return {
      alreadyCutOver: true,
      blockers: [],
      counts: { legacyResults, legacyClaimed, activeGrants, legacyDrafts, draftEntries },
    };
  }

  if (legacyResults === 0 && legacyClaimed === 0 && activeGrants === 0) {
    return {
      alreadyCutOver: false,
      blockers: [],
      counts: { legacyResults: 0, legacyClaimed: 0, activeGrants: 0, legacyDrafts, draftEntries },
    };
  }

  if (activeGrants > 0) blockers.push('ACTIVE_VERIFICATION_GRANT');

  if (legacyClaimed > 0) {
    // Verify every legacy claimed item has a matching claimed right OR explicit owner link to prevent re-opening a second right!
    const claimedItemIds = legacyClaimedRes.rows.map((r) => r.heat_application_item_id);
    const linkedOwnersRes = await client.query(
      `SELECT ro.application_item_id, rr.state
       FROM result_owners ro
       LEFT JOIN result_rights rr ON rr.person_id = ro.person_id AND rr.source_round_id = ro.exam_round_id
       WHERE ro.exam_round_id = $1 AND ro.active = true AND ro.application_item_id = ANY($2::uuid[])`,
      [roundId, claimedItemIds],
    );
    const linkedClaimedItems = new Set(
      linkedOwnersRes.rows.filter((r) => r.state === 'claimed').map((r) => r.application_item_id),
    );
    const unlinked = claimedItemIds.filter((id) => !linkedClaimedItems.has(id));
    if (unlinked.length > 0) blockers.push('UNLINKED_CLAIM');
  }

  if (draftId) {
    const draft = await loadDraft(client, draftId);
    const reviewed = review(draft, draft.decisions);
    draftEntries = reviewed.entries.length;
    if (reviewed.issues.length > 0) blockers.push('DRAFT_HAS_ISSUES');
    if (legacyResults > 0 && draftEntries === 0) blockers.push('EMPTY_CUTOVER_DRAFT');
  }

  return {
    alreadyCutOver: false,
    blockers,
    counts: { legacyResults, legacyClaimed, activeGrants, legacyDrafts, draftEntries },
  };
}
