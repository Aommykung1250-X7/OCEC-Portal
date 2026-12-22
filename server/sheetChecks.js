import { randomUUID } from 'node:crypto';
import { getPool, transaction } from './db.js';
import { enqueueIntegrationJob } from './integrationQueue.js';
import { APPLICATION_HEADERS, APPLICATION_ITEM_METADATA_KEY } from './applicationSheetLayout.js';
import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { storageStatus } from './storageStatus.js';

const nonempty = (row) => row?.some((value) => value !== '' && value != null);
const sameCell = (a, b) => String(a ?? '') === String(b ?? '');

// Row numbers alone are unreliable after sorting. Refuse ambiguous repairs.
export function compareTab(expected, values, locations) {
  const byId = new Map(),
    occupied = new Set(),
    duplicates = new Set();
  for (const { id, index } of locations) {
    if (byId.has(id)) duplicates.add(id);
    if (occupied.has(index) || index < 1) duplicates.add(index);
    occupied.add(index);
    byId.set(id, index);
  }
  const identity = (row) => JSON.stringify([0, 2, 3, 6].map((i) => String(row[i] ?? '')));
  const unbound = new Set(values.filter((row, i) => i > 0 && nonempty(row) && !occupied.has(i)).map(identity));
  return expected.map(({ id, cells }) => {
    const index = byId.get(id);
    const actual = values[index];
    let state;
    if (duplicates.has(id) || duplicates.has(index) || unbound.has(identity(cells))) state = 'conflict';
    else if (!nonempty(actual)) state = unbound.size ? 'conflict' : 'missing';
    else if (cells.every((v, i) => sameCell(v, actual[i]))) state = 'matched';
    else if (identity(actual) !== identity(cells)) state = 'conflict';
    else state = 'outdated';
    return { id, state };
  });
}

export async function inspectTab(tab, expected, request) {
  if (!tab) return expected.map(({ id }) => ({ id, state: 'missing' }));
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(tab.drive_file_id);
  const { sheets = [] } = await request(url + '?fields=sheets.properties');
  if (!sheets.some(({ properties: p }) => p.sheetId === tab.sheet_id && p.title === tab.title))
    return expected.map(({ id }) => ({ id, state: 'conflict' }));
  const range = encodeURIComponent("'" + tab.title.replaceAll("'", "''") + "'!A:Y");
  const { values = [] } = await request(url + '/values/' + range + '?valueRenderOption=UNFORMATTED_VALUE');
  if (!values.length) return expected.map(({ id }) => ({ id, state: 'missing' }));
  if (!APPLICATION_HEADERS.every((name, i) => values[0]?.[i] === name))
    return expected.map(({ id }) => ({ id, state: 'conflict' }));
  const result = await request(url + '/developerMetadata:search', {
    method: 'POST',
    body: JSON.stringify({
      dataFilters: [
        {
          developerMetadataLookup: {
            metadataKey: APPLICATION_ITEM_METADATA_KEY,
            locationType: 'ROW',
            visibility: 'DOCUMENT',
          },
        },
      ],
    }),
  });
  const locations = (result.matchedDeveloperMetadata || []).flatMap(({ developerMetadata: m }) => {
    const d = m.location.dimensionRange;
    return d?.sheetId === tab.sheet_id ? [{ id: m.metadataValue, index: d.startIndex }] : [];
  });
  return compareTab(expected, values, locations);
}

export async function checkYear(rows, request, makeRow, repair) {
  const result = { matched: 0, missing: 0, outdated: 0, conflict: 0, queued: 0 };
  const tabs = await getPool().query(
    'SELECT t.*,s.drive_file_id FROM google_workspace_sheet_tabs t JOIN google_workspace_spreadsheets s USING(academic_year)',
  );
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.exam_round_id)) grouped.set(row.exam_round_id, []);
    grouped.get(row.exam_round_id).push({ id: row.application_item_id, cells: makeRow(row) });
  }
  for (const [round, expected] of grouped) {
    const tab = tabs.rows.find((t) => t.exam_round_id === round);
    const checks = await inspectTab(tab, expected, request);
    await transaction(async (client) => {
      await client.query(
        `INSERT INTO application_sheet_checks(application_item_id,state)
        SELECT id,state FROM jsonb_to_recordset($1::jsonb) AS v(id uuid,state text)
        ON CONFLICT(application_item_id) DO UPDATE SET state=excluded.state,checked_at=now()`,
        [JSON.stringify(checks)],
      );
      for (const { id, state } of checks) {
        result[state]++;
        if (!repair || !['missing', 'outdated'].includes(state)) continue;
        const active = await client.query(
          `SELECT 1 FROM integration_jobs WHERE kind='sheets.sync_item'
          AND payload->>'applicationItemId'=$1 AND (status IN ('pending','running')
            OR (status='failed' AND (attempts<8 OR last_error LIKE 'GOOGLE_AUTH:%' OR last_error LIKE 'MANUAL_REVIEW_REQUIRED:%')))
          LIMIT 1`,
          [id],
        );
        if (active.rowCount) continue;
        await enqueueIntegrationJob(
          client,
          'sheets.sync_item',
          { applicationItemId: id, repair: true },
          'reconcile:' + id + ':' + randomUUID(),
        );
        result.queued++;
      }
    });
  }
  return result;
}

export async function copyOverview() {
  const { rows } = await getPool().query(`WITH items AS (
    SELECT r.id,r.year,c.short_name,r.round_type,ch.checked_at,
      CASE WHEN j.status IN ('pending','running') THEN 'waiting'
           WHEN j.status='failed' THEN 'failed'
           WHEN ch.checked_at IS NOT NULL AND (m.synced_at IS NULL OR ch.checked_at>=m.synced_at)
             THEN CASE WHEN ch.state='matched' THEN 'synced' ELSE 'failed' END
           WHEN m.exam_round_id=ai.exam_round_id THEN 'synced' ELSE 'waiting' END AS state
    FROM application_items ai JOIN applications a ON a.id=ai.application_id
    JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
    LEFT JOIN google_workspace_sheet_rows m ON m.application_item_id=ai.id
    LEFT JOIN application_sheet_checks ch ON ch.application_item_id=ai.id
    LEFT JOIN LATERAL (SELECT status FROM integration_jobs WHERE kind='sheets.sync_item'
      AND payload->>'applicationItemId'=ai.id::text ORDER BY id DESC LIMIT 1) j ON true
    WHERE a.status='approved' AND a.deleted_at IS NULL)
    SELECT id,year,short_name,round_type, min(checked_at) AS checked_at,
      count(*)::int AS total, count(*) FILTER(WHERE state='synced')::int AS synced,
      count(*) FILTER(WHERE state='waiting')::int AS waiting,count(*) FILTER(WHERE state='failed')::int AS failed
    FROM items GROUP BY id,year,short_name,round_type ORDER BY year DESC,short_name,round_type`);
  return {
    rounds: rows.map((r) => ({ ...r, displayYear: formatGregorianCompetitionYear(r.year) })),
    storage: await storageStatus(),
  };
}
