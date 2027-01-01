import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { expandAcademicYearValues } from './publicVisibility.js';
import { deliveryLayout, migrateDeliveryTab, deliveryWorkbook, deliveryRow, selectDeliveries } from './deliverySheets.js';
import { APPLICATION_HEADERS_26, applicationValuesFrom26, APPLICATION_HEADERS, APPLICATION_HEADERS_WITH_MIDDLE, LEGACY_APPLICATION_HEADERS, applicationValuesFromPrevious, applicationValuesFromLegacy, clearApplicationSheetRowByItemId, ensureApplicationSheetLayout, writeApplicationSheetRow } from './applicationSheetLayout.js';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createDatabaseClient, getPool, transaction } from './db.js';
import { buildCertificatePhotoFileName } from './certificatePhotoFiles.js';
import { paymentSlipDisplayName, paymentSlipFileName, paymentSlipFileNameBase, paymentSlipFolderName, paymentSlipYear } from './paymentSlipFiles.js';
import { recordMetric } from './portalMetrics.js';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const SHEETS_API = 'https://sheets.googleapis.com/v4';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1';
const TOKEN_API = 'https://oauth2.googleapis.com/token';
const USERINFO_API = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/spreadsheets',
];
const ROOT_FOLDER_NAME = 'OCEC Portal';
export const EMAIL_BRAND = 'OCEC TH';
const FOLDER_NAMES = {
  slips: 'Payment Slips',
  photos: 'Certificate Photos',
  sheets: 'Exam Sheets',
  deliveries: 'Mock & Past-Paper',
};
const SHEET_HEADERS = APPLICATION_HEADERS;

let cachedAccess = null;
const refreshing = new Map();
let health = null;

function recordHealth(key, state) {
  health = { key, state, checkedAt: new Date() };
}

export function googleJobsPaused() {
  return health?.state === 'reconnect';
}

const accountKey = email => sha256(email.toLowerCase());
export function blockedJobPrefix(email) {
  return 'GOOGLE_AUTH:' + accountKey(email) + ':';
}

// Only revive work positively identified as blocked before Google accepted it.
// Keep leases, ambiguous sends, validation failures and completed jobs untouched.
async function recoverGoogleJobs(client, email) {
  await client.query(`UPDATE integration_jobs SET status='pending', attempts=0,
      last_error=NULL, next_attempt_at=now(), updated_at=now()
    WHERE status='failed' AND starts_with(last_error,$1)
      AND kind LIKE ANY(ARRAY['gmail.%','sheets.%','drive.%'])`, [blockedJobPrefix(email)]);
}

export async function checkWorkspaceHealth() {
  const connection = await getConnection();
  if (!connection) { health = null; return; }
  const key = connection.encrypted_refresh_token;
  // Refresh before the next scheduled probe, even during idle periods.
  if (cachedAccess?.encryptedRefreshToken === key && cachedAccess.expiresAt <= Date.now() + 15 * 60000) {
    cachedAccess = null;
  }
  try {
    const profile = await googleRequest(USERINFO_API, { timeoutMs: 10000 });
    if (profile?.email?.toLowerCase() !== connection.account_email.toLowerCase()) {
      throw workspaceUnavailable('GOOGLE_WORKSPACE_RECONNECT_REQUIRED', 'ตรวจสอบบัญชี Google อีกครั้ง');
    }
    if ((await getConnection())?.encrypted_refresh_token !== key) return;
    recordHealth(key, 'healthy');
    await recoverGoogleJobs(getPool(), connection.account_email);
  } catch (error) {
    if ((await getConnection())?.encrypted_refresh_token === key) {
      recordHealth(key, isAuthFailure(error) ? 'reconnect' : 'retrying');
    }
  }
}

function isAuthFailure(error) {
  return ['GOOGLE_WORKSPACE_RECONNECT_REQUIRED','GOOGLE_WORKSPACE_CREDENTIALS_UNAVAILABLE'].includes(error.code);
}


const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const money = (value) => Number(value || 0) / 100;

function driveTimeoutMs(override = null) {
  const configured = Number(override ?? process.env.GOOGLE_DRIVE_TIMEOUT_MS ?? 10000);
  return Number.isFinite(configured) && configured > 0 ? configured : 10000;
}

async function fetchWithDeadline(url, options = {}, timeoutMs = null) {
  const deadline = driveTimeoutMs(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(deadline)]) : AbortSignal.timeout(deadline);
  try {
    return await fetch(url, { ...options, signal });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || signal.aborted) {
      throw Object.assign(new Error('การเชื่อมต่อ Google Drive เกินเวลาที่กำหนด โปรดลองอีกครั้ง'), {
        statusCode: 504,
        code: 'GOOGLE_DRIVE_TIMEOUT',
      });
    }
    throw error;
  }
}

function integrationConfig() {
  return {
    clientId: process.env.GOOGLE_INTEGRATION_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_INTEGRATION_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_INTEGRATION_REDIRECT_URI || (process.env.APP_ORIGIN ? new URL('/api/admin/google-workspace/callback', process.env.APP_ORIGIN).toString() : ''),
    encryptionKey: process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY,
  };
}

export function googleWorkspaceConfigured() {
  const config = integrationConfig();
  return Boolean(config.clientId && config.clientSecret && config.redirectUri && config.encryptionKey);
}

function assertConfigured() {
  const config = integrationConfig();
  const missing = Object.entries(config).filter(([, value]) => !value).map(([key]) => key);
  if (missing.length) throw new Error(`Google Workspace integration is missing configuration: ${missing.join(', ')}`);
  encryptionKey();
  return config;
}

function encryptionKey() {
  const raw = process.env.GOOGLE_INTEGRATION_ENCRYPTION_KEY || '';
  let key;
  try { key = Buffer.from(raw, 'base64'); } catch { key = Buffer.alloc(0); }
  if (key.length !== 32) throw new Error('GOOGLE_INTEGRATION_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
  return key;
}

function encryptToken(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
}

function decryptToken(value) {
  const [ivPart, tagPart, dataPart] = String(value || '').split('.');
  if (!ivPart || !tagPart || !dataPart) throw new Error('Stored Google refresh token is invalid');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
}

async function getConnection(client = null) {
  const query = client ? client.query.bind(client) : getPool().query.bind(getPool());
  const result = await query("SELECT * FROM google_workspace_connection WHERE singleton=true AND encrypted_refresh_token <> ''");
  return result.rows[0] || null;
}

export async function googleWorkspaceStatus() {
  const connection = await getConnection();
  const grantedScopes = connection?.granted_scopes || [];
  return {
    configured: googleWorkspaceConfigured(),
    connected: Boolean(connection),
    health: !connection ? 'disconnected' : health?.key === connection.encrypted_refresh_token ? health.state : 'checking',
    checkedAt: connection && health?.key === connection.encrypted_refresh_token ? health.checkedAt : null,
    accountEmail: connection?.account_email || null,
    connectedAt: connection?.connected_at || null,
    foldersInitialized: Boolean(connection?.drive_root_folder_id && connection?.slip_root_folder_id && connection?.certificate_photo_root_folder_id && connection?.spreadsheet_root_folder_id && connection?.delivery_root_folder_id),
    scopes: grantedScopes,
    missingScopes: GOOGLE_SCOPES.filter((scope) => scope.startsWith('https://') && !grantedScopes.includes(scope)),
  };
}

export async function disconnectGoogleWorkspace() {
  await transaction(async (client) => {
    await client.query('DELETE FROM google_workspace_oauth_attempts');
    // Keep the folder references so reconnecting the same account reuses them.
    await client.query(`UPDATE google_workspace_connection
      SET encrypted_refresh_token='', granted_scopes='{}', connected_by=NULL, updated_at=now()
      WHERE singleton=true AND encrypted_refresh_token <> ''`);
  });
  cachedAccess = null;
  health = null;
  return googleWorkspaceStatus();
}

function cacheAccess(tokens, encryptedRefreshToken) {
  cachedAccess = {
    token: tokens.access_token,
    encryptedRefreshToken,
    expiresAt: Date.now() + Math.max(0, Number(tokens.expires_in || 3600) - 90) * 1000,
  };
  return cachedAccess.token;
}

function workspaceUnavailable(code, message) {
  return Object.assign(new Error(message), { code, statusCode: 503 });
}

export async function createGoogleWorkspaceAuthorizationUrl(adminUserId) {
  const config = assertConfigured();
  const state = randomBytes(32).toString('base64url');
  await getPool().query(`INSERT INTO google_workspace_oauth_attempts(state_hash, admin_user_id, expires_at)
    VALUES($1,$2,now()+interval '10 minutes')`, [sha256(state), adminUserId]);
  const query = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'consent select_account',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
}

async function postToken(values, { timeoutMs = null } = {}) {
  const config = assertConfigured();
  const body = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...values });
  const response = await fetchWithDeadline(TOKEN_API, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }, timeoutMs);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (values.grant_type === 'refresh_token') {
      if (data.error === 'invalid_grant') {
        throw workspaceUnavailable('GOOGLE_WORKSPACE_RECONNECT_REQUIRED', 'เชื่อมต่อ Google Drive ไม่สำเร็จ กรุณาให้ผู้ดูแลระบบเชื่อมต่อบัญชี Google ใหม่ แล้วลองอีกครั้ง');
      }
      throw Object.assign(new Error('ระบบเชื่อมต่อ Google ไม่สำเร็จ กรุณาลองอีกครั้งหรือติดต่อผู้ดูแลระบบ'), {
        statusCode: 502, code: 'GOOGLE_WORKSPACE_TOKEN_EXCHANGE_FAILED',
      });
    }
    throw new Error('Google authorization token exchange failed');
  }
  return data;
}

export async function completeGoogleWorkspaceAuthorization(adminUserId, code, state) {
  assertConfigured();
  if (typeof code !== 'string' || typeof state !== 'string') throw new Error('Google authorization response is incomplete');
  const stateHash = sha256(state);
  const attemptParams = [stateHash, adminUserId];
  const attemptFilter = 'WHERE state_hash=$1 AND admin_user_id=$2 AND expires_at>now()';
  const attempt = await getPool().query(`SELECT state_hash FROM google_workspace_oauth_attempts ${attemptFilter}`, attemptParams);
  if (!attempt.rowCount) throw new Error('Google authorization expired or does not match the current administrator');

  const config = integrationConfig();
  const tokens = await postToken({ code, redirect_uri: config.redirectUri, grant_type: 'authorization_code' });
  if (!tokens.access_token) throw new Error('Google did not return an access token');
  const userResponse = await fetchWithDeadline(USERINFO_API, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  const profile = await userResponse.json().catch(() => ({}));
  if (!userResponse.ok || !profile.email || profile.email_verified !== true) throw new Error('Google account email could not be verified');

  const encryptedRefreshToken = await transaction(async (client) => {
    // Consume the state and save the connection together. Disconnect can invalidate an in-flight callback.
    const consumed = await client.query(`DELETE FROM google_workspace_oauth_attempts ${attemptFilter} RETURNING state_hash`, attemptParams);
    if (!consumed.rowCount) throw new Error('Google authorization expired or does not match the current administrator');
    let encryptedRefreshToken;
    if (tokens.refresh_token) encryptedRefreshToken = encryptToken(tokens.refresh_token);
    else {
      const prior = await getConnection(client);
      if (!prior || prior.account_email.toLowerCase() !== profile.email.toLowerCase()) {
        throw new Error('Google did not return a refresh token. Revoke the app in Google Account permissions and reconnect with consent.');
      }
      encryptedRefreshToken = prior.encrypted_refresh_token;
    }
    const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(' ').filter(Boolean) : GOOGLE_SCOPES;
    await client.query(`INSERT INTO google_workspace_connection(singleton, account_email, encrypted_refresh_token, granted_scopes, connected_by)
      VALUES(true,$1,$2,$3,$4)
      ON CONFLICT (singleton) DO UPDATE SET
        drive_root_folder_id=CASE WHEN google_workspace_connection.account_email=excluded.account_email THEN google_workspace_connection.drive_root_folder_id ELSE NULL END,
        slip_root_folder_id=CASE WHEN google_workspace_connection.account_email=excluded.account_email THEN google_workspace_connection.slip_root_folder_id ELSE NULL END,
        certificate_photo_root_folder_id=CASE WHEN google_workspace_connection.account_email=excluded.account_email THEN google_workspace_connection.certificate_photo_root_folder_id ELSE NULL END,
        delivery_root_folder_id=CASE WHEN google_workspace_connection.account_email=excluded.account_email THEN google_workspace_connection.delivery_root_folder_id ELSE NULL END,
        spreadsheet_root_folder_id=CASE WHEN google_workspace_connection.account_email=excluded.account_email THEN google_workspace_connection.spreadsheet_root_folder_id ELSE NULL END,
        account_email=excluded.account_email, encrypted_refresh_token=excluded.encrypted_refresh_token,
        granted_scopes=excluded.granted_scopes, connected_by=excluded.connected_by,
        connected_at=now(), updated_at=now()`, [profile.email, encryptedRefreshToken, scopes, adminUserId]);
    await recoverGoogleJobs(client, profile.email);
    return encryptedRefreshToken;
  });
  cacheAccess(tokens, encryptedRefreshToken);
  recordHealth(encryptedRefreshToken, 'healthy');
  return { email: profile.email };
}

async function accessToken({ timeoutMs = null, client = null } = {}) {
  const connection = await getConnection(client);
  if (!connection) throw workspaceUnavailable('GOOGLE_WORKSPACE_NOT_CONNECTED', 'ระบบยังไม่ได้เชื่อมบัญชี Google กรุณาติดต่อผู้ดูแลระบบ');
  const encryptedRefreshToken = connection.encrypted_refresh_token;
  if (cachedAccess?.encryptedRefreshToken === encryptedRefreshToken && cachedAccess.expiresAt > Date.now()) return cachedAccess.token;

  if (!refreshing.has(encryptedRefreshToken)) {
    const pending = refreshAccess(encryptedRefreshToken, timeoutMs)
      .catch(async error => {
        if (health?.key !== encryptedRefreshToken && (await getConnection(client))?.encrypted_refresh_token !== encryptedRefreshToken) throw error;
        if (isAuthFailure(error)) {
          recordHealth(encryptedRefreshToken, 'reconnect');
          error.googleAccount = connection.account_email;
        } else recordHealth(encryptedRefreshToken, 'retrying');
        throw error;
      }).finally(() => refreshing.delete(encryptedRefreshToken));
    refreshing.set(encryptedRefreshToken, pending);
  }
  return refreshing.get(encryptedRefreshToken);
}

async function refreshAccess(encryptedRefreshToken, timeoutMs) {
  let refreshToken;
  try {
    assertConfigured();
    refreshToken = decryptToken(encryptedRefreshToken);
  } catch {
    throw workspaceUnavailable('GOOGLE_WORKSPACE_CREDENTIALS_UNAVAILABLE', 'ระบบใช้ข้อมูลเชื่อมต่อ Google Drive ไม่ได้ กรุณาให้ผู้ดูแลตรวจการตั้งค่าและเชื่อมต่อบัญชี Google ใหม่');
  }
  const tokens = await postToken({ refresh_token: refreshToken, grant_type: 'refresh_token' }, { timeoutMs });
  if (!tokens.access_token) {
    throw Object.assign(new Error('Google ไม่ส่งข้อมูลสำหรับเชื่อมต่อกลับมา กรุณาลองอีกครั้ง'), {
      statusCode: 502, code: 'GOOGLE_WORKSPACE_MISSING_ACCESS_TOKEN',
    });
  }
  recordHealth(encryptedRefreshToken, 'healthy');
  return cacheAccess(tokens, encryptedRefreshToken);
}

async function authorizedFetch(url, options) {
  const { timeoutMs = null, client = null, beforeSend, ...fetchOptions } = options;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken({ timeoutMs, client });
    await beforeSend?.();
    let response;
    try {
      response = await fetchWithDeadline(url, {
        ...fetchOptions,
        headers: { authorization: `Bearer ${token}`, ...(fetchOptions.body && !(fetchOptions.body instanceof Buffer) ? { 'content-type': 'application/json' } : {}), ...fetchOptions.headers },
      }, timeoutMs);
    } catch (error) {
      if (beforeSend) error.manualReviewRequired = true;
      throw error;
    }
    if (response.status !== 401) return response;
    if (cachedAccess?.token === token) cachedAccess = null;
  }
  const connection = await getConnection(client);
  const error = workspaceUnavailable('GOOGLE_WORKSPACE_RECONNECT_REQUIRED', 'กรุณาเชื่อมต่อบัญชี Google ใหม่');
  if (connection) {
    recordHealth(connection.encrypted_refresh_token, 'reconnect');
    error.googleAccount = connection.account_email;
  }
  throw error;
}

// Sheets errors can echo applicant values, ranges and file IDs. Persist only
// known operation names and categories, never the upstream message itself.
async function sheetClearFailure(url, response) {
  const operation = /:(search|batchGetByDataFilter|batchUpdateByDataFilter|batchUpdate)$/.exec(url)?.[1]
    || (url.includes('/values/') ? 'readHeaders' : 'readWorksheet');
  const body = await response.json().catch(() => null);
  const message = String(body?.error?.message || '');
  const step = operation === 'batchUpdate'
    ? /requests\[\d{1,3}\]\.(?:deleteDimension|createDeveloperMetadata|deleteDeveloperMetadata)\b/.exec(message)?.[0]
    : null;
  const category = /already exists|duplicate/i.test(message) ? 'duplicate ID'
    : /exceeds grid|out of bounds/i.test(message) ? 'outside grid'
    : /protected cell|protected range/i.test(message) ? 'protected range'
    : /unable to parse range/i.test(message) ? 'invalid range'
    : /invalid .*filter|invalid .*lookup/i.test(message) ? 'invalid filter'
    : 'invalid request';
  return ' · Sheets ' + [operation, step].filter(Boolean).join(' ') + ' · ' + category;
}

async function googleRequest(url, { sheetClear = false, ...options } = {}) {
  const response = await authorizedFetch(url, options);
  if (!response.ok) {
    const detail = sheetClear && response.status === 400 ? await sheetClearFailure(url, response) : '';
    const error = new Error(`Google API request failed (${response.status})${detail}`);
    error.statusCode = response.status === 404 ? 404 : 502;
    error.googleStatus = response.status;
    if (options.beforeSend && (response.status >= 500 || response.status === 408)) error.manualReviewRequired = true;
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter) {
      const seconds = /^\d+$/.test(retryAfter) ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
      if (Number.isFinite(seconds) && seconds > 0) error.retryAfterSeconds = seconds;
    }
    throw error;
  }
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

function workerGoogleRequest(lease) {
  if (!lease) return googleRequest;
  return async (url, options = {}) => {
    await lease.assert();
    return googleRequest(url, { ...options, signal: lease.signal });
  };
}

function saveGoogleResult(lease, work) {
  return lease ? lease.commit(work) : work(getPool());
}

function driveQueryString(value) {
  return String(value).replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

async function getDriveFile(fileId, client = null, request = googleRequest) {
  if (!fileId) return null;
  try {
    const file = await request(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,parents,trashed,appProperties,webViewLink`, { client });
    return file?.trashed ? null : file;
  } catch (error) {
    if (error.statusCode === 404 || String(error.message).includes('(404)')) return null;
    throw error;
  }
}

async function findDriveFolder(parentId, name, client, request = googleRequest) {
  const query = [`name='${driveQueryString(name)}'`, "mimeType='application/vnd.google-apps.folder'", 'trashed=false'];
  query.push(parentId ? `'${driveQueryString(parentId)}' in parents` : "'root' in parents");
  const params = new URLSearchParams({ q: query.join(' and '), pageSize: '100', fields: 'files(id,name,mimeType,parents,webViewLink)' });
  const result = await request(`${DRIVE_API}/files?${params}`, { client });
  return result?.files?.[0] || null;
}

async function createDriveFolder(parentId, name, client, request = googleRequest) {
  const body = { name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) };
  const params = new URLSearchParams({ fields: 'id,name,mimeType,parents,webViewLink' });
  return request(`${DRIVE_API}/files?${params}`, { method: 'POST', body: JSON.stringify(body), client });
}

async function ensureDriveFolder(parentId, name, preferredId, client, request = googleRequest) {
  const existing = await getDriveFile(preferredId, client, request);
  if (existing && existing.mimeType === 'application/vnd.google-apps.folder') return existing;
  return await findDriveFolder(parentId, name, client, request) || await createDriveFolder(parentId, name, client, request);
}

async function withDriveFolderLock(lockName, client, transactionLock, work) {
  const ownClient = !client;
  const lockClient = client || createDatabaseClient();
  const useTransactionLock = Boolean(client && transactionLock);
  let locked = false;
  try {
    if (ownClient) await lockClient.connect();
    await lockClient.query(`SELECT pg_advisory_${useTransactionLock ? 'xact_lock' : 'lock'}(hashtextextended($1,0))`, [lockName]);
    locked = true;
    return await work(lockClient);
  } finally {
    if (ownClient) await lockClient.end().catch(() => {});
    else if (locked && !useTransactionLock) {
      await lockClient.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockName]).catch(() => {});
    }
  }
}

export async function ensureGoogleDriveSlipYearFolder(uploadedAt, { lockClient = null, transactionLock = false, connection: suppliedConnection = null, lease = null } = {}) {
  const year = paymentSlipYear(uploadedAt);
  const connection = suppliedConnection || await getConnection(lockClient);
  if (!connection) throw new Error('Connect a Google account before initializing Drive folders');
  let parentId = connection.slip_root_folder_id;
  if (!parentId) {
    const initialized = await initializeGoogleDriveFolders({ lockClient, transactionLock, lease });
    parentId = initialized.slips.id;
  }
  if (!parentId) throw new Error('Google Drive payment slip folder is not initialized');
  return withDriveFolderLock(`payment-slip-folder:${year}`, lockClient, false,
    (client) => ensureDriveFolder(parentId, paymentSlipFolderName(uploadedAt), null, client, workerGoogleRequest(lease)));
}

async function initializeGoogleDriveFoldersUnlocked(connection, client, lease) {
  if (!connection) throw new Error('Connect a Google account before initializing Drive folders');
  const request = workerGoogleRequest(lease);
  const root = await ensureDriveFolder('', ROOT_FOLDER_NAME, connection.drive_root_folder_id, client, request);
  // Each request uses the same PostgreSQL client holding the folder lock.
  const slips = await ensureDriveFolder(root.id, FOLDER_NAMES.slips, connection.slip_root_folder_id, client, request);
  const photos = await ensureDriveFolder(root.id, FOLDER_NAMES.photos, connection.certificate_photo_root_folder_id, client, request);
  const sheets = await ensureDriveFolder(root.id, FOLDER_NAMES.sheets, connection.spreadsheet_root_folder_id, client, request);
  const deliveries = await ensureDriveFolder(root.id, FOLDER_NAMES.deliveries, connection.delivery_root_folder_id, client, request);
  const saveFolders = (db) => db.query(`UPDATE google_workspace_connection SET drive_root_folder_id=$1, slip_root_folder_id=$2,
    certificate_photo_root_folder_id=$3, spreadsheet_root_folder_id=$4, delivery_root_folder_id=$5, updated_at=now()
    WHERE singleton=true AND encrypted_refresh_token=$6`, [root.id, slips.id, photos.id, sheets.id, deliveries.id, connection.encrypted_refresh_token]);
  if (lease) await lease.commit(saveFolders);
  else await saveFolders(client);
  return { root, slips, photos, sheets, deliveries };
}

export async function initializeGoogleDriveFolders({ lockClient = null, transactionLock = false, lease = null } = {}) {
  return withDriveFolderLock('google-drive-root-folders-initialization', lockClient, transactionLock, async (client) => {
    const connection = await getConnection(client);
    return initializeGoogleDriveFoldersUnlocked(connection, client, lease);
  });
}

function safeFolderName(value) {
  const name = String(value || '').normalize('NFKC').trim().replace(/[\\/\x00-\x1f]/g, '-').replace(/\s+/g, ' ').slice(0, 100);
  if (!name || name === '.' || name === '..') throw new Error('A valid Drive folder name is required');
  return name;
}

export async function generateGoogleDriveFileId({ signal } = {}) {
  const result = await googleRequest(`${DRIVE_API}/files/generateIds?count=1&space=drive`, { signal });
  const id = result?.ids?.[0];
  if (!id) throw new Error('Google Drive did not return a reserved file ID');
  return id;
}

export async function uploadGoogleDriveFile({ category, folders = [], name, mimeType, buffer, existingFileId = '', newFileId = '', uploadedAt, appProperties = null, folderLockClient = null, folderLockTransactional = false, lease = null }) {
  if (!['slips', 'photos'].includes(category)) throw new Error('Drive upload category must be slips or photos');
  if (category === 'slips' && !uploadedAt) throw new Error('Payment slip upload time is required');
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('A non-empty file is required');
  if (buffer.length > 12 * 1024 * 1024) throw new Error('File exceeds the 12 MB upload limit');
  const fileName = String(name || '').normalize('NFKC').trim();
  if (!fileName || fileName.length > 180 || /[\\/\x00-\x1f]/.test(fileName) || !/\.[A-Za-z0-9]{1,8}$/.test(fileName)) throw new Error('File name contains unsupported characters');
  if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(String(mimeType || ''))) throw new Error('Unsupported file type');
  const connection = await getConnection(folderLockClient);
  const request = workerGoogleRequest(lease);
  if (!connection) throw Object.assign(new Error('ระบบยังไม่ได้เชื่อม Google Drive สำหรับจัดเก็บไฟล์ กรุณาให้ผู้ดูแลระบบเชื่อม Google Workspace ในหลังบ้านก่อนส่งใบสมัครหรืออัปโหลดไฟล์'), { code: 'GOOGLE_WORKSPACE_NOT_CONNECTED', statusCode: 503 });
  let parentId;
  if (category === 'slips') {
    parentId = (await ensureGoogleDriveSlipYearFolder(uploadedAt, { lockClient: folderLockClient,
      transactionLock: folderLockTransactional, connection, lease })).id;
  } else {
    parentId = connection.certificate_photo_root_folder_id;
    if (!parentId) parentId = (await initializeGoogleDriveFolders({ lockClient: folderLockClient, transactionLock: folderLockTransactional, lease })).photos.id;
    const folderNames = folders.map(safeFolderName);
    if (folderNames.length) {
      parentId = await withDriveFolderLock(`certificate-photo-folder:${parentId}:${folderNames[0]}`, folderLockClient, false, async (client) => {
        let destination = parentId;
        for (const part of folderNames) destination = (await ensureDriveFolder(destination, part, null, client, request)).id;
        return destination;
      });
    }
  }

  const metadata = {
    name: fileName, mimeType, ...(parentId && !existingFileId ? { parents: [parentId] } : {}),
    ...(newFileId && !existingFileId ? { id: newFileId } : {}),
    ...(appProperties && Object.keys(appProperties).length ? { appProperties } : {}),
  };
  const boundary = `ocec_${randomBytes(18).toString('hex')}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    buffer,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const path = existingFileId ? `/${encodeURIComponent(existingFileId)}` : '';
  const params = new URLSearchParams({ uploadType: 'multipart', fields: 'id,name,mimeType,size,webViewLink,webContentLink,parents' });
  return request(`${DRIVE_UPLOAD_API}/files${path}?${params}`, {
    method: existingFileId ? 'PATCH' : 'POST',
    client: folderLockClient,
    body,
    headers: { 'content-type': `multipart/related; boundary=${boundary}` },
  });
}

export async function findGoogleDriveSlipByRowId(slipRowId, parentId = '') {
  const query = [`appProperties has { key='ocecPaymentSlipId' and value='${driveQueryString(slipRowId)}' }`, 'trashed=false'];
  if (parentId) query.push(`'${driveQueryString(parentId)}' in parents`);
  const params = new URLSearchParams({ q: query.join(' and '), pageSize: '100', fields: 'files(id,name,mimeType,parents,appProperties,webViewLink)' });
  const result = await googleRequest(`${DRIVE_API}/files?${params}`);
  return result?.files?.[0] || null;
}

export async function moveAndRenameGoogleDriveFile(fileId, { name, parentId, slipRowId } = {}) {
  if (!fileId || !parentId) throw new Error('A Drive file and destination folder are required');
  const fileName = String(name || '').normalize('NFKC').trim();
  if (!fileName || fileName.length > 180 || /[\\/\x00-\x1f]/.test(fileName) || !/\.[A-Za-z0-9]{1,8}$/.test(fileName)) throw new Error('File name contains unsupported characters');
  const file = await getDriveFile(fileId);
  if (!file) throw Object.assign(new Error('Payment slip is no longer available in Drive'), { statusCode: 404 });
  const params = new URLSearchParams({ fields: 'id,name,mimeType,parents,appProperties,webViewLink' });
  if (!file.parents?.includes(parentId)) params.set('addParents', parentId);
  const parentsToRemove = (file.parents || []).filter((id) => id !== parentId);
  if (parentsToRemove.length) params.set('removeParents', parentsToRemove.join(','));
  return googleRequest(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?${params}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: fileName, ...(slipRowId ? { appProperties: { ...(file.appProperties || {}), ocecPaymentSlipId: slipRowId } } : {}) }),
  });
}

async function listPaymentSlipRows() {
  const query = `SELECT ps.id,ps.payment_id,ps.drive_file_id,ps.file_name,ps.mime_type,ps.uploaded_at,
      p.school_batch_id IS NOT NULL AS "isSchoolBatch",sb.school_name AS "schoolName",
      ap.first_name_en AS "firstNameEn",ap.middle_name_en AS "middleNameEn",ap.last_name_en AS "lastNameEn",
      ap.first_name_th AS "firstNameTh",ap.last_name_th AS "lastNameTh"
    FROM payment_slips ps JOIN payments p ON p.id=ps.payment_id
    LEFT JOIN applications a ON a.id=p.application_id LEFT JOIN applicants ap ON ap.id=a.applicant_id
    LEFT JOIN school_batches sb ON sb.id=p.school_batch_id
    ORDER BY ps.uploaded_at,ps.id`;
  return getPool().query(query);
}

function paymentSlipLockKey(year, fileNameBase) {
  return `payment-slip:${year}:${fileNameBase}`;
}

export async function organizeExistingGoogleDrivePaymentSlips() {
  const initial = await listPaymentSlipRows();
  const groups = new Map();
  const failures = [];
  for (const row of initial.rows) {
    try {
      const year = Number(paymentSlipYear(row.uploaded_at));
      const displayName = paymentSlipDisplayName(row);
      const base = paymentSlipFileNameBase(displayName, row.mime_type);
      const key = `${year}:${base}`;
      if (!groups.has(key)) groups.set(key, { year, base, rows: [] });
      groups.get(key).rows.push(row);
    } catch (error) {
      failures.push({ slipId: row.id, message: error.message });
    }
  }

  const folderByYear = new Map();
  let moved = 0;
  let uploaded = 0;
  let skipped = 0;
  let failed = failures.length;
  const failureDetails = failures.slice(0, 50);
  for (const [key, { year, base, rows }] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const lockName = paymentSlipLockKey(year, base);
    const client = await getPool().connect();
    let locked = false;
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [lockName]);
      locked = true;
      let sequence = 0;
      for (const row of rows) {
        try {
          const displayName = paymentSlipDisplayName(row);
          const fileName = paymentSlipFileName(displayName, row.mime_type, sequence);
          let driveFileId = row.drive_file_id;
          let action = 'moved';
          if (driveFileId) {
            if (!(await getDriveFile(driveFileId))) driveFileId = '';
          }
          if (!driveFileId) {
            const priorUpload = await findGoogleDriveSlipByRowId(row.id);
            if (priorUpload) {
              driveFileId = priorUpload.id;
            }
          }
          let contentBytes = null;
          if (!driveFileId) {
            const content = await getPool().query('SELECT content_bytes FROM payment_slips WHERE id=$1', [row.id]);
            contentBytes = content.rows[0]?.content_bytes || null;
            if (!contentBytes) {
              skipped += 1;
              continue;
            }
          }
          let folder = folderByYear.get(year);
          if (!folder) {
            folder = await ensureGoogleDriveSlipYearFolder(row.uploaded_at, { lockClient: client });
            folderByYear.set(year, folder);
          }
          if (driveFileId) {
            await moveAndRenameGoogleDriveFile(driveFileId, { name: fileName, parentId: folder.id, slipRowId: row.id });
          } else {
            const created = await uploadGoogleDriveFile({ category: 'slips', uploadedAt: row.uploaded_at,
              name: fileName, mimeType: row.mime_type, buffer: contentBytes,
              appProperties: { ocecPaymentSlipId: row.id }, folderLockClient: client });
            driveFileId = created.id;
            action = 'uploaded';
          }
          await getPool().query('UPDATE payment_slips SET drive_file_id=$1,file_name=$2 WHERE id=$3', [driveFileId, fileName, row.id]);
          if (action === 'uploaded') uploaded += 1;
          else moved += 1;
          sequence += 1;
        } catch (error) {
          failed += 1;
          sequence += 1;
          if (failureDetails.length < 50) failureDetails.push({ slipId: row.id, message: error.message });
        }
      }
    } catch (error) {
      failed += rows.length;
      for (const { id: slipId } of rows.slice(0, Math.max(0, 50 - failureDetails.length))) {
        failureDetails.push({ slipId, message: error.message });
      }
    } finally {
      if (locked) await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockName]).catch(() => {});
      client.release();
    }
  }
  return { total: initial.rowCount, moved, uploaded, skipped, failed, failures: failureDetails };
}

export async function downloadGoogleDriveFile(fileId, { timeoutMs = null, signal } = {}) {
  if (!fileId) throw Object.assign(new Error('Payment slip is no longer available in Drive'), { statusCode: 404 });
  const response = await authorizedFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, { signal, timeoutMs });
  if (response.status === 404 || response.status === 410) throw Object.assign(new Error('Payment slip is no longer available in Drive'), { statusCode: 404 });
  if (!response.ok) throw Object.assign(new Error(`Google Drive download failed (${response.status})`), { statusCode: 502 });
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > 15 * 1024 * 1024) throw Object.assign(new Error('Payment slip download is empty or exceeds the allowed size'), { statusCode: 502 });
  return buffer;
}

export async function deleteGoogleDriveFile(fileId, { signal } = {}) {
  if (!fileId) return;
  const response = await authorizedFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, { signal, method: 'DELETE' });
  if (!response.ok && response.status !== 404) throw new Error(`Google Drive delete failed (${response.status})`);
}

export async function renameGoogleDriveCertificatePhoto(applicationItemId, lease = null) {
  const result = await getPool().query(
    `SELECT cp.id AS photo_id, cp.drive_file_id, cp.file_name, cp.mime_type,
            ai.application_id, ai.exam_number,
            ap.first_name_en, ap.middle_name_en, ap.last_name_en
     FROM certificate_photos cp
     JOIN application_items ai ON ai.id = cp.application_item_id
     JOIN applications a ON a.id = ai.application_id
     JOIN applicants ap ON ap.id = a.applicant_id
     WHERE cp.application_item_id = $1`,
    [applicationItemId],
  );
  const row = result.rows[0];
  if (!row || !row.drive_file_id || !String(row.exam_number || '').trim()) {
    return { skipped: true };
  }
  const targetFileName = buildCertificatePhotoFileName({
    applicationId: row.application_id,
    examNumber: row.exam_number,
    firstNameEn: row.first_name_en,
    middleNameEn: row.middle_name_en,
    lastNameEn: row.last_name_en,
    mimeType: row.mime_type,
    existingFileName: row.file_name,
  });
  if (row.file_name === targetFileName) {
    return { skipped: true, driveFileId: row.drive_file_id, fileName: targetFileName };
  }
  await workerGoogleRequest(lease)(`${DRIVE_API}/files/${encodeURIComponent(row.drive_file_id)}?fields=id,name`, {
    method: 'PATCH',
    body: JSON.stringify({ name: targetFileName }),
  });
  await saveGoogleResult(lease, (client) => client.query(
    'UPDATE certificate_photos SET file_name=$2, updated_at=now() WHERE id=$1 AND drive_file_id=$3',
    [row.photo_id, targetFileName, row.drive_file_id],
  ));
  return { driveFileId: row.drive_file_id, fileName: targetFileName };
}

function encodeHeader(value) {
  const safe = String(value || '').replace(/[\r\n]/g, ' ').trim();
  return `=?UTF-8?B?${Buffer.from(safe, 'utf8').toString('base64')}?=`;
}

export async function sendGoogleWorkspaceEmail({ to, subject, text, html, messageId }, lease = null) {
  const recipient = String(to || '').trim();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(recipient) || /[\r\n]/.test(recipient)) throw new Error('A valid recipient email is required');
  if (!String(subject || '').trim() || /[\r\n]/.test(String(subject))) throw new Error('A valid email subject is required');
  if (!String(text || html || '').trim()) throw new Error('Email content is required');
  const connection = await getConnection();
  if (!connection) throw new Error('Connect a Google account before sending email');
  const textPart = Buffer.from(String(text || ''), 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
  const boundary = `ocec_alt_${randomBytes(12).toString('hex')}`;
  const parts = [
    `From: ${encodeHeader(EMAIL_BRAND)} <${connection.account_email}>`,
    `To: ${recipient}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    ...(messageId ? [`Message-ID: <${String(messageId).replace(/[<>\s\r\n]/g, '')}>`] : []),
  ];
  if (html) {
    const htmlPart = Buffer.from(String(html), 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
    parts.push(`Content-Type: multipart/alternative; boundary="${boundary}"`, '', `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', textPart, `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', htmlPart, `--${boundary}--`);
  } else {
    parts.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', textPart);
  }
  const raw = Buffer.from(parts.join('\r\n'), 'utf8').toString('base64url');
  return workerGoogleRequest(lease)(`${GMAIL_API}/users/me/messages/send`, { beforeSend: lease?.markSending, method: 'POST', body: JSON.stringify({ raw }) });
}

async function createSpreadsheet(title, firstSheetTitle, sheetsRootId, request = googleRequest) {
  const response = await request(`${SHEETS_API}/spreadsheets?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties`, {
    method: 'POST',
    body: JSON.stringify({ properties: { title }, sheets: [{ properties: { title: firstSheetTitle } }] }),
  });
  const spreadsheetId = response.spreadsheetId;
  await moveSpreadsheetToFolder(spreadsheetId, sheetsRootId, request);
  return response;
}

async function checkSpreadsheetAccess(id, request, { readOnly = false } = {}) {
  const fields = 'id,parents,mimeType,trashed,ownedByMe,capabilities(canEdit,canModifyContent)';
  let file;
  try {
    file = await request(`${DRIVE_API}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${fields}`);
  } catch (error) {
    if (![403, 404].includes(error.googleStatus)) throw error;
  }
  const usable = file?.id === id && !file.trashed && file.mimeType === 'application/vnd.google-apps.spreadsheet';
  if (!usable || (!readOnly && (!file.capabilities?.canEdit || !file.capabilities?.canModifyContent))) {
    const message = !usable
      ? 'เปิดชีทเดิมไม่ได้ โปรดตรวจสอบไฟล์และสิทธิ์ของบัญชี Google ที่เชื่อมอยู่ หรือเชื่อมบัญชีเดิม'
      : 'บัญชี Google ที่เชื่อมอยู่แก้ไขชีทเดิมไม่ได้ โปรดให้สิทธิ์แก้ไขหรือเชื่อมบัญชีเดิม';
    throw Object.assign(new Error(message), { code: 'SHEET_ACCESS_REQUIRED', statusCode: 409 });
  }
  return file;
}

async function moveSpreadsheetToFolder(spreadsheetId, sheetsRootId, request, existingFile = null) {
  const file = existingFile || await checkSpreadsheetAccess(spreadsheetId, request);
  // Shared workbooks can be editable without belonging to this account.
  if (!file.ownedByMe) return;
  if (file.parents?.includes(sheetsRootId)) return;
  const params = new URLSearchParams({ addParents: sheetsRootId, fields: 'id,parents' });
  if (file.parents?.length) params.set('removeParents', file.parents.join(','));
  await request(`${DRIVE_API}/files/${encodeURIComponent(spreadsheetId)}?${params}`, { method: 'PATCH', body: JSON.stringify({}) });
}

const canonicalSheetYear = (value) => formatGregorianCompetitionYear(value) || String(value ?? '').trim();
const sheetYearCandidates = (value) => {
  const expanded = expandAcademicYearValues([value]);
  return expanded.length ? expanded : [String(value ?? '').trim()];
};

function sheetTabTitle(round) {
  const type = round.round_type === 'HEAT' ? 'Heat' : round.round_type === 'FINAL' ? 'Final' : 'Final X';
  const title = `${round.short_name} - ${type} ${canonicalSheetYear(round.year)}`.replace(/[\\/?*\[\]:]/g, '-').slice(0, 95);
  return title || `Exam ${round.id}`.slice(0, 95);
}

async function ensureSpreadsheetAndTab(round, lease) {
  const request = workerGoogleRequest(lease);
  const tabResult = await getPool().query(`SELECT t.sheet_id, t.title, s.drive_file_id, s.spreadsheet_url
    FROM google_workspace_sheet_tabs t JOIN google_workspace_spreadsheets s ON s.academic_year=t.academic_year
    WHERE t.exam_round_id=$1`, [round.id]);
  if (tabResult.rowCount) {
    const tab = tabResult.rows[0];
    await checkSpreadsheetAccess(tab.drive_file_id, request);
    return { ...tab, spreadsheetId: tab.drive_file_id };
  }

  const title = sheetTabTitle(round);
  const canonicalYear = canonicalSheetYear(round.year);
  const yearCandidates = sheetYearCandidates(canonicalYear);
  const existingWorkbook = await getPool().query(
    'SELECT * FROM google_workspace_spreadsheets WHERE academic_year=ANY($1::text[]) ORDER BY (academic_year=$2) DESC LIMIT 1',
    [yearCandidates, canonicalYear],
  );
  let workbook = existingWorkbook.rows[0];
  if (!workbook) {
    const { sheets } = await initializeGoogleDriveFolders({ lease });
    const name = `OCEC Applications ${canonicalYear}`;
    const findDriveFileByName = async (candidateName) => {
      const query = new URLSearchParams({ q: `trashed=false and mimeType='application/vnd.google-apps.spreadsheet' and name='${driveQueryString(candidateName)}'`, fields: 'files(id)', pageSize: '2' });
      const found = await request(`${DRIVE_API}/files?${query}`);
      if (found.files?.length > 1) throw new Error(`Multiple workbooks named ${candidateName}; select the correct workbook before syncing`);
      return found.files?.[0]?.id || null;
    };
    const legacyName = round.year && String(round.year).trim() !== canonicalYear ? `OCEC Applications ${String(round.year).trim()}` : null;
    const priorId = (await findDriveFileByName(name)) || (legacyName ? await findDriveFileByName(legacyName) : null);
    const priorFile = priorId && await checkSpreadsheetAccess(priorId, request);
    const created = priorId ? await request(`${SHEETS_API}/spreadsheets/${encodeURIComponent(priorId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties`)
      : await createSpreadsheet(name, title, sheets.id, request);
    if (priorId) await moveSpreadsheetToFolder(priorId, sheets.id, request, priorFile);
    const saved = await saveGoogleResult(lease, (client) => client.query(`INSERT INTO google_workspace_spreadsheets(academic_year,drive_file_id,title,spreadsheet_url)
      VALUES($1,$2,$3,$4) ON CONFLICT(academic_year) DO UPDATE SET academic_year=excluded.academic_year
      RETURNING *`, [canonicalYear, created.spreadsheetId, created.properties?.title || name, created.spreadsheetUrl]));
    workbook = saved.rows[0];
    let first = created.sheets?.find((sheet) => sheet.properties.title === title)?.properties;
    if (!first) {
      const added = await request(`${SHEETS_API}/spreadsheets/${encodeURIComponent(workbook.drive_file_id)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] }) });
      first = added.replies?.[0]?.addSheet?.properties;
    }
    if (first) await saveGoogleResult(lease, (client) => client.query(`INSERT INTO google_workspace_sheet_tabs(exam_round_id,academic_year,sheet_id,title)
      VALUES($1,$2,$3,$4) ON CONFLICT(exam_round_id) DO UPDATE SET academic_year=excluded.academic_year,sheet_id=excluded.sheet_id,title=excluded.title`, [round.id, workbook.academic_year, first.sheetId, first.title]));
    return { spreadsheetId: workbook.drive_file_id, spreadsheet_url: workbook.spreadsheet_url, sheet_id: first?.sheetId, title: first?.title };
  }

  await checkSpreadsheetAccess(workbook.drive_file_id, request);
  const metadata = await request(`${SHEETS_API}/spreadsheets/${encodeURIComponent(workbook.drive_file_id)}?fields=sheets.properties`);
  const match = metadata.sheets?.find((sheet) => sheet.properties?.title === title)?.properties;
  let sheetId = match?.sheetId;
  if (sheetId === undefined) {
    const result = await request(`${SHEETS_API}/spreadsheets/${encodeURIComponent(workbook.drive_file_id)}:batchUpdate`, {
      method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] }),
    });
    sheetId = result.replies?.[0]?.addSheet?.properties?.sheetId;
  }
  if (!Number.isInteger(sheetId)) throw new Error('Google Sheets did not return a worksheet ID');
  await saveGoogleResult(lease, (client) => client.query(`INSERT INTO google_workspace_sheet_tabs(exam_round_id,academic_year,sheet_id,title)
    VALUES($1,$2,$3,$4) ON CONFLICT(exam_round_id) DO UPDATE SET academic_year=excluded.academic_year,sheet_id=excluded.sheet_id,title=excluded.title`, [round.id, workbook.academic_year, sheetId, title]));
  return { spreadsheetId: workbook.drive_file_id, spreadsheet_url: workbook.spreadsheet_url, sheet_id: sheetId, title };
}

function sheetRange(title, range) {
  return `${encodeURIComponent(`'${title.replaceAll("'", "''")}'!${range}`)}`;
}


function columnName(number) {
  let value = number;
  let output = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    output = String.fromCharCode(65 + remainder) + output;
    value = Math.floor((value - 1) / 26);
  }
  return output;
}

async function applicationRowsForSheets(applicationItemId = null, filters = {}) {
  const result = await getPool().query(`SELECT ai.id AS application_item_id, a.id AS application_id, a.school_batch_id,
      a.submitted_at, a.approved_at, a.status AS application_status, a.source, a.registration_total_satang,
      a.paper_total_satang, a.total_satang, ap.first_name_en, ap.middle_name_en, ap.last_name_en,
      ap.first_name_th, ap.last_name_th, ap.date_of_birth, ap.school_name, ap.contact_email,
      ap.contact_phone, ap.address, ai.format, ai.online_exam_email, ai.fee_satang, ai.snapshot,
      ai.exam_number, r.id AS exam_round_id, r.year AS academic_year, r.round_type, r.title AS round_title,
      r.exam_date, c.short_name, g.label AS grade_label, coalesce(ai.snapshot->'center'->>'name', ec.name) AS center_name,
      coalesce(ai.snapshot->'center'->>'code', ec.code) AS center_code,
      (SELECT coalesce(json_agg(p.snapshot ORDER BY p.past_paper_id), '[]'::json)
        FROM application_past_papers p WHERE p.application_id=a.id) AS past_papers,
      a.owner_user_id, sb.coordinator_email,
      pay.id AS payment_id, pay.status AS payment_status, pay.payment_account_id,
      pay.expected_satang, pay.confirmed_satang, pay.confirmed_transfer_at, pay.confirmed_account_number,
      slip.drive_file_id AS slip_drive_file_id, cp.drive_file_id AS certificate_photo_drive_file_id
    FROM application_items ai
    JOIN applications a ON a.id=ai.application_id
    JOIN applicants ap ON ap.id=a.applicant_id
    JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id
    JOIN grade_catalog g ON g.id=ai.grade_id
    JOIN exam_centers ec ON ec.id=ai.center_id
    LEFT JOIN school_batches sb ON sb.id=a.school_batch_id
    LEFT JOIN LATERAL (
      SELECT p.* FROM payments p WHERE p.application_id=a.id OR (a.school_batch_id IS NOT NULL AND p.school_batch_id=a.school_batch_id)
      ORDER BY p.created_at DESC LIMIT 1
    ) pay ON true
    LEFT JOIN LATERAL (
      SELECT ps.drive_file_id FROM payment_slips ps WHERE ps.payment_id=pay.id ORDER BY ps.uploaded_at DESC LIMIT 1
    ) slip ON true
    LEFT JOIN certificate_photos cp ON cp.application_item_id=ai.id
    WHERE (($7::boolean AND a.status IN ('pending','approved','slip_issue')) OR (NOT $7::boolean AND a.status='approved'))
      AND a.deleted_at IS NULL
      AND ($1::uuid IS NULL OR ai.id=$1)
      AND ($2::text[] IS NULL OR r.year=ANY($2::text[]))
      AND ($3::text IS NULL OR c.short_name=$3)
      AND ($4::text IS NULL OR g.label=$4)
      AND ($5::date IS NULL OR (a.submitted_at AT TIME ZONE 'Asia/Bangkok')::date >= $5::date)
      AND ($6::date IS NULL OR (a.submitted_at AT TIME ZONE 'Asia/Bangkok')::date <= $6::date)
    ORDER BY r.year DESC, c.short_name, r.round_type, ap.last_name_en, ap.first_name_en`,
  [applicationItemId, filters.year ? sheetYearCandidates(filters.year) : null, filters.competition || null, filters.grade || null, filters.startDate || null, filters.endDate || null,
    filters.includeSubmittedNonRejected === true]);
  return result.rows;
}

function rowValues(row) {
  const fullAddress = row.address && typeof row.address === 'object' ? Object.values(row.address).filter(Boolean).join(', ') : String(row.address || '');
  const papers = (row.past_papers || []).map((paper) => [paper.title, paper.detail].filter(Boolean).join(' — ')).join('\n');
  return applicationValuesFromLegacy([
    row.application_item_id, row.application_id, row.school_batch_id || '', row.submitted_at?.toISOString?.() || row.submitted_at || '',
    row.application_status, row.source, row.short_name, row.round_type, row.academic_year,
    row.exam_date?.toISOString?.().slice(0, 10) || row.exam_date || '', row.grade_label,
    row.format === 'online' ? 'Online Exam' : 'Paper-Based', row.center_name, row.online_exam_email || '',
    row.first_name_en, row.middle_name_en, row.last_name_en, row.first_name_th || '', row.last_name_th || '',
    row.date_of_birth?.toISOString?.().slice(0, 10) || row.date_of_birth || '', row.school_name, row.contact_email, row.contact_phone,
    fullAddress, papers, money(row.fee_satang), money(row.paper_total_satang), money(row.total_satang),
    row.payment_status || 'unpaid', row.payment_account_id || '', money(row.expected_satang),
    row.confirmed_satang == null ? '' : money(row.confirmed_satang),
    row.confirmed_transfer_at?.toISOString?.() || row.confirmed_transfer_at || '', row.confirmed_account_number || '',
    row.slip_drive_file_id || '', row.exam_number || '', row.certificate_photo_drive_file_id || '',
  ]);
}

async function writeApplicationItem(spreadsheetId, title, row, lease, repair=false) {
  const result = await writeApplicationSheetRow(workerGoogleRequest(lease), spreadsheetId, title, row.application_item_id, rowValues(row), repair);
  const firstSync = await saveGoogleResult(lease, async (client) => {
    const inserted = await client.query(`INSERT INTO google_workspace_sheet_rows(application_item_id,exam_round_id,spreadsheet_row)
      VALUES($1,$2,$3) ON CONFLICT(application_item_id) DO NOTHING`,
    [row.application_item_id, row.exam_round_id, result.rowNumber]);
    if (!inserted.rowCount) {
      await client.query(`UPDATE google_workspace_sheet_rows SET exam_round_id=$2,spreadsheet_row=$3,synced_at=now()
        WHERE application_item_id=$1`, [row.application_item_id, row.exam_round_id, result.rowNumber]);
    }
    await client.query('UPDATE google_workspace_spreadsheets SET updated_at=now() WHERE drive_file_id=$1', [spreadsheetId]);
    return inserted.rowCount > 0;
  });
  if (lease && firstSync && row.approved_at) recordMetric('approval_to_sheets_ms', Date.now() - new Date(row.approved_at).getTime());
  return result.outcome;
}

async function withSheetYearLock(year, work) {
  const client = createDatabaseClient();
  const normalizedYear = /^\d{4}$/.test(String(year || '').trim()) ? canonicalSheetYear(year) : year;
  const key = `ocec-google-sheet-year-${normalizedYear}`;
  try {
    await client.connect();
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
    return await work();
  } finally {
    await client.end().catch(() => {});
  }
}

async function syncSheetRow(applicationItemId, year, { lease = null, repair=false, includeSubmittedNonRejected = false } = {}) {
  return withSheetYearLock(year, async () => {
    const [row] = await applicationRowsForSheets(applicationItemId, { includeSubmittedNonRejected });
    if (!row) return { skipped: true, reason: 'Application item is not approved or no longer exists' };
    const workbook = await ensureSpreadsheetAndTab({ id: row.exam_round_id, year: row.academic_year, short_name: row.short_name, round_type: row.round_type }, lease);
    if(repair) {
      const {inspectTab}=await import('./sheetChecks.js');
      const [check]=await inspectTab({...workbook,drive_file_id:workbook.spreadsheetId},
        [{id:row.application_item_id,cells:rowValues(row)}],workerGoogleRequest(lease));
      if(check.state==='conflict') throw manualReviewError('Google Sheets row changed or is ambiguous; review manually');
    }
    const outcome = await writeApplicationItem(workbook.spreadsheetId, workbook.title, row, lease, repair);
    return { outcome, spreadsheetUrl: workbook.spreadsheet_url, tab: workbook.title };
  });
}

export async function syncGoogleWorkspaceSheetItem(applicationItemId, lease = null, repair=false) {
  const connection = await getConnection();
  if (!connection) throw new Error('Connect a Google account before syncing Sheets');
  const { rows } = await getPool().query(`SELECT r.year
    FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id WHERE ai.id=$1`, [applicationItemId]);
  if (!rows.length) return { skipped: true, reason: 'Application item does not exist' };
  const result = await syncSheetRow(applicationItemId, rows[0].year, { lease, repair });
  return { applicationItemId, ...result };
}

function manualReviewError(message) {
  const error = new Error(message);
  error.manualReviewRequired = true;
  return error;
}

export async function clearGoogleWorkspaceSheetRow(jobOrExamRoundId, legacyRowNumber = null, lease = null) {
  const payload = jobOrExamRoundId && typeof jobOrExamRoundId === 'object'
    ? jobOrExamRoundId
    : { examRoundId: jobOrExamRoundId, spreadsheetRow: legacyRowNumber };
  const examRoundId = String(payload.examRoundId || '').trim();
  const applicationItemId = payload.applicationItemId ? String(payload.applicationItemId).trim() : '';
  const expectedSpreadsheetId = payload.spreadsheetId ? String(payload.spreadsheetId).trim() : null;
  const expectedSheetId = payload.sheetId != null ? Number(payload.sheetId) : null;
  const expectedSheetTitle = payload.sheetTitle ? String(payload.sheetTitle).trim() : null;
  const expectedAcademicYear = payload.academicYear ? String(payload.academicYear).trim() : null;
  const legacyRow = payload.spreadsheetRow ?? payload.legacySpreadsheetRow ?? null;

  if (!examRoundId) throw manualReviewError('Exam round ID is required to clear a Google Sheets row');
  const location = await getPool().query(`SELECT t.sheet_id, t.title, s.drive_file_id, s.academic_year, s.spreadsheet_url
    FROM google_workspace_sheet_tabs t JOIN google_workspace_spreadsheets s ON s.academic_year=t.academic_year
    WHERE t.exam_round_id=$1`, [examRoundId]);
  if (!location.rowCount) {
    if (expectedSpreadsheetId || expectedSheetTitle || expectedAcademicYear) {
      throw manualReviewError(`Google Sheets target mismatch for round ${examRoundId}: tab is no longer registered`);
    }
    return { skipped: true, reason: 'Exam round does not have a Google Sheets tab' };
  }
  const tab = location.rows[0];
  if (expectedSpreadsheetId && expectedSpreadsheetId !== tab.drive_file_id) {
    throw manualReviewError(`Google Sheets target mismatch for round ${examRoundId}: expected spreadsheet ${expectedSpreadsheetId}, found ${tab.drive_file_id}`);
  }
  if (expectedSheetId != null && Number.isFinite(expectedSheetId) && Number(tab.sheet_id) !== expectedSheetId) {
    throw manualReviewError(`Google Sheets target mismatch for round ${examRoundId}: expected sheetId ${expectedSheetId}, found ${tab.sheet_id}`);
  }
  if (expectedSheetTitle && expectedSheetTitle !== tab.title) {
    throw manualReviewError(`Google Sheets target mismatch for round ${examRoundId}: expected tab ${expectedSheetTitle}, found ${tab.title}`);
  }
  if (expectedAcademicYear && canonicalSheetYear(expectedAcademicYear) !== canonicalSheetYear(tab.academic_year)) {
    throw manualReviewError(`Google Sheets target mismatch for round ${examRoundId}: expected academic year ${expectedAcademicYear}, found ${tab.academic_year}`);
  }

  return withSheetYearLock(tab.academic_year, async () => {
    if (!applicationItemId) {
      const rowHint = Number.isInteger(Number(legacyRow)) ? ` row ${Number(legacyRow)}` : '';
      throw manualReviewError(
        `Legacy Google Sheets clear job for round ${examRoundId}${rowHint} has no Application Item ID and no independent evidence of target identity; manual inspection required without modifying the sheet`,
      );
    }

    // Check for an explicit prior automatic clear record bound to this exact
    // (applicationItemId, spreadsheetId, sheetId) so repeated runs after clear are idempotent no-ops.
    const priorCleared = await getPool().query(
      `SELECT id FROM audit_logs
       WHERE entity_type = 'google_sheet_row_clear'
         AND entity_id = $1
         AND action = 'cleared'
         AND after_data->>'applicationItemId' = $1
         AND after_data->>'spreadsheetId' = $2
         AND after_data->>'sheetId' = $3
         AND after_data->>'cleared' = 'true'
       LIMIT 1`,
      [applicationItemId, tab.drive_file_id, String(tab.sheet_id)],
    );

    const request = workerGoogleRequest(lease);
    const outcome = await clearApplicationSheetRowByItemId(
      (url, options) => request(url, { ...options, sheetClear: true }),
      tab.drive_file_id,
      tab.title,
      applicationItemId,
      {
        expectedSheetId: expectedSheetId ?? tab.sheet_id,
        expectedRowIdentity: payload.expectedRowIdentity || null,
        hasVerifiedClearEvidence: priorCleared.rowCount > 0,
        deleteRow: payload.deleteRow === true,
        untracked: payload.untracked === true,
        identityDigest: payload.identityDigest,
      },
    );
    await saveGoogleResult(lease, async (client) => {
      await client.query('DELETE FROM google_workspace_sheet_rows WHERE application_item_id=$1', [applicationItemId]);
      if (!outcome.cleared) return;
      if (outcome.deletedRow) {
        await client.query(`UPDATE google_workspace_sheet_rows SET spreadsheet_row=spreadsheet_row-1
          WHERE exam_round_id=$1 AND spreadsheet_row>$2`, [examRoundId, outcome.rowNumber]);
      }
      await client.query(
        `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
         VALUES(NULL, 'google_sheet_row_clear', $1, 'cleared', $2)`,
        [
          applicationItemId,
          {
            applicationItemId,
            examRoundId,
            spreadsheetId: tab.drive_file_id,
            sheetId: Number(tab.sheet_id),
            sheetTitle: tab.title,
            rowNumber: outcome.rowNumber,
            updatedRange: outcome.updatedRange || null,
            metadataId: outcome.metadataId ?? null,
            clearedColumnCount: outcome.clearedColumnCount,
            cleared: true,
          },
        ],
      );
      await client.query('UPDATE google_workspace_spreadsheets SET updated_at=now() WHERE academic_year=$1', [tab.academic_year]);
    });
    return { ...outcome, examRoundId, spreadsheetUrl: tab.spreadsheet_url };
  });
}

export async function syncGoogleWorkspaceSheets() {
  const connection = await getConnection();
  if (!connection) throw new Error('Connect a Google account before syncing Sheets');
  const rows = await applicationRowsForSheets();
  const counters = { inserted: 0, updated: 0, spreadsheets: {}, tabs: {} };
  for (const row of rows) {
    const canonicalYear = canonicalSheetYear(row.academic_year);
    const result = await syncSheetRow(row.application_item_id, canonicalYear);
    if (result.skipped) continue;
    counters.spreadsheets[canonicalYear] = result.spreadsheetUrl;
    counters.tabs[row.exam_round_id] = result.tab;
    counters[result.outcome] += 1;
  }
  return { ...counters, processed: rows.length };
}

async function ensureDeliveryFolder() {
  // Mock and past-paper syncs have separate year locks but share one Drive folder.
  return withDriveFolderLock('google-drive-root-folders-initialization', null, false, async client => {
    const connection = await getConnection(client);
    if (!connection?.drive_root_folder_id) return (await initializeGoogleDriveFoldersUnlocked(connection, client)).deliveries;
    const folder = await ensureDriveFolder(connection.drive_root_folder_id, FOLDER_NAMES.deliveries, connection.delivery_root_folder_id, client);
    if (folder.id !== connection.delivery_root_folder_id) {
      await client.query(`UPDATE google_workspace_connection SET delivery_root_folder_id=$1, updated_at=now()
        WHERE singleton=true AND encrypted_refresh_token=$2`, [folder.id, connection.encrypted_refresh_token]);
    }
    return folder;
  });
}

async function deliveryBook(year, kind, row) {
  const db = getPool();
  const key = [year, row.competition_id, kind];
  const existing = await db.query('SELECT * FROM delivery_workbooks WHERE academic_year=$1 AND competition_id=$2 AND kind=$3', key);
  if (existing.rowCount) return existing.rows[0];
  const definition = deliveryWorkbook(year, row.exam, kind);
  const created = await googleRequest(`${SHEETS_API}/spreadsheets?fields=spreadsheetId,spreadsheetUrl,sheets.properties`, {
    method: 'POST', body: JSON.stringify(definition),
  });
  const tabs = Object.fromEntries(definition.sheets.map(({ properties }) => [properties.title, properties.sheetId]));
  return (await db.query(`INSERT INTO delivery_workbooks(academic_year, competition_id, kind, drive_file_id, spreadsheet_url, tabs)
    VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [...key, created.spreadsheetId, created.spreadsheetUrl, tabs])).rows[0];
}

async function appendDeliveries(year, kind, group, folderId) {
  const first = group[0];
  const legacyIds = new Set();
  let legacyUrl;
  if (kind === 'mock') {
    const legacy = (await getPool().query(`SELECT t.title,t.sheet_id,s.drive_file_id,s.spreadsheet_url
      FROM google_workspace_mock_sheet_tabs t JOIN google_workspace_mock_spreadsheets s USING(academic_year)
      WHERE t.academic_year=$1 AND t.competition=$2`, [year,first.exam])).rows[0];
    if (legacy) {
      await checkSpreadsheetAccess(legacy.drive_file_id, googleRequest, { readOnly: true });
      const old = await googleRequest(`${SHEETS_API}/spreadsheets/${encodeURIComponent(legacy.drive_file_id)}/values/${sheetRange(legacy.title,'H2:H')}`);
      for (const [id] of old.values || []) legacyIds.add(id);
      legacyUrl = legacy.spreadsheet_url + '#gid=' + legacy.sheet_id;
    }
  }
  const book = await deliveryBook(year, kind, first);
  await moveSpreadsheetToFolder(book.drive_file_id, folderId, googleRequest);
  const base = `${SHEETS_API}/spreadsheets/${encodeURIComponent(book.drive_file_id)}`;
  const tabNames = Object.keys(book.tabs);
  async function readRanges(ranges) {
    const params = new URLSearchParams();
    for (const range of ranges) params.append('ranges', range);
    const response = await googleRequest(`${base}/values:batchGet?${params}`);
    if (response.valueRanges?.length !== ranges.length) throw new Error('Missing delivery tabs');
    return response.valueRanges.map(range => range.values || []);
  }
  const headers = await readRanges(tabNames.map(name => `'${name}'!1:1`));
  const layouts = headers.map(([header]) => deliveryLayout(kind, header));
  const ids = await readRanges(tabNames.map((name, i) => {
    const col = layouts[i].idColumn;
    return `'${name}'!${col}1:${col}`;
  }));
  // Read names alongside IDs only for tabs containing past-paper deliveries.
  const paperTabs = tabNames.filter((_, i) => kind === 'papers' && ids[i].length > 1);
  const namesByTab = new Map();
  if (paperTabs.length) {
    const ranges = await readRanges(paperTabs.map(tab => `'${tab}'!B2:C`));
    paperTabs.forEach((tab, i) => namesByTab.set(tab, ranges[i]));
  }
  const seen = new Set(legacyIds);
  const results = [];
  const requests = [];
  for (const [i, name] of tabNames.entries()) {
    if (ids[i][0]?.[0] !== 'Delivery ID') throw new Error('Delivery ID column missing');
    const keys = ids[i].slice(1).map(([id]) => id);
    for (const key of keys) if (key) seen.add(key);
    if (!layouts[i].legacy && !namesByTab.has(name)) continue;
    const names = [];
    if (kind === 'papers' && keys.length) {
      const original = namesByTab.get(name);
      const candidates = keys.flatMap((key, index) => {
        const [given, surname] = original[index] || [];
        if (!given || (!layouts[i].legacy && surname)) return [];
        const id = String(key || '').split(':')[0];
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return [];
        return [{ id, index, given: String(given).trim().replace(/\s+/g, ' ') }];
      });
      if (!layouts[i].legacy && !candidates.length) continue;
      const applicants = await getPool().query(`SELECT a.id, concat_ws(' ',ap.first_name_en,nullif(ap.middle_name_en,'')) AS first,
        ap.last_name_en AS last FROM applications a JOIN applicants ap ON ap.id=a.applicant_id WHERE a.id=ANY($1::uuid[])`,
        [[...new Set(candidates.map(row => row.id))]]);
      const byId = new Map(applicants.rows.map(row => [row.id, row]));
      candidates.forEach(({ id, index, given }) => {
        const applicant = byId.get(id);
        // Split only exact matches. Never guess a surname from a handwritten or multi-word name.
        if (applicant && given === applicant.first + ' ' + applicant.last) {
          names.push({ rowIndex: index + 1, first: applicant.first, last: applicant.last });
        }
      });
    }
    requests.push(...migrateDeliveryTab(kind, book.tabs[name], layouts[i].legacy, names));
  }
  for (const [round, rows] of Map.groupBy(group, row => row.round_type)) {
    const tab = round.replace('_', ' ');
    const sheetId = book.tabs[tab];
    if (!Number.isInteger(sheetId)) throw new Error('Unknown delivery round');
    const additions = rows.filter(row => {
      if (seen.has(row.key)) return false;
      seen.add(row.key);
      return true;
    });
    if (additions.length) requests.push({ appendCells: { sheetId, rows: additions.map(deliveryRow), fields: 'userEnteredValue,dataValidation' } });
    const legacy = rows.filter(row => legacyIds.has(row.key)).length;
    results.push({ competition: first.exam, tab, selected: rows.length, inserted: additions.length,
      skipped: rows.length - additions.length, spreadsheetUrl: book.spreadsheet_url + '#gid=' + sheetId,
      ...(legacy ? { legacy, legacyUrl } : {}) });
  }
  if (requests.length) await googleRequest(base + ':batchUpdate', { method: 'POST', body: JSON.stringify({ requests }) });
  return results;
}

export async function addFilteredApplicationsToMockSheet(filters, actorId = null) {
  if (!(await getConnection())) throw Object.assign(new Error('โปรดเชื่อมต่อ Google Workspace ก่อนซิงค์'), { statusCode: 400 });
  const { year, kind = 'mock', startDate, endDate } = filters;
  const selected = await selectDeliveries(filters);
  if (selected.some(row => !row.competition_id || !row.exam)) throw Object.assign(new Error('พบข้อสอบที่ไม่ระบุรายการสอบ กรุณาตรวจสอบก่อนซิงค์'), { statusCode: 400 });
  return withSheetYearLock(`delivery-${kind}-${year}`, async () => {
    const results = [];
    const folder = selected.length ? await ensureDeliveryFolder() : null;
    for (const group of Map.groupBy(selected, row => row.competition_id).values()) {
      try {
        results.push(...await appendDeliveries(year, kind, group, folder.id));
      } catch (error) {
        console.error('Delivery sync failed', error.message);
        results.push({ competition: group[0].exam, selected: group.length, failed: true,
          ...(error.code === 'SHEET_ACCESS_REQUIRED' && { message: error.message }) });
      }
    }
    const inserted = results.reduce((n, result) => n + (result.inserted || 0), 0);
    const skipped = results.reduce((n, result) => n + (result.skipped || 0), 0);
    const summary = { startDate, endDate, selected: selected.length, inserted, skipped, failed: selected.length - inserted - skipped,
      results, approvedOnly: !!filters.approvedOnly, grade: filters.grade, paper: filters.paper, round: filters.round, competition: filters.competition };
    await getPool().query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
      VALUES($1,'delivery_sheet',$2,$3,$4)`, [actorId,year,kind,summary]);
    return summary;
  });
}

export const GOOGLE_WORKSPACE_REQUIRED_SCOPES = GOOGLE_SCOPES;

export async function updateGoogleWorkspaceApplicationLayouts({ dryRun = false } = {}) {
  const files = new Map();
  const registered = await getPool().query('SELECT drive_file_id,title FROM google_workspace_spreadsheets');
  for (const row of registered.rows) files.set(row.drive_file_id, { id: row.drive_file_id, name: row.title });
  let pageToken;
  do {
    const query = new URLSearchParams({ q: "trashed=false and mimeType='application/vnd.google-apps.spreadsheet' and name contains 'OCEC Applications'", fields: 'files(id,name,webViewLink),nextPageToken', pageSize: '100', ...(pageToken ? { pageToken } : {}) });
    const result = await googleRequest(`${DRIVE_API}/files?${query}`);
    for (const file of result.files || []) if (/^OCEC Applications(?: \d{4})?$/.test(file.name)) files.set(file.id, file);
    pageToken = result.nextPageToken;
  } while (pageToken);
  const tabs = [];
  for (const file of files.values()) {
    const metadata = await googleRequest(`${SHEETS_API}/spreadsheets/${encodeURIComponent(file.id)}?fields=sheets.properties`);
    for (const { properties: sheet } of metadata.sheets || []) {
      const response = await googleRequest(`${SHEETS_API}/spreadsheets/${encodeURIComponent(file.id)}/values/${sheetRange(sheet.title, 'A1:AK1')}`);
      const headers = response.values?.[0] || [];
      const known = [APPLICATION_HEADERS, APPLICATION_HEADERS_26, APPLICATION_HEADERS_WITH_MIDDLE, LEGACY_APPLICATION_HEADERS].some(expected => expected.length === headers.length && expected.every((value, index) => headers[index] === value));
      if (!known && headers.length) throw new Error(`Unexpected headers in ${file.name} / ${sheet.title}; migration stopped`);
      tabs.push({ spreadsheetId: file.id, workbook: file.name, title: sheet.title, previousColumns: headers.length, url: `https://docs.google.com/spreadsheets/d/${file.id}/edit#gid=${sheet.sheetId}` });
    }
  }
  if (!dryRun) for (const tab of tabs) {
    await withSheetYearLock(tab.workbook.match(/(\d{4})$/)?.[1] || `layout-${tab.spreadsheetId}`, async () => {
      const url = `${SHEETS_API}/spreadsheets/${encodeURIComponent(tab.spreadsheetId)}`;
      const before = await googleRequest(`${url}/values/${sheetRange(tab.title, 'A2:AK')}?valueRenderOption=UNFORMATTED_VALUE`);
      await ensureApplicationSheetLayout(googleRequest, tab.spreadsheetId, tab.title);
      const after = await googleRequest(`${url}/values/${sheetRange(tab.title, 'A2:Y')}?valueRenderOption=UNFORMATTED_VALUE`);
      const normalize = values => Array.from({ length: APPLICATION_HEADERS.length }, (_, i) => values[i] ?? '');
      const expected = (before.values || []).map(values => normalize(tab.previousColumns === LEGACY_APPLICATION_HEADERS.length ? applicationValuesFromLegacy(values, tab.title) : tab.previousColumns === APPLICATION_HEADERS_WITH_MIDDLE.length ? applicationValuesFromPrevious(values, tab.title) : tab.previousColumns === APPLICATION_HEADERS_26.length ? applicationValuesFrom26(values, tab.title) : values));
      const actual = (after.values || []).map(normalize);
      if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(`Data verification failed after updating ${tab.title}`);
      tab.verifiedRows = actual.length;
    });
  }
  return { dryRun, tabs, columns: APPLICATION_HEADERS };
}

export async function checkApplicationCopies({year,competition,repair=false}={}) {
  if(!await getConnection() || googleJobsPaused()) throw Object.assign(new Error('กรุณาเชื่อมต่อ Google อีกครั้ง'),{statusCode:409});
  const {checkYear}=await import('./sheetChecks.js');
  const rawYears=year?[year]:(await getPool().query(`SELECT DISTINCT r.year FROM exam_rounds r
    JOIN application_items i ON i.exam_round_id=r.id JOIN applications a ON a.id=i.application_id
    WHERE a.status='approved' AND a.deleted_at IS NULL`)).rows.map(r=>r.year);
  const years=[...new Set(rawYears.map(y=>canonicalSheetYear(y)))];
  const totals={matched:0,missing:0,outdated:0,conflict:0,queued:0};
  for(const y of years) {
    await withSheetYearLock(y,async()=>{
      const rows=await applicationRowsForSheets(null,{year:y,competition});
      if (repair && rows.length) {
        const { rows: [workbook] } = await getPool().query(
          'SELECT drive_file_id FROM google_workspace_spreadsheets WHERE academic_year=ANY($1::text[]) ORDER BY (academic_year=$2) DESC LIMIT 1',
          [sheetYearCandidates(y), y]);
        if (workbook) await checkSpreadsheetAccess(workbook.drive_file_id, googleRequest);
      }
      const result=await checkYear(rows,googleRequest,rowValues,repair);
      for(const k of Object.keys(totals)) totals[k]+=result[k];
    });
  }
  return totals;
}
