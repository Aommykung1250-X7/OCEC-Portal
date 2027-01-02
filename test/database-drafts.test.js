import { publishedRight } from './publishFixture.js';
import { pngBytes } from './uploadFixtures.js';
import { nameFixture } from './nameFixture.js';
import { APPLICATION_HEADERS } from '../server/applicationSheetLayout.js';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { getPool } from '../server/db.js';
import { seed } from '../server/seed.js';
import { createApplicationAdminNote, createAdminSlipLink, getAdminApplication, listSlipIssueHistory, verifyPublicEditAccess, listPublicEditRounds, searchPublicEditApplications, createIndividualDraft, createSchoolDraft, getPublicApplicationForEdit, getSlipReplacementStatus, listAllApplications, listMyApplications, reviewApplication, searchPublicApplicationStatuses, updateAdminApplication, updateOwnedApplicationProfile, updatePublicApplicationProfile, uploadCertificatePhoto, removeCertificatePhoto } from '../server/applications.js';
import { loadCatalog, saveCatalogSnapshot } from '../server/catalog.js';
import { app } from '../server/index.js';
import { decryptQueuedEmailText, enqueueIntegrationJob, retryIntegrationJob } from '../server/integrationQueue.js';
import { processIntegrationJob } from '../server/integrationWorker.js';
import { checkApplicationCopies, checkWorkspaceHealth, addFilteredApplicationsToMockSheet, completeGoogleWorkspaceAuthorization, createGoogleWorkspaceAuthorizationUrl, deleteGoogleDriveFile, downloadGoogleDriveFile, googleWorkspaceStatus, initializeGoogleDriveFolders, moveAndRenameGoogleDriveFile, sendGoogleWorkspaceEmail, syncGoogleWorkspaceSheetItem, uploadGoogleDriveFile, GOOGLE_WORKSPACE_REQUIRED_SCOPES } from '../server/googleWorkspace.js';
import pg from 'pg';
import { removeHeatDuplicate, applyFinalIds, generateExamNumbers, getHeatExamNumberPreview, importFinalIds, importResultRows, listPublishedResults, publishResultBatch, resolveResultImportRow } from '../server/results.js';

const testUrl = process.env.TEST_DATABASE_URL;

if (!testUrl) {
  test('database workflow tests require TEST_DATABASE_URL', { skip: 'Use a disposable local PostgreSQL database' }, () => {});
} else {
  const parsed = new URL(testUrl);
  if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) || !parsed.pathname.toLowerCase().includes('test')) {
    throw new Error('TEST_DATABASE_URL must point to a local database with "test" in its name');
  }
  if (process.env.DATABASE_URL && process.env.DATABASE_URL !== testUrl) {
    throw new Error('DATABASE_URL must match TEST_DATABASE_URL for database workflow tests');
  }
  process.env.DATABASE_URL = testUrl;

  const runId = randomUUID().slice(0, 8);
  let ownerId;
  let adminId;
  let gradeId;
  let publishedHeat;

  app.log.level = 'silent';

  test.before(async () => {
    await seed();
    const owner = await getPool().query(`INSERT INTO users(google_sub,email,display_name,is_admin)
      VALUES($1,$2,'Test Coordinator',false) RETURNING id`, [`test-${runId}`, `coordinator-${runId}@example.test`]);
    ownerId = owner.rows[0].id;
    const adminEmail = `admin-${runId}@example.test`;
    const admin = await getPool().query(`INSERT INTO users(google_sub,email,display_name,is_admin)
      VALUES($1,$2,'Test Admin',true) RETURNING id`, [`test-admin-${runId}`, adminEmail]);
    adminId = admin.rows[0].id;
    process.env.ADMIN_EMAILS = adminEmail;
    const grade = await getPool().query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1' LIMIT 1");
    gradeId = grade.rows[0].id;
    await getPool().query(`UPDATE exam_rounds SET open_date=(now() AT TIME ZONE 'Asia/Bangkok')::date - 1,
      close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date + 1, active=true,
      final_manually_closed=false WHERE id='bbb-heat-2569'`);
  });

  test.after(async () => { await app.close(); await getPool().end(); });

  function candidate(suffix = 'One', roundId = 'bbb-heat-2569') {
    return {
      applicant: {
        firstNameEn: nameFixture(`Test${runId}${suffix}`), lastNameEn: 'Candidate', dateOfBirth: '2017-01-01',
        schoolName: 'Test School', contactEmail: `${suffix.toLowerCase()}-${runId}@example.test`,
        contactPhone: '0812345678',
      },
      items: [{ roundId, gradeId, format: 'paper', centerId: 'center-554' }],
      pastPaperIds: ['bbb-2026'],
    };
  }

  async function sessionFor(userId) {
    const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
    const digest = createHash('sha256').update(token).digest('hex');
    await getPool().query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [digest, userId]);
    return `ocec_session=${token}`;
  }

  test('seeded Heat round is shown as open in the catalog during its registration window', async () => {
    const catalog = await loadCatalog();
    const heat = catalog.exams.find(({ id }) => id === 'bbb-heat-2569');
    assert.ok(heat);
    assert.equal(heat.isOpen, true);
    assert.ok(heat.gradeOptions.includes('PRIMARY 1'));
    assert.ok(heat.centerIds.includes('center-554'));
  });

  test('deleting a past paper hides it while preserving purchases; closing a paper keeps it manageable', async () => {
    const removedId = `removed-paper-${runId}`;
    const closedId = `closed-paper-${runId}`;
    const catalog = await loadCatalog();
    const makePaper = (id, active) => ({ id, competitionId: 'bbb', paperRoundType: 'HEAT', paperYear: 2026, group: 'Big Bay Bei Past Papers', title: id, detail: '', price: 250, active });
    const saved = await saveCatalogSnapshot({ ...catalog, pastPapers: [
      ...catalog.pastPapers, makePaper(removedId, true), makePaper(closedId, false),
    ] }, adminId);
    assert.ok(saved.pastPapers.some((paper) => paper.id === removedId));
    assert.ok(saved.pastPapers.some((paper) => paper.id === closedId && !paper.active));

    // Explicitly enable removedId in the central 2026 HEAT sale allowlist before purchasing.
    await getPool().query(
      `INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id)
       SELECT id, $1 FROM past_paper_sale_settings WHERE academic_year='2026' AND registration_round_type='HEAT'
       ON CONFLICT DO NOTHING`,
      [removedId],
    );

    const input = candidate('ArchivedPaper');
    input.pastPaperIds = [removedId];
    const application = await createIndividualDraft(input, ownerId);
    const after = await saveCatalogSnapshot({ ...saved, pastPapers: saved.pastPapers.filter((paper) => paper.id !== removedId) }, adminId);
    assert.ok(!after.pastPapers.some((paper) => paper.id === removedId));
    assert.ok(after.pastPapers.some((paper) => paper.id === closedId && !paper.active));
    const stored = await getPool().query('SELECT active,archived FROM past_papers WHERE id=$1', [removedId]);
    assert.deepEqual(stored.rows[0], { active: false, archived: true });
    const purchase = await getPool().query('SELECT 1 FROM application_past_papers WHERE application_id=$1 AND past_paper_id=$2', [application.id, removedId]);
    assert.equal(purchase.rowCount, 1);
  });

  test('a logged-in non-admin is forbidden while configured admin can read admin results', async () => {
    const userCookie = await sessionFor(ownerId);
    const adminCookie = await sessionFor(adminId);
    const forbidden = await app.inject({ method: 'GET', url: '/api/admin/results', headers: { cookie: userCookie } });
    assert.equal(forbidden.statusCode, 403);
    const permitted = await app.inject({ method: 'GET', url: '/api/admin/results', headers: { cookie: adminCookie } });
    assert.equal(permitted.statusCode, 200, permitted.body);
  });

  test('Google login start stores a short-lived PKCE attempt and confines the return path to this site', async () => {
    const prior = Object.fromEntries(['APP_ORIGIN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'GOOGLE_OAUTH_MODE']
      .map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      APP_ORIGIN: 'https://portal.example.test', GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_REDIRECT_URI: 'https://portal.example.test/api/auth/google/callback',
    });
    delete process.env.GOOGLE_OAUTH_MODE;
    try {
      const response = await app.inject({ method: 'GET', url: '/api/auth/google/start?returnTo=https%3A%2F%2Fevil.example%2F' });
      assert.equal(response.statusCode, 302, response.body);
      const destination = new URL(response.headers.location);
      assert.equal(destination.hostname, 'accounts.google.com');
      assert.equal(destination.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(destination.searchParams.get('redirect_uri'), process.env.GOOGLE_REDIRECT_URI);
      const browserState = response.headers['set-cookie'];
      assert.match(browserState, /ocec_oauth_state=/);
      assert.match(browserState, /HttpOnly/);
      assert.match(browserState, /SameSite=Lax/);
      assert.match(browserState, /Secure/);
      const state = browserState.match(/ocec_oauth_state=([^;]+)/)?.[1];
      const attempt = await getPool().query('SELECT return_path,code_verifier,expires_at FROM oauth_attempts WHERE state_hash=$1', [createHash('sha256').update(state).digest('hex')]);
      assert.equal(attempt.rows[0].return_path, '/');
      assert.ok(attempt.rows[0].code_verifier);
      const lifetime = new Date(attempt.rows[0].expires_at).getTime() - Date.now();
      assert.ok(lifetime > 9 * 60 * 1000 && lifetime <= 10 * 60 * 1000);
    } finally {
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  test('logout revokes the database session and clears the browser cookie', async () => {
    const cookie = await sessionFor(ownerId);
    const before = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    assert.equal(before.json().user.id, ownerId);
    const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    assert.equal(logout.statusCode, 200);
    assert.match(logout.headers['set-cookie'], /Max-Age=0/);
    const after = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    assert.equal(after.json().user, null);
  });

  test('mock Google Workspace OAuth, Drive, and Gmail keep credentials private and use expected requests', async () => {
    const existing = await getPool().query('SELECT account_email FROM google_workspace_connection WHERE singleton=true');
    assert.equal(existing.rowCount, 0, 'provider mock requires an unconnected disposable database');
    const keys = ['GOOGLE_INTEGRATION_CLIENT_ID', 'GOOGLE_INTEGRATION_CLIENT_SECRET', 'GOOGLE_INTEGRATION_REDIRECT_URI', 'GOOGLE_INTEGRATION_ENCRYPTION_KEY'];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const originalFetch = globalThis.fetch;
    const testEmail = `workspace-${runId}@example.test`;
    const requests = [];
    const driveFolders = new Map();
    const driveFolderRecords = new Map();
    const driveFiles = new Map();
    let nextFolder = 1;
    let nextSlipFile = 1;
    let failNextSlipUpload = false;
    let rejectRefresh = false;
    let refuseNextMail = false;
    Object.assign(process.env, {
      GOOGLE_INTEGRATION_CLIENT_ID: 'mock-workspace-client',
      GOOGLE_INTEGRATION_CLIENT_SECRET: 'mock-workspace-secret',
      GOOGLE_INTEGRATION_REDIRECT_URI: 'https://portal.example.test/api/admin/google-workspace/callback',
      GOOGLE_INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    });
    globalThis.fetch = async (url, options = {}) => {
      const target = new URL(url);
      requests.push({ url: target.toString(), method: options.method || 'GET', body: options.body });
      if (target.hostname === 'oauth2.googleapis.com') {
        if (rejectRefresh && options.body.get('grant_type') === 'refresh_token') {
          return Response.json({ error: 'invalid_grant' }, { status: 400 });
        }
        return Response.json({
          access_token: 'mock-access-token', refresh_token: 'mock-refresh-token', expires_in: rejectRefresh ? 1 : 3600,
          scope: GOOGLE_WORKSPACE_REQUIRED_SCOPES.join(' '),
        });
      }
      if (target.hostname === 'openidconnect.googleapis.com') return Response.json({ email: testEmail, email_verified: true });
      if (target.pathname === '/drive/v3/files' && options.method === 'POST') {
        const metadata = JSON.parse(options.body);
        const id = `mock-folder-${nextFolder++}`;
        driveFolders.set(metadata.name, id);
        driveFolderRecords.set(id, { id, ...metadata });
        return Response.json({ id, ...metadata });
      }
      if (target.pathname === '/drive/v3/files') {
        const query = target.searchParams.get('q') || '';
        if (query.includes('appProperties has')) {
          const rowId = query.match(/value='([^']+)'/)?.[1];
          return Response.json({ files: [...driveFiles.values()].filter((file) => file.appProperties?.ocecPaymentSlipId === rowId) });
        }
        const name = query.match(/name='([^']+)'/)?.[1];
        const parent = query.match(/'([^']+)' in parents/)?.[1];
        const files = [...driveFolderRecords.values()].filter((folder) => folder.name === name
          && (parent === 'root' ? !folder.parents?.length : !parent || folder.parents?.includes(parent)));
        return Response.json({ files });
      }
      if (target.pathname === '/upload/drive/v3/files' && options.method === 'POST') {
        if (failNextSlipUpload) {
          failNextSlipUpload = false;
          return Response.json({ error: 'temporary mock upload failure' }, { status: 500 });
        }
        const multipart = Buffer.from(options.body).toString('utf8');
        const metadataStart = multipart.indexOf('\r\n\r\n') + 4;
        const metadataEnd = multipart.indexOf('\r\n--', metadataStart);
        const metadata = JSON.parse(multipart.slice(metadataStart, metadataEnd));
        const id = `mock-slip-file-${nextSlipFile++}`;
        const payloadStart = multipart.indexOf('\r\n\r\n', metadataEnd) + 4;
        const payloadEnd = multipart.lastIndexOf('\r\n--');
        const file = { id, ...metadata, parents: metadata.parents || [], content: Buffer.from(multipart.slice(payloadStart, payloadEnd), 'binary') };
        driveFiles.set(id, file);
        return Response.json({ id, name: file.name, mimeType: file.mimeType, parents: file.parents });
      }
      const fileId = target.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/)?.[1];
      if (fileId && target.searchParams.get('alt') === 'media') {
        const file = driveFiles.get(fileId);
        return file ? new Response(file.content || Buffer.from('mock slip bytes')) : new Response(null, { status: 404 });
      }
      if (fileId && (options.method || 'GET') === 'GET') {
        const file = driveFiles.get(fileId) || driveFolderRecords.get(fileId);
        return file ? Response.json(file) : new Response(null, { status: 404 });
      }
      if (fileId && options.method === 'PATCH') {
        const file = driveFiles.get(fileId);
        if (!file) return new Response(null, { status: 404 });
        Object.assign(file, JSON.parse(options.body));
        const addParent = target.searchParams.get('addParents');
        const removeParents = (target.searchParams.get('removeParents') || '').split(',').filter(Boolean);
        file.parents = [...new Set([...(file.parents || []).filter((parentId) => !removeParents.includes(parentId)), ...(addParent ? [addParent] : [])])];
        return Response.json(file);
      }
      if (fileId && options.method === 'DELETE') {
        driveFiles.delete(fileId);
        return new Response(null, { status: 204 });
      }
      if (target.pathname === '/gmail/v1/users/me/messages/send' && refuseNextMail) {
        refuseNextMail = false;
        return new Response(null, { status: 401 });
      }
      if (target.pathname === '/gmail/v1/users/me/messages/send') return Response.json({ id: 'mock-message' });
      throw new Error(`Unexpected mock Google request: ${options.method || 'GET'} ${target.pathname}`);
    };
    try {
      const authUrl = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      assert.equal(authUrl.hostname, 'accounts.google.com');
      assert.equal(authUrl.searchParams.get('access_type'), 'offline');
      for (const scope of GOOGLE_WORKSPACE_REQUIRED_SCOPES) assert.ok(authUrl.searchParams.get('scope').includes(scope));
      await assert.rejects(completeGoogleWorkspaceAuthorization(adminId, 'code', 'wrong-state'), /expired or does not match/);
      const connection = await completeGoogleWorkspaceAuthorization(adminId, 'mock-code', authUrl.searchParams.get('state'));
      assert.equal(connection.email, testEmail);
      await assert.rejects(completeGoogleWorkspaceAuthorization(adminId, 'mock-code', authUrl.searchParams.get('state')), /expired or does not match/);
      const stored = await getPool().query('SELECT account_email,encrypted_refresh_token,granted_scopes FROM google_workspace_connection WHERE singleton=true');
      assert.equal(stored.rows[0].account_email, testEmail);
      assert.ok(!stored.rows[0].encrypted_refresh_token.includes('mock-refresh-token'));
      assert.deepEqual(stored.rows[0].granted_scopes, GOOGLE_WORKSPACE_REQUIRED_SCOPES);
      assert.equal((await googleWorkspaceStatus()).missingScopes.length, 0);
      const [folders, concurrentFolders] = await Promise.all([initializeGoogleDriveFolders(), initializeGoogleDriveFolders()]);
      assert.equal(folders.root.name, 'OCEC Portal');
      assert.equal(folders.slips.name, 'Payment Slips');
      assert.equal(concurrentFolders.root.id, folders.root.id);
      assert.equal(driveFolderRecords.size, 5, 'concurrent setup creates one root and four children');
      assert.equal(folders.deliveries.name, 'Mock & Past-Paper');
      assert.deepEqual(folders.deliveries.parents, [folders.root.id]);
      assert.equal(concurrentFolders.deliveries.id, folders.deliveries.id);
      await getPool().query('UPDATE google_workspace_connection SET delivery_root_folder_id=NULL');
      assert.equal((await googleWorkspaceStatus()).foldersInitialized, false);
      assert.equal((await initializeGoogleDriveFolders()).deliveries.id, folders.deliveries.id);
      driveFolderRecords.delete(folders.deliveries.id);
      assert.notEqual((await initializeGoogleDriveFolders()).deliveries.id, folders.deliveries.id);
      assert.equal(driveFolderRecords.size, 5);
      const uploaded = await uploadGoogleDriveFile({ category: 'slips', uploadedAt: '2026-01-02T10:00:00.000Z',
        name: 'slip.png', mimeType: 'image/png', buffer: Buffer.from('mock slip bytes') });
      assert.equal(uploaded.id, 'mock-slip-file-1');
      assert.ok(requests.some(({ url, method, body }) => url.includes('/drive/v3/files') && method === 'POST'
        && JSON.parse(body).name === 'OCEC Slip 2026'));
      const moved = await moveAndRenameGoogleDriveFile(uploaded.id, { name: 'First Candidate_1.png', parentId: driveFolders.get('OCEC Slip 2026'), slipRowId: 'mock-slip-row' });
      assert.equal(moved.name, 'First Candidate_1.png');
      assert.deepEqual(moved.parents, [driveFolders.get('OCEC Slip 2026')]);
      await assert.rejects(uploadGoogleDriveFile({ category: 'slips', name: 'slip.png', mimeType: 'image/png', buffer: Buffer.from('x') }), /upload time is required/);
      assert.deepEqual(await downloadGoogleDriveFile(uploaded.id), Buffer.from('mock slip bytes'));

      const draft = await createIndividualDraft(candidate('DriveMigration'), ownerId);
      const payment = await getPool().query(`INSERT INTO payments(application_id,expected_satang,status)
        VALUES($1,10000,'pending') RETURNING id`, [draft.id]);
      const legacyDriveFileId = 'mock-legacy-slip';
      driveFiles.set(legacyDriveFileId, { id: legacyDriveFileId, name: 'old-name.png', mimeType: 'image/png',
        parents: ['mock-exam-folder'], appProperties: {}, content: Buffer.from('legacy Drive slip') });
      await getPool().query(`INSERT INTO payment_slips(payment_id,drive_file_id,file_name,mime_type,uploaded_at)
        VALUES($1,$2,'old-name.png','image/png','2026-04-01T00:00:00Z')`, [payment.rows[0].id, legacyDriveFileId]);
      await getPool().query(`INSERT INTO payment_slips(payment_id,file_name,mime_type,content_bytes,uploaded_at,version)
        VALUES($1,'old-name.pdf','application/pdf',$2,'2026-04-02T00:00:00Z',2)`, [payment.rows[0].id, Buffer.from('legacy slip bytes')]);
      await getPool().query(`INSERT INTO payment_slips(payment_id,file_name,mime_type,uploaded_at,version)
        VALUES($1,'missing.png','image/png','2026-04-03T00:00:00Z',3)`, [payment.rows[0].id]);
      const unauthorizedMigration = await app.inject({ method: 'POST', url: '/api/admin/google-workspace/organize-payment-slips' });
      assert.ok([401, 403].includes(unauthorizedMigration.statusCode));
      const migrationCookie = await sessionFor(adminId);
      failNextSlipUpload = true;
      const migrationResponse = await app.inject({ method: 'POST', url: '/api/admin/google-workspace/organize-payment-slips', headers: { cookie: migrationCookie } });
      assert.equal(migrationResponse.statusCode, 200);
      assert.deepEqual({ total: migrationResponse.json().total, moved: migrationResponse.json().moved,
        uploaded: migrationResponse.json().uploaded, skipped: migrationResponse.json().skipped, failed: migrationResponse.json().failed },
      { total: 3, moved: 1, uploaded: 0, skipped: 1, failed: 1 });
      const retryResponse = await app.inject({ method: 'POST', url: '/api/admin/google-workspace/organize-payment-slips', headers: { cookie: migrationCookie } });
      assert.equal(retryResponse.statusCode, 200);
      assert.deepEqual({ moved: retryResponse.json().moved, uploaded: retryResponse.json().uploaded,
        skipped: retryResponse.json().skipped, failed: retryResponse.json().failed },
      { moved: 1, uploaded: 1, skipped: 1, failed: 0 });
      const migratedRows = await getPool().query('SELECT drive_file_id,file_name FROM payment_slips WHERE payment_id=$1 ORDER BY uploaded_at', [payment.rows[0].id]);
      assert.equal(migratedRows.rows[0].file_name, `${nameFixture(`Test${runId}DriveMigration`)} Candidate.png`);
      assert.equal(migratedRows.rows[1].file_name, `${nameFixture(`Test${runId}DriveMigration`)} Candidate_1.pdf`);
      assert.ok(migratedRows.rows.slice(0, 2).every((row) => row.drive_file_id));
      assert.equal(migratedRows.rows[2].drive_file_id, null);
      assert.notEqual(migratedRows.rows[0].drive_file_id, migratedRows.rows[1].drive_file_id);
      assert.deepEqual(driveFiles.get(legacyDriveFileId).parents, [driveFolders.get('OCEC Slip 2026')]);
      assert.equal([...driveFolderRecords.values()].filter((folder) => folder.name === 'OCEC Slip 2026').length, 1);
      const stableFileIds = migratedRows.rows.slice(0, 2).map((row) => row.drive_file_id);
      const repeatResponse = await app.inject({ method: 'POST', url: '/api/admin/google-workspace/organize-payment-slips', headers: { cookie: migrationCookie } });
      assert.deepEqual({ moved: repeatResponse.json().moved, uploaded: repeatResponse.json().uploaded,
        skipped: repeatResponse.json().skipped, failed: repeatResponse.json().failed },
      { moved: 2, uploaded: 0, skipped: 1, failed: 0 });
      const repeatedRows = await getPool().query('SELECT drive_file_id FROM payment_slips WHERE payment_id=$1 ORDER BY uploaded_at', [payment.rows[0].id]);
      assert.deepEqual(repeatedRows.rows.slice(0, 2).map((row) => row.drive_file_id), stableFileIds);
      await getPool().query('UPDATE payment_slips SET drive_file_id=NULL WHERE payment_id=$1 AND version=2', [payment.rows[0].id]);
      const markerRecovery = await app.inject({ method: 'POST', url: '/api/admin/google-workspace/organize-payment-slips', headers: { cookie: migrationCookie } });
      assert.deepEqual({ moved: markerRecovery.json().moved, uploaded: markerRecovery.json().uploaded,
        skipped: markerRecovery.json().skipped, failed: markerRecovery.json().failed },
      { moved: 2, uploaded: 0, skipped: 1, failed: 0 });
      const recovered = await getPool().query('SELECT drive_file_id FROM payment_slips WHERE payment_id=$1 AND version=2', [payment.rows[0].id]);
      assert.equal(recovered.rows[0].drive_file_id, stableFileIds[1]);

      await deleteGoogleDriveFile(uploaded.id);
      await assert.rejects(uploadGoogleDriveFile({ category: 'slips', uploadedAt: new Date(), name: '../escape.png', mimeType: 'image/png', buffer: Buffer.from('x') }), /unsupported characters/);
      await assert.rejects(sendGoogleWorkspaceEmail({ to: 'bad\r\nBcc: outside@example.test', subject: 'Test', text: 'Hello' }), /valid recipient/);
      const sent = await sendGoogleWorkspaceEmail({ to: testEmail, subject: 'ทดสอบ OCEC', text: 'ข้อความทดสอบ', messageId: `test-${runId}@portal` });
      assert.equal(sent.id, 'mock-message');
      const mailRequest = requests.find(({ url }) => url.includes('/gmail/v1/users/me/messages/send'));
      const raw = Buffer.from(JSON.parse(mailRequest.body).raw, 'base64url').toString('utf8');
      const senderName = raw.match(/^From: =\?UTF-8\?B\?([^?]+)\?= /m)?.[1];
      assert.equal(Buffer.from(senderName || '', 'base64').toString('utf8'), 'OCEC TH');
      assert.match(raw, new RegExp(`To: ${testEmail}`));
      assert.match(raw, new RegExp(`Message-ID: <test-${runId}@portal>`));
      const staleAuthorization = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      const ownerCookie = await sessionFor(ownerId);
      const disconnect = (cookie) => app.inject({ method: 'POST', url: '/api/admin/google-workspace/disconnect', headers: { cookie } });
      assert.equal((await disconnect(ownerCookie)).statusCode, 403);
      const disconnected = await disconnect(migrationCookie);
      assert.equal(disconnected.statusCode, 200, disconnected.body);
      assert.equal(disconnected.json().connected, false);
      assert.equal((await disconnect(migrationCookie)).json().connected, false);
      await assert.rejects(completeGoogleWorkspaceAuthorization(adminId, 'stale-code', staleAuthorization.searchParams.get('state')), /expired or does not match/);
      const savedFolders = await getPool().query('SELECT drive_root_folder_id, encrypted_refresh_token FROM google_workspace_connection WHERE singleton=true');
      assert.equal(savedFolders.rows[0].drive_root_folder_id, folders.root.id);
      assert.equal(savedFolders.rows[0].encrypted_refresh_token, '');
      const submit = () => app.inject({
        method: 'POST', url: '/api/applications/submit', headers: { cookie: ownerCookie },
        payload: { ...candidate('DriveReconnect'), source: 'self', pastPaperIds: [], slip: {
          fileName: 'slip.png', mimeType: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        } },
      });
      const submissionWhileDisconnected = await submit();
      assert.equal(submissionWhileDisconnected.statusCode, 503, submissionWhileDisconnected.body);

      rejectRefresh = true;
      const reconnect = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      await completeGoogleWorkspaceAuthorization(adminId, 'new-code', reconnect.searchParams.get('state'));
      assert.equal((await googleWorkspaceStatus()).foldersInitialized, true);
      const expired = await submit();
      assert.equal(expired.statusCode, 503, expired.body);
      assert.match(expired.json().error, /เชื่อมต่อ.*ใหม่/);
      assert.equal((await googleWorkspaceStatus()).health, 'reconnect');
      const db = getPool();
      const mail = JSON.stringify({ to: testEmail, subject: 'Recovery', text: 'QA' });
      const { rows: [job] } = await db.query(`INSERT INTO integration_jobs(kind,payload,next_attempt_at)
        VALUES('gmail.send',$1,'2000-01-01') RETURNING id`, [mail]);
      assert.equal(await processIntegrationJob(), false, 'revoked grants pause Google work');
      rejectRefresh = false;
      const refreshCount = () => requests.filter(r => r.body?.get?.('grant_type') === 'refresh_token').length;
      const countBefore = refreshCount();
      await Promise.all(Array.from({ length: 10 }, () => checkWorkspaceHealth()));
      assert.equal(refreshCount(), countBefore + 1, 'one token refresh for concurrent probes');
      refuseNextMail = true;
      await sendGoogleWorkspaceEmail(JSON.parse(mail));
      assert.equal(refreshCount(), countBefore + 2, 'one forced refresh after a 401');
      assert.equal((await googleWorkspaceStatus()).health, 'healthy');
      rejectRefresh = true;
      const expiredUrl = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      await completeGoogleWorkspaceAuthorization(adminId, 'expired', expiredUrl.searchParams.get('state'));
      await processIntegrationJob();
      const stateOfJob = async () => (await db.query('SELECT status,last_error FROM integration_jobs WHERE id=$1', [job.id])).rows[0];
      assert.match((await stateOfJob()).last_error, /^GOOGLE_AUTH:/);
      rejectRefresh = false;
      const { rows: blocked } = await db.query(`INSERT INTO integration_jobs(kind,payload,status,last_error,attempts)
        SELECT kind_name,'{}','failed',last_error,8 FROM integration_jobs CROSS JOIN
          (VALUES ('drive.transfer_upload'),('sheets.sync_item')) AS extra(kind_name)
        WHERE id=$1 RETURNING id`, [job.id]);
      const restored = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      await completeGoogleWorkspaceAuthorization(adminId, 'fresh', restored.searchParams.get('state'));
      assert.equal((await stateOfJob()).status, 'pending');
      const recoveredJobs = await db.query("DELETE FROM integration_jobs WHERE id=ANY($1) AND status='pending' AND attempts=0", [blocked.map(row => row.id)]);
      assert.equal(recoveredJobs.rowCount, 2, 'Drive and Sheets are requeued even after eight attempts');
      await db.query("UPDATE integration_jobs SET next_attempt_at='2000-01-01' WHERE id=$1", [job.id]);
      await processIntegrationJob();
      await checkWorkspaceHealth();
      assert.equal((await stateOfJob()).status, 'completed');
      await db.query("UPDATE integration_jobs SET status='running',locked_at=now()-interval '1 hour',last_error='GMAIL_IN_FLIGHT',next_attempt_at='2000-01-01' WHERE id=$1", [job.id]);
      await processIntegrationJob();
      await checkWorkspaceHealth();
      assert.match((await stateOfJob()).last_error, /^MANUAL_REVIEW_REQUIRED:/);
      await db.query('DELETE FROM integration_jobs WHERE id=$1', [job.id]);
      const retry = await submit();
      assert.equal(retry.statusCode, 201, retry.body);
      assert.ok(requests.every(({ url }) => new URL(url).hostname.endsWith('googleapis.com')));
    } finally {
      globalThis.fetch = originalFetch;
      await getPool().query('DELETE FROM google_workspace_connection WHERE account_email=$1', [testEmail]);
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  test('integration outbox deduplicates pending work and admin retry requeues a failed job', async () => {
    const key = `test-sync-${runId}`;
    const firstId = await enqueueIntegrationJob(getPool(), 'sheets.sync_item', { applicationItemId: 'first' }, key);
    const secondId = await enqueueIntegrationJob(getPool(), 'sheets.sync_item', { applicationItemId: 'updated' }, key);
    assert.equal(secondId, firstId);
    const pending = await getPool().query('SELECT status,payload FROM integration_jobs WHERE id=$1', [firstId]);
    assert.equal(pending.rows[0].status, 'pending');
    assert.equal(pending.rows[0].payload.applicationItemId, 'updated');

    await getPool().query("UPDATE integration_jobs SET status='failed',attempts=8,last_error='Provider unavailable' WHERE id=$1", [firstId]);
    const retried = await retryIntegrationJob(firstId, adminId);
    assert.equal(retried.status, 'pending');
    const updated = await getPool().query('SELECT attempts,last_error FROM integration_jobs WHERE id=$1', [firstId]);
    assert.equal(updated.rows[0].attempts, 0);
    assert.equal(updated.rows[0].last_error, null);
    const audit = await getPool().query("SELECT count(*)::integer AS n FROM audit_logs WHERE entity_type='integration_job' AND entity_id=$1 AND action='retry' AND actor_user_id=$2", [String(firstId), adminId]);
    assert.equal(audit.rows[0].n, 1);
    assert.equal(await retryIntegrationJob(firstId, adminId), null, 'pending jobs cannot be manually retried again');
  });

  test('integration worker backs off failed jobs and stops automatically after eight attempts', async () => {
    const id = await enqueueIntegrationJob(getPool(), `test.unsupported.${runId}`, {}, `test-unsupported-${runId}`);
    assert.equal(await processIntegrationJob(), true);
    const first = await getPool().query('SELECT status,attempts,last_error,next_attempt_at FROM integration_jobs WHERE id=$1', [id]);
    assert.equal(first.rows[0].status, 'failed');
    assert.equal(first.rows[0].attempts, 1);
    assert.match(first.rows[0].last_error, /Unsupported integration job/);
    let waitSeconds = (new Date(first.rows[0].next_attempt_at).getTime() - Date.now()) / 1000;
    assert.ok(waitSeconds > 25 && waitSeconds <= 30);
    await getPool().query("UPDATE integration_jobs SET attempts=7,next_attempt_at=now()-interval '1 second' WHERE id=$1", [id]);
    assert.equal(await processIntegrationJob(), true);
    const exhausted = await getPool().query('SELECT status,attempts,next_attempt_at FROM integration_jobs WHERE id=$1', [id]);
    assert.equal(exhausted.rows[0].status, 'failed');
    assert.equal(exhausted.rows[0].attempts, 8);
    waitSeconds = (new Date(exhausted.rows[0].next_attempt_at).getTime() - Date.now()) / 1000;
    assert.ok(waitSeconds > 7195 && waitSeconds <= 7200);
    assert.equal(await processIntegrationJob(), false, 'exhausted jobs are not reclaimed automatically');
  });

  test('registration accepts an open round when PostgreSQL returns native date values', async () => {
    try {
      const draft = await createIndividualDraft(candidate('NativeDate'), ownerId);
      assert.ok(draft.id);
    } finally {
      // Keep downstream workflow checks useful while the native-date regression is red.
      pg.types.setTypeParser(1082, (value) => value);
    }
  });

  test('mock Google Sheets includes submitted non-rejected items, adds notes, and preserves delivery edits', async () => {
    const existing = await getPool().query('SELECT account_email FROM google_workspace_connection WHERE singleton=true');
    assert.equal(existing.rowCount, 0, 'Sheets mock requires an unconnected disposable database');
    const roundId = `bbb-sheets-test-${runId}`;
    const year = `t${runId.slice(0, 7)}`;
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
      is_open,paper_price_satang,online_price_satang)
      VALUES($1,'bbb','BBB Sheets Test',$2,'HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
      (now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,75500,65500)`, [roundId, year]);
    await getPool().query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [roundId, gradeId]);
    await getPool().query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')", [roundId]);
    await getPool().query(
      `WITH setting AS (
         INSERT INTO past_paper_sale_settings(academic_year, registration_round_type)
         VALUES($1, 'HEAT')
         ON CONFLICT (academic_year, registration_round_type) DO UPDATE SET updated_at=now()
         RETURNING id
       )
       INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id)
       SELECT id, 'bbb-2026' FROM setting ON CONFLICT DO NOTHING`,
      [year],
    );
    const draft = await createIndividualDraft(candidate('Sheets', roundId), ownerId);
    await getPool().query("UPDATE applications SET status='approved',submitted_at=now(),approved_at=now() WHERE id=$1", [draft.id]);
    const item = await getPool().query('SELECT id FROM application_items WHERE application_id=$1', [draft.id]);
    const pendingDraft = await createIndividualDraft(candidate('SheetsPending', roundId), ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [pendingDraft.id]);
    const pendingItem = await getPool().query('SELECT id FROM application_items WHERE application_id=$1', [pendingDraft.id]);
    const slipIssueDraft = await createIndividualDraft(candidate('SheetsSlipIssue', roundId), ownerId);
    await getPool().query("UPDATE applications SET status='slip_issue',submitted_at=now() WHERE id=$1", [slipIssueDraft.id]);
    const slipIssueItem = await getPool().query('SELECT id FROM application_items WHERE application_id=$1', [slipIssueDraft.id]);
    const rejectedDraft = await createIndividualDraft(candidate('SheetsRejected', roundId), ownerId);
    await getPool().query("UPDATE applications SET status='rejected',submitted_at=now() WHERE id=$1", [rejectedDraft.id]);
    const rejectedItem = await getPool().query('SELECT id FROM application_items WHERE application_id=$1', [rejectedDraft.id]);

    const keys = ['GOOGLE_INTEGRATION_CLIENT_ID', 'GOOGLE_INTEGRATION_CLIENT_SECRET', 'GOOGLE_INTEGRATION_REDIRECT_URI', 'GOOGLE_INTEGRATION_ENCRYPTION_KEY'];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    const originalFetch = globalThis.fetch;
    const testEmail = `sheets-${runId}@example.test`;
    const sheetRows = [];
    let applicationHeaders = [];
    const applicationMetadata = [];
    const mockRows = [];
    const paperRows = [];
    const finalRows = [[], []];
    const requests = [];
    let folderNumber = 1;
    let sheetsUnavailable = false;
    let canEdit = true;
    let connectedEmail = testEmail;
    Object.assign(process.env, {
      GOOGLE_INTEGRATION_CLIENT_ID: 'mock-sheets-client', GOOGLE_INTEGRATION_CLIENT_SECRET: 'mock-sheets-secret',
      GOOGLE_INTEGRATION_REDIRECT_URI: 'https://portal.example.test/api/admin/google-workspace/callback',
      GOOGLE_INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    });
    globalThis.fetch = async (url, options = {}) => {
      const target = new URL(url);
      const pathname = decodeURIComponent(target.pathname);
      const method = options.method || 'GET';
      requests.push({ pathname, method, body: options.body });
      if (target.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'mock-sheets-access', refresh_token: 'mock-sheets-refresh', expires_in: 3600,
        scope: GOOGLE_WORKSPACE_REQUIRED_SCOPES.join(' ') });
      if (target.hostname === 'openidconnect.googleapis.com') return Response.json({ email: connectedEmail, email_verified: true });
      if (pathname === '/drive/v3/files' && method === 'POST') return Response.json({ id: `mock-sheets-folder-${folderNumber++}`, ...JSON.parse(options.body) });
      if (pathname === '/drive/v3/files') return Response.json({ files: [] });
      if (pathname.startsWith('/drive/v3/files/mock-sheets-folder-') && method === 'GET') return Response.json({ id: pathname.split('/').at(-1), mimeType: 'application/vnd.google-apps.folder' });
      if (pathname === '/v4/spreadsheets' && method === 'POST') {
        const request = JSON.parse(options.body);
        const title = request.sheets[0].properties.title;
        if (request.properties.title.includes('Past Papers')) return Response.json({ spreadsheetId: 'papers-' + runId, spreadsheetUrl: 'https://sheets.google.test/papers' });
        const isMock = request.properties.title.includes(' - Mock');
        return Response.json({ spreadsheetId: `${isMock ? 'mock-delivery' : 'mock-workbook'}-${runId}`, spreadsheetUrl: `https://sheets.google.test/${isMock ? 'mock-delivery-' : ''}${runId}`,
          properties: { title: request.properties.title }, sheets: [{ properties: { sheetId: isMock ? 8 : 7, title } }] });
      }
      if (pathname.startsWith('/drive/v3/files/') && (pathname.endsWith(`-${runId}`) || pathname.endsWith('/legacy-mock')) && method === 'GET')
        return Response.json({ id: pathname.split('/').at(-1), parents: [], ownedByMe: true, mimeType: 'application/vnd.google-apps.spreadsheet',
          capabilities: { canEdit, canModifyContent: canEdit } });
      if (pathname.startsWith(`/drive/v3/files/`) && (pathname.endsWith(`-${runId}`)) && method === 'PATCH') return Response.json({ id: pathname.split('/').at(-1) });
      if (pathname === `/v4/spreadsheets/mock-workbook-${runId}` && method === 'GET') return Response.json({ sheets: [{ properties: { sheetId: 7, title: `BBB - Heat ${year}`, gridProperties: { rowCount: 1000, columnCount: 37 } } }] });
      if (pathname === `/v4/spreadsheets/mock-workbook-${runId}/developerMetadata:search`) {
        const lookup = JSON.parse(options.body).dataFilters[0].developerMetadataLookup;
        return Response.json({ matchedDeveloperMetadata: applicationMetadata.filter(meta => !lookup.metadataValue || meta.metadataValue === lookup.metadataValue).map(developerMetadata => ({ developerMetadata })) });
      }
      if (pathname === `/v4/spreadsheets/mock-workbook-${runId}:batchUpdate` && method === 'POST') {
        for (const request of JSON.parse(options.body).requests) {
          if (request.createDeveloperMetadata) applicationMetadata.push(request.createDeveloperMetadata.developerMetadata);
          if (request.updateCells) {
            const values = request.updateCells.rows[0].values.map(cell => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue);
            const index = request.updateCells.start.rowIndex;
            if (index === 0) applicationHeaders = values;
            else sheetRows[index - 1] = values;
          }
        }
        return Response.json({ replies: [] });
      }
      if (pathname.includes(`/mock-workbook-${runId}/values/`) && method === 'GET') {
        if (pathname.includes('!A1:')) return Response.json({ values: applicationHeaders.length ? [applicationHeaders] : [] });
        if (pathname.endsWith('!A2:Y')) return Response.json({ values: sheetRows });
        if (pathname.endsWith('!A:Y')) return Response.json({ values: [applicationHeaders, ...sheetRows] });
      }
      if (pathname.includes('/legacy-mock/')) {
        assert.equal(method, 'GET');
        return Response.json({ values: [[item.rows[0].id]] });
      }
      if (pathname.includes('mock-delivery-') || pathname.includes('/papers-')) {
        const papers = pathname.includes('/papers-');
        const rows = papers ? paperRows : mockRows;
        const headers = papers
          ? ['วันที่','ชื่อ','นามสกุล','ระดับชั้น','ข้อสอบเก่า','อีเมล','เบอร์โทร','สถานะ','หมายเหตุ','Delivery ID']
          : ['วันที่','ชื่อ','ระดับชั้น','อีเมล','สถานะ','หมายเหตุ','Delivery ID'];
        if (pathname.endsWith('/values:batchGet')) return Response.json({
          valueRanges: target.searchParams.getAll('ranges').map(range => ({
            values: range.endsWith('!1:1') ? [headers] : [
              [headers[range.split('!')[1].charCodeAt(0) - 65]], ...(range.includes('HEAT') ? rows.map(row => [row.at(-1)]) : [])],
          })),
        });
        if (pathname.endsWith(':batchUpdate')) {
          for (const { appendCells } of JSON.parse(options.body).requests) {
            const destination = appendCells.sheetId === 0 ? rows : finalRows[appendCells.sheetId - 1];
            for (const row of appendCells.rows) {
              assert.equal(row.values[papers ? 7 : 4].dataValidation.showCustomUi, true);
              destination.push(row.values.map(cell => cell.userEnteredValue.stringValue ?? cell.userEnteredValue.numberValue));
            }
          }
          return Response.json({ replies: [] });
        }
      }
      if (pathname.includes('/values/') && method === 'GET' && pathname.includes('!A1:')) return Response.json({ values: [] });
      if (pathname.includes('/values/') && method === 'GET' && pathname.includes('!A2:AK')) return Response.json({ values: sheetRows });
      if (pathname.includes('/values/') && method === 'GET' && pathname.includes('!A2:A')) return Response.json({ values: sheetRows.map((row) => [row[0]]) });
      if (pathname.includes('/values/') && method === 'GET' && pathname.includes('!H2:H')) return Response.json({ values: mockRows.map((row) => [row[7]]) });
      if (pathname.includes('/values/') && method === 'PUT' && pathname.includes('!A1:')) return Response.json({ updatedRows: 1 });
      if (pathname.endsWith(':append') && method === 'POST') {
        const isMock = pathname.includes(`mock-delivery-${runId}`);
        const rows = isMock ? mockRows : sheetRows;
        rows.push(...JSON.parse(options.body).values);
        return Response.json({ updates: { updatedRange: `'${isMock ? 'BBB - Mock' : `BBB - Heat ${year}`}'!A${rows.length + 1}:${isMock ? 'H' : 'AK'}${rows.length + 1}` } });
      }
      if (pathname.includes('/values/') && method === 'PUT' && /!A\d+:/.test(pathname)) {
        if (sheetsUnavailable) return new Response(null, { status: 503 });
        const rowNumber = Number(pathname.match(/!A(\d+):/)?.[1]);
        sheetRows[rowNumber - 2] = JSON.parse(options.body).values[0];
        return Response.json({ updatedRows: 1 });
      }
      throw new Error(`Unexpected mock Sheets request: ${method} ${pathname}`);
    };
    try {
      const url = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      await completeGoogleWorkspaceAuthorization(adminId, 'mock-code', url.searchParams.get('state'));
      const inserted = await syncGoogleWorkspaceSheetItem(item.rows[0].id);
      assert.equal(inserted.outcome, 'inserted');
      assert.equal(sheetRows.length, 1);
      assert.equal(sheetRows[0].length, APPLICATION_HEADERS.length);
      assert.equal(applicationMetadata[0].metadataValue, item.rows[0].id);
      assert.ok(!sheetRows[0].includes(item.rows[0].id));
      await getPool().query("UPDATE applicants SET school_name='Updated Test School' WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)", [draft.id]);
      connectedEmail = 'other-' + testEmail;
      const reconnect = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      await completeGoogleWorkspaceAuthorization(adminId, 'mock-code', reconnect.searchParams.get('state'));
      assert.equal((await googleWorkspaceStatus()).foldersInitialized, false);
      canEdit = false;
      const beforeSync = requests.length;
      await assert.rejects(syncGoogleWorkspaceSheetItem(item.rows[0].id), { code: 'SHEET_ACCESS_REQUIRED' });
      await assert.rejects(checkApplicationCopies({ year, repair: true }), { code: 'SHEET_ACCESS_REQUIRED' });
      assert.ok(!requests.slice(beforeSync).some(r => r.pathname.startsWith('/v4/spreadsheets')));
      canEdit = true;
      connectedEmail = testEmail;
      const originalAccount = new URL(await createGoogleWorkspaceAuthorizationUrl(adminId));
      await completeGoogleWorkspaceAuthorization(adminId, 'mock-code', originalAccount.searchParams.get('state'));
      const updated = await syncGoogleWorkspaceSheetItem(item.rows[0].id);
      assert.equal(updated.outcome, 'updated');
      assert.equal(sheetRows.length, 1, 'web edits update the existing Google row');
      assert.ok(sheetRows[0].includes('Updated Test School'));
      const mapping = await getPool().query('SELECT spreadsheet_row FROM google_workspace_sheet_rows WHERE application_item_id=$1', [item.rows[0].id]);
      assert.equal(mapping.rows[0].spreadsheet_row, 2);
      assert.equal(applicationMetadata.length, 1, 'sync retries reuse the row identity outside visible columns');
      const pendingSync = await syncGoogleWorkspaceSheetItem(pendingItem.rows[0].id);
      assert.equal(pendingSync.skipped, true, 'the regular application sheet sync stays limited to approved applications');
      await getPool().query("UPDATE applicants SET school_name='Outage Test School' WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)", [draft.id]);
      sheetsUnavailable = true;
      await assert.rejects(syncGoogleWorkspaceSheetItem(item.rows[0].id), (error) => error.statusCode === 502);
      assert.equal(sheetRows.length, 1);
      assert.ok(!sheetRows[0].includes('Outage Test School'));
      const webData = await getPool().query('SELECT school_name FROM applicants WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)', [draft.id]);
      assert.equal(webData.rows[0].school_name, 'Outage Test School', 'provider outage cannot roll back the web edit');
      sheetsUnavailable = false;
      assert.equal((await syncGoogleWorkspaceSheetItem(item.rows[0].id)).outcome, 'updated');
      assert.ok(sheetRows[0].includes('Outage Test School'));
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const selection = { year, competition: 'BBB', grade: 'PRIMARY 1', startDate: today, endDate: today };
      const outside = await addFilteredApplicationsToMockSheet({ ...selection, startDate: '2000-01-01', endDate: '2000-01-01' });
      assert.equal(outside.selected, 0);
      assert.equal(mockRows.length, 0);
      const firstMock = await addFilteredApplicationsToMockSheet(selection);
      assert.equal(firstMock.selected, 3);
      assert.equal(firstMock.inserted, 3);
      assert.equal(mockRows.length, 3);
      assert.deepEqual(new Set(mockRows.map((row) => row.at(-1))), new Set([item.rows[0].id, pendingItem.rows[0].id, slipIssueItem.rows[0].id]));
      assert.ok(!mockRows.some((row) => row.at(-1) === rejectedItem.rows[0].id), 'rejected applications must stay out of the Mock sheet');
      assert.ok(mockRows.every((row) => row[4] === 'รอส่ง' && row[5] === ''), 'new Mock rows start waiting and include a blank note cell');
      const definition = JSON.parse(requests.find(r => String(r.body).includes('BBB - Mock')).body);
      assert.deepEqual(definition.sheets.map(sheet => sheet.properties.title), ['HEAT','FINAL','FINAL X']);
      for (const sheet of definition.sheets) {
        assert.equal(sheet.data[0].rowData[0].values.at(-2).userEnteredValue.stringValue, 'หมายเหตุ');
        assert.equal(sheet.data[0].columnMetadata[6].hiddenByUser, true);
      }
      const delivery = requests.find(r => String(r.body).includes('appendCells') && r.pathname.includes('mock-delivery'));
      const status = JSON.parse(delivery.body).requests[0].appendCells.rows[0].values[4].dataValidation;
      assert.deepEqual(status.condition.values.map(v => v.userEnteredValue), ['รอส่ง','ส่งแล้ว','อีเมลมีปัญหา','อื่น ๆ']);
      const approvedMockRow = mockRows.find((row) => row.at(-1) === item.rows[0].id);
      approvedMockRow[4] = 'ส่งแล้ว';
      approvedMockRow[5] = 'ติดตามอีเมล';
      await getPool().query("UPDATE applicants SET contact_phone='0899999999' WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)", [draft.id]);
      const bySchool = await addFilteredApplicationsToMockSheet({ ...selection, search: ' outage test school ' });
      assert.equal(bySchool.selected, 1);
      assert.equal(bySchool.skipped, 1);
      assert.equal(bySchool.inserted, 0);
      const secondMock = await addFilteredApplicationsToMockSheet(selection);
      assert.equal(secondMock.inserted, 0);
      assert.equal(secondMock.skipped, 3);
      assert.equal(mockRows.length, 3);
      assert.ok(!approvedMockRow.includes('0812345678'));
      assert.equal(approvedMockRow[4], 'ส่งแล้ว', 'a later sync must preserve the administrator-selected Mock status');
      assert.equal(approvedMockRow[5], 'ติดตามอีเมล', 'a later sync must preserve the administrator note');
      await getPool().query("INSERT INTO google_workspace_mock_spreadsheets(academic_year,drive_file_id,title,spreadsheet_url) VALUES($1,'legacy-mock','legacy','https://sheets.google.test/legacy')", [year]);
      await getPool().query("INSERT INTO google_workspace_mock_sheet_tabs VALUES($1,'BBB',99,'BBB - Mock',now())", [year]);
      const saved = mockRows.splice(mockRows.indexOf(approvedMockRow), 1);
      const legacy = await addFilteredApplicationsToMockSheet({ ...selection, approvedOnly: true });
      assert.equal(legacy.selected, 1);
      assert.equal(legacy.inserted, 0);
      assert.equal(legacy.results[0].legacy, 1);
      assert.equal(legacy.results[0].legacyUrl, 'https://sheets.google.test/legacy#gid=99');
      assert.equal(saved[0][5], 'ติดตามอีเมล');
      const next = await createIndividualDraft(candidate('NextBatch', roundId), ownerId);
      await getPool().query("UPDATE applications SET status='approved',submitted_at=now()+interval '3 days',approved_at=now()+interval '3 days' WHERE id=$1", [next.id]);
      const nextDay = new Date(Date.parse(today) + 3 * 86400000).toISOString().slice(0,10);
      const previous = structuredClone(mockRows);
      const later = await addFilteredApplicationsToMockSheet({ ...selection, startDate: nextDay, endDate: nextDay });
      assert.equal(later.inserted, 1);
      assert.deepEqual(mockRows.slice(0,-1), previous);
      assert.ok(mockRows.at(-1)[1].includes('NextBatch'));
      const extraPaper = 'test-paper-' + runId;
      await getPool().query("INSERT INTO past_papers(id,competition_id,group_name,title,price_satang) VALUES($1,'bbb','BBB','Second paper',20000)", [extraPaper]);
      await getPool().query("INSERT INTO application_past_papers VALUES($1,$2,20000,'{}')", [draft.id,extraPaper]);
      const paperSelection = { ...selection, kind: 'papers', approvedOnly: true, round: 'HEAT' };
      const [first, repeat] = await Promise.all([1,2].map(() => addFilteredApplicationsToMockSheet(paperSelection,adminId)));
      assert.deepEqual([first.inserted,repeat.inserted].sort(), [0,2]);
      assert.equal(paperRows.length, 2);
      assert.equal(new Set(paperRows.map(row => row.at(-1))).size, 2);
      assert.ok(paperRows.some(row => row[4].includes('Second paper') && row[6] === '0899999999' && row[8] === ''));
      const history = await getPool().query("SELECT after_data FROM audit_logs WHERE entity_type='delivery_sheet' AND entity_id=$1 AND actor_user_id=$2 AND action='papers'", [year,adminId]);
      assert.equal(history.rowCount, 2);
      assert.equal((await addFilteredApplicationsToMockSheet({ ...paperSelection, round: 'FINAL' })).selected, 0);
      for (const [index, round] of ['FINAL', 'FINAL_X'].entries()) {
        const nextRound = roundId + '-' + round;
        await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
          is_open,paper_price_satang,online_price_satang)
          SELECT $1,competition_id,$2,year,$2,open_date,close_date,edit_close_date,false,paper_price_satang,online_price_satang
          FROM exam_rounds WHERE id=$3`, [nextRound,round,roundId]);
        const rowId = index ? slipIssueItem.rows[0].id : pendingItem.rows[0].id;
        await getPool().query('UPDATE application_items SET exam_round_id=$1 WHERE id=$2', [nextRound,rowId]);
        mockRows.splice(mockRows.findIndex(row => row.at(-1) === rowId),1);
        const routed = await addFilteredApplicationsToMockSheet({ ...selection, round });
        assert.equal(routed.inserted, 1);
        assert.equal(finalRows[index][0][6], rowId);
        assert.equal(routed.results[0].tab, round.replace('_',' '));
      }
    } finally {
      globalThis.fetch = originalFetch;
      await getPool().query('UPDATE exam_rounds SET active=false,final_manually_closed=true WHERE id=$1', [roundId]);
      await getPool().query('DELETE FROM google_workspace_connection WHERE account_email=$1', [testEmail]);
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  test('internal admin notes are private and editable/deletable with immutable revision history', async () => {
    const draft = await createIndividualDraft(candidate('InternalNote'), ownerId);
    const url = `/api/admin/applications/${draft.id}/notes`;
    const userCookie = await sessionFor(ownerId);
    const adminCookie = await sessionFor(adminId);
    const forbidden = await app.inject({ method: 'POST', url, headers: { cookie: userCookie }, payload: { body: 'ตรวจเอกสารเพิ่ม' } });
    assert.equal(forbidden.statusCode, 403);
    const created = await app.inject({ method: 'POST', url, headers: { cookie: adminCookie }, payload: { body: 'ตรวจเอกสารเพิ่ม' } });
    assert.equal(created.statusCode, 201, created.body);
    const note = created.json().note;
    assert.ok(note.id);
    assert.equal(note.body, 'ตรวจเอกสารเพิ่ม');
    const changed = await app.inject({ method: 'PATCH', url: `${url}/${note.id}`, headers: { cookie: adminCookie }, payload: { body: 'ตรวจเอกสารครบแล้ว' } });
    assert.equal(changed.statusCode, 200, changed.body);
    const removed = await app.inject({ method: 'DELETE', url: `${url}/${note.id}`, headers: { cookie: adminCookie } });
    assert.equal(removed.statusCode, 204, removed.body);
    const history = await app.inject({ method: 'GET', url: `${url}?includeHistory=true`, headers: { cookie: adminCookie } });
    assert.equal(history.statusCode, 200, history.body);
    assert.deepEqual(history.json().history.map(({ action }) => action), ['create', 'edit', 'delete']);
    assert.equal(history.json().history[1].before.body, 'ตรวจเอกสารเพิ่ม');
    assert.equal(history.json().history[1].after.body, 'ตรวจเอกสารครบแล้ว');
    assert.equal(history.json().history[2].before.body, 'ตรวจเอกสารครบแล้ว');
    const privateRead = await app.inject({ method: 'GET', url, headers: { cookie: userCookie } });
    assert.equal(privateRead.statusCode, 403);
    const mine = await listMyApplications(ownerId, `coordinator-${runId}@example.test`);
    assert.ok(!JSON.stringify(mine).includes('ตรวจเอกสาร'));
  });

  test('individual draft stores price and catalog snapshots without a payment', async () => {
    const draft = await createIndividualDraft(candidate('Individual'), ownerId);
    assert.ok(draft.id);
    assert.equal(draft.total, 1005);
    const result = await getPool().query(`SELECT a.status,a.registration_total_satang,a.paper_total_satang,
      ai.fee_satang,ai.snapshot,p.id AS payment_id
      FROM applications a JOIN application_items ai ON ai.application_id=a.id
      LEFT JOIN payments p ON p.application_id=a.id WHERE a.id=$1`, [draft.id]);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].status, 'draft');
    assert.equal(result.rows[0].registration_total_satang, 75500);
    assert.equal(result.rows[0].paper_total_satang, 25000);
    assert.equal(result.rows[0].fee_satang, 75500);
    assert.equal(result.rows[0].snapshot.center.code, '554');
    assert.equal(result.rows[0].payment_id, null);
  });

  test('UAT-076 rejects impossible and future birthdays before persisting a student', async () => {
    const input = candidate('InvalidBirthday');
    for (const dateOfBirth of ['2025-02-29', '2099-02-01']) {
      input.applicant.dateOfBirth = dateOfBirth;
      await assert.rejects(createIndividualDraft(input, ownerId), { statusCode: 400, message: /วันเกิด/ });
    }
    const stored = await getPool().query('SELECT 1 FROM applicants WHERE contact_email=$1', [input.applicant.contactEmail]);
    assert.equal(stored.rowCount, 0);
  });

  test('same applicant and exam round cannot create a duplicate draft', async () => {
    const input = candidate('Duplicate');
    const first = await createIndividualDraft(input, ownerId);
    await assert.rejects(createIndividualDraft(input, ownerId), (error) => {
      assert.equal(error.statusCode, 409);
      assert.equal(error.existingApplicationId, first.id);
      return true;
    });
    const count = await getPool().query('SELECT count(*)::integer AS n FROM applications WHERE id=$1', [first.id]);
    assert.equal(count.rows[0].n, 1);
  });

  test('admin edits queue one encrypted latest application summary per saved revision', async () => {
    const input = candidate('AdminEmail');
    input.applicant.gender = 'Female';
    input.applicant.address = { address1: '100 QA Road', province: 'Bangkok' };
    const draft = await createIndividualDraft(input, ownerId);
    const item = (await getPool().query('SELECT id FROM application_items WHERE application_id=$1', [draft.id])).rows[0];
    const contactEmail = `updated-${runId}@example.test`;
    const updates = {
      profile: { ...input.applicant, middleNameEn: 'Corrected', contactEmail },
      items: [{ applicationItemId: item.id, ...input.items[0] }],
    };
    delete updates.profile.gender;
    delete updates.profile.dateOfBirth;
    const loadJobs = async () => (await getPool().query(`SELECT payload FROM integration_jobs WHERE kind='gmail.send' AND dedupe_key LIKE $1`, [`application-admin-edited:${draft.id}:%`])).rows;
    await updateAdminApplication(draft.id, updates, adminId);
    assert.equal((await loadJobs()).length, 0, 'drafts do not send a notification');
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [draft.id]);
    updates.profile.middleNameEn = 'Updated';
    const cookie = await sessionFor(adminId);
    const save = () => app.inject({ method: 'PATCH', url: `/api/admin/applications/${draft.id}`, headers: { cookie }, payload: updates });
    const saved = await save();
    assert.equal(saved.statusCode, 200, saved.body);
    const repeated = await save();
    assert.equal(repeated.statusCode, 200, repeated.body);
    assert.equal(repeated.json().result.version, saved.json().result.version);
    const jobs = await loadJobs();
    assert.equal(jobs.length, 1, 'saving identical content again does not send another email');
    const { payload } = jobs[0];
    assert.equal(payload.to, contactEmail);
    assert.match(payload.subject, /แก้ไขจากแอดมิน · \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} น\./);
    assert.equal(payload.text, undefined);
    assert.equal(payload.html, undefined);
    for (const body of [decryptQueuedEmailText(payload.encryptedText), decryptQueuedEmailText(payload.encryptedHtml)]) {
      assert.match(body, /แก้ไขจากแอดมิน/);
      assert.match(body, /Updated Candidate/);
      assert.doesNotMatch(body, /Corrected Candidate/);
      assert.match(body, /หญิง \/ Female|Female/);
      assert.match(body, /01\/01\/2017/);
      assert.match(body, /100 QA Road/);
      assert.match(body, /PRIMARY 1/);
      assert.match(body, /ข้อสอบเก่า/);
      assert.match(body, /1,005/);
    }
  });

  test('admin cannot add a competition to an application after its registration round is closed', async () => {
    const before = await getPool().query('SELECT final_manually_closed,is_open FROM exam_rounds WHERE id=$1', ['hkico-heat-2569']);
    try {
      await getPool().query('UPDATE exam_rounds SET final_manually_closed=true,is_open=false WHERE id=$1', ['hkico-heat-2569']);
      const draft = await createIndividualDraft(candidate('ClosedRound'), ownerId);
      const currentItem = await getPool().query(`SELECT id,exam_round_id,grade_id,center_id FROM application_items WHERE application_id=$1`, [draft.id]);
      const closedGrade = await getPool().query("SELECT id FROM grade_catalog WHERE label='PRIMARY 2 - Scratch'");
      await assert.rejects(updateAdminApplication(draft.id, {
        profile: { firstNameEn: nameFixture(`Test${runId}ClosedRound`), lastNameEn: 'Candidate', schoolName: 'Test School',
          contactEmail: `closedround-${runId}@example.test`, contactPhone: '0812345678', address: {} },
        items: [
          { applicationItemId: currentItem.rows[0].id, roundId: currentItem.rows[0].exam_round_id,
            gradeId: currentItem.rows[0].grade_id, centerId: currentItem.rows[0].center_id, format: 'paper' },
          { roundId: 'hkico-heat-2569', gradeId: closedGrade.rows[0].id, centerId: 'center-554', format: 'paper' },
        ],
      }, adminId), (error) => error.statusCode === 409 && /ปิดรับสมัครแล้ว/.test(error.message));
    } finally {
      if (before.rowCount) await getPool().query('UPDATE exam_rounds SET final_manually_closed=$1,is_open=$2 WHERE id=$3',
        [before.rows[0].final_manually_closed, before.rows[0].is_open, 'hkico-heat-2569']);
    }
  });

  test('public status search hides drafts, verifies edits, and shows rejected reason', async () => {
    const hidden = candidate('Hidden');
    await createIndividualDraft(hidden, ownerId);
    assert.deepEqual(await searchPublicApplicationStatuses(hidden.applicant.firstNameEn), []);

    const visible = candidate('Visible');
    const draft = await createIndividualDraft(visible, ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [draft.id]);
    const matches = await searchPublicApplicationStatuses(visible.applicant.firstNameEn);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].status, 'pending');
    assert.match(matches[0].candidate, /Candidate/);
    assert.match(matches[0].exam, /^[A-Z]+ HEAT 20[0-9]{2}(, |$)/);
    await assert.rejects(getPublicApplicationForEdit(`${visible.applicant.firstNameEn} Candidate`, '0000'), (error) => error.statusCode === 403);
    const permitted = await getPublicApplicationForEdit(`${visible.applicant.firstNameEn} Candidate`, '5678');
    assert.equal(permitted.id, draft.id);
    assert.equal(permitted.canEdit, false, 'pending applicant can view but cannot edit');
    await getPool().query("UPDATE applications SET status='approved' WHERE id=$1", [draft.id]);
    assert.equal((await searchPublicApplicationStatuses(visible.applicant.firstNameEn))[0].status, 'confirmed');
    await getPool().query("UPDATE applications SET status='rejected',review_note='ข้อมูลใบสมัครไม่ครบ' WHERE id=$1", [draft.id]);
    const rejected = (await searchPublicApplicationStatuses(visible.applicant.firstNameEn))[0];
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.reason, 'ข้อมูลใบสมัครไม่ครบ');
  });

  test('admin rejection stores a short reason and queues an email to the applicant', async () => {
    process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
    const input = candidate('RejectedMail');
    const draft = await createIndividualDraft(input, ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [draft.id]);
    const payment = await getPool().query('INSERT INTO payments(application_id,expected_satang) VALUES($1,$2) RETURNING id', [draft.id, 100500]);
    await getPool().query("INSERT INTO payment_slips(payment_id,file_name,mime_type) VALUES($1,'slip.png','image/png')", [payment.rows[0].id]);
    const reason = 'ข้อมูลใบสมัครไม่ครบ';
    const response = await app.inject({ method: 'PATCH', url: `/api/admin/applications/${draft.id}/review`,
      headers: { cookie: await sessionFor(adminId) }, payload: { decision: 'reject', reason } });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().status, 'rejected');
    const application = await getPool().query('SELECT status,review_note FROM applications WHERE id=$1', [draft.id]);
    assert.equal(application.rows[0].status, 'rejected');
    assert.equal(application.rows[0].review_note, reason);
    const email = await getPool().query("SELECT payload FROM integration_jobs WHERE kind='gmail.send' AND payload->>'to'=$1 ORDER BY id DESC LIMIT 1", [input.applicant.contactEmail]);
    assert.equal(email.rows[0].payload.to, input.applicant.contactEmail);
    const body = email.rows[0].payload.encryptedText
      ? decryptQueuedEmailText(email.rows[0].payload.encryptedText)
      : email.rows[0].payload.text;
    assert.match(body, new RegExp(reason));
  });

  test('reject accepts no reason and still queues a rejection email', async () => {
    const input = candidate('RejectValidation');
    const draft = await createIndividualDraft(input, ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [draft.id]);
    const cookie = await sessionFor(adminId);
    const tooLong = await app.inject({ method: 'PATCH', url: `/api/admin/applications/${draft.id}/review`, headers: { cookie }, payload: { decision: 'reject', reason: 'x'.repeat(241) } });
    assert.equal(tooLong.statusCode, 400, tooLong.body);
    const response = await app.inject({ method: 'PATCH', url: `/api/admin/applications/${draft.id}/review`, headers: { cookie }, payload: { decision: 'reject' } });
    assert.equal(response.statusCode, 200, response.body);
    const application = await getPool().query('SELECT status,review_note FROM applications WHERE id=$1', [draft.id]);
    assert.equal(application.rows[0].status, 'rejected');
    assert.equal(application.rows[0].review_note, null);
    const messages = await getPool().query("SELECT count(*)::integer AS count FROM integration_jobs WHERE kind='gmail.send' AND payload->>'to'=$1", [input.applicant.contactEmail]);
    assert.equal(messages.rows[0].count, 1);
  });

  test('My Applications returns the owner’s applications and excludes another account’s data', async () => {
    const mine = await createIndividualDraft(candidate('Mine'), ownerId);
    const other = await getPool().query(`INSERT INTO users(google_sub,email,display_name,is_admin)
      VALUES($1,$2,'Another User',false) RETURNING id`, [`test-other-${runId}`, `other-${runId}@example.test`]);
    const theirs = await createIndividualDraft(candidate('Theirs'), other.rows[0].id);
    const owned = await listMyApplications(ownerId, `coordinator-${runId}@example.test`);
    assert.ok(owned.some(({ id }) => id === mine.id));
    assert.ok(!owned.some(({ id }) => id === theirs.id));
  });

  test('school draft totals all applicants while retaining one application per person', async () => {
    const batch = await createSchoolDraft({
      groupName: '  ', source: 'excel',
      applicants: [
        { ...candidate('SchoolA'), templatePublicationOptOut: true, marketingConsent: true },
        { ...candidate('SchoolB'), templatePublicationOptOut: false },
      ],
    }, ownerId, `coordinator-${runId}@example.test`);
    assert.equal(batch.applicationIds.length, 2);
    assert.equal(batch.total, 2010);
    const mine = await listMyApplications(ownerId);
    const members = batch.applicationIds.map(id => mine.find(app => app.id === id));
    assert.deepEqual(members.map(member => member.templatePublicationOptOut), [true, false]);
    assert.equal(members[0].marketingConsent, true);
    const group = (await getPool().query('SELECT group_name FROM school_batches WHERE id=$1', [batch.id])).rows[0];
    assert.equal(group.group_name, 'กลุ่มผู้สมัคร #' + batch.id.slice(0,8).toUpperCase());
    const result = await getPool().query('SELECT count(*)::integer AS n FROM applications WHERE school_batch_id=$1', [batch.id]);
    assert.equal(result.rows[0].n, 2);
  });

  test('withdrawing template opt-out updates only the selected member and respects the deadline', async () => {
    const applicants = ['OptFirst','OptSecond'].map(key => ({ ...candidate(key), templatePublicationOptOut: true }));
    const batch = await createSchoolDraft({ groupName: 'Opt out', source: 'excel', applicants }, ownerId, `coordinator-${runId}@example.test`);
    const [first,second] = batch.applicationIds;
    const db = getPool();
    const flags = async () => {
      const apps = await listMyApplications(ownerId);
      return batch.applicationIds.map(id => apps.find(app => app.id === id).templatePublicationOptOut);
    };
    await db.query("UPDATE applications SET status='approved',approved_at=now() WHERE school_batch_id=$1", [batch.id]);
    await db.query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date WHERE id='bbb-heat-2569'");
    const profile = { ...applicants[0].applicant, address: {} };
    await updateOwnedApplicationProfile(first, profile, ownerId);
    assert.deepEqual(await flags(), [true,true]);
    await updateOwnedApplicationProfile(first, { ...profile, templatePublicationOptOut:false }, ownerId);
    assert.deepEqual(await flags(), [false,true]);
    await db.query("UPDATE exam_rounds SET edit_close_date=current_date-1 WHERE id='bbb-heat-2569'");
    await assert.rejects(updateOwnedApplicationProfile(second, { ...applicants[1].applicant, address:{}, templatePublicationOptOut:false }, ownerId), {statusCode:409});
    assert.deepEqual(await flags(), [false,true]);
  });

  test('slip issue creates one link that expires after three days and hides its plaintext token', async () => {
    process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
    const draft = await createIndividualDraft(candidate('SlipExpiry'), ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [draft.id]);
    const payment = await getPool().query(`INSERT INTO payments(application_id,expected_satang)
      VALUES($1,$2) RETURNING id`, [draft.id, 100500]);
    const reviewed = await reviewApplication(draft.id, { decision: 'slip_issue', reason: 'ภาพสลิปไม่ชัด' }, adminId);
    assert.equal(reviewed.emailRecipient, 'applicant');
    const tokenRow = await getPool().query(`SELECT token_hash,recipient_email,expires_at,created_at,used_at
      FROM slip_replacement_tokens WHERE payment_id=$1`, [payment.rows[0].id]);
    assert.equal(tokenRow.rows.length, 1);
    assert.equal(tokenRow.rows[0].recipient_email, candidate('SlipExpiry').applicant.contactEmail);
    assert.equal(tokenRow.rows[0].used_at, null);
    const lifetime = new Date(tokenRow.rows[0].expires_at) - new Date(tokenRow.rows[0].created_at);
    const email = await getPool().query(`SELECT payload FROM integration_jobs
      WHERE kind='gmail.send' AND payload->>'to'=$1 ORDER BY id DESC LIMIT 1`, [tokenRow.rows[0].recipient_email]);
    const body = decryptQueuedEmailText(email.rows[0].payload.encryptedText);
    const token = new URL(body.match(/https?:\/\/\S*slip-replacement\?token=\S+/)?.[0]).searchParams.get('token');
    assert.equal(createHash('sha256').update(token).digest('hex'), tokenRow.rows[0].token_hash);
    assert.equal((await getSlipReplacementStatus(token)).valid, true);
    await getPool().query("UPDATE slip_replacement_tokens SET expires_at=now()-interval '1 second' WHERE token_hash=$1", [tokenRow.rows[0].token_hash]);
    await assert.rejects(getSlipReplacementStatus(token), (error) => error.statusCode === 410);
    await getPool().query("UPDATE slip_replacement_tokens SET expires_at=now()+interval '1 day',used_at=now() WHERE token_hash=$1", [tokenRow.rows[0].token_hash]);
    await assert.rejects(getSlipReplacementStatus(token), (error) => error.statusCode === 410);
    assert.ok(Math.abs(lifetime - 3 * 24 * 60 * 60 * 1000) < 5000, `expected a three-day link, got ${lifetime} ms`);
  });

  test('shared school slip issue sends one replacement link only to the coordinator', async () => {
    process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
    const coordinatorEmail = `coordinator-${runId}@example.test`;
    const batch = await createSchoolDraft({
      schoolName: 'Test School', source: 'excel',
      applicants: [candidate('SlipSchoolA'), candidate('SlipSchoolB')],
    }, ownerId, coordinatorEmail);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE school_batch_id=$1", [batch.id]);
    const payment = await getPool().query(`INSERT INTO payments(school_batch_id,expected_satang)
      VALUES($1,$2) RETURNING id`, [batch.id, 201000]);
    const reviewed = await reviewApplication(batch.applicationIds[0], { decision: 'slip_issue', reason: 'ภาพสลิปไม่ชัด' }, adminId);
    assert.equal(reviewed.emailRecipient, 'coordinator');
    const token = await getPool().query('SELECT recipient_email FROM slip_replacement_tokens WHERE payment_id=$1', [payment.rows[0].id]);
    assert.deepEqual(token.rows.map((row) => row.recipient_email), [coordinatorEmail]);
    const email = await getPool().query("SELECT payload->>'to' AS recipient FROM integration_jobs WHERE kind='gmail.send' AND dedupe_key LIKE $1", [`slip-replacement:${payment.rows[0].id}:%`]);
    assert.deepEqual(email.rows.map((row) => row.recipient), [coordinatorEmail]);
    const sibling = batch.applicationIds[1];
    const detail = await getAdminApplication(sibling);
    assert.equal(detail.coordinatorEmail, coordinatorEmail);
    assert.equal(detail.hasSlipHistory, true);
    const mine = (await listMyApplications(ownerId)).find(item => item.id === sibling);
    assert.ok(mine && !('coordinatorEmail' in mine) && !('hasSlipHistory' in mine));
    const history = await listSlipIssueHistory(sibling);
    assert.equal(history.length, 1);
    assert.equal(history[0].recipient, coordinatorEmail);
    assert.equal(history[0].reason, 'ภาพสลิปไม่ชัด');
    assert.equal(history[0].status, 'pending');
    assert.equal(history[0].linkStatus, 'active');
    assert.deepEqual(Object.keys(history[0]).sort(), ['createdAt','expiresAt','linkStatus','reason','recipient','sentAt','status']);
    await getPool().query("UPDATE integration_jobs SET status='completed', completed_at=now() WHERE dedupe_key LIKE $1", [`slip-replacement:${payment.rows[0].id}:%`]);
    await reviewApplication(sibling, { decision: 'slip_issue', reason: 'ยอดไม่ถูกต้อง' }, adminId);
    const updated = await listSlipIssueHistory(batch.applicationIds[0]);
    assert.deepEqual(updated.map(entry => [entry.reason, entry.status, entry.linkStatus]), [
      ['ยอดไม่ถูกต้อง', 'pending', 'active'], ['ภาพสลิปไม่ชัด', 'completed', 'revoked'],
    ]);
    assert.ok(updated[1].sentAt);
    const paymentId = payment.rows[0].id;
    await getPool().query("UPDATE slip_replacement_tokens SET expires_at=now()-interval '1 minute' WHERE payment_id=$1", [paymentId]);
    const manual = await createAdminSlipLink(sibling, paymentId, adminId);
    const linkToken = new URL(manual.replacementUrl).searchParams.get('token');
    assert.equal((await getSlipReplacementStatus(linkToken)).applicationCount, 2);
    assert.ok(Math.abs(manual.expiresAt.getTime() - Date.now() - 3 * 86400000) < 5000);
    const manualHistory = await listSlipIssueHistory(batch.applicationIds[0]);
    assert.equal(manualHistory[0].status, 'not_sent');
    assert.equal(manualHistory[0].linkStatus, 'active');
    assert.ok(!JSON.stringify(manualHistory).includes(linkToken));
    const emails = await getPool().query("SELECT id FROM integration_jobs WHERE dedupe_key LIKE $1", [`slip-replacement:${paymentId}:%`]);
    assert.equal(emails.rowCount, 2);
    const statuses = await getPool().query('SELECT status FROM applications WHERE school_batch_id=$1', [batch.id]);
    assert.ok(statuses.rows.every((row) => row.status === 'slip_issue'));
  });

  test('UAT-115/125 rejects duplicate students in one school transaction without leaving partial rows', async () => {
    const student = candidate('RepeatedMember');
    student.pastPaperIds = [];
    await assert.rejects(createSchoolDraft({
      schoolName: 'Test School', source: 'excel', applicants: [student, student],
    }, ownerId, `coordinator-${runId}@example.test`), (error) => {
      assert.equal(error.statusCode, 409);
      assert.match(error.message, /คนที่ 2 มีรายการสอบซ้ำกับคนที่ 1/);
      assert.equal(error.existingApplicationId, undefined);
      return true;
    });
    const saved = await getPool().query('SELECT 1 FROM applicants WHERE contact_email=$1', [student.applicant.contactEmail]);
    assert.equal(saved.rowCount, 0);
  });

  test('invalid school batch rolls back previously inserted applicants and batch', async () => {
    const valid = candidate('RollbackA');
    const wrongSchool = candidate('RollbackB');
    wrongSchool.applicant.schoolName = '  ';
    const before = await getPool().query('SELECT count(*)::integer AS n FROM school_batches WHERE coordinator_user_id=$1', [ownerId]);
    await assert.rejects(createSchoolDraft({
      schoolName: 'Test School', source: 'excel', applicants: [valid, wrongSchool],
    }, ownerId, `coordinator-${runId}@example.test`), /กรุณาระบุโรงเรียน/);
    const after = await getPool().query('SELECT count(*)::integer AS n FROM school_batches WHERE coordinator_user_id=$1', [ownerId]);
    assert.equal(after.rows[0].n, before.rows[0].n);
    const applicant = await getPool().query('SELECT count(*)::integer AS n FROM applicants WHERE first_name_en=$1', [valid.applicant.firstNameEn]);
    assert.equal(applicant.rows[0].n, 0);
  });

  test('mixed group edits preserve sibling school, version, duplicate key and shared total', async () => {
    const first = candidate('MixedFirst');
    const second = candidate('MixedSecond');
    second.applicant.schoolName = 'Second Academy';
    const batch = await createSchoolDraft({ groupName: '  Study Club ', source: 'manual', applicants: [first,second] }, ownerId, 'group@example.test');
    const [id, sibling] = batch.applicationIds;
    await getPool().query("UPDATE applications SET status='approved',approved_at=now() WHERE school_batch_id=$1", [batch.id]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date + 1 WHERE id='bbb-heat-2569'");
    const state = async (key) => (await getPool().query(`SELECT ap.school_name, a.version, ai.duplicate_key, sb.group_name, sb.total_satang
      FROM applications a JOIN applicants ap ON ap.id=a.applicant_id JOIN application_items ai ON ai.application_id=a.id
      JOIN school_batches sb ON sb.id=a.school_batch_id WHERE a.id=$1`, [key])).rows[0];
    const before = await state(sibling);
    assert.equal(before.school_name, 'Second Academy');
    assert.equal(before.group_name, 'Study Club');
    await updateOwnedApplicationProfile(id, { ...first.applicant, schoolName: 'New School', address: {} }, ownerId);
    assert.equal((await state(id)).school_name, 'New School');
    assert.deepEqual(await state(sibling), before);
    const item = (await getPool().query('SELECT id FROM application_items WHERE application_id=$1', [id])).rows[0];
    await updateAdminApplication(id, {
      profile: { ...first.applicant, schoolName: 'Admin School' },
      items: [{ applicationItemId: item.id, ...first.items[0] }],
    }, adminId);
    assert.equal((await state(id)).school_name, 'Admin School');
    assert.deepEqual(await state(sibling), before);
  });

  test('approved owner can edit profile with audit and Sheets job; pending and other owners cannot', async () => {
    const input = { ...candidate('Profile'), templatePublicationOptOut: true };
    const draft = await createIndividualDraft(input, ownerId);
    const profile = {
      firstNameEn: nameFixture(`Updated${runId}`), middleNameEn: '', lastNameEn: 'Candidate', schoolName: 'Test School',
      contactEmail: `updated-${runId}@example.test`, contactPhone: '0812345678', address: { city: 'Bangkok' },
    };
    await assert.rejects(updateOwnedApplicationProfile(draft.id, profile, ownerId), (error) => error.statusCode === 409);
    await getPool().query("UPDATE applications SET status='approved',approved_at=now() WHERE id=$1", [draft.id]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date + 1 WHERE id='bbb-heat-2569'");
    await assert.rejects(updateOwnedApplicationProfile(draft.id, profile, adminId), (error) => error.statusCode === 403);
    await assert.rejects(updateOwnedApplicationProfile(draft.id, { ...profile, lastNameEn: 'John123' }, ownerId), { statusCode: 400 });
    const updated = await updateOwnedApplicationProfile(draft.id, { ...profile, templatePublicationOptOut: false }, ownerId);
    assert.equal((await getPool().query('SELECT template_publication_opt_out FROM applications WHERE id=$1', [draft.id])).rows[0].template_publication_opt_out, false);
    assert.equal(updated.status, 'approved');
    const row = await getPool().query(`SELECT a.status,a.version,ap.first_name_en,ap.contact_email,ai.snapshot
      FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
      JOIN application_items ai ON ai.application_id=a.id WHERE a.id=$1`, [draft.id]);
    assert.equal(row.rows[0].status, 'approved');
    assert.equal(row.rows[0].first_name_en, nameFixture(`Updated${runId}`));
    assert.equal(row.rows[0].contact_email, profile.contactEmail);
    assert.equal(row.rows[0].snapshot.center.code, '554', 'locked exam choice remains unchanged');
    assert.ok(row.rows[0].version > 1);
    const audit = await getPool().query("SELECT count(*)::integer AS n FROM audit_logs WHERE entity_type='application' AND entity_id=$1 AND action='edit_profile'", [draft.id]);
    assert.equal(audit.rows[0].n, 1);
    const adminView = (await listAllApplications()).find(({ id }) => id === draft.id);
    assert.ok(adminView.changeHistory.some(({ changes }) => changes.some(({ label }) => label === 'ชื่อภาษาอังกฤษ')));
    const jobs = await getPool().query("SELECT count(*)::integer AS n FROM integration_jobs WHERE kind='sheets.sync_item' AND payload->>'applicationItemId' IN (SELECT id::text FROM application_items WHERE application_id=$1)", [draft.id]);
    assert.equal(jobs.rows[0].n, 1);
    await updateOwnedApplicationProfile(draft.id, { ...profile, templatePublicationOptOut: true, certificateSchoolName: profile.schoolName }, ownerId);
    const changed = (await listMyApplications(ownerId)).find(a => a.id === draft.id);
    assert.equal(changed.templatePublicationOptOut, true);
    assert.equal(changed.studentInformation.certificateSchoolName, profile.schoolName);

    await getPool().query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date - 1 WHERE id='bbb-heat-2569'");
    await assert.rejects(updateOwnedApplicationProfile(draft.id, profile, ownerId), (error) => error.statusCode === 409);
  });

  test('public profile edit requires verified name and last four digits and records a public audit', async () => {
    const original = { ...candidate('PublicEdit'), templatePublicationOptOut: true };
    const draft = await createIndividualDraft(original, ownerId);
    await getPool().query("UPDATE applications SET status='approved',approved_at=now() WHERE id=$1", [draft.id]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date + 1 WHERE id='bbb-heat-2569'");
    const profile = {
      firstNameEn: original.applicant.firstNameEn, middleNameEn: 'Middle', lastNameEn: 'Candidate',
      schoolName: 'Test School', contactEmail: `public-${runId}@example.test`,
      contactPhone: '0812345678', address: {},
    };
    const identity = { candidateName: `${original.applicant.firstNameEn} Candidate`, phoneLast4: '5678' };
    await assert.rejects(updatePublicApplicationProfile(draft.id, profile, { ...identity, phoneLast4: '0000' }), (error) => error.statusCode === 403);
    const verify = phoneLast4 => verifyPublicEditAccess({ ...identity, applicationId: draft.id, phoneLast4 });
    await assert.rejects(updatePublicApplicationProfile(draft.id, profile, identity), { statusCode: 403 });
    for (let n = 1; n <= 5; n++) await assert.rejects(verify('0000'), { statusCode: n === 5 ? 429 : 403 });
    await assert.rejects(verify('5678'), { statusCode: 429 });
    await getPool().query("UPDATE public_edit_access SET blocked_until=now()-interval '1 minute' WHERE application_id=$1", [draft.id]);
    const { accessToken, application } = await verify('5678');
    assert.equal(application.templatePublicationOptOut, true);
    profile.templatePublicationOptOut = false;
    const other = await createIndividualDraft(candidate('OtherPublic'), ownerId);
    const photo = { fileName: 'public.png', mimeType: 'image/png', dataBase64: pngBytes.toString('base64') };
    const upload = id => uploadCertificatePhoto(id, photo, null, null, false, { accessToken });
    const remove = id => removeCertificatePhoto(id, null, null, false, { accessToken });
    await assert.rejects(upload(other.id), { statusCode: 403 });
    await assert.rejects(remove(other.id), { statusCode: 403 });
    await assert.rejects(updatePublicApplicationProfile(other.id, profile, { accessToken }), { statusCode: 403 });
    await assert.rejects(updatePublicApplicationProfile(draft.id, { ...profile, firstNameEn: 'Johnสมชาย' }, { accessToken }), { statusCode: 400 });
    const updated = await updatePublicApplicationProfile(draft.id, profile, { accessToken });
    assert.equal(updated.application.templatePublicationOptOut, false);
    assert.equal(updated.application.hasCertificatePhoto, false);
    assert.equal(updated.application.certificatePhoto, undefined);
    await getPool().query("UPDATE public_edit_access SET expires_at=now()-interval '1 minute' WHERE application_id=$1", [draft.id]);
    await assert.rejects(upload(draft.id), { statusCode: 403 });
    await assert.rejects(remove(draft.id), { statusCode: 403 });
    await assert.rejects(updatePublicApplicationProfile(draft.id, profile, { accessToken }), { statusCode: 403 });
    assert.equal((await getPool().query("SELECT 1 FROM integration_jobs WHERE kind='gmail.send' AND dedupe_key LIKE $1", ['%'+draft.id+'%'])).rowCount, 0);
    assert.ok((await listAllApplications()).find(a => a.id === draft.id).changeHistory.some(h => h.editor.includes('ผู้สมัคร')));
    assert.equal(updated.status, 'approved');
    const audit = await getPool().query("SELECT count(*)::integer AS n FROM audit_logs WHERE entity_type='application' AND entity_id=$1 AND action='edit_profile_public'", [draft.id]);
    assert.equal(audit.rows[0].n, 1);
    const current = await getPublicApplicationForEdit(`${original.applicant.firstNameEn} Middle Candidate`, '5678');
    assert.equal(current.id, draft.id);
    assert.equal(current.contactEmail, profile.contactEmail);
  });

  test('Heat photo upload checks signature, ownership, approval and edit deadline before Drive', async () => {
    const draft = await createIndividualDraft(candidate('Photo'), ownerId);
    const photo = { fileName: 'portrait.png', mimeType: 'image/png', dataBase64: pngBytes.toString('base64') };
    await assert.rejects(uploadCertificatePhoto(draft.id, { ...photo, dataBase64: Buffer.from('not a PNG').toString('base64') }, ownerId, ''), (error) => error.statusCode === 400);
    await assert.rejects(uploadCertificatePhoto(draft.id, photo, adminId, ''), (error) => error.statusCode === 403);
    await assert.rejects(uploadCertificatePhoto(draft.id, photo, ownerId, ''), (error) => error.statusCode === 409);
    await getPool().query("UPDATE applications SET status='approved',approved_at=now() WHERE id=$1", [draft.id]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=NULL WHERE id='bbb-heat-2569'");
    await assert.rejects(uploadCertificatePhoto(draft.id, photo, ownerId, ''), (error) => error.statusCode === 409);
    await getPool().query('UPDATE application_items SET exam_number=$2 WHERE application_id=$1', [draft.id, `PHOTO-${runId}`]);
    await getPool().query("UPDATE exam_rounds SET edit_close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date - 1 WHERE id='bbb-heat-2569'");
    await assert.rejects(uploadCertificatePhoto(draft.id, photo, ownerId, ''), (error) => error.statusCode === 409);
  });

  test('result draft flags mismatches, blocks publication, resolves conflict, then locks published results', async () => {
    const roundId = `bbb-heat-test-${runId}`;
    const finalRoundId = `bbb-final-flow-${runId}`;
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
      is_open,paper_price_satang,online_price_satang)
      VALUES($1,'bbb','BBB Test','2569','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
      (now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,75500,65500)`, [roundId]);
    await getPool().query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [roundId, gradeId]);
    await getPool().query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')", [roundId]);
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
      is_open,paper_price_satang,online_price_satang)
      VALUES($1,'bbb','BBB Final Flow','2569','FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
      (now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,false,75500,65500)`, [finalRoundId]);
    await getPool().query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [finalRoundId, gradeId]);
    await getPool().query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')", [finalRoundId]);
    const input = candidate('Result', roundId);
    const application = await createIndividualDraft(input, ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [application.id]);
    const item = await getPool().query("UPDATE application_items SET exam_number='5549001' WHERE application_id=$1 RETURNING id", [application.id]);
    const rows = [{
      candidateNo: '5549001', grade: 'PRIMARY 1', schoolName: 'Wrong School',
      candidateName: `${input.applicant.firstNameEn} Candidate`, award: '1ST AWARD',
    }];
    const imported = await importResultRows(roundId, 'results.xlsx', rows, adminId);
    assert.equal(imported.rows[0].matchStatus, 'data_mismatch');
    await assert.rejects(publishResultBatch(roundId, adminId), (error) => error.statusCode === 409);
    const resolved = await resolveResultImportRow(imported.rows[0].id, 'use_application', item.rows[0].id, adminId);
    assert.equal(resolved.rows[0].matchStatus, 'matched');
    assert.equal(resolved.rows[0].schoolName, 'Test School');
    const published = await publishResultBatch(roundId, adminId);
    assert.equal(published.published, true);
    assert.equal(published.eligibleForFinal, 1);
    assert.ok(published.openedFinalRounds >= 1);
    const invitation = await getPool().query('SELECT id FROM final_invitations WHERE heat_application_item_id=$1 AND final_exam_round_id=$2', [item.rows[0].id, finalRoundId]);
    assert.equal(invitation.rows.length, 1);
    publishedHeat = { applicationId: application.id, itemId: item.rows[0].id, finalRoundId, applicant: input.applicant };
    const publicRows = (await listPublishedResults()).filter(({ targetId }) => targetId === roundId);
    assert.equal(publicRows.length, 1);
    assert.equal(publicRows[0].eligibleForFinal, true);
    await assert.rejects(importResultRows(roundId, 'new.xlsx', rows, adminId), (error) => error.statusCode === 409);
    await assert.rejects(publishResultBatch(roundId, adminId), (error) => error.statusCode === 409);
  });

  test('eligible Heat result can receive a matched Final number without altering published Heat result', async () => {
    assert.ok(publishedHeat, 'the result publication fixture must run first');
    const input = candidate('Result', publishedHeat.finalRoundId);
    input.pastPaperIds = [];
    Object.assign(input,{source:'final'},await publishedRight(getPool(),publishedHeat.finalRoundId,ownerId));
    const finalApplication = await createIndividualDraft(input, ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [finalApplication.id]);
    await getPool().query('UPDATE final_invitations SET claimed_application_id=$1 WHERE heat_application_item_id=$2 AND final_exam_round_id=$3', [finalApplication.id, publishedHeat.itemId, publishedHeat.finalRoundId]);
    const { buildRows } = await import('../server/reports.js');
    const { listAllApplications } = await import('../server/applications.js');
    const { presets } = await import('../shared/reportFields.js');
    const report = presets['นำเลข FINAL กลับเข้าระบบ'];
    const final = (await listAllApplications()).find(a => a.id === finalApplication.id);
    const [{ cells: [applicationItemId, candidateName, schoolName, grade, number] }] = buildRows([final], report);
    assert.equal(number, '');
    const row = { candidateNo: 'F-5540001', grade, schoolName, candidateName, applicationItemId };
    const wrong = await importFinalIds(publishedHeat.finalRoundId, 'wrong-id.xlsx', [
      { ...row, applicationItemId: publishedHeat.itemId },
    ], adminId);
    assert.equal(wrong.rows[0].matchStatus, 'unmatched');
    const imported = await importFinalIds(publishedHeat.finalRoundId, 'final-matched.xlsx', [row], adminId);
    assert.equal(imported.rows[0].matchStatus, 'matched');
    const applied = await applyFinalIds(publishedHeat.finalRoundId, adminId);
    assert.equal(applied.applied, true);
    const finalItem = await getPool().query('SELECT exam_number FROM application_items WHERE application_id=$1', [finalApplication.id]);
    assert.equal(finalItem.rows[0].exam_number, 'F-5540001');
    const heatResult = await getPool().query('SELECT award,eligible_for_final FROM results WHERE application_item_id=$1', [publishedHeat.itemId]);
    assert.equal(heatResult.rows[0].award, '1ST AWARD');
    assert.equal(heatResult.rows[0].eligible_for_final, true);
    await assert.rejects(importFinalIds(publishedHeat.finalRoundId, 'again.xlsx', [{ candidateNo: 'F-2', schoolName: 'Test School', candidateName: 'Other' }], adminId), (error) => error.statusCode === 409);
  });

  test('Heat duplicates block numbering and only the selected application is permanently removed', async () => {
    const roundId = `bbb-dup-test-${runId}`;
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
      is_open,paper_price_satang,online_price_satang)
      VALUES($1,'bbb','BBB Number Test','2569','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
      (now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,75500,65500)`, [roundId]);
    await getPool().query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [roundId, gradeId]);
    await getPool().query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')", [roundId]);
    const db = getPool();
    const primary = await createIndividualDraft(candidate('Primary',roundId),ownerId);
    const group = await createSchoolDraft({ schoolName:'Test School',source:'manual',
      applicants:[candidate('Second',roundId),candidate('Third',roundId)] },ownerId,'owner@example.test');
    const [remove,other] = group.applicationIds;
    const payment = await db.query('INSERT INTO payments(school_batch_id,expected_satang) VALUES($1,150000) RETURNING id',[group.id]);
    await db.query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=ANY($1)",[[primary.id,remove,other]]);
    await db.query(`UPDATE applicants SET first_name_en=upper($2) WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)`,
      [remove,candidate('Primary',roundId).applicant.firstNameEn]);
    await createApplicationAdminNote(remove,'Duplicate',adminId);
    const receiptId = randomUUID();
    await db.query(`INSERT INTO registration_queue(id,owner_id,kind,request_id,request_hash,status,result)
      VALUES($1,$2,'school',gen_random_uuid(),'fixture','completed',$3)`,[receiptId,ownerId,{batch:group}]);
    const extra = await createIndividualDraft(candidate('Fourth', roundId), ownerId);
    await db.query('UPDATE exam_rounds SET final_manually_closed=true,is_open=false WHERE id=$1',[roundId]);
    const preview = await getHeatExamNumberPreview(roundId);
    assert.deepEqual(preview.applicants.map(row=>row.duplicate),[true,true,false]);
    await assert.rejects(generateExamNumbers(roundId,adminId),/ซ้ำ/);
    await assert.rejects(removeHeatDuplicate(roundId,other,1),/ไม่ซ้ำ/);
    await assert.rejects(removeHeatDuplicate(roundId,remove,999),/เปลี่ยนแปลง/);
    const selected = preview.applicants.find(row=>row.applicationId===remove);
    const {rows:[target]} = await db.query('SELECT applicant_id FROM applications WHERE id=$1',[remove]);
    const {rows:[item]} = await db.query('SELECT id FROM application_items WHERE application_id=$1',[remove]);
    await db.query(`INSERT INTO google_workspace_spreadsheets(academic_year,drive_file_id,title,spreadsheet_url)
      VALUES('2199',$1,'sheet','sheet')`,[roundId]);
    await db.query(`INSERT INTO google_workspace_sheet_tabs(exam_round_id,academic_year,sheet_id,title) VALUES($1,'2199',1,'tab')`,[roundId]);
    await db.query('INSERT INTO google_workspace_sheet_rows(application_item_id,exam_round_id,spreadsheet_row) VALUES($1,$2,2)',[item.id,roundId]);
    const result = await removeHeatDuplicate(roundId,remove,selected.version);
    assert.equal(result.sheetRows,1);
    const queued = async () => (await db.query('SELECT id FROM integration_jobs WHERE dedupe_key=$1',['sheets-delete:'+item.id])).rowCount;
    assert.equal(await queued(), 0);
    assert.deepEqual((await getHeatExamNumberPreview(roundId)).sheetDeletion, {deferred:1, pending:0, failed:0});
    await db.query('UPDATE applicants SET first_name_en=$2 WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)',
      [other,candidate('Primary',roundId).applicant.firstNameEn]);
    await assert.rejects(generateExamNumbers(roundId,adminId),/ซ้ำ/);
    assert.equal(await queued(), 0);
    await db.query('UPDATE applicants SET first_name_en=$2 WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)',
      [other,candidate('Third',roundId).applicant.firstNameEn]);
    assert.equal((await db.query('SELECT * FROM applications WHERE id=$1',[remove])).rowCount,0);
    assert.equal((await db.query('SELECT * FROM applicants WHERE id=$1',[target.applicant_id])).rowCount,0);
    assert.equal((await db.query('SELECT * FROM application_admin_note_history WHERE application_id=$1',[remove])).rowCount,0);
    assert.equal((await db.query('SELECT * FROM payments WHERE id=$1',[payment.rows[0].id])).rowCount,1);
    const receipt = await db.query('SELECT result FROM registration_queue WHERE id=$1',[receiptId]);
    assert.deepEqual(receipt.rows[0].result.batch.applicationIds,[other]);
    await assert.rejects(removeHeatDuplicate(roundId,primary.id,1),/ไม่ซ้ำ/);
    const runs = await Promise.all([generateExamNumbers(roundId,adminId), generateExamNumbers(roundId,adminId)]);
    assert.deepEqual(runs.map(r => [r.assigned,r.sheetDeletesQueued]).sort(), [[0,0],[2,1]]);
    assert.equal(await queued(), 1);
    const job = await db.query('SELECT payload FROM integration_jobs WHERE dedupe_key=$1',['sheets-delete:'+item.id]);
    assert.equal(job.rows[0].payload.deleteRow,true);
    assert.deepEqual((await getHeatExamNumberPreview(roundId)).sheetDeletion, {deferred:0, pending:1, failed:0});
    await db.query("UPDATE integration_jobs SET status='failed' WHERE dedupe_key=$1", ['sheets-delete:'+item.id]);
    assert.deepEqual((await getHeatExamNumberPreview(roundId)).sheetDeletion, {deferred:0, pending:0, failed:1});
    await db.query("UPDATE integration_jobs SET status='completed' WHERE dedupe_key=$1", ['sheets-delete:'+item.id]);
    assert.deepEqual((await getHeatExamNumberPreview(roundId)).sheetDeletion, {deferred:0, pending:0, failed:0});
    await db.query('UPDATE applicants SET first_name_en=$2 WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)',
      [other,candidate('Primary',roundId).applicant.firstNameEn]);
    await removeHeatDuplicate(roundId,other,1);
    assert.equal((await db.query('SELECT * FROM school_batches WHERE id=$1',[group.id])).rowCount,0);
    assert.equal((await db.query('SELECT id FROM registration_queue WHERE id=$1',[receiptId])).rowCount,0);
    await db.query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1",[extra.id]);
    await db.query('UPDATE applicants SET first_name_en=$2 WHERE id=(SELECT applicant_id FROM applications WHERE id=$1)',
      [extra.id,candidate('Primary',roundId).applicant.firstNameEn]);
    const slip = await db.query(`INSERT INTO payments(application_id,expected_satang) VALUES($1,75500) RETURNING id`, [extra.id]);
    await db.query(`INSERT INTO payment_slips(payment_id,file_name,mime_type,drive_file_id)
      VALUES($1,'slip.png','image/png',$2)`,[slip.rows[0].id,runId]);
    await removeHeatDuplicate(roundId,extra.id,1);
    assert.equal((await db.query('SELECT id FROM payment_slips WHERE payment_id=$1',[slip.rows[0].id])).rowCount,0);
    assert.equal((await db.query('SELECT id FROM integration_jobs WHERE dedupe_key=$1',['drive-delete-orphan:'+runId])).rowCount,1);
    assert.equal((await getHeatExamNumberPreview(roundId)).alreadyAssigned,1);
    const cleanup = await generateExamNumbers(roundId,adminId);
    assert.equal(cleanup.assigned, 0);
    assert.equal(cleanup.sheetDeletesQueued, 2);
    await db.query("DELETE FROM integration_jobs WHERE payload->>'examRoundId'=$1 AND kind='sheets.clear_row'", [roundId]);
    await db.query('DELETE FROM integration_jobs WHERE dedupe_key=ANY($1)', [['drive-delete-orphan:'+runId,'sheets-delete:'+item.id]]);
  });

  test('closed Heat round numbers pending and approved applicants once per center', async () => {
    const roundId = `bbb-number-test-${runId}`;
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
      is_open,paper_price_satang,online_price_satang)
      VALUES($1,'bbb','BBB Number Test','2569','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
      (now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,75500,65500)`, [roundId]);
    await getPool().query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [roundId, gradeId]);
    await getPool().query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')", [roundId]);
    const zed = candidate('NumberA', roundId);
    zed.applicant.firstNameEn = nameFixture(`Zed${runId}`);
    zed.applicant.lastNameEn = 'Aaron';
    const ada = candidate('NumberB', roundId);
    ada.applicant.firstNameEn = nameFixture(`Ada${runId}`);
    ada.applicant.lastNameEn = 'Zebra';
    const middleAbel = candidate('NumberC', roundId);
    middleAbel.applicant.firstNameEn = nameFixture(`Mia${runId}`);
    middleAbel.applicant.middleNameEn = 'Abel';
    middleAbel.applicant.lastNameEn = 'Zebra';
    const middleZoe = candidate('NumberD', roundId);
    middleZoe.applicant.firstNameEn = nameFixture(`Mia${runId}`);
    middleZoe.applicant.middleNameEn = 'Zoe';
    middleZoe.applicant.lastNameEn = 'Aaron';
    const first = await createIndividualDraft(zed, ownerId);
    const second = await createIndividualDraft(ada, ownerId);
    const third = await createIndividualDraft(middleAbel, ownerId);
    const fourth = await createIndividualDraft(middleZoe, ownerId);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [first.id]);
    await getPool().query("UPDATE applications SET status='approved',submitted_at=now(),approved_at=now() WHERE id=$1", [second.id]);
    await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id IN ($1,$2)", [third.id, fourth.id]);
    const ties = [];
    for (const middle of ['Zulu','Delta','Alpha']) {
      const extra = candidate('Number' + middle, roundId);
      Object.assign(extra.applicant, { firstNameEn: 'Zzz', middleNameEn: middle, lastNameEn: 'Same' });
      const draft = await createIndividualDraft(extra, ownerId);
      await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [draft.id]);
      const tie = await getPool().query('UPDATE application_items SET created_at=$1 WHERE application_id=$2 RETURNING id',
        [ties.length ? '2026-01-02' : '2026-01-01', draft.id]);
      ties.push(tie.rows[0].id);
    }
    // CRIT-EXM-01: rejected and draft applications are excluded from Heat numbering & preview, while slip_issue is numbered normally
    const rejectedInput = candidate('NumberRejected', roundId);
    rejectedInput.applicant.firstNameEn = nameFixture(`AaaRej${runId}`);
    const rejectedDraft = await createIndividualDraft(rejectedInput, ownerId);
    await getPool().query("UPDATE applications SET status='rejected',submitted_at=now(),review_note='สลิปไม่ถูกต้อง' WHERE id=$1", [rejectedDraft.id]);

    const draftOnlyInput = candidate('NumberDraftOnly', roundId);
    draftOnlyInput.applicant.firstNameEn = nameFixture(`AaaDrf${runId}`);
    const draftOnly = await createIndividualDraft(draftOnlyInput, ownerId);

    const slipIssueInput = candidate('NumberSlipIssue', roundId);
    slipIssueInput.applicant.firstNameEn = nameFixture(`ZzzzSlip${runId}`);
    const slipIssueDraft = await createIndividualDraft(slipIssueInput, ownerId);
    await getPool().query("UPDATE applications SET status='slip_issue',submitted_at=now() WHERE id=$1", [slipIssueDraft.id]);

    await assert.rejects(generateExamNumbers(roundId, adminId), (error) => error.statusCode === 409);
    await getPool().query('UPDATE exam_rounds SET final_manually_closed=true,is_open=false WHERE id=$1', [roundId]);

    const preview = await getHeatExamNumberPreview(roundId);
    assert.equal(preview.totalSubmitted, 8, 'preview counts pending, approved, and slip_issue only (excluding draft and rejected)');
    assert.equal(preview.alreadyAssigned, 0);
    assert.equal(preview.toAssign, 8);

    const generated = await generateExamNumbers(roundId, adminId);
    assert.equal(generated.assigned, 8);
    assert.equal(generated.totalSubmitted, 8);
    const numbers = await getPool().query(`SELECT ai.id,a.id AS app_id,a.status,ai.exam_number,ap.first_name_en,ap.middle_name_en
      FROM application_items ai JOIN applications a ON a.id=ai.application_id
      JOIN applicants ap ON ap.id=a.applicant_id WHERE ai.exam_round_id=$1 AND ai.exam_number IS NOT NULL ORDER BY ai.exam_number`, [roundId]);
    assert.deepEqual(numbers.rows.map(({ exam_number }) => exam_number), ['5540001', '5540002', '5540003', '5540004', '5540005', '5540006', '5540007', '5540008']);
    assert.deepEqual(numbers.rows.slice(4, 7).map(row => row.id), [ties[0], ...ties.slice(1).sort()]);
    assert.deepEqual(numbers.rows.slice(0, 4).map(({ first_name_en, middle_name_en }) => [first_name_en, middle_name_en || '']), [
      [ada.applicant.firstNameEn, ''], [middleZoe.applicant.firstNameEn, 'Zoe'],
      [middleAbel.applicant.firstNameEn, 'Abel'], [zed.applicant.firstNameEn, ''],
    ], 'surname breaks first-name ties regardless of legacy middle names');
    assert.equal(numbers.rows[7].app_id, slipIssueDraft.id, 'slip_issue application receives a Heat exam number');

    const excludedRows = await getPool().query(
      'SELECT a.id, ai.exam_number FROM applications a JOIN application_items ai ON ai.application_id=a.id WHERE a.id=ANY($1::uuid[])',
      [[rejectedDraft.id, draftOnly.id]],
    );
    assert.ok(excludedRows.rows.every((row) => row.exam_number === null), 'rejected and draft applications must never receive a Heat exam number');

    const repeated = await generateExamNumbers(roundId, adminId);
    assert.equal(repeated.assigned, 0);
    assert.equal(repeated.alreadyAssigned, 8);
  });

  test('one application receives a separate Heat number on each of its three competition items', async (t) => {
    const roundIds = ['bbb-heat-2569', 'hkiso-heat-2569', 'hkico-heat-2569'];
    const priorRounds = await getPool().query(`SELECT id,open_date::text,close_date::text,final_manually_closed,is_open
      FROM exam_rounds WHERE id=ANY($1::text[])`, [roundIds]);
    const labels = ['PRIMARY 1', 'PRIMARY 2', 'PRIMARY 2 - Scratch'];
    const gradeRows = await getPool().query('SELECT id,label FROM grade_catalog WHERE label=ANY($1::text[])', [labels]);
    const gradeIds = Object.fromEntries(gradeRows.rows.map(({ id, label }) => [label, id]));
    assert.equal(priorRounds.rowCount, 3, 'all three seeded Heat rounds are available');
    assert.equal(gradeRows.rowCount, 3, 'each competition has a configured grade');
    try {
      await getPool().query(`UPDATE exam_rounds SET open_date=(now() AT TIME ZONE 'Asia/Bangkok')::date - 1,
        close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date + 1,
        final_manually_closed=false,is_open=true WHERE id=ANY($1::text[])`, [roundIds]);
      const input = candidate('MultiItemNumbers');
      input.items = [
        { roundId: roundIds[0], gradeId: gradeIds['PRIMARY 1'], format: 'paper', centerId: 'center-554' },
        { roundId: roundIds[1], gradeId: gradeIds['PRIMARY 2'], format: 'paper', centerId: 'center-554' },
        { roundId: roundIds[2], gradeId: gradeIds['PRIMARY 2 - Scratch'], format: 'paper', centerId: 'center-554' },
      ];
      input.pastPaperIds = [];
      const application = await createIndividualDraft(input, ownerId);
      await getPool().query("UPDATE applications SET status='pending',submitted_at=now() WHERE id=$1", [application.id]);
      const name = input.applicant.firstNameEn.toUpperCase() + '   Candidate';
      const rounds = await listPublicEditRounds();
      assert.ok(roundIds.every(id => rounds.some(r => r.id === id)));
      await getPool().query('UPDATE exam_rounds SET final_manually_closed=true,is_open=false WHERE id=ANY($1::text[])', [roundIds]);
      const closedOptions = await listPublicEditRounds();
      assert.ok(!closedOptions.some(r => roundIds.includes(r.id)));
      for (const filter of [...roundIds, '']) {
        const results = await searchPublicEditApplications(name, filter);
        assert.equal(results.length, 1);
        assert.deepEqual(results[0].exams.map(e => e.label).sort(), ['BBB HEAT 2026','HKICO HEAT 2026','HKISO HEAT 2026']);
        assert.deepEqual(Object.keys(results[0]).sort(), ['canEdit','candidate','editDeadline','exams','id','status']);
        assert.equal(results[0].canEdit, false);
      }
      assert.deepEqual(await searchPublicEditApplications(name,'unknown'), []);
      assert.deepEqual(await searchPublicEditApplications(name.slice(1)), []);

      for (const roundId of roundIds) {
        const generated = await generateExamNumbers(roundId, adminId);
        assert.ok(generated.assigned >= 1, `the selected round should assign at least the test application's item for ${roundId}`);
      }

      const assigned = await getPool().query(`SELECT c.short_name,ai.id AS item_id,ai.exam_number,ec.code AS center_code
        FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
        JOIN competitions c ON c.id=r.competition_id JOIN exam_centers ec ON ec.id=ai.center_id
        WHERE ai.application_id=$1 ORDER BY c.short_name`, [application.id]);
      assert.equal(assigned.rowCount, 3);
      assert.deepEqual(assigned.rows.map(({ short_name }) => short_name), ['BBB', 'HKICO', 'HKISO']);
      assert.equal(new Set(assigned.rows.map(({ item_id }) => item_id)).size, 3, 'each number belongs to its own application item');
      assert.ok(assigned.rows.every(({ exam_number, center_code }) => exam_number && exam_number.startsWith(center_code)),
        'every competition item should have an exam number matching its center');
      t.diagnostic(`Verified application item numbers: ${assigned.rows.map(({ short_name, exam_number }) => `${short_name} ${exam_number}`).join(' · ')}`);
    } finally {
      await getPool().query(`UPDATE exam_rounds AS r SET open_date=s.open_date,close_date=s.close_date,
        final_manually_closed=s.final_manually_closed,is_open=s.is_open
        FROM unnest($1::text[],$2::date[],$3::date[],$4::boolean[],$5::boolean[])
          AS s(id,open_date,close_date,final_manually_closed,is_open) WHERE r.id=s.id`, [
        priorRounds.rows.map(({ id }) => id),
        priorRounds.rows.map(({ open_date }) => open_date),
        priorRounds.rows.map(({ close_date }) => close_date),
        priorRounds.rows.map(({ final_manually_closed }) => final_manually_closed),
        priorRounds.rows.map(({ is_open }) => is_open),
      ]);
    }
  });

  test('Final ID import pauses unmatched and duplicate rows and refuses to apply them', async () => {
    const roundId = `bbb-final-test-${runId}`;
    await getPool().query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,
      is_open,paper_price_satang,online_price_satang)
      VALUES($1,'bbb','BBB Final Test','2569','FINAL',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
      (now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,true,75500,65500)`, [roundId]);
    const unknown = { candidateNo: 'F-001', schoolName: 'Unknown School', candidateName: 'Unknown Candidate' };
    const first = await importFinalIds(roundId, 'final.xlsx', [unknown], adminId);
    assert.equal(first.rows[0].matchStatus, 'unmatched');
    await assert.rejects(applyFinalIds(roundId, adminId), (error) => error.statusCode === 409);
    const duplicate = await importFinalIds(roundId, 'duplicate.xlsx', [unknown, { ...unknown, candidateName: 'Another Candidate' }], adminId);
    assert.deepEqual(duplicate.rows.map(({ matchStatus }) => matchStatus), ['duplicate', 'duplicate']);
    await assert.rejects(importFinalIds('bbb-heat-2569', 'wrong-round.xlsx', [unknown], adminId), (error) => error.statusCode === 404);
  });

  test('CRIT-REG-01: mixed legacy BE (2569) and CE (2026) rounds combine in one application, admin edit, and single Google Sheets workbook', async () => {
    const db = getPool();
    const beRoundId = `hkimo-be-2569-${runId}`;
    const ceRoundId = `timo-ce-2026-${runId}`;
    const extraCeRoundId = `hkiso-ce-2026-${runId}`;
    await db.query(
      `INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,exam_date,schedule_confirmed,is_open,active,paper_price_satang,online_price_satang) VALUES
        ($1,'hkimo','HKIMO BE 2569','2569','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+2,(now() AT TIME ZONE 'Asia/Bangkok')::date+10,true,true,true,75500,65500),
        ($2,'timo','TIMO CE 2026','2026','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+2,(now() AT TIME ZONE 'Asia/Bangkok')::date+10,true,true,true,75500,65500),
        ($3,'hkiso','HKISO CE 2026','2026','HEAT',(now() AT TIME ZONE 'Asia/Bangkok')::date-1,(now() AT TIME ZONE 'Asia/Bangkok')::date+1,(now() AT TIME ZONE 'Asia/Bangkok')::date+2,(now() AT TIME ZONE 'Asia/Bangkok')::date+10,true,true,true,0,0)`,
      [beRoundId, ceRoundId, extraCeRoundId],
    );
    for (const rid of [beRoundId, ceRoundId, extraCeRoundId]) {
      await db.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2)', [rid, gradeId]);
      await db.query("INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,'center-554')", [rid]);
    }

    // 1) One applicant registers for BOTH a '2569' round and a '2026' round in the same application -> must succeed
    const mixedInput = candidate('MixedBeCe', beRoundId);
    mixedInput.items = [
      { roundId: beRoundId, gradeId, format: 'paper', centerId: 'center-554' },
      { roundId: ceRoundId, gradeId, format: 'paper', centerId: 'center-554' },
    ];
    const mixedDraft = await createIndividualDraft(mixedInput, ownerId);
    assert.ok(mixedDraft.id);

    // 2) Admin edit can also add a '2026' competition on an application whose primary item is '2569'
    await db.query("UPDATE applications SET status='approved',submitted_at=now(),approved_at=now() WHERE id=$1", [mixedDraft.id]);
    const itemRows = (await db.query('SELECT id, exam_round_id FROM application_items WHERE application_id=$1', [mixedDraft.id])).rows;
    assert.equal(itemRows.length, 2);
    const beItemId = itemRows.find((r) => r.exam_round_id === beRoundId).id;
    const timoItemId = itemRows.find((r) => r.exam_round_id === ceRoundId).id;
    const edited = await updateAdminApplication(mixedDraft.id, {
      profile: { ...mixedInput.applicant, address: {} },
      items: [
        { applicationItemId: beItemId, roundId: beRoundId, gradeId, format: 'paper', centerId: 'center-554' },
        { applicationItemId: timoItemId, roundId: ceRoundId, gradeId, format: 'paper', centerId: 'center-554' },
        { roundId: extraCeRoundId, gradeId, format: 'paper', centerId: 'center-554' },
      ],
    }, adminId);
    assert.equal(edited.id, mixedDraft.id);
    const updatedItemRows = (await db.query('SELECT id, exam_round_id FROM application_items WHERE application_id=$1', [mixedDraft.id])).rows;
    assert.equal(updatedItemRows.length, 3);
    const ceItemId = updatedItemRows.find((r) => r.exam_round_id === extraCeRoundId).id;

    // 3) Syncing both '2569' and '2026' items to Google Sheets writes into a single workbook (never splits into 2569 vs 2026 files)
    const createdWorkbooks = [];
    const tabsByWorkbook = new Map();
    const originalFetch = globalThis.fetch;
    process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
    process.env.GOOGLE_CLIENT_ID ||= 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET ||= 'test-client-secret';
    process.env.GOOGLE_INTEGRATION_REDIRECT_URI ||= 'http://127.0.0.1:3001/api/admin/google-workspace/callback';

    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      const method = options.method || 'GET';
      if (target.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-access', expires_in: 3600 }), { status: 200 });
      }
      if (target.includes('drive/v3/files') && method === 'GET' && target.includes('?q=')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (target.includes('drive/v3/files') && method === 'POST') {
        const body = JSON.parse(options.body || '{}');
        return new Response(JSON.stringify({ id: `folder-${body.name}` }), { status: 200 });
      }
      if (target.includes('drive/v3/files/') && method === 'GET') {
        const id = decodeURIComponent(target.split('drive/v3/files/')[1].split('?')[0]);
        return new Response(JSON.stringify({ id, parents: ['folder-Exam Sheets'], ownedByMe: true, trashed: false, mimeType: 'application/vnd.google-apps.spreadsheet', capabilities: { canEdit: true, canModifyContent: true } }), { status: 200 });
      }
      if (target.includes('drive/v3/files/') && method === 'PATCH') {
        return new Response(JSON.stringify({ id: 'ok', parents: ['folder-Exam Sheets'] }), { status: 200 });
      }
      if (target.endsWith('sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties') && method === 'POST') {
        const body = JSON.parse(options.body || '{}');
        const id = `wb-${createdWorkbooks.length + 1}`;
        const title = body.properties?.title || 'Workbook';
        const firstTab = body.sheets?.[0]?.properties?.title || 'Sheet1';
        createdWorkbooks.push({ id, title });
        tabsByWorkbook.set(id, [{ properties: { sheetId: 100, title: firstTab, gridProperties: { rowCount: 1000, columnCount: 30 } } }]);
        return new Response(JSON.stringify({
          spreadsheetId: id,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}`,
          properties: { title },
          sheets: tabsByWorkbook.get(id),
        }), { status: 200 });
      }
      if (target.includes('sheets.googleapis.com/v4/spreadsheets/') && target.includes(':batchUpdate') && method === 'POST') {
        const id = decodeURIComponent(target.split('/spreadsheets/')[1].split(':')[0]);
        const body = JSON.parse(options.body || '{}');
        const replies = (body.requests || []).map((req) => {
          if (req.addSheet) {
            const existing = tabsByWorkbook.get(id) || [];
            const sheetId = 100 + existing.length;
            const props = { sheetId, title: req.addSheet.properties.title, gridProperties: { rowCount: 1000, columnCount: 30 } };
            existing.push({ properties: props });
            tabsByWorkbook.set(id, existing);
            return { addSheet: { properties: props } };
          }
          if (req.createDeveloperMetadata) return { createDeveloperMetadata: { developerMetadata: req.createDeveloperMetadata.developerMetadata } };
          return {};
        });
        return new Response(JSON.stringify({ replies }), { status: 200 });
      }
      if (target.includes('sheets.googleapis.com/v4/spreadsheets/') && target.includes('developerMetadata:search')) {
        return new Response(JSON.stringify({ matchedDeveloperMetadata: [] }), { status: 200 });
      }
      if (target.includes('sheets.googleapis.com/v4/spreadsheets/') && target.includes('/values/') && target.includes(':append')) {
        return new Response(JSON.stringify({ updates: { updatedRange: "'Tab'!A2:Y2" } }), { status: 200 });
      }
      if (target.includes('sheets.googleapis.com/v4/spreadsheets/') && target.includes('/values/') && method === 'PUT') {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      if (target.includes('sheets.googleapis.com/v4/spreadsheets/') && target.includes('/values/') && method === 'GET') {
        return new Response(JSON.stringify({ values: [APPLICATION_HEADERS] }), { status: 200 });
      }
      if (target.includes('sheets.googleapis.com/v4/spreadsheets/') && method === 'GET') {
        const id = decodeURIComponent(target.split('/spreadsheets/')[1].split('?')[0]);
        return new Response(JSON.stringify({ spreadsheetId: id, sheets: tabsByWorkbook.get(id) || [] }), { status: 200 });
      }
      throw new Error(`Unexpected mock fetch: ${method} ${target}`);
    };

    const prevSheets = (await db.query('SELECT * FROM google_workspace_spreadsheets')).rows;
    const prevTabs = (await db.query('SELECT * FROM google_workspace_sheet_tabs')).rows;
    const prevConn = (await db.query('SELECT * FROM google_workspace_connection')).rows;
    try {
      await db.query('DELETE FROM google_workspace_sheet_tabs');
      await db.query('DELETE FROM google_workspace_spreadsheets');
      if (!prevConn.length) {
        const authUrl = await createGoogleWorkspaceAuthorizationUrl(adminId);
        const state = new URL(authUrl).searchParams.get('state');
        globalThis.fetch = (orig => async (u, o = {}) => {
          if (String(u).includes('oauth2.googleapis.com/token')) {
            return new Response(JSON.stringify({ access_token: 'mock-access', refresh_token: 'mock-refresh', expires_in: 3600, scope: GOOGLE_WORKSPACE_REQUIRED_SCOPES.join(' ') }), { status: 200 });
          }
          if (String(u).includes('openidconnect.googleapis.com/v1/userinfo')) {
            return new Response(JSON.stringify({ email: 'sheets-mixed@example.test', email_verified: true }), { status: 200 });
          }
          return orig(u, o);
        })(globalThis.fetch);
        await completeGoogleWorkspaceAuthorization(adminId, 'mock-code', state);
      }
      const beSync = await syncGoogleWorkspaceSheetItem(beItemId);
      const ceSync = await syncGoogleWorkspaceSheetItem(ceItemId);
      assert.equal(beSync.spreadsheetUrl, ceSync.spreadsheetUrl, 'both 2569 and 2026 rounds must sync into the exact same annual spreadsheet');
      assert.equal(createdWorkbooks.length, 1);
      assert.equal(createdWorkbooks[0].title, 'OCEC Applications 2026');
      assert.equal(beSync.tab, 'HKIMO - Heat 2026');
      assert.equal(ceSync.tab, 'HKISO - Heat 2026');

      // 4) When a legacy '2569' workbook row already exists in DB, syncing a '2026' round reuses that existing workbook without creating a duplicate
      await db.query('DELETE FROM google_workspace_sheet_rows WHERE exam_round_id=ANY($1::text[])', [[beRoundId, ceRoundId, extraCeRoundId]]);
      await db.query('DELETE FROM google_workspace_sheet_tabs');
      await db.query('DELETE FROM google_workspace_spreadsheets');
      tabsByWorkbook.set('legacy-wb-2569', [{ properties: { sheetId: 200, title: 'HKIMO - Heat 2569', gridProperties: { rowCount: 1000, columnCount: 30 } } }]);
      await db.query(
        "INSERT INTO google_workspace_spreadsheets(academic_year,drive_file_id,title,spreadsheet_url) VALUES('2569','legacy-wb-2569','OCEC Applications 2569','https://docs.google.com/spreadsheets/d/legacy-wb-2569')",
      );
      const reuseSync = await syncGoogleWorkspaceSheetItem(ceItemId);
      assert.equal(reuseSync.spreadsheetUrl, 'https://docs.google.com/spreadsheets/d/legacy-wb-2569');
      assert.equal(createdWorkbooks.length, 1, 'must reuse existing 2569 workbook instead of creating a new 2026 spreadsheet');
    } finally {
      globalThis.fetch = originalFetch;
      await db.query('DELETE FROM google_workspace_sheet_rows WHERE exam_round_id=ANY($1::text[])', [[beRoundId, ceRoundId, extraCeRoundId]]);
      await db.query('DELETE FROM google_workspace_sheet_tabs');
      await db.query('DELETE FROM google_workspace_spreadsheets');
      for (const s of prevSheets) {
        await db.query('INSERT INTO google_workspace_spreadsheets(academic_year,drive_file_id,title,spreadsheet_url,updated_at) VALUES($1,$2,$3,$4,$5)', [s.academic_year, s.drive_file_id, s.title, s.spreadsheet_url, s.updated_at]);
      }
      for (const t of prevTabs) {
        await db.query('INSERT INTO google_workspace_sheet_tabs(exam_round_id,academic_year,sheet_id,title) VALUES($1,$2,$3,$4)', [t.exam_round_id, t.academic_year, t.sheet_id, t.title]);
      }
      if (!prevConn.length) await db.query('DELETE FROM google_workspace_connection');
    }
  });
}
