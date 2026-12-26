import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../server/seed.js';
import { getPool } from '../server/db.js';
import { addFilteredApplicationsToMockSheet } from '../server/googleWorkspace.js';
import { createReviewFixture, closeFixtures } from './e2e/fixtures.js';
import { installMockGoogleWorkspace } from './e2e/google-workspace-mock.js';

test('Mock and Past Papers share a Drive folder and repair combined names without duplicating rows', {
  skip: !process.env.TEST_DATABASE_URL && 'Use npm run test:db',
}, async t => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.includes('test'));
  assert.equal(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL);
  const original = globalThis.fetch;
  let ownsMockConnection = false;
  let fixture;
  const books = new Map();
  t.after(async () => {
    globalThis.fetch = original;
    if (ownsMockConnection) {
      await getPool().query("DELETE FROM google_workspace_connection WHERE singleton=true AND account_email='workspace@ocec.test'");
    }
    if (fixture) {
      const db = getPool();
      await db.query('DELETE FROM delivery_workbooks WHERE drive_file_id = ANY($1::text[])', [[...books.keys()]]);
      await db.query('DELETE FROM payment_slips WHERE id=$1', [fixture.slipId]);
      await db.query('DELETE FROM payments WHERE id=$1', [fixture.paymentId]);
      const { rows: [application] } = await db.query(
        'DELETE FROM applications WHERE id=$1 RETURNING applicant_id, owner_user_id', [fixture.id]);
      await db.query('DELETE FROM applicants WHERE id=$1', [application.applicant_id]);
      await db.query('DELETE FROM users WHERE id=$1', [application.owner_user_id]);
    }
    await closeFixtures();
    await getPool().end();
  });
  await seed();
  // The combined CI suite reuses this database for other Workspace mocks.
  assert.equal((await getPool().query('SELECT 1 FROM google_workspace_connection WHERE singleton=true')).rowCount, 0);
  await installMockGoogleWorkspace();
  ownsMockConnection = true;
  fixture = await createReviewFixture();
  await getPool().query("INSERT INTO application_past_papers(application_id,past_paper_id,price_satang,snapshot) VALUES($1,'bbb-2024',25000,'{}')", [fixture.id]);
  const folders = [];
  const moves = [];
  const mockFetch = globalThis.fetch;
  const values = row => row.values.map(c => c.userEnteredValue.stringValue);
  globalThis.fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/drive/v3/files/delivery-folder') return Response.json(folders[0]);
    if (pathname === '/drive/v3/files') {
      if (options.method === 'POST') {
        const folder = { ...JSON.parse(options.body), id: 'delivery-folder' };
        folders.push(folder);
        return Response.json(folder);
      }
      assert.match(searchParams.get('q'), /name='Mock & Past-Paper'.*'mock-root' in parents/);
      return Response.json({ files: folders });
    }
    if (pathname === '/v4/spreadsheets') {
      const definition = JSON.parse(options.body);
      const id = definition.properties.title;
      assert.ok(!books.has(id));
      books.set(id, { parents: ['root'], header: values(definition.sheets[0].data[0].rowData[0]), rows: [] });
      return Response.json({ spreadsheetId: id, spreadsheetUrl: 'https://example.test/' + id });
    }
    const id = decodeURIComponent(pathname.split('/')[pathname.startsWith('/drive/') ? 4 : 3]?.split(':')[0] || '');
    const book = books.get(id);
    if (!book) return mockFetch(url, options);
    if (pathname.includes('/drive/v3/files/')) {
      if (options.method === 'PATCH') {
        assert.deepEqual(JSON.parse(options.body), {});
        assert.equal(searchParams.get('removeParents'), book.parents[0]);
        book.parents = [searchParams.get('addParents')];
        moves.push(id);
      }
      if (book.blocked) return new Response(null, { status: book.blocked });
      return Response.json({ id, parents: book.parents, ownedByMe: !book.shared, trashed: book.trashed,
        mimeType: 'application/vnd.google-apps.spreadsheet', capabilities: { canEdit: true, canModifyContent: !book.readOnly } });
    }
    if (pathname.endsWith('values:batchGet')) {
      return Response.json({ valueRanges: searchParams.getAll('ranges').map(range => {
        const rows = range.startsWith("'HEAT'") ? book.rows : [];
        if (range.endsWith('!1:1')) return { values: [book.header] };
        if (range.endsWith('!B2:C')) return { values: rows.map(row => row.slice(1, 3)) };
        return { values: [['Delivery ID'], ...rows.map(row => [row.at(-1)])] };
      }) });
    }
    if (pathname.endsWith(':batchUpdate')) {
      for (const op of JSON.parse(options.body).requests) {
        if (op.appendCells) book.rows.push(...op.appendCells.rows.map(values));
        else {
          const { start, rows } = op.updateCells;
          book.rows[start.rowIndex - 1].splice(start.columnIndex, 2, ...values(rows[0]));
        }
      }
      return Response.json({});
    }
    throw Error('Unexpected request ' + pathname);
  };
  const sync = kind => addFilteredApplicationsToMockSheet({
    kind, year: '2569', search: fixture.name, startDate: '2020-01-01', endDate: '2099-01-01',
  });
  const results = await Promise.all([sync('mock'), sync('papers')]);
  assert.deepEqual(results.map(r => r.inserted), [1, 1]);
  assert.deepEqual(folders.map(f => [f.name, f.parents]), [['Mock & Past-Paper', ['mock-root']]]);
  assert.equal(books.get('BBB - Mock 2026').rows[0][1], fixture.name);
  const paper = books.get('BBB - Past Papers 2026');
  assert.deepEqual(paper.rows[0].slice(1, 3), [fixture.firstName, 'Student']);
  for (const book of books.values()) assert.deepEqual(book.parents, ['delivery-folder']);
  paper.parents = ['mock-sheet-root'];
  const row = paper.rows[0];
  row[1] = fixture.name;
  row[2] = '';
  row[7] = 'ส่งแล้ว';
  row[8] = 'เก็บไว้';
  assert.equal((await sync('papers')).skipped, 1);
  assert.deepEqual(row.slice(1, 3), [fixture.firstName, 'Student']);
  assert.deepEqual(row.slice(7, 9), ['ส่งแล้ว', 'เก็บไว้']);
  assert.deepEqual(paper.parents, ['delivery-folder']);
  assert.equal((await sync('papers')).skipped, 1);
  row[1] = 'Manual correction';
  row[2] = '';
  assert.equal((await sync('papers')).skipped, 1);
  assert.deepEqual(row.slice(1, 3), ['Manual correction', '']);
  assert.equal(moves.length, 3);
  assert.equal(paper.rows.length, 1);
  paper.parents = ['other-account'];
  paper.shared = true;
  for (const failure of [{ blocked: 403 }, { blocked: 404 }, { readOnly: true }, { trashed: true }]) {
    Object.assign(paper, failure);
    const denied = await sync('papers');
    assert.equal(denied.failed, 1);
    assert.match(denied.results[0].message, /ชีทเดิม/);
    delete paper[Object.keys(failure)[0]];
  }
  assert.equal((await sync('papers')).skipped, 1);
  assert.deepEqual(paper.parents, ['other-account']);
  assert.equal(books.size, 2);
  assert.equal(moves.length, 3);
});
