import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPLICATION_HEADERS, sheetIdentityDigest,
  APPLICATION_HEADERS_26,
  APPLICATION_HEADERS_WITH_MIDDLE,
  LEGACY_APPLICATION_HEADERS,
  applicationValuesFromPrevious,
  APPLICATION_ITEM_METADATA_KEY,
  applicationValuesFromLegacy,
  clearApplicationSheetRowByItemId,
  ensureApplicationSheetLayout,
  verifyApplicationSheetClearTarget,
  writeApplicationSheetRow,
  readApplicationSheetRows,
} from '../server/applicationSheetLayout.js';

function columnLetter(count) {
  let value = count;
  let output = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    output = String.fromCharCode(65 + remainder) + output;
    value = Math.floor((value - 1) / 26);
  }
  return output;
}

function matchesDeveloperMetadata(meta, lookup = {}) {
  if (lookup.metadataId != null && meta.metadataId !== lookup.metadataId) return false;
  if (lookup.metadataKey && meta.metadataKey !== lookup.metadataKey) return false;
  if (lookup.metadataValue && meta.metadataValue !== lookup.metadataValue) return false;
  if (lookup.visibility && meta.visibility !== lookup.visibility) return false;
  const dim = meta.location?.dimensionRange;
  if (lookup.locationMatchingStrategy === 'EXACT_LOCATION') {
    const expected = lookup.metadataLocation.dimensionRange;
    if (!dim || !expected || ['sheetId','dimension','startIndex','endIndex'].some(k => dim[k] !== expected[k])) return false;
  }
  if (lookup.locationType === 'ROW' && dim?.dimension !== 'ROWS') return false;
  if (lookup.metadataLocation?.sheetId != null && Number(dim?.sheetId) !== Number(lookup.metadataLocation.sheetId)) return false;
  return true;
}

function mockSheet(headers = LEGACY_APPLICATION_HEADERS, { spreadsheetId = 'workbook', sheetId = 7, title = 'BBB - Heat 2026' } = {}) {
  const state = {
    spreadsheetId,
    sheetId,
    title,
    headers: [...headers],
    rows: [Array.from({ length: headers.length }, (_, i) => `value-${i}`)],
    metadata: [],
    batches: [],
    nextMetadataId: 100,
    writeRequests: [],
    dataFilterUpdates: [],
    staticClearUpdateCells: [],
    formatMutations: [],
    onAfterMetadataSearch: null,
    onAfterBatchGet: null,
    batchGetResponseOverride: null,
  };
  if (headers === LEGACY_APPLICATION_HEADERS) state.rows[0][0] = 'item-1';
  const request = async (url, options = {}) => {
    const path = decodeURIComponent(url);
    const body = options.body ? JSON.parse(options.body) : {};
    if (path.includes('?fields=') && path.includes('sheets.properties')) {
      return {
        spreadsheetId: state.spreadsheetId,
        sheets: [{ properties: { sheetId: state.sheetId, title: state.title, gridProperties: { rowCount: Math.max(2, state.rows.length + 1), columnCount: state.headers.length } } }],
      };
    }
    if (path.includes('/developerMetadata:search')) {
      const lookup = body.dataFilters?.[0]?.developerMetadataLookup || {};
      const matched = state.metadata.filter((m) => matchesDeveloperMetadata(m, lookup)).map((developerMetadata) => ({ developerMetadata: structuredClone(developerMetadata) }));
      if (state.onAfterMetadataSearch) {
        const hook = state.onAfterMetadataSearch;
        state.onAfterMetadataSearch = null;
        hook({ lookup, matched });
      }
      return { matchedDeveloperMetadata: matched };
    }
    if (path.endsWith('/values:batchGetByDataFilter')) {
      if (state.batchGetResponseOverride) {
        const override = state.batchGetResponseOverride;
        state.batchGetResponseOverride = null;
        return typeof override === 'function' ? override(body) : override;
      }
      const valueRanges = [];
      for (const filter of body.dataFilters || []) {
        const lookup = filter.developerMetadataLookup || {};
        for (const meta of state.metadata) {
          if (!matchesDeveloperMetadata(meta, lookup)) continue;
          const dim = meta.location.dimensionRange;
          if (dim.sheetId !== state.sheetId) continue;
          const row = state.rows[dim.startIndex - 1];
          if (!row) continue;
          const rowNumber = dim.startIndex + 1;
          const trimmed = [...row];
          while (trimmed.length && trimmed[trimmed.length - 1] === '') trimmed.pop();
          valueRanges.push({
            dataFilters: [filter],
            valueRange: {
              range: `'${state.title}'!A${rowNumber}:${columnLetter(row.length)}${rowNumber}`,
              majorDimension: 'ROWS',
              ...(trimmed.length ? { values: [trimmed] } : {}),
            },
          });
        }
      }
      if (state.onAfterBatchGet) {
        const hook = state.onAfterBatchGet;
        state.onAfterBatchGet = null;
        hook({ body, valueRanges });
      }
      return { spreadsheetId: state.spreadsheetId, valueRanges };
    }
    if (path.endsWith('/values:batchUpdateByDataFilter')) {
      state.writeRequests.push({ method: options.method || 'POST', path, body: structuredClone(body) });
      state.dataFilterUpdates.push(structuredClone(body));
      const responses = [];
      let totalUpdatedRows = 0;
      let totalUpdatedColumns = 0;
      let totalUpdatedCells = 0;
      for (const entry of body.data || []) {
        const lookup = entry.dataFilter?.developerMetadataLookup || {};
        const values = entry.values?.[0] || [];
        for (const meta of state.metadata) {
          if (!matchesDeveloperMetadata(meta, lookup)) continue;
          const dim = meta.location.dimensionRange;
          if (dim.sheetId !== state.sheetId) continue;
          const rowIdx = dim.startIndex - 1;
          const row = state.rows[rowIdx];
          if (!row) continue;
          // Mirror Google Sheets API v4 contract: write ONLY the provided columns (e.g. A:Y),
          // leaving any columns beyond values.length (e.g. staff columns Z+) untouched.
          for (let col = 0; col < values.length; col += 1) {
            row[col] = values[col];
          }
          const rowNumber = dim.startIndex + 1;
          const updatedColumns = values.length;
          responses.push({
            spreadsheetId: state.spreadsheetId,
            updatedRange: `'${state.title}'!A${rowNumber}:${columnLetter(updatedColumns)}${rowNumber}`,
            updatedRows: 1,
            updatedColumns,
            updatedCells: updatedColumns,
            dataFilter: entry.dataFilter,
          });
          totalUpdatedRows += 1;
          totalUpdatedColumns = Math.max(totalUpdatedColumns, updatedColumns);
          totalUpdatedCells += updatedColumns;
        }
      }
      return {
        spreadsheetId: state.spreadsheetId,
        totalUpdatedRows,
        totalUpdatedColumns,
        totalUpdatedCells,
        totalUpdatedSheets: responses.length ? 1 : 0,
        responses,
      };
    }
    if (path.endsWith('/values:batchClearByDataFilter')) {
      state.writeRequests.push({ method: options.method || 'POST', path, body: structuredClone(body) });
      throw new Error(`Unexpected batchClearByDataFilter request (would wipe staff columns Z+): ${path}`);
    }
    if (path.includes('!A1:AK1')) return { values: [state.headers] };
    if (path.endsWith('!A2:AK')) return { values: state.rows };
    if (path.endsWith('!A2:Y')) return { values: state.rows };
    if (path.endsWith('!A2:A')) return { values: state.rows.map((row) => [row[0]]) };
    if (path.endsWith('!A:Y')) return { values: [state.headers, ...state.rows] };
    if (options.method === 'PUT') {
      state.writeRequests.push({ method: 'PUT', path, body: structuredClone(body) });
      const row = Number(path.match(/!A(\d+):/)[1]) - 2;
      state.rows[row] = body.values[0];
      return {};
    }
    if (path.endsWith(':batchUpdate')) {
      state.writeRequests.push({ method: 'POST', path, body: structuredClone(body) });
      state.batches.push(body.requests);
      for (const req of body.requests) {
        if (req.repeatCell || req.updateSheetProperties || req.setBasicFilter || req.updateDimensionProperties || req.deleteDimension) {
          state.formatMutations.push(structuredClone(req));
        }
        if (req.moveDimension) {
          const {source, destinationIndex} = req.moveDimension;
          for (const row of [state.headers, ...state.rows]) row.splice(destinationIndex,0,...row.splice(source.startIndex,1));
        }
        if (req.deleteDimension) {
          const { startIndex, endIndex } = req.deleteDimension.range;
          if (req.deleteDimension.range.dimension === 'ROWS') {
            state.rows.splice(startIndex - 1, endIndex - startIndex);
            state.metadata = state.metadata.filter(m => m.location.dimensionRange.startIndex !== startIndex);
            for (const {location: {dimensionRange: dim}} of state.metadata) {
              if (dim.startIndex > startIndex) { dim.startIndex--; dim.endIndex--; }
            }
            continue;
          }
          state.headers.splice(startIndex, endIndex - startIndex);
          state.rows.forEach((row) => row.splice(startIndex, endIndex - startIndex));
        }
        if (req.createDeveloperMetadata) {
          const id = req.createDeveloperMetadata.developerMetadata.metadataId;
          if (id && state.metadata.some(meta => meta.metadataId === id)) throw new Error('metadata ID collision');
          state.metadata.push({
            metadataId: state.nextMetadataId++,
            ...req.createDeveloperMetadata.developerMetadata,
          });
        }
        if (req.deleteDeveloperMetadata) {
          const lookup = req.deleteDeveloperMetadata.dataFilter?.developerMetadataLookup || {};
          state.metadata = state.metadata.filter((m) => !matchesDeveloperMetadata(m, lookup));
        }
        if (req.updateCells) {
          const { rowIndex } = req.updateCells.start;
          const values = req.updateCells.rows[0].values.map((c) => c.userEnteredValue.stringValue ?? c.userEnteredValue.numberValue);
          if (rowIndex > 0 && values.every((v) => v === '')) {
            state.staticClearUpdateCells.push(structuredClone(req));
          }
          if (rowIndex === 0) state.headers = values;
          else {
            const row = state.rows[rowIndex - 1] ||= [];
            row.splice(req.updateCells.start.columnIndex, values.length, ...values);
          }
        }
      }
      return {};
    }
    throw new Error(`Unexpected request ${path}`);
  };
  return { state, request };
}

test('migrates legacy rows in the requested order and preserves row identity', async () => {
  const { state, request } = mockSheet();
  const oldRow = [...state.rows[0]];
  await ensureApplicationSheetLayout(request, 'workbook', 'BBB - Heat 2026');
  assert.equal(APPLICATION_HEADERS.length, 25);
  assert.deepEqual(state.rows[0], applicationValuesFromLegacy(oldRow, state.title));
  assert.deepEqual(state.rows[0], [oldRow[3], oldRow[4], oldRow[14], ...oldRow.slice(16,24), oldRow[5], oldRow[6], 'HEAT', oldRow[8], ...oldRow.slice(10,14), ...oldRow.slice(24,28), oldRow[30], oldRow[28]]);
  assert.deepEqual(state.headers, APPLICATION_HEADERS);
  assert.equal(state.metadata[0].metadataValue, 'item-1');
  assert.equal(state.metadata[0].metadataKey, APPLICATION_ITEM_METADATA_KEY);
  assert.equal(state.metadata[0].location.dimensionRange.startIndex, 1);
  const batches = state.batches.length;
  await ensureApplicationSheetLayout(request, 'workbook', 'BBB - Heat 2026');
  assert.equal(state.batches.length, batches, 'repeated migration must not delete additional columns');
});

test('updates migrated rows through metadata and inserts values and identity atomically', async () => {
  const { state, request } = mockSheet();
  const values = APPLICATION_HEADERS.map((_, i) => (i === 22 ? 100 : `new-${i}`));
  const first = await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-1', values);
  assert.deepEqual(first, { outcome: 'updated', rowNumber: 2 });
  const second = await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-2', values);
  assert.deepEqual(second, { outcome: 'inserted', rowNumber: 3 });
  const last = state.batches.at(-1);
  assert.ok(last.some((r) => r.appendDimension?.dimension === 'ROWS'));
  assert.ok(last.some((r) => r.updateCells));
  assert.ok(last.some((r) => r.createDeveloperMetadata));
  const retry = await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-2', values);
  assert.equal(retry.outcome, 'updated');
  assert.equal(state.rows.length, 2);
});

test('a lost Sheets insert response and delayed metadata search leave exactly one row', async () => {
  const { state, request } = mockSheet();
  const values = APPLICATION_HEADERS.map((_, index) => `cell-${index}`);
  const title = 'BBB - Heat 2026';
  await ensureApplicationSheetLayout(request, 'workbook', title);
  let loseFirstResponse = true;
  let hideMetadata = false;
  let firstId;
  const flakyRequest = async (url, options = {}) => {
    if (url.includes('/developerMetadata:search') && hideMetadata) return { matchedDeveloperMetadata: [] };
    if (url.endsWith(`/developerMetadata/${firstId}`)) {
      return state.metadata.find((metadata) => metadata.metadataId === firstId);
    }
    const metadata = JSON.parse(options.body || '{}').requests?.find((entry) => entry.createDeveloperMetadata)
      ?.createDeveloperMetadata.developerMetadata;
    if (metadata?.metadataValue === 'item-2') {
      if (state.metadata.some((entry) => entry.metadataId === metadata.metadataId)) {
        throw Object.assign(new Error('duplicate metadata ID'), { googleStatus: 400 });
      }
      const result = await request(url, options);
      if (loseFirstResponse) {
        loseFirstResponse = false;
        firstId = metadata.metadataId;
        throw new Error('response lost');
      }
      return result;
    }
    return request(url, options);
  };
  await assert.rejects(writeApplicationSheetRow(flakyRequest, 'workbook', title, 'item-2', values), /response lost/);
  assert.ok(Number.isInteger(firstId));
  hideMetadata = true;
  await assert.rejects(writeApplicationSheetRow(flakyRequest, 'workbook', title, 'item-2', values), /duplicate metadata ID/);
  hideMetadata = false;
  const retry = await writeApplicationSheetRow(flakyRequest, 'workbook', title, 'item-2', values);
  assert.deepEqual(retry, { outcome: 'updated', rowNumber: 3 });
  assert.deepEqual(state.metadata.filter((metadata) => metadata.metadataValue === 'item-2').map((metadata) => metadata.metadataId), [firstId]);
  assert.equal(state.rows.length, 2);
});

test('unknown layouts stop before destructive changes', async () => {
  const { state, request } = mockSheet(['Custom header']);
  await assert.rejects(ensureApplicationSheetLayout(request, 'workbook', 'BBB - Heat 2026'), /Unexpected application headers/);
  assert.equal(state.batches.length, 0);
});

test('migrates the existing 27-column sheet and splits past papers into separate lines', async () => {
  const { state, request } = mockSheet(APPLICATION_HEADERS_WITH_MIDDLE);
  state.rows[0][21] = 'Paper 2024 — Level 1 | Paper 2025 — Level 1';
  const before = [...state.rows[0]];
  await ensureApplicationSheetLayout(request, 'workbook', 'BBB - Heat 2026');
  assert.deepEqual(state.headers, APPLICATION_HEADERS);
  assert.deepEqual(state.rows[0], applicationValuesFromPrevious(before, state.title));
  assert.equal(state.rows[0][19], 'Paper 2024 — Level 1\nPaper 2025 — Level 1');
  assert.equal(state.metadata.length, 0, 'existing row identities are preserved');
  assert.ok(state.batches[0].some((r) => r.autoResizeDimensions));
});

test('Mock source reads and application updates follow row metadata after sorting', async () => {
  const { state, request } = mockSheet();
  const first = APPLICATION_HEADERS.map(() => 'First applicant');
  const second = APPLICATION_HEADERS.map(() => 'Second applicant');
  await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-1', first);
  await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-2', second);
  state.rows.reverse();
  for (const metadata of state.metadata) {
    const location = metadata.location.dimensionRange;
    location.startIndex = location.startIndex === 1 ? 2 : 1;
    location.endIndex = location.startIndex + 1;
  }
  const source = await readApplicationSheetRows(request, 'workbook', 'BBB - Heat 2026');
  assert.deepEqual(source.get('item-1'), first);
  assert.deepEqual(source.get('item-2'), second);
  const updated = await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-1', first);
  assert.equal(updated.rowNumber, 3);
  assert.deepEqual(state.rows[0], second);
});

test('clearApplicationSheetRowByItemId stops read-only on target/header/duplicate/Sort-range-swap mismatches, clears ONLY target A:Y via metadata-bound batchUpdateByDataFilter even after mid-flight sort and row insertion, preserves header/formatting/other applicants/Z+ staff columns, and is idempotent', async () => {
  // 1) Same tab title but different sheetId (even with legacy 37-col headers!) -> MANUAL_REVIEW_REQUIRED with ZERO writes!
  {
    const { state, request } = mockSheet(LEGACY_APPLICATION_HEADERS, { sheetId: 99, title: 'BBB - Heat 2026' });
    await assert.rejects(
      clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7 }),
      (err) => err.manualReviewRequired === true && /expected sheetId 7, found 99/.test(err.message),
    );
    assert.equal(state.writeRequests.length, 0, 'same-name/different-sheetId must send ZERO write requests');
    assert.deepEqual(state.headers, LEGACY_APPLICATION_HEADERS, 'legacy headers must NOT be migrated during clear');
  }

  // 2) Legacy 37-column headers -> MANUAL_REVIEW_REQUIRED with ZERO writes!
  {
    const { state, request } = mockSheet(LEGACY_APPLICATION_HEADERS, { sheetId: 7, title: 'BBB - Heat 2026' });
    await assert.rejects(
      verifyApplicationSheetClearTarget(request, 'workbook', 'BBB - Heat 2026', { expectedSheetId: 7 }),
      (err) => err.manualReviewRequired === true && /Legacy 37-column/.test(err.message),
    );
    await assert.rejects(
      clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7 }),
      (err) => err.manualReviewRequired === true && /Legacy 37-column/.test(err.message),
    );
    assert.equal(state.writeRequests.length, 0, 'legacy 37-col sheet must never be mutated by clear');
    assert.deepEqual(state.headers, LEGACY_APPLICATION_HEADERS);
  }

  // 3) Legacy 27-column headers (with middle name) -> MANUAL_REVIEW_REQUIRED with ZERO writes!
  {
    const { state, request } = mockSheet(APPLICATION_HEADERS_WITH_MIDDLE, { sheetId: 7, title: 'BBB - Heat 2026' });
    await assert.rejects(
      clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7 }),
      (err) => err.manualReviewRequired === true && /Legacy 27-column/.test(err.message),
    );
    assert.equal(state.writeRequests.length, 0, 'legacy 27-col sheet must never be mutated by clear');
    assert.deepEqual(state.headers, APPLICATION_HEADERS_WITH_MIDDLE);
  }

  // 4) Spreadsheet ID mismatch -> MANUAL_REVIEW_REQUIRED with ZERO writes!
  {
    const { state, request } = mockSheet(APPLICATION_HEADERS, { spreadsheetId: 'other-workbook', sheetId: 7, title: 'BBB - Heat 2026' });
    await assert.rejects(
      clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7 }),
      (err) => err.manualReviewRequired === true && /spreadsheet ID mismatch/.test(err.message),
    );
    assert.equal(state.writeRequests.length, 0);
  }

  // Setup normal 25-column sheet with staff columns Z:AA and two applicants A (row 2) and B (row 3)
  const { state, request } = mockSheet();
  const rowA = APPLICATION_HEADERS.map((_, i) => (i === 12 ? 'BBB' : i === 15 ? 'Primary 1' : i === 2 ? 'Alice' : i === 3 ? 'Alpha' : i === 8 ? 'alice@example.test' : i === 9 ? '0811111111' : `A-${i}`));
  const rowB = APPLICATION_HEADERS.map((_, i) => (i === 12 ? 'BBB' : i === 15 ? 'Primary 1' : i === 2 ? 'Bob' : i === 3 ? 'Bravo' : i === 8 ? 'bob@example.test' : i === 9 ? '0822222222' : `B-${i}`));
  await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-1', rowA);
  await writeApplicationSheetRow(request, 'workbook', 'BBB - Heat 2026', 'item-2', rowB);
  state.headers.push('Staff Note', 'Checked By');
  state.rows[0].push('Keep note A', 'Officer A');
  state.rows[1].push('Keep note B', 'Officer B');
  const expectedHeaders = [...state.headers];
  state.writeRequests.length = 0;
  state.dataFilterUpdates.length = 0;
  state.staticClearUpdateCells.length = 0;
  state.formatMutations.length = 0;

  const identityA = { competition: 'BBB', grade: 'Primary 1', firstNameEn: 'Alice', lastNameEn: 'Alpha', contactEmail: 'alice@example.test', contactPhone: '0811111111' };
  const identityB = { competition: 'BBB', grade: 'Primary 1', firstNameEn: 'Bob', lastNameEn: 'Bravo', contactEmail: 'bob@example.test', contactPhone: '0822222222' };

  // 5) Sort range swaps row data in place (B moves into row 2, A moves into row 3) while DeveloperMetadata stays on row 2 ->
  //    pre-write identity check detects Sort range swap BEFORE any write, ZERO writes sent, B + A + Z:AA stay 100% intact!
  state.onAfterMetadataSearch = () => {
    const tmp = state.rows[0];
    state.rows[0] = state.rows[1];
    state.rows[1] = tmp;
  };
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /possible Sort range row swap/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0, 'Sort range row swap must send ZERO write requests');
  assert.deepEqual(state.rows[0].slice(0, 25), rowB, 'Applicant B data must stay 100% intact');
  assert.deepEqual(state.rows[0].slice(25), ['Keep note B', 'Officer B']);
  assert.deepEqual(state.rows[1].slice(0, 25), rowA, 'Applicant A data must stay untouched');
  assert.deepEqual(state.rows[1].slice(25), ['Keep note A', 'Officer A']);

  // Restore row order so A is back on row 2, B on row 3
  [state.rows[0], state.rows[1]] = [state.rows[1], state.rows[0]];

  // 6) Cross-tab & same-tab duplicate metadata -> MANUAL_REVIEW_REQUIRED, ZERO writes!
  const meta2 = state.metadata.find((m) => m.metadataValue === 'item-2');
  state.metadata.push({ ...structuredClone(meta2), metadataId: 9001, location: { dimensionRange: { ...meta2.location.dimensionRange, sheetId: 88 } } });
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-2', { expectedSheetId: 7 }),
    (err) => err.manualReviewRequired === true && /Duplicate application row metadata/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0);
  state.metadata.pop();
  state.metadata.push({ ...structuredClone(meta2), metadataId: 9002 });
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-2', { expectedSheetId: 7 }),
    (err) => err.manualReviewRequired === true && /Duplicate application row metadata/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0);
  state.metadata.pop();

  // 7) Metadata missing from start without prior clear record -> MANUAL_REVIEW_REQUIRED, ZERO writes!
  const savedMeta1 = state.metadata.find((m) => m.metadataValue === 'item-1');
  state.metadata = state.metadata.filter((m) => m.metadataValue !== 'item-1');
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /metadata was not found/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0);
  assert.deepEqual(state.rows[0].slice(0, 25), rowA);
  state.metadata.push(savedMeta1);

  // 8) Metadata disappears between search and pre-write read -> MANUAL_REVIEW_REQUIRED, ZERO writes!
  state.onAfterMetadataSearch = () => {
    state.metadata = state.metadata.filter((m) => m.metadataValue !== 'item-1');
  };
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /metadata disappeared or could not be read/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0);
  state.metadata.push(savedMeta1);

  // 9) Missing valueRange, incomplete range (A2:E2), wrong tab, or mismatched dataFilter -> MANUAL_REVIEW_REQUIRED, ZERO writes!
  state.batchGetResponseOverride = (body) => ({ spreadsheetId: 'workbook', valueRanges: [{ dataFilters: body.dataFilters }] });
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /missing valueRange/.test(err.message),
  );
  state.batchGetResponseOverride = (body) => ({
    spreadsheetId: 'workbook',
    valueRanges: [{ dataFilters: body.dataFilters, valueRange: { range: "'BBB - Heat 2026'!A2:E2", majorDimension: 'ROWS' } }],
  });
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /ambiguous or incomplete range/.test(err.message),
  );
  state.batchGetResponseOverride = (body) => ({
    spreadsheetId: 'workbook',
    valueRanges: [{ dataFilters: body.dataFilters, valueRange: { range: "'Other Tab'!A2:Y2", majorDimension: 'ROWS' } }],
  });
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /ambiguous or incomplete range/.test(err.message),
  );
  state.batchGetResponseOverride = () => ({
    spreadsheetId: 'workbook',
    valueRanges: [{ dataFilters: [], valueRange: { range: "'BBB - Heat 2026'!A2:Y2", majorDimension: 'ROWS' } }],
  });
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /matching developerMetadata filter/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0);

  // 10) Empty metadata row without prior clear record (e.g. A moved while stale metadata stayed on empty row) -> MANUAL_REVIEW_REQUIRED, ZERO writes!
  const savedRowAValues = [...state.rows[0]];
  for (let c = 0; c < 25; c += 1) state.rows[0][c] = '';
  await assert.rejects(
    clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA }),
    (err) => err.manualReviewRequired === true && /without a prior clear record/.test(err.message),
  );
  assert.equal(state.writeRequests.length, 0);
  state.rows[0] = savedRowAValues;

  // 11) Automatic clear of A (item-1) when B MOVES INTO A's OLD ROW 2 between search/read and values:batchUpdateByDataFilter!
  //     (Simulates sorting where row-level metadata moves with the rows AFTER pre-write read and BEFORE write!)
  state.onAfterBatchGet = () => {
    state.rows.reverse(); // Row 2 is now Bob (item-2), Row 3 is now Alice (item-1)
    for (const metadata of state.metadata) {
      const dim = metadata.location.dimensionRange;
      dim.startIndex = dim.startIndex === 1 ? 2 : 1;
      dim.endIndex = dim.startIndex + 1;
    }
  };
  const clearA = await clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', { expectedSheetId: 7, expectedRowIdentity: identityA });
  assert.deepEqual(clearA, {
    cleared: true,
    alreadyCleared: false,
    itemId: 'item-1',
    sheetId: 7,
    rowNumber: 3,
    clearedColumnCount: 25,
    metadataId: savedMeta1.metadataId,
    updatedRange: "'BBB - Heat 2026'!A3:Y3",
  });
  assert.equal(state.dataFilterUpdates.length, 1, 'clear must use values:batchUpdateByDataFilter bound to metadata');
  assert.equal(state.dataFilterUpdates[0].data[0].dataFilter.developerMetadataLookup.metadataValue, 'item-1');
  assert.equal(state.dataFilterUpdates[0].data[0].values[0].length, 25);
  assert.equal(state.staticClearUpdateCells.length, 0, 'clear must NEVER use a static row index');
  assert.equal(state.formatMutations.length, 0, 'clear must NEVER mutate header or cell formatting');
  assert.deepEqual(state.headers, expectedHeaders, 'header row A1:AB1 must stay untouched');
  // Row 2 (A's old row, now occupied by B!) is 100% intact:
  assert.deepEqual(state.rows[0].slice(0, 25), rowB, 'Applicant B moved into A old row must stay 100% intact');
  assert.deepEqual(state.rows[0].slice(25), ['Keep note B', 'Officer B']);
  // Row 3 (A's moved row) has ONLY A:Y cleared while staff columns Z:AA are preserved:
  assert.deepEqual(state.rows[1].slice(0, 25), Array(25).fill(''), 'Applicant A moved row A:Y must be cleared');
  assert.deepEqual(state.rows[1].slice(25), ['Keep note A', 'Officer A'], 'Applicant A staff columns Z:AA must be preserved');
  assert.equal(state.metadata.some((m) => m.metadataValue === 'item-1'), false, 'item-1 metadata must be deleted');
  assert.equal(state.metadata.some((m) => m.metadataValue === 'item-2'), true, 'item-2 metadata must stay intact');

  // 12) Idempotent re-run of item-1 with prior clear record -> alreadyCleared: true, ZERO writes, B + staff cols untouched!
  const writesBeforeIdempotent = state.writeRequests.length;
  const rerunA = await clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-1', {
    expectedSheetId: 7,
    expectedRowIdentity: identityA,
    hasVerifiedClearEvidence: true,
  });
  assert.deepEqual(rerunA, { cleared: false, alreadyCleared: true, itemId: 'item-1', sheetId: 7 });
  assert.equal(state.writeRequests.length, writesBeforeIdempotent, 'idempotent re-run must send ZERO writes');
  assert.deepEqual(state.rows[0].slice(0, 25), rowB);
  assert.deepEqual(state.rows[0].slice(25), ['Keep note B', 'Officer B']);
  assert.deepEqual(state.rows[1].slice(25), ['Keep note A', 'Officer A']);

  // 13) Automatic clear of B (item-2) when a new row is INSERTED AT TOP between search/read and write (shifting B from row 2 to row 3)!
  state.onAfterBatchGet = () => {
    state.rows.unshift([...APPLICATION_HEADERS.map(() => 'Inserted row'), 'Inserted staff col', 'Officer Z']);
    for (const metadata of state.metadata) {
      metadata.location.dimensionRange.startIndex += 1;
      metadata.location.dimensionRange.endIndex += 1;
    }
  };
  const clearB = await clearApplicationSheetRowByItemId(request, 'workbook', 'BBB - Heat 2026', 'item-2', { expectedSheetId: 7, expectedRowIdentity: identityB });
  assert.equal(clearB.cleared, true);
  assert.equal(clearB.rowNumber, 3);
  assert.equal(clearB.updatedRange, "'BBB - Heat 2026'!A3:Y3");
  assert.equal(state.staticClearUpdateCells.length, 0);
  assert.equal(state.formatMutations.length, 0);
  assert.deepEqual(state.rows[0].slice(0, 25), APPLICATION_HEADERS.map(() => 'Inserted row'), 'inserted row at row 2 must stay intact');
  assert.deepEqual(state.rows[0].slice(25), ['Inserted staff col', 'Officer Z']);
  assert.deepEqual(state.rows[1].slice(0, 25), Array(25).fill(''), 'shifted B row 3 A:Y must be cleared');
  assert.deepEqual(state.rows[1].slice(25), ['Keep note B', 'Officer B'], 'shifted B staff columns Z:AA must be preserved');
  assert.deepEqual(state.rows[2].slice(25), ['Keep note A', 'Officer A']);
});

test('application exports separate the current channel from the round and translate confirmed states only', () => {
  for (const source of ['self', 'guest', 'school', 'final']) {
    const input = Array(LEGACY_APPLICATION_HEADERS.length).fill('');
    input[4] = 'approved';
    input[5] = source;
    input[7] = source === 'final' ? 'FINAL_X' : 'HEAT';
    input[28] = 'confirmed';
    const row = applicationValuesFromLegacy(input);
    assert.equal(row[1], 'อนุมัติ');
    assert.equal(row[11], source === 'school' ? 'สมัครแบบกลุ่ม' : 'สมัครรายบุคคล');
    assert.equal(row[13], source === 'final' ? 'FINAL X' : 'HEAT');
    assert.equal(row[24], 'ยืนยันชำระเงิน');
    input[4] = 'rejected';
    input[28] = 'pending';
    const pending = applicationValuesFromLegacy(input);
    assert.equal(pending[1], 'rejected');
    assert.equal(pending[24], 'pending');
  }
});

test('26-column migration keeps staff notes, Bangkok time, round and payment order on repeat sync', async () => {
  for (const round of ['Heat','Final','Final X']) {
    const title = 'BBB - ' + round + ' 2097';
    const {state, request} = mockSheet([...APPLICATION_HEADERS_26, 'Staff'], {title});
    const old = state.rows[0];
    old[0] = '2026-12-20T18:04:55.000Z';
    old[1] = 'approved';
    old[2] = round === 'Heat' ? 'school' : 'final';
    old[4] = 'Big Bay Bei';
    old[24] = 'confirmed';
    old[25] = 755;
    old[26] = 'manual note';
    await ensureApplicationSheetLayout(request, 'workbook', title);
    await ensureApplicationSheetLayout(request, 'workbook', title);
    assert.equal(state.batches.length, 1);
    assert.equal(state.rows[0][0], '2026/12/21 01:04 น.');
    assert.equal(state.rows[0][1], 'อนุมัติ');
    assert.equal(state.rows[0][11], round === 'Heat' ? 'สมัครแบบกลุ่ม' : 'สมัครรายบุคคล');
    assert.equal(state.rows[0][13], round.toUpperCase());
    assert.deepEqual(state.rows[0].slice(23), [755,'ยืนยันชำระเงิน','manual note']);
  }
});

test('permanent duplicate removal deletes the verified row and shifts only later rows', async () => {
  const { state, request } = mockSheet(APPLICATION_HEADERS);
  const values = APPLICATION_HEADERS.map((_, i) => 'remove-' + i);
  const keep = APPLICATION_HEADERS.map((_, i) => 'keep-' + i);
  await writeApplicationSheetRow(request, 'workbook', state.title, 'duplicate', values);
  await writeApplicationSheetRow(request, 'workbook', state.title, 'keep', keep);
  const options = { deleteRow:true, expectedSheetId:7, identityDigest:'wrong' };
  await assert.rejects(clearApplicationSheetRowByItemId(request,'workbook',state.title,'duplicate',options), /applicant details changed/);
  assert.equal(state.rows.length, 3);
  options.identityDigest = sheetIdentityDigest([12,15,2,3,8,9].map(i => values[i]));
  // Move the item after verification, before the atomic batch starts.
  const original = structuredClone(state.metadata);
  state.onAfterBatchGet = () => {
    [state.rows[1], state.rows[2]] = [state.rows[2], state.rows[1]];
    const [a,b] = state.metadata;
    [a.location,b.location] = [b.location,a.location];
  };
  await assert.rejects(clearApplicationSheetRowByItemId(request,'workbook',state.title,'duplicate',options), /metadata ID collision/);
  assert.deepEqual(state.rows.slice(1), [keep, values]);
  assert.equal(state.metadata.length, 2);
  state.metadata = original;
  [state.rows[1], state.rows[2]] = [state.rows[2], state.rows[1]];
  const result = await clearApplicationSheetRowByItemId(request,'workbook',state.title,'duplicate',options);
  assert.equal(result.deletedRow, true);
  assert.equal(state.rows.length, 2);
  assert.deepEqual(state.rows[1], keep);
  assert.equal(state.metadata.length, 1);
  assert.equal(state.metadata[0].metadataValue, 'keep');
  assert.equal(state.metadata[0].location.dimensionRange.startIndex, 2);
  assert.deepEqual(state.headers, APPLICATION_HEADERS);
});
