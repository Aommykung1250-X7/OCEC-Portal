import { isRegistrationEmail } from "../shared/registrationEmail.js";
import { checkEnglishNames } from "../shared/englishNames.js";
import { copyOverview } from './sheetChecks.js';
import { checkApplicationCopies } from './googleWorkspace.js';
import { registerReports } from "./reports.js";
import { deliveryHistory } from './deliverySheets.js';
import { adminRegistrationStatus, enqueueRegistration, registrationQueueStatus, startRegistrationWorker } from './registrationQueue.js';
import Fastify from 'fastify';
import { proxyPolicy } from './config.js';
import { createHash } from 'node:crypto';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getPool, transaction } from './db.js';
import { registerApplicationReviewEvents } from './applicationReviewEvents.js';
import {
  archiveExamRound,
  archivePastPaper,
  createExamRounds,
  createPastPaper,
  createYearlyCompetitionRounds,
  deleteUnusedCenter,
  formatCatalogEtag,
  getPublicSellablePastPapers,
  listAdminPastPapers,
  listPastPaperSaleSettings,
  loadCatalog,
  loadPublicCatalog,
  parseCatalogRevision,
  previewCopyPastPaperSaleSettings,
  restorePastPaper,
  saveCatalogSnapshot,
  saveGeneralCatalogOptions,
  savePastPaperSaleSettings,
  savePaymentAccountsSnapshot,
  updateExamRound,
  updatePastPaper,
} from './catalog.js';
import { currentUser, registerAuthRoutes, requireAdmin, requireUser } from './auth.js';
import { confirmAdminPaymentSlipInspection, createApplicationAdminNote, createIndividualDraft, createSchoolDraft, deleteAdminApplication, deleteApplicationAdminNote, downloadCertificatePhoto, listPublicEditRounds, searchPublicEditApplications, verifyPublicEditAccess, getSlipReplacementStatus, listAllApplications, listApplicationAdminNotes, listMyApplications, loadAdminPaymentSlip, removeCertificatePhoto, replacePaymentSlip, reviewApplication, searchPublicApplicationStatuses, submitIndividualApplication, submitSchoolBatch, updateAdminApplication, updateApplicationAdminNote, updateOwnedApplicationProfile, updatePublicApplicationProfile, uploadCertificatePhoto } from './applications.js';
import { addFilteredApplicationsToMockSheet, completeGoogleWorkspaceAuthorization, createGoogleWorkspaceAuthorizationUrl, disconnectGoogleWorkspace, googleWorkspaceStatus, initializeGoogleDriveFolders, organizeExistingGoogleDrivePaymentSlips } from './googleWorkspace.js';
import { enqueueIntegrationJob, integrationQueueStatus, retryIntegrationJob } from './integrationQueue.js';
import { applyFinalIds, generateExamNumbers, getFinalIdImport, getHeatExamNumberPreview, removeHeatDuplicate, importFinalIds, importResultRows, listAdminResultWorkflows, listPublishedResultFilters, listPublishedResults, publishResultBatch, resolveFinalIdImportRow, resolveResultImportRow } from './results.js';
import { lookupFinalRegistration, previewFinalInvite } from './finalRegistrationLookup.js';
import { resolveProgressionLink, bindFinalGrantTokenToUser, createFinalVerificationGrant, finalGrantCookie, finalGrantTokenFromRequest, listFinalEligibilityForUser, searchSchoolFinalEligibility } from './finalEligibility.js';
import { isKnownSpaLocation } from '../src/routes.js';
import { getCenterPosterOverride, resetCenterPoster, saveCenterPoster } from './centerPoster.js';
import { FINAL_SHIRT_SIZES } from '../shared/finalShirts.js';
import { ACADEMIC_YEAR_PATTERN } from '../shared/roundLifecycle.js';
import { REGISTRATION_PHONE_PATTERN } from '../shared/registrationPhone.js';
import { getExamRoundShirtImage, getFinalShirtImage, removeExamRoundShirtImage, removeFinalShirtImage, saveExamRoundShirtImage, saveFinalShirtImage, saveFinalShirtSizes } from './finalShirts.js';
import { lockAndVerifyTempLinkInTx, createTempRegistrationLink, listTempRegistrationLinks, revokeTempRegistrationLink, validateTempRegistrationLink } from './tempRegistrationLinks.js';
import { checkDatabaseReadiness } from './migrate.js';
import { loadRegistrationDraft, pinSchoolDraftPhoto, readSchoolDraftPhoto, registrationDraftBody, registrationDraftKey, saveRegistrationDraft } from './registrationDrafts.js';
import { parseCertificatePhoto } from './applications.js';
import { createAdminSlipLink, getAdminApplication, listSlipIssueHistory } from './applications.js';
import { listEligibleFinalIdApplicationItems } from './results.js';
import { adminReviewQueueQuerySchema, listAdminReviewQueue } from './adminReviewQueue.js';
import { registerStagedUploadRoutes, stagedStorageEnabled } from './stagedUploads.js';
import { portalMetrics, registerPortalMetrics } from './portalMetrics.js';
import { submissionAdmission } from './submissionAdmission.js';
import { registerResultDraftRoutes } from './resultDraftRoutes.js';
import { registerResultVersionRoutes } from './resultVersionRoutes.js';
import { previewRights, syncRights } from './resultRights.js';
import { checkCutover } from './resultCutover.js';
import { bindResultOwnerTransaction, listRoundOwnerBindings, searchUsersForBinding } from './resultOwners.js';
import { resultModeFor } from './resultMode.js';

export { resultModeFor };

export function sanitizeRequestPath(rawUrl) {
  const text = String(rawUrl || '/');
  const queryIndex = text.indexOf('?');
  const hashIndex = text.indexOf('#');
  let cut = text.length;
  if (queryIndex >= 0 && queryIndex < cut) cut = queryIndex;
  if (hashIndex >= 0 && hashIndex < cut) cut = hashIndex;
  return text.slice(0, cut) || '/';
}

export function createLoggerOptions(overrides = {}) {
  return {
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'res.headers["set-cookie"]',
        '*.cookie',
        '*.authorization',
        '*.token',
        '*.code',
        '*.state',
        '*.password',
        '*.secret',
        '*.refreshToken',
        '*.accessToken',
        '*.dataBase64',
      ],
      censor: '[REDACTED]',
    },
    serializers: {
      req(request) {
        return {
          method: request.method,
          route: request.routeOptions?.url || sanitizeRequestPath(request.url),
          path: sanitizeRequestPath(request.url),
          requestId: request.id,
          remoteAddress: request.ip,
        };
      },
      res(reply) {
        return {
          statusCode: reply.statusCode,
        };
      },
    },
    ...overrides,
  };
}

function extractCatalogRevision(request, { required = false } = {}) {
  const ifMatch = request.headers?.['if-match'];
  if (ifMatch !== undefined && String(ifMatch).trim() !== '') {
    return {
      expectedRevision: parseCatalogRevision(ifMatch),
      expectedRevisionSource: 'if-match',
      requireRevision: required,
    };
  }
  const bodyRev = request.body?.expectedRevision ?? request.body?.revision;
  if (bodyRev !== undefined && bodyRev !== null && bodyRev !== '') {
    return {
      expectedRevision: parseCatalogRevision(bodyRev),
      expectedRevisionSource: 'body',
      requireRevision: required,
    };
  }
  return { expectedRevision: null, expectedRevisionSource: 'if-match', requireRevision: required };
}

export function buildApp({
  logger = createLoggerOptions(),
  authDeps = {},
  trustedProxies = proxyPolicy(),
  appOrigin = process.env.NODE_ENV === 'production' ? process.env.APP_ORIGIN : null,
} = {}) {
  const app = Fastify({
    logger, bodyLimit: 16 * 1024 * 1024, trustProxy: trustedProxies,
    ajv: { customOptions: { formats: { 'registration-email': isRegistrationEmail } } },
  });
  // Startup validation reports invalid origins without echoing the configured URL.
  const allowedOrigin = URL.parse(appOrigin)?.origin;
  app.addHook('onRequest', async (request, reply) => {
    if (allowedOrigin?.startsWith('https://')) reply.header('Strict-Transport-Security', 'max-age=31536000');
    reply.header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'SAMEORIGIN')
      .header('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; script-src 'self'")
      .header('Referrer-Policy', 'no-referrer');
    if (!request.routeOptions.url?.startsWith('/api/')) return;
    // Public resources may opt into caching explicitly in their handler.
    reply.header('Cache-Control', 'no-store');
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const { origin } = request.headers;
    if (request.headers['sec-fetch-site'] === 'cross-site' || origin === 'null'
        || (allowedOrigin && origin !== undefined && origin !== allowedOrigin)) {
      return reply.code(403).send({ error: 'Untrusted request origin' });
    }
  });
  registerPortalMetrics(app);
  const staged = stagedStorageEnabled();
  const admitSubmission = submissionAdmission(staged ? { maxInFlight: 200, maxPerIp: 24 } : { maxInFlight: 6, maxPerIp: 6 });
  const admitLargeEdit = submissionAdmission({ maxInFlight: 4, maxPerIp: 2 });

  const publicLookupAttempts = new Map();
  function publicLookupRateLimit(scope, limit, perNameLimit = null) {
    return async (request, reply) => {
      const now = Date.now();
      const consume = (key, max) => {
        const current = publicLookupAttempts.get(key);
        if (!current || current.resetAt <= now) {
          publicLookupAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
          return true;
        }
        if (current.count >= max) return false;
        current.count += 1;
        return true;
      };
      if (!consume(`${scope}:${request.ip}`, limit)) {
        return reply.header('Retry-After', '900').code(429).send({ error: 'มีการดำเนินการบ่อยเกินไป โปรดรอสักครู่แล้วลองอีกครั้ง' });
      }
      const candidateName = request.body?.candidateName || request.body?.identity?.candidateName;
      if (perNameLimit && candidateName) {
        const nameHash = createHash('sha256').update(String(candidateName).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()).digest('hex');
        if (!consume(`${scope}:${request.ip}:${nameHash}`, perNameLimit)) {
          return reply.header('Retry-After', '900').code(429).send({ error: 'มีการดำเนินการบ่อยเกินไป โปรดรอสักครู่แล้วลองอีกครั้ง' });
        }
      }
      if (publicLookupAttempts.size > 5000) {
        for (const [attemptKey, bucket] of publicLookupAttempts) if (bucket.resetAt <= now) publicLookupAttempts.delete(attemptKey);
      }
    };
  }

  app.setErrorHandler((error, request, reply) => {
    const route = request.routeOptions?.url || sanitizeRequestPath(request.url);
    const isSensitiveRoute = route.startsWith('/api/auth/') || route.startsWith('/api/admin/google-workspace/')
      || route.startsWith('/api/slip-replacements/') || route.startsWith('/api/uploads/staged');
    const constraintError = ['23503', '23514', '23505'].includes(error.code);
    if (isSensitiveRoute || constraintError) {
      request.log.error({ errorCategory: error?.code || 'AUTH_OR_TOKEN_ROUTE_ERROR', statusCode: error?.statusCode || 500, route, requestId: request.id }, 'Sensitive request failed');
    } else {
      request.log.error({ err: { message: error?.message, code: error?.code, statusCode: error?.statusCode }, route, requestId: request.id }, 'Request failed');
    }
    if (constraintError) {
      return error.code === '23505'
        ? reply.code(409).send({ error: 'ข้อมูลซ้ำกับรายการที่มีอยู่' })
        : reply.code(400).send({ error: 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' });
    }
    if (error.code === 'GOOGLE_WORKSPACE_NOT_CONNECTED') return reply.code(503).send({ error: error.message });
    const validation = error.validation || error.code === 'FST_ERR_VALIDATION';
    const upstreamStatus = [502, 503, 504].includes(error.statusCode) ? error.statusCode : null;
    const status = validation ? 400 : upstreamStatus || (error.statusCode && error.statusCode < 500 ? error.statusCode : 500);
    return reply.code(status).send({
      error: status === 500 ? 'Internal server error' : error.message,
      ...(error.code === 'CENTER_IN_USE' ? { code: error.code } : {}),
      ...(['PAST_PAPER_NOT_FOR_SALE', 'PAST_PAPER_PRICE_CHANGED'].includes(error.code) ? {
        code: error.code,
        ...(error.invalidPastPaperIds ? { invalidPastPaperIds: error.invalidPastPaperIds } : {}),
        ...(error.changedPastPaperIds ? { changedPastPaperIds: error.changedPastPaperIds } : {}),
      } : {}),
      ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
      ...(['STAGED_UPLOAD_EXPIRED', 'STAGED_UPLOAD_MISSING', 'STAGED_UPLOAD_BEING_VERIFIED'].includes(error.code) ? { code: error.code } : {}),
      ...(status === 409 && error.existingApplicationId ? { existingApplicationId: error.existingApplicationId } : {}),
      ...(['CATALOG_REVISION_CONFLICT', 'CATALOG_REVISION_REQUIRED'].includes(error.code) ? { code: error.code, currentRevision: error.currentRevision } : {}),
      ...([
        'RESULT_MODE_OFF', 'PUBLISH_DISABLED', 'DRAFT_NOT_FOUND', 'REVISION_CONFLICT',
        'STALE_VERSION', 'CONTINUITY_CONFLICT', 'CLAIMED_RIGHT_CHANGED',
        'SYNC_HOOK_REQUIRED', 'CONFIRM_REQUIRED', 'UNRESOLVED_ISSUES', 'MISSING_REASON',
        'RESULT_OWNER_MISMATCH', 'RIGHT_ALREADY_CLAIMED', 'RIGHT_REVOKED', 'STALE_RESULT_RIGHT',
        'ROW_COUNT_MISMATCH', 'MAX_ROWS_EXCEEDED', 'DUPLICATE_LINE',
      ].includes(error.code) ? {
        code: error.code,
        ...(error.currentRevision !== undefined ? { currentRevision: error.currentRevision } : {}),
        ...(error.conflicts ? { conflicts: error.conflicts } : {}),
        ...(error.affectedRights ? { affectedRights: error.affectedRights } : {}),
        ...(error.issues ? { issues: error.issues } : {}),
      } : {}),
    });
  });

  // Process liveness probes (independent of database connectivity or migration state).
  const livenessResponse = async () => ({ ok: true, alive: true, service: 'ocec-portal-api' });
  app.get('/api/health', livenessResponse);
  app.get('/api/live', livenessResponse);

  // Database & release-migration readiness probe.
  app.get('/api/ready', async (_request, reply) => {
    try {
      const readiness = await checkDatabaseReadiness();
      if (!readiness.ready) return reply.code(503).send(readiness);
      return readiness;
    } catch {
      return reply.code(503).send({ ready: false, service: 'ocec-portal-api', reason: 'database_unavailable' });
    }
  });

  registerAuthRoutes(app, authDeps);

  const sensitiveNoStore = async (_request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
  };
  const submissionHooks = [sensitiveNoStore, admitSubmission];
  const largeEditHooks = [sensitiveNoStore, admitLargeEdit];
  const idParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } };
  registerStagedUploadRoutes(app);
  registerReports(app, { preHandler: requireAdmin, onRequest: sensitiveNoStore });
  app.get('/api/admin/integrations/metrics', { onRequest: sensitiveNoStore, preHandler: requireAdmin },
    async () => portalMetrics(getPool()));
  const centerPosterDefaultPath = join(dirname(fileURLToPath(import.meta.url)), '../public/paper-based-centers-poster.png');
  app.get('/api/center-poster', async (request, reply) => {
    const override = await getCenterPosterOverride();
    const content = override?.content || await readFile(centerPosterDefaultPath);
    const mimeType = override?.mimeType || 'image/png';
    const etag = `"${createHash('sha256').update(content).digest('hex')}"`;
    const requestedEtags = String(request.headers['if-none-match'] || '').split(',').map((value) => value.trim());
    reply.header('ETag', etag).header('Cache-Control', 'public, max-age=0, must-revalidate')
      .header('X-Content-Type-Options', 'nosniff').type(mimeType);
    if (requestedEtags.includes('*') || requestedEtags.includes(etag)) return reply.code(304).send();
    return reply.send(content);
  });
  const centerPosterUploadSchema = { type: 'object', additionalProperties: false, required: ['mimeType', 'dataBase64'], properties: {
    mimeType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp'] },
    dataBase64: { type: 'string', minLength: 1, maxLength: 6_990_508 },
  } };
  app.put('/api/admin/center-poster', { preHandler: requireAdmin, schema: { body: centerPosterUploadSchema } }, async (request) => saveCenterPoster(request.body, request.user.id));
  app.delete('/api/admin/center-poster', { preHandler: requireAdmin }, async (request) => {
    await resetCenterPoster(request.user.id);
    return { version: null };
  });
  const shirtImageParams = { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['chart','sample'] } } };
  app.get('/api/final-shirt-images/:kind', { schema: { params: shirtImageParams } }, async (request, reply) => {
    const image = await getFinalShirtImage(request.params.kind);
    const etag = `"${createHash('sha256').update(image.content).digest('hex')}"`;
    reply.header('ETag',etag).header('Cache-Control','public, max-age=0, must-revalidate')
      .header('X-Content-Type-Options','nosniff').type(image.mimeType);
    if (String(request.headers['if-none-match'] || '').split(',').map(value => value.trim()).some(value => value === etag || value === '*')) return reply.code(304).send();
    return reply.send(image.content);
  });
  app.put('/api/admin/final-shirt-images/:kind', { preHandler: requireAdmin, schema: { params: shirtImageParams, body: centerPosterUploadSchema } }, async (request) => saveFinalShirtImage(request.params.kind,request.body,request.user.id));
  app.delete('/api/admin/final-shirt-images/:kind', { preHandler: requireAdmin, schema: { params: shirtImageParams } }, async (request) => removeFinalShirtImage(request.params.kind,request.user.id));
  const roundShirtImageParams = { type: 'object', required: ['id', 'kind'], properties: { id: { type: 'string', minLength: 1, maxLength: 120 }, kind: { type: 'string', enum: ['chart', 'sample'] } } };
  app.get('/api/exams/:id/shirt-images/:kind', { schema: { params: roundShirtImageParams } }, async (request, reply) => {
    const image = await getExamRoundShirtImage(request.params.id, request.params.kind);
    const etag = `"${createHash('sha256').update(image.content).digest('hex')}"`;
    reply.header('ETag', etag).header('Cache-Control', 'public, max-age=0, must-revalidate')
      .header('X-Content-Type-Options', 'nosniff').type(image.mimeType);
    if (String(request.headers['if-none-match'] || '').split(',').map((value) => value.trim()).some((value) => value === etag || value === '*')) return reply.code(304).send();
    return reply.send(image.content);
  });
  app.put('/api/admin/exams/:id/shirt-images/:kind', { preHandler: requireAdmin, schema: { params: roundShirtImageParams, body: centerPosterUploadSchema } }, async (request) => saveExamRoundShirtImage(request.params.id, request.params.kind, request.body, request.user.id));
  app.delete('/api/admin/exams/:id/shirt-images/:kind', { preHandler: requireAdmin, schema: { params: roundShirtImageParams } }, async (request) => removeExamRoundShirtImage(request.params.id, request.params.kind, request.user.id));
  app.put('/api/applications/:id/shirt-sizes', { preHandler: requireUser, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', additionalProperties: false, required: ['items'], properties: { items: {
      type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', additionalProperties: false, required: ['applicationItemId','shirtSize'],
        properties: { applicationItemId: { type: 'string', format: 'uuid' },shirtSize: { type: 'string', enum: [...FINAL_SHIRT_SIZES] } } },
    } } },
  } }, async (request) => saveFinalShirtSizes(request.params.id,request.body.items,request.user));
  app.post('/api/public/final-eligibility/search', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('final-search', 60, 15), schema: { body: {
    type: 'object', additionalProperties: false, required: ['candidateName'], properties: { candidateName: { type: 'string', minLength: 3, maxLength: 255 } },
  } } }, async (request) => ({ choices: await searchSchoolFinalEligibility(request.body.candidateName) }));
  app.post('/api/public/final-eligibility/verify', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('final-verify', 30, 8), schema: { body: {
    type: 'object', additionalProperties: false, required: ['candidateName', 'finalRoundId', 'phoneLast4'], properties: {
      candidateName: { type: 'string', minLength: 3, maxLength: 255 }, finalRoundId: { type: 'string', minLength: 1, maxLength: 120 },
      resultPersonId: { type: 'string', format: 'uuid' },
      phoneLast4: { type: 'string', pattern: '^\\d{4}$' },
      sourceApplicationItemId: { type: 'string', format: 'uuid' },
    },
  } } }, async (request, reply) => {
    const token = await createFinalVerificationGrant(request.body);
    return reply.header('Set-Cookie', finalGrantCookie(token)).send({ verified: true });
  });
  app.post('/api/applications/final-eligibility/bind-grant', { onRequest: sensitiveNoStore, preHandler: requireUser }, async (request) => {
    const token = finalGrantTokenFromRequest(request);
    await bindFinalGrantTokenToUser(token, request.user.id);
    return { bound: true, choices: await listFinalEligibilityForUser(request.user.id, token) };
  });
  app.get('/api/applications/progression/:item', { onRequest: sensitiveNoStore, preHandler: requireUser, schema: {
    params: { type: 'object', required: ['item'], properties: { item: { type: 'string', format: 'uuid' } } },
    querystring: { type: 'object', properties: { target: { type: 'string', maxLength: 120 } } },
  } }, request => resolveProgressionLink(request.params.item, request.query.target, request.user.id));
  app.post('/api/applications/final-eligibility/lookup', {
    onRequest: sensitiveNoStore, preHandler: [requireUser, publicLookupRateLimit('registration-lookup', 30, 8)],
    schema: { body: { type:'object', additionalProperties:false, required:['targetRoundId','examNo','candidateName'], properties:{
      candidateName:{type:'string',minLength:1,maxLength:255},
      tempLinkToken:{type:'string',minLength:20,maxLength:128},
      targetRoundId:{type:'string',minLength:1,maxLength:200}, examNo:{type:'string',minLength:1,maxLength:120},
    } } },
  }, async request => {
    const {targetRoundId, examNo, candidateName, tempLinkToken} = request.body;
    return transaction(async client => {
      const link = tempLinkToken && await lockAndVerifyTempLinkInTx(client,tempLinkToken,{
        roundIds:[targetRoundId],userEmail:request.user.email,
      });
      return lookupFinalRegistration(client,{targetRoundId,examNo,candidateName,userId:request.user.id,link});
    });
  });
  app.get('/api/applications/final-eligibility', { onRequest: sensitiveNoStore, preHandler: requireUser }, async (request) => ({
    choices: await listFinalEligibilityForUser(request.user.id, finalGrantTokenFromRequest(request)),
  }));

  app.post('/api/public/applications/status', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('status', 120), schema: { body: {
    type: 'object', additionalProperties: false, required: ['name'], properties: { name: { type: 'string', minLength: 3, maxLength: 255 } },
  } } }, async (request) => ({ applications: await searchPublicApplicationStatuses(request.body.name) }));
  app.get('/api/public/applications/edit-rounds', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('edit-rounds', 120) },
    async () => ({ rounds: await listPublicEditRounds() }));
  app.post('/api/public/applications/edit-search', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('edit-search', 120, 30), schema: { body: {
    type: 'object', additionalProperties: false, required: ['candidateName'], properties: {
      candidateName: { type: 'string', minLength: 3, maxLength: 255 }, roundId: { type: 'string', maxLength: 255 },
    },
  } } }, async request => ({ applications: await searchPublicEditApplications(request.body.candidateName, request.body.roundId) }));
  app.post('/api/public/applications/edit-access', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('edit', 120, 12), schema: { body: {
    type: 'object', additionalProperties: false, required: ['applicationId','candidateName','phoneLast4'], properties: {
      applicationId: { type: 'string', format: 'uuid' },
      candidateName: { type: 'string', minLength: 3, maxLength: 255 }, phoneLast4: { type: 'string', pattern: '^\\d{4}$' },
    },
  } } }, async (request) => verifyPublicEditAccess(request.body));

  app.get('/api/catalog', async (_request, reply) => {
    const catalog = await loadPublicCatalog();
    return reply.header('ETag', formatCatalogEtag(catalog.revision)).header('Cache-Control', 'no-cache').send(catalog);
  });
  app.get('/api/admin/catalog', { onRequest: sensitiveNoStore, preHandler: requireAdmin }, async (_request, reply) => {
    const catalog = await loadCatalog();
    return reply.header('ETag', formatCatalogEtag(catalog.revision)).send(catalog);
  });
  app.put('/api/admin/catalog', { preHandler: requireAdmin }, async (request, reply) => {
    const catalog = await saveCatalogSnapshot(request.body, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(catalog.revision)).send({ catalog });
  });
  app.put('/api/admin/catalog/options', { preHandler: requireAdmin }, async (request, reply) => {
    const catalog = await saveGeneralCatalogOptions(request.body, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(catalog.revision)).send({ catalog });
  });
  app.delete('/api/admin/centers/:id', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1 } } },
  } }, async (request, reply) => {
    const deleted = await deleteUnusedCenter(request.params.id, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(deleted.revision)).send(deleted);
  });
  app.put('/api/admin/payment-accounts', { preHandler: requireAdmin }, async (request, reply) => {
    const saved = await savePaymentAccountsSnapshot(request.body?.paymentAccounts, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(saved.revision)).send(saved);
  });
  app.post('/api/admin/exams', { preHandler: requireAdmin }, async (request, reply) => {
    const created = await createExamRounds(request.body?.exams, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.code(201).header('ETag', formatCatalogEtag(created.revision)).send(created);
  });
  app.post('/api/admin/exams/yearly', { preHandler: requireAdmin, schema: {
    body: {
      type: 'object',
      additionalProperties: false,
      required: ['competitionId', 'year'],
      properties: {
        competitionId: { type: 'string', minLength: 1, maxLength: 80 },
        year: { type: 'string', minLength: 4, maxLength: 4, pattern: ACADEMIC_YEAR_PATTERN.source },
        expectedRevision: { type: 'integer', minimum: 1 },
      },
    },
  } }, async (request, reply) => {
    const created = await createYearlyCompetitionRounds(request.body, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.code(201).header('ETag', formatCatalogEtag(created.revision)).send(created);
  });
  app.get('/api/past-papers/sellable', {
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        required: ['year'],
        properties: {
          year: { type: 'string', minLength: 4, maxLength: 8 },
          roundType: { type: 'string', enum: ['HEAT', 'FINAL', 'FINAL_X'] },
        },
      },
    },
  }, async (request, reply) => {
    const result = await getPublicSellablePastPapers({
      year: request.query.year,
      roundType: request.query.roundType || 'HEAT',
    });
    return reply.header('ETag', formatCatalogEtag(result.revision)).header('Cache-Control', 'no-cache').send(result);
  });

  const pastPaperFormSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['competitionId', 'paperRoundType', 'paperYear', 'title', 'price'],
    properties: {
      competitionId: { type: 'string', minLength: 1, maxLength: 80 },
      paperRoundType: { type: 'string', enum: ['HEAT', 'FINAL'] },
      paperYear: { anyOf: [{ type: 'integer' }, { type: 'string', maxLength: 16 }] },
      title: { type: 'string', minLength: 1, maxLength: 255 },
      detail: { type: 'string', maxLength: 255 },
      price: { anyOf: [{ type: 'number' }, { type: 'string', maxLength: 32 }] },
      expectedRevision: { type: 'integer', minimum: 1 },
    },
  };

  app.get('/api/admin/past-papers', { preHandler: requireAdmin }, async (request, reply) => {
    const result = await listAdminPastPapers();
    return reply.header('ETag', formatCatalogEtag(result.revision)).send(result);
  });
  app.post('/api/admin/past-papers', {
    preHandler: requireAdmin,
    schema: { body: pastPaperFormSchema },
  }, async (request, reply) => {
    const created = await createPastPaper(request.body, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.code(201).header('ETag', formatCatalogEtag(created.revision)).send(created);
  });
  app.patch('/api/admin/past-papers/:id', {
    preHandler: requireAdmin,
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 180 } } },
      body: pastPaperFormSchema,
    },
  }, async (request, reply) => {
    const updated = await updatePastPaper(request.params.id, request.body, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(updated.revision)).send(updated);
  });
  app.post('/api/admin/past-papers/:id/archive', {
    preHandler: requireAdmin,
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 180 } } },
      body: { type: ['object', 'null'], additionalProperties: false, properties: { expectedRevision: { type: 'integer', minimum: 1 } } },
    },
  }, async (request, reply) => {
    const archived = await archivePastPaper(request.params.id, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(archived.revision)).send(archived);
  });
  app.post('/api/admin/past-papers/:id/restore', {
    preHandler: requireAdmin,
    schema: {
      params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 180 } } },
      body: { type: ['object', 'null'], additionalProperties: false, properties: { expectedRevision: { type: 'integer', minimum: 1 } } },
    },
  }, async (request, reply) => {
    const restored = await restorePastPaper(request.params.id, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(restored.revision)).send(restored);
  });

  app.get('/api/admin/past-paper-sales', { preHandler: requireAdmin }, async (request, reply) => {
    const result = await listPastPaperSaleSettings();
    return reply.header('ETag', formatCatalogEtag(result.revision)).send(result);
  });
  app.put('/api/admin/past-paper-sales', {
    preHandler: requireAdmin,
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['academicYear', 'registrationRoundType', 'paperIds'],
        properties: {
          academicYear: { anyOf: [{ type: 'string', maxLength: 16 }, { type: 'integer' }] },
          registrationRoundType: { type: 'string', enum: ['HEAT', 'FINAL', 'FINAL_X'] },
          paperIds: { type: 'array', uniqueItems: true, maxItems: 500, items: { type: 'string', minLength: 1, maxLength: 180 } },
          expectedRevision: { type: 'integer', minimum: 1 },
        },
      },
    },
  }, async (request, reply) => {
    const saved = await savePastPaperSaleSettings(request.body, request.user.id, extractCatalogRevision(request, { required: true }));
    return reply.header('ETag', formatCatalogEtag(saved.revision)).send(saved);
  });
  app.post('/api/admin/past-paper-sales/copy-preview', {
    preHandler: requireAdmin,
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['sourceAcademicYear', 'targetAcademicYear', 'registrationRoundType'],
        properties: {
          sourceAcademicYear: { anyOf: [{ type: 'string', maxLength: 16 }, { type: 'integer' }] },
          targetAcademicYear: { anyOf: [{ type: 'string', maxLength: 16 }, { type: 'integer' }] },
          registrationRoundType: { type: 'string', enum: ['HEAT', 'FINAL', 'FINAL_X'] },
        },
      },
    },
  }, async (request) => previewCopyPastPaperSaleSettings(request.body));

  app.get('/api/admin/exams/:id/temp-links', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 120 } } },
  } }, async (request) => ({ links: await listTempRegistrationLinks(request.params.id) }));
  app.post('/api/admin/exams/:id/temp-links/preview', {
    onRequest:sensitiveNoStore, preHandler:requireAdmin,
    schema:{body:{type:'object',additionalProperties:false,required:['examNo'],properties:{
      examNo:{type:'string',minLength:1,maxLength:120},
    }}},
  }, async request => previewFinalInvite(getPool(),request.params.id,request.body.examNo));
  app.post('/api/admin/exams/:id/temp-links', { onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 120 } } },
    body: {
      type: 'object',
      additionalProperties: false,
      required: ['expiresAt'],
      properties: {
        recipientEmail: { type: 'string', format: 'email', maxLength: 255 },
        recipientName: { type: 'string', minLength: 1, maxLength: 160 },
        expiresAt: { type: 'string', minLength: 10, maxLength: 64 },
        sourceApplicationItemId: { type: ['string', 'null'], format: 'uuid' },
        examNo: { type: 'string', maxLength: 120 },
        sourceResultVersionId: { type:'string',format:'uuid' },
        sourceResultRightId: { type: ['string', 'null'], format: 'uuid' },
      },
    },
  } }, async (request, reply) => reply.code(201).send(await createTempRegistrationLink(request.params.id, request.body, request.user.id)));
  app.post('/api/admin/temp-links/:linkId/revoke', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['linkId'], properties: { linkId: { type: 'string', format: 'uuid' } } },
  } }, async (request) => ({ link: await revokeTempRegistrationLink(request.params.linkId, request.user.id) }));
  app.post('/api/temp-links/validate', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('temp-link-validate', 60), schema: {
    body: { type: 'object', additionalProperties: false, required: ['token'], properties: { token: { type: 'string', minLength: 20, maxLength: 128 } } },
  } }, async (request) => {
    const user = await currentUser(request).catch(() => null);
    return validateTempRegistrationLink(request.body.token, user ? { id: user.id, email: user.email, isAdmin: Boolean(user.is_admin) } : null);
  });

  const publicResultsQuerySchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      competitionId: { type: 'string', maxLength: 80 },
      year: { type: 'string', maxLength: 16 },
      roundType: { type: 'string', maxLength: 32 },
      grade: { type: 'string', maxLength: 120 },
      candidateNo: { type: 'string', maxLength: 80 },
      examRoundId: { type: 'string', maxLength: 220, pattern: '\\S' },
      q: { type: 'string', maxLength: 255 },
      limit: { type: 'integer', minimum: 1, maximum: 5000 },
      offset: { type: 'integer', minimum: 0, maximum: 100000 },
    },
  };
  app.get('/api/results', { schema: { querystring: publicResultsQuerySchema } }, async (request, reply) => {
    if (request.query.candidateNo !== undefined && (!request.query.candidateNo.trim() || !request.query.examRoundId)) {
      return reply.code(400).send({ error: 'กรุณาเลือกรายการสอบและกรอกเลขประจำตัวสอบ' });
    }
    if (request.query.candidateNo !== undefined) {
      const results = await listPublishedResults(request.query);
      return { results, total: results.length };
    }
    const [results, filters] = await Promise.all([
      listPublishedResults(request.query || {}),
      listPublishedResultFilters(),
    ]);
    return { results, total: results.length, filters };
  });
  app.get('/api/results/filters', async () => ({ filters: await listPublishedResultFilters() }));
  app.get('/api/admin/results', { preHandler: requireAdmin }, async (request) => ({ workflows: await listAdminResultWorkflows({ summary: request.query.summary === 'true' }) }));
  app.get('/api/applications/:id/results', { onRequest: sensitiveNoStore, preHandler: requireUser, schema: { params: idParams } },
    async (request) => ({ results: await listPublishedResults({ ownerId: request.user.id, applicationId: request.params.id }) }));
  app.get('/api/applications/mine/results', { onRequest: sensitiveNoStore, preHandler: requireUser },
    async (request) => ({ results: await listPublishedResults({ ownerId: request.user.id }) }));
  app.get('/api/admin/exams/:id/exam-numbers/preview', { onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 120 } } },
  } }, async (request) => getHeatExamNumberPreview(request.params.id));
  app.delete('/api/admin/exams/:id/exam-numbers/duplicates/:applicationId', {
    onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: {
      params: { type: 'object', required: ['id','applicationId'], properties: {
        id: { type: 'string', minLength: 1, maxLength: 120 }, applicationId: { type: 'string', format: 'uuid' },
      } },
      body: { type: 'object', additionalProperties: false, required: ['confirm','version'],
        properties: { confirm: { const: true }, version: { type: 'integer', minimum: 1 } } },
    },
  }, async request => removeHeatDuplicate(request.params.id, request.params.applicationId, request.body.version));
  app.post('/api/admin/exams/:id/exam-numbers', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 120 } } },
    body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: { const: true } } },
  } }, async (request) => generateExamNumbers(request.params.id, request.user.id));

  const resultRowSchema = { type: 'object', additionalProperties: false, required: ['candidateNo','grade','schoolName','candidateName','award'], properties: {
    candidateNo: { type: 'string', minLength: 1, maxLength: 80 }, examNumber: { type: 'string', maxLength: 80 },
    grade: { type: 'string', minLength: 1, maxLength: 120 }, schoolName: { type: 'string', minLength: 1, maxLength: 255 },
    candidateName: { type: 'string', minLength: 1, maxLength: 255 }, award: { type: 'string', minLength: 1, maxLength: 80 },
  } };
  const finalIdRowSchema = { type: 'object', additionalProperties: false, required: ['candidateNo','schoolName','candidateName'], properties: {
    applicationItemId: { type: 'string', format: 'uuid' },
    candidateNo: { type: 'string', minLength: 1, maxLength: 80 }, examNumber: { type: 'string', maxLength: 80 },
    grade: { type: 'string', minLength: 1, maxLength: 120 }, schoolName: { type: 'string', minLength: 1, maxLength: 255 },
    candidateName: { type: 'string', minLength: 1, maxLength: 255 },
  } };
  const resultRowsSchema = (row) => ({ type: 'array', minItems: 1, maxItems: 20000, items: row });
  const examIdParams = { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1, maxLength: 120 } } };
  app.get('/api/admin/exams/:id/final-ids/eligible-sources', { onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: { params: examIdParams } },
    async (request) => ({ applicationItemIds: await listEligibleFinalIdApplicationItems(request.params.id) }));
  app.post('/api/admin/exams/:id/results/draft', { preHandler: requireAdmin, schema: { params: examIdParams, body: { type: 'object', additionalProperties: false, required: ['fileName','rows'], properties: { fileName: { type: 'string', minLength: 1, maxLength: 255 }, rows: resultRowsSchema(resultRowSchema) } } } }, async (request) => ({ workflow: await importResultRows(request.params.id,request.body.fileName,request.body.rows,request.user.id) }));
  app.patch('/api/admin/result-import-rows/:id/resolve', { preHandler: requireAdmin, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } }, body: { type: 'object', additionalProperties: false, required: ['action'], properties: { action: { type: 'string', enum: ['confirm','use_application','manual_match'] }, applicationItemId: { type: 'string', format: 'uuid' } } } } }, async (request) => ({ workflow: await resolveResultImportRow(request.params.id,request.body.action,request.body.applicationItemId,request.user.id) }));
  app.post('/api/admin/exams/:id/results/publish', { preHandler: requireAdmin, schema: { params: examIdParams, body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: { const: true } } } } }, async (request) => publishResultBatch(request.params.id,request.user.id));

  registerResultDraftRoutes(app, requireAdmin);
  registerResultVersionRoutes(app, requireAdmin, syncRights, {
    previewRightsHook: previewRights,
    checkCutoverHook: checkCutover,
  });

  app.get('/api/admin/exams/:id/result-owners', {
    onRequest: sensitiveNoStore,
    preHandler: requireAdmin,
    schema: { params: examIdParams },
  }, async (request) => ({ owners: await listRoundOwnerBindings(request.params.id) }));

  app.get('/api/admin/result-owners/users', {
    onRequest: sensitiveNoStore,
    preHandler: requireAdmin,
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: { q: { type: 'string', maxLength: 160 } },
      },
    },
  }, async (request) => ({ users: await searchUsersForBinding(request.query?.q || '') }));

  app.post('/api/admin/result-owners', {
    onRequest: sensitiveNoStore,
    preHandler: requireAdmin,
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['examRoundId', 'personId', 'userId', 'reason'],
        properties: {
          examRoundId: { type: 'string', minLength: 1, maxLength: 120 },
          personId: { type: 'string', format: 'uuid' },
          userId: { type: 'string', format: 'uuid' },
          reason: { type: 'string', minLength: 1, maxLength: 500 },
          applicationItemId: { type: ['string', 'null'], format: 'uuid' },
          queueMail: { type: 'boolean' },
        },
      },
    },
  }, async (request, reply) => {
    const binding = await bindResultOwnerTransaction({
      ...request.body,
      actorId: request.user.id,
    });
    return reply.code(201).send({ binding });
  });

  app.get('/api/admin/final-ids', { preHandler: requireAdmin, schema: { querystring: { type: 'object', additionalProperties: false, properties: { roundId: { type: 'string', maxLength: 120 } } } } }, async (request) => ({ workflow: await getFinalIdImport(request.query?.roundId) }));
  app.post('/api/admin/exams/:id/final-ids/draft', { preHandler: requireAdmin, schema: { params: examIdParams, body: { type: 'object', additionalProperties: false, required: ['fileName','rows'], properties: { fileName: { type: 'string', minLength: 1, maxLength: 255 }, rows: resultRowsSchema(finalIdRowSchema) } } } }, async (request) => ({ workflow: await importFinalIds(request.params.id,request.body.fileName,request.body.rows,request.user.id) }));
  app.patch('/api/admin/final-id-import-rows/:id/resolve', { preHandler: requireAdmin, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } }, body: { type: 'object', additionalProperties: false, required: ['action'], properties: { action: { type: 'string', enum: ['confirm','use_application','manual_match'] }, applicationItemId: { type: 'string', format: 'uuid' } } } } }, async (request) => ({ workflow: await resolveFinalIdImportRow(request.params.id,request.body.action,request.body.applicationItemId,request.user.id) }));
  app.post('/api/admin/exams/:id/final-ids/apply', { preHandler: requireAdmin, schema: { params: examIdParams, body: { type: 'object', additionalProperties: false, required: ['confirm'], properties: { confirm: { const: true } } } } }, async (request) => applyFinalIds(request.params.id,request.user.id));

  const certificatePhotoSchema = { type: 'object', additionalProperties: false, required: ['fileName','mimeType','dataBase64'], properties: {
    fileName: { type: 'string', minLength: 1, maxLength: 255 }, mimeType: { type: 'string', enum: ['image/jpeg','image/png','image/webp'] }, dataBase64: { type: 'string', minLength: 1, maxLength: 14_000_000 },
  } };
  app.post('/api/applications/:id/certificate-photo', { onRequest: largeEditHooks, preHandler: requireUser, schema: { params: idParams, body: certificatePhotoSchema } }, async (request) => uploadCertificatePhoto(request.params.id,request.body,request.user.id,request.user.email,request.user.is_admin));
  app.delete('/api/applications/:id/certificate-photo', { preHandler: requireUser, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } } }, async (request) => removeCertificatePhoto(request.params.id,request.user.id,request.user.email,request.user.is_admin));
  app.get('/api/certificate-photos/:itemId', { preHandler: requireUser, schema: { params: { type: 'object', required: ['itemId'], properties: { itemId: { type: 'string', format: 'uuid' } } } } }, async (request,reply) => {
    const photo = await downloadCertificatePhoto(request.params.itemId,request.user.id,request.user.email,request.user.is_admin);
    const encodedName = encodeURIComponent(photo.fileName).replace(/['()*]/g,(character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    return reply.header('Content-Type',photo.mimeType).header('Content-Disposition',`inline; filename="certificate-photo"; filename*=UTF-8''${encodedName}`).header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff').send(photo.content);
  });

  const replacementTokenSchema = { type: 'string', minLength: 32, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' };
  const idempotencyHeaders = { type: 'object', properties: { 'idempotency-key': { type: 'string', format: 'uuid' } }, required: staged ? ['idempotency-key'] : [] };
  const fileReferenceSchema = { type: 'object', additionalProperties: false, required: ['uploadId'], properties: { uploadId: { type: 'string', format: 'uuid' } } };
  const slipSchema = { type: 'object', additionalProperties: false, required: ['fileName', 'mimeType', 'dataBase64'], properties: {
    fileName: { type: 'string', minLength: 1, maxLength: 255 }, mimeType: { type: 'string', enum: ['application/pdf', 'image/jpeg', 'image/png'] }, dataBase64: { type: 'string', minLength: 1, maxLength: 14_000_000 },
  } };
  const submissionSlipSchema = staged ? fileReferenceSchema : slipSchema;
  app.post('/api/slip-replacements/validate', { onRequest: sensitiveNoStore, schema: { body: { type: 'object', additionalProperties: false, required: ['token'], properties: { token: replacementTokenSchema } } } }, async (request) => getSlipReplacementStatus(request.body.token));
  app.post('/api/slip-replacements/submit', { onRequest: submissionHooks, bodyLimit: staged ? 4096 : 16 * 1024 * 1024,
    schema: { headers: idempotencyHeaders, body: { type: 'object', additionalProperties: false, required: ['token','slip'],
      properties: { token: replacementTokenSchema, slip: submissionSlipSchema } } },
  }, async (request) => replacePaymentSlip(request.body.token, request.body.slip, request.headers['idempotency-key']));

  app.get('/api/admin/google-workspace/status', { preHandler: requireAdmin }, async () => googleWorkspaceStatus());
  app.post('/api/admin/google-workspace/disconnect', { onRequest: sensitiveNoStore, preHandler: requireAdmin }, async (request) => {
    const status = await disconnectGoogleWorkspace();
    request.log.info({ adminUserId: request.user.id }, 'Google Workspace account disconnected');
    return status;
  });
  app.post('/api/admin/google-workspace/connect', { onRequest: sensitiveNoStore, preHandler: requireAdmin }, async (request) => ({ authorizationUrl: await createGoogleWorkspaceAuthorizationUrl(request.user.id) }));
  app.get('/api/admin/google-workspace/callback', { onRequest: sensitiveNoStore, preHandler: requireAdmin }, async (request, reply) => {
    if (request.query?.error) return reply.code(400).send({ error: 'Google account authorization was cancelled' });
    const connection = await completeGoogleWorkspaceAuthorization(request.user.id, request.query?.code, request.query?.state);
    request.log.info({ accountEmail: connection.email }, 'Google Workspace account connected');
    return reply.redirect('/portal-admin/integrations/sheets');
  });
  app.post('/api/admin/google-workspace/initialize-drive', { preHandler: requireAdmin }, async () => initializeGoogleDriveFolders());
  app.post('/api/admin/google-workspace/organize-payment-slips', { preHandler: requireAdmin }, async () => organizeExistingGoogleDrivePaymentSlips());
  app.get('/api/admin/integrations/status', { preHandler: requireAdmin }, async () => ({ workspace: await googleWorkspaceStatus(), queue: await integrationQueueStatus(), copies: await copyOverview() }));
  app.post('/api/admin/integrations/sheets/check', { preHandler: requireAdmin, onRequest: sensitiveNoStore,
    schema: {body:{type:'object', additionalProperties:false, properties:{
      year:{type:'string',maxLength:30},competition:{type:'string',maxLength:80},repair:{type:'boolean'}
    }}}
  }, async request => checkApplicationCopies(request.body));
  app.post('/api/admin/integrations/sheets/sync', { preHandler: requireAdmin }, async () => {
    const result = await getPool().query(`SELECT ai.id AS application_item_id,a.version FROM application_items ai
      JOIN applications a ON a.id=ai.application_id WHERE a.status='approved' AND a.deleted_at IS NULL ORDER BY a.approved_at,a.id,ai.id`);
    await transaction(async (client) => {
      const batchKey = Date.now();
      for (const row of result.rows) {
        await enqueueIntegrationJob(client, 'sheets.sync_item', { applicationItemId: row.application_item_id }, `sheets-manual:${batchKey}:${row.application_item_id}:v${row.version}`);
      }
    });
    return { queued: result.rowCount };
  });
  app.get('/api/admin/mock-sheets/history', { preHandler: requireAdmin }, async (request, reply) => {
    const { year, kind } = request.query;
    if (typeof year !== 'string' || !['mock','papers'].includes(kind)) return reply.code(400).send({ error: 'Invalid delivery scope' });
    return { history: await deliveryHistory(year, kind) };
  });
  app.post('/api/admin/mock-sheets/add', { preHandler: requireAdmin, schema: { body: {
    type: 'object', additionalProperties: false, required: ['year', 'startDate', 'endDate'], properties: {
      year: { type: 'string', minLength: 1, maxLength: 30 },
      competition: { type: 'string', minLength: 1, maxLength: 80 },
      registeredCompetition: { type: 'string', minLength: 1, maxLength: 80 },
      kind: { type: 'string', enum: ['mock','papers'] },
      approvedOnly: { type: 'boolean' },
      statusFilter: { type: 'string', enum: ['all', 'approved', 'pending'] },
      source: { type: 'string', enum: ['all', 'individual', 'school'] },
      round: { type: 'string', enum: ['HEAT','FINAL','FINAL_X'] },
      paperRound: { type: 'string', enum: ['HEAT','FINAL'] },
      paperYear: { type: 'string', maxLength: 8 },
      paperId: { type: 'string', maxLength: 180 },
      paper: { type: 'string', maxLength: 2000 },
      grade: { type: 'string', minLength: 1, maxLength: 120 },
      search: { type: 'string', maxLength: 160 },
      startDate: { type: 'string', format: 'date' },
      endDate: { type: 'string', format: 'date' },
    },
  } } }, async (request, reply) => {
    if (request.body.startDate > request.body.endDate) return reply.code(400).send({ error: 'วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด' });
    return addFilteredApplicationsToMockSheet(request.body, request.user.id);
  });
  app.post('/api/admin/integration-jobs/:id/retry', { preHandler: requireAdmin, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', pattern: '^[1-9][0-9]*$' } } } } }, async (request, reply) => {
    const retried = await retryIntegrationJob(request.params.id, request.user.id);
    if (!retried) return reply.code(404).send({ error: 'Failed integration job not found' });
    return { job: retried };
  });

  const finalBookingItemProperties = {
    packageCode: {type:'string',enum:['onsite','onsite_ceremony','online']},shirtSize:{type:'string',enum:[...FINAL_SHIRT_SIZES]},
    guests:{type:'array',maxItems:4,items:{type:'object',additionalProperties:false,required:['firstNameEn','lastNameEn','shirtSize'],properties:{firstNameEn:{type:'string',minLength:1,maxLength:120},lastNameEn:{type:'string',minLength:1,maxLength:120},shirtSize:{type:'string',enum:[...FINAL_SHIRT_SIZES]}}}},
  };
  const finalPackagePriceSchema = { type: 'object', additionalProperties: false, properties: { onsite: { type: ['number', 'null'], minimum: 0 }, onsite_ceremony: { type: ['number', 'null'], minimum: 0 }, online: { type: ['number', 'null'], minimum: 0 } } };
  const candidateSchema = {
    type: 'object', additionalProperties: false, required: ['applicant', 'items'], properties: {
      applicant: { type: 'object', additionalProperties: false, required: ['firstNameEn', 'lastNameEn', 'dateOfBirth', 'schoolName', 'contactEmail', 'contactPhone'], properties: {
        firstNameEn: { type: 'string', minLength: 1, maxLength: 120 }, middleNameEn: { type: 'string', maxLength: 120 }, lastNameEn: { type: 'string', minLength: 1, maxLength: 120 },
        firstNameTh: { type: 'string', maxLength: 120 }, lastNameTh: { type: 'string', maxLength: 120 }, gender: { type: 'string', maxLength: 40 }, certificateSchoolName: { type: 'string', maxLength: 255 }, dateOfBirth: { type: 'string', format: 'date' },
        schoolName: { type: 'string', minLength: 1, maxLength: 255 }, contactEmail: { type: 'string', format: 'registration-email' }, contactPhone: { type: 'string', pattern: REGISTRATION_PHONE_PATTERN.source },
        address: { type: 'object', additionalProperties: { type: 'string' }, maxProperties: 20 },
      } },
      items: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', additionalProperties: false, required: ['roundId', 'gradeId', 'format'], properties: {
        roundId: { type: 'string', minLength: 1 }, gradeId: { type: 'string', minLength: 1 }, format: { type: 'string', enum: ['paper', 'online'] }, centerId: { type: 'string', minLength: 1 }, examEmail: { type: 'string', format: 'registration-email' },
        ...finalBookingItemProperties,
      } } },
      pastPaperIds: { type: 'array', maxItems: 50, uniqueItems: true, items: { type: 'string' } },
      expectedPastPaperPrices: { type: 'object', additionalProperties: { type: 'number', minimum: 0 }, maxProperties: 50 },
      templatePublicationOptOut: { type: 'boolean' },
      marketingConsent: { type: 'boolean' }, sourceHeatApplicationId: { type: 'string', format: 'uuid' },
      sourceApplicationItemId: { type: 'string', format: 'uuid' },
      sourceResultRightId: { type: 'string', format: 'uuid' },
      sourceResultVersionId: { type: 'string', format: 'uuid' },
      sourceIdentity: { type:'object', additionalProperties:false, required:['examNo','candidateName'], properties:{
        examNo:{type:'string',minLength:1,maxLength:120}, candidateName:{type:'string',minLength:1,maxLength:255},
      } },
      certificatePhoto: certificatePhotoSchema,
      tempLinkToken: { type: 'string', minLength: 20, maxLength: 128 },
    },
  };

  const submissionCandidateSchema = { ...candidateSchema, properties: {
    ...candidateSchema.properties, certificatePhoto: staged ? fileReferenceSchema : certificatePhotoSchema,
  } };
  const individualSubmissionSchema = { ...candidateSchema, required: [...candidateSchema.required, 'slip'], properties: {
    ...submissionCandidateSchema.properties, source: { type: 'string', enum: ['self', 'guest', 'final'] }, slip: submissionSlipSchema,
    registrationDraftKey,
  } };
  const schoolSubmissionSchema = { type: 'object', additionalProperties: false, required: ['source', 'applicants', 'slip'], properties: {
    groupName: { type: 'string', maxLength: 120 },
    schoolName: { type: 'string', minLength: 1, maxLength: 255 }, source: { type: 'string', enum: ['manual', 'excel'] },
    applicants: { type: 'array', minItems: 1, maxItems: 100, items: submissionCandidateSchema }, slip: submissionSlipSchema,
    registrationDraftKey,
  } };

  app.get('/api/applications/mine', { onRequest: sensitiveNoStore, preHandler: requireUser }, async (request) => ({ applications: await listMyApplications(request.user.id) }));
  const draftParams = { type: 'object', required: ['key'], properties: { key: registrationDraftKey } };
  app.get('/api/registration-drafts/:key', { onRequest: sensitiveNoStore, preHandler: requireUser, schema: { params: draftParams } },
    async (request) => ({ draft: await loadRegistrationDraft(request.user.id, request.params.key) }));
  const draftPhotoSchema = { ...certificatePhotoSchema, required: ['uploadId', 'fileName', 'mimeType'], properties: {
    ...fileReferenceSchema.properties,
    fileName: certificatePhotoSchema.properties.fileName,
    mimeType: certificatePhotoSchema.properties.mimeType,
  } };
  app.post('/api/registration-drafts/:key/photos', {
    onRequest: sensitiveNoStore, preHandler: requireUser, bodyLimit: 4096,
    schema: { params: draftParams, body: fileReferenceSchema },
  }, async (request, reply) => {
    if (!staged) return reply.code(503).send({ error: 'ระบบอัปโหลดรูปสำหรับฉบับร่างยังไม่พร้อม' });
    const photo = await pinSchoolDraftPhoto(request.user.id, request.params.key, request.body.uploadId);
    return reply.code(201).send({ photo });
  });
  const draftPhotoParams = { ...draftParams, required: ['key', 'uploadId'], properties: {
    ...draftParams.properties, ...fileReferenceSchema.properties,
  } };
  app.get('/api/registration-drafts/:key/photos/:uploadId', {
    onRequest: sensitiveNoStore, preHandler: requireUser, schema: { params: draftPhotoParams },
  }, async (request, reply) => {
    const { key, uploadId } = request.params;
    const photo = await readSchoolDraftPhoto(request.user.id, key, uploadId);
    return reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff')
      .type(photo.mimeType).send(photo.bytes);
  });
  app.put('/api/registration-drafts/:key', {
    onRequest: largeEditHooks, preHandler: requireUser, bodyLimit: (staged ? 16 : 64) * 1024 * 1024,
    schema: { params: draftParams, body: registrationDraftBody(certificatePhotoSchema, staged ? draftPhotoSchema : certificatePhotoSchema) },
  }, async (request, reply) => {
    const { snapshot } = request.body;
    if (request.params.key.startsWith("final:") && snapshot.applicationSource === "school") {
      return reply.code(400).send({ error: "รอบ FINAL สมัครได้เฉพาะรายบุคคล" });
    }
    if (snapshot.certificatePhoto) await parseCertificatePhoto(snapshot.certificatePhoto);
    for (const applicant of snapshot.schoolBatch.applicants || []) {
      if (applicant.certificatePhoto?.dataBase64) await parseCertificatePhoto(applicant.certificatePhoto);
    }
    const draft = await saveRegistrationDraft(request.user.id, request.params.key, request.body);
    if (!draft) return reply.code(409).send({ error: 'ฉบับร่างหมดอายุหรือมีการแก้ไขจากแท็บอื่น กรุณาเปิดฟอร์มใหม่' });
    return { draft };
  });
  app.post('/api/application-drafts', { preHandler: requireUser, schema: { body: candidateSchema } }, async (request, reply) => reply.code(201).send({ application: await createIndividualDraft(request.body, request.user.id) }));
  app.post('/api/school-batch-drafts', { preHandler: requireUser, schema: { body: { type: 'object', additionalProperties: false, required: ['source', 'applicants'], properties: {
    groupName: { type: 'string', maxLength: 120 },
    schoolName: { type: 'string', minLength: 1, maxLength: 255 }, source: { type: 'string', enum: ['manual', 'excel'] },
    applicants: { type: 'array', minItems: 1, maxItems: 100, items: candidateSchema },
  } } } }, async (request, reply) => reply.code(201).send({ batch: await createSchoolDraft(request.body, request.user.id, request.user.email) }));

  if (staged) {
    let registrationWorker;
    app.addHook('onListen', async () => { registrationWorker = startRegistrationWorker(app.log); });
    app.addHook('onClose', async () => { await registrationWorker?.stop(); });
    const queueRegistration = (kind) => async (request, reply) => {
      for (const candidate of request.body.applicants || [request.body]) {
        checkEnglishNames(candidate.applicant);
        for (const item of candidate.items) for (const guest of item.guests || []) checkEnglishNames(guest);
      }
      const receipt = await enqueueRegistration(kind, request.user, request.headers['idempotency-key'],
        request.body, kind === 'individual' ? finalGrantTokenFromRequest(request) : null);
      registrationWorker?.wake();
      return reply.code(202).send({ receipt });
    };
    app.post('/api/applications/submit/queue', { bodyLimit: 64 * 1024, preHandler: requireUser,
      schema: { headers: idempotencyHeaders, body: individualSubmissionSchema } }, queueRegistration('individual'));
    app.post('/api/school-batches/submit/queue', { bodyLimit: 1024 * 1024, preHandler: requireUser,
      schema: { headers: idempotencyHeaders, body: schoolSubmissionSchema } }, queueRegistration('school'));
    app.get('/api/registration-queue/:id', { onRequest: sensitiveNoStore, preHandler: requireUser, schema: { params: idParams } },
      async (request) => ({ receipt: await registrationQueueStatus(request.user.id, request.params.id) }));
  }

  app.post('/api/applications/submit', { onRequest: submissionHooks, bodyLimit: staged ? 64 * 1024 : 32 * 1024 * 1024,
    preHandler: requireUser, schema: { headers: idempotencyHeaders, body: individualSubmissionSchema } }, async (request, reply) => reply.code(201).send({
    application: await submitIndividualApplication(request.body, request.user.id, finalGrantTokenFromRequest(request), {
      userEmail: request.user.email, isAdmin: Boolean(request.user.is_admin), requestId: request.headers['idempotency-key'],
    }),
  }));
  app.post('/api/school-batches/submit', { onRequest: submissionHooks, bodyLimit: staged ? 1024 * 1024 : 64 * 1024 * 1024,
    preHandler: requireUser, schema: { headers: idempotencyHeaders, body: schoolSubmissionSchema },
  }, async (request, reply) => reply.code(201).send({
    batch: await submitSchoolBatch(request.body, request.user.id, request.user.email, request.headers['idempotency-key']),
  }));
  const editProfileSchema = { type: 'object', additionalProperties: false, required: ['firstNameEn','middleNameEn','lastNameEn','schoolName','contactEmail','contactPhone','address'], properties: {
      templatePublicationOptOut: { type: 'boolean' },
      certificateSchoolName: { type: 'string', maxLength: 255 },
      firstNameEn: { type: 'string', minLength: 1, maxLength: 120 }, middleNameEn: { type: 'string', maxLength: 120 }, lastNameEn: { type: 'string', minLength: 1, maxLength: 120 },
      firstNameTh: { type: 'string', maxLength: 120 }, lastNameTh: { type: 'string', maxLength: 120 },
      schoolName: { type: 'string', minLength: 1, maxLength: 255 }, contactEmail: { type: 'string', format: 'registration-email' }, contactPhone: { type: 'string', minLength: 8, maxLength: 30 },
      address: { type: 'object', additionalProperties: { type: 'string', maxLength: 255 }, maxProperties: 20 },
    } };
  const editIdentitySchema = { type: 'object', additionalProperties: false, required: ['accessToken'], properties: {
    accessToken: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  } };
  app.patch('/api/applications/:id/profile', { preHandler: requireUser,
    schema: { params: idParams, body: editProfileSchema },
  }, async (request) => ({ application: await updateOwnedApplicationProfile(request.params.id, request.body, request.user.id) }));
  app.patch('/api/public/applications/:id/profile', { onRequest: sensitiveNoStore, preHandler: publicLookupRateLimit('edit-save', 120, 30), schema: {
    params: idParams,
    body: { type: 'object', additionalProperties: false, required: ['identity','profile'], properties: {
      identity: editIdentitySchema, profile: editProfileSchema,
    } },
  } }, async (request) => {
    const { identity, profile } = request.body;
    const { application, ...updated } = await updatePublicApplicationProfile(request.params.id, profile, identity);
    return { updated, application };
  });

  const publicPhotoLimit = publicLookupRateLimit('edit-photo', 120, 12);
  app.post('/api/public/applications/:id/certificate-photo', {
    onRequest: largeEditHooks, preHandler: publicPhotoLimit,
    schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['identity', 'photo'],
      properties: { identity: editIdentitySchema, photo: certificatePhotoSchema } } },
  }, request => uploadCertificatePhoto(request.params.id, request.body.photo, null, null, false, request.body.identity));
  app.delete('/api/public/applications/:id/certificate-photo', {
    onRequest: sensitiveNoStore, preHandler: publicPhotoLimit,
    schema: { params: idParams, body: { type: 'object', additionalProperties: false, required: ['identity'],
      properties: { identity: editIdentitySchema } } },
  }, request => removeCertificatePhoto(request.params.id, null, null, false, request.body.identity));

  app.get('/api/admin/registration-queue/:id', {
    onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: { params: idParams },
  }, async (request) => adminRegistrationStatus(request.params.id));

  app.get('/api/admin/applications', { preHandler: requireAdmin }, async () => ({ applications: await listAllApplications() }));
  registerApplicationReviewEvents(app);
  app.get('/api/admin/applications/queue', { onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: { querystring: adminReviewQueueQuerySchema } },
    async (request) => listAdminReviewQueue(request.query));
  app.get('/api/admin/applications/:id', { onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: { params: idParams } },
    async (request, reply) => {
      const application = await getAdminApplication(request.params.id);
      return application ? { application } : reply.code(404).send({ error: 'ไม่พบใบสมัคร' });
    });
  app.post('/api/admin/applications/:id/slip-link', {
    onRequest: sensitiveNoStore, preHandler: requireAdmin,
    schema: {
      params: idParams,
      body: { type: 'object', additionalProperties: false, required: ['paymentId'],
        properties: { paymentId: { type: 'string', format: 'uuid' } } },
    },
  }, async (request) => createAdminSlipLink(request.params.id, request.body.paymentId, request.user.id));
  app.get('/api/admin/applications/:id/slip-history', { onRequest: sensitiveNoStore, preHandler: requireAdmin, schema: { params: idParams } },
    async (request) => ({ history: await listSlipIssueHistory(request.params.id) }));
  app.get('/api/admin/applications/:id/notes', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    querystring: { type: 'object', additionalProperties: false, properties: { includeHistory: { type: 'boolean' } } },
  } }, async (request) => listApplicationAdminNotes(request.params.id, { includeHistory: request.query.includeHistory === true }));
  app.post('/api/admin/applications/:id/notes', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', additionalProperties: false, required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } } },
  } }, async (request, reply) => reply.code(201).send({ note: await createApplicationAdminNote(request.params.id, request.body.body, request.user.id) }));
  app.patch('/api/admin/applications/:id/notes/:noteId', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id','noteId'], properties: { id: { type: 'string', format: 'uuid' }, noteId: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', additionalProperties: false, required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } } },
  } }, async (request) => ({ note: await updateApplicationAdminNote(request.params.id, request.params.noteId, request.body.body, request.user.id) }));
  app.delete('/api/admin/applications/:id/notes/:noteId', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id','noteId'], properties: { id: { type: 'string', format: 'uuid' }, noteId: { type: 'string', format: 'uuid' } } },
  } }, async (request, reply) => {
    await deleteApplicationAdminNote(request.params.id, request.params.noteId, request.user.id);
    return reply.code(204).send();
  });
  app.patch('/api/admin/applications/:id', { onRequest: largeEditHooks, preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', additionalProperties: false, required: ['profile','items'], properties: {
      profile: { type: 'object', additionalProperties: false, required: ['firstNameEn','lastNameEn','schoolName','contactEmail','contactPhone','address'], properties: {
        firstNameEn: { type: 'string', minLength: 1, maxLength: 120 }, middleNameEn: { type: 'string', maxLength: 120 },
        firstNameTh: { type: 'string', maxLength: 120 }, lastNameTh: { type: 'string', maxLength: 120 },
        lastNameEn: { type: 'string', minLength: 1, maxLength: 120 }, schoolName: { type: 'string', minLength: 1, maxLength: 255 },
        contactEmail: { type: 'string', format: 'registration-email', maxLength: 255 }, contactPhone: { type: 'string', minLength: 4, maxLength: 30 },
        address: { type: 'object', additionalProperties: { type: 'string', maxLength: 255 }, maxProperties: 20 },
      } },
      items: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'object', additionalProperties: false,
        required: ['roundId','gradeId','format'], properties: {
          applicationItemId: { type: ['string','null'], format: 'uuid' }, roundId: { type: 'string', minLength: 1, maxLength: 180 },
          gradeId: { type: 'string', minLength: 1, maxLength: 180 }, format: { type: 'string', enum: ['paper','online'] },
          centerId: { type: 'string', minLength: 1, maxLength: 180 }, examEmail: { type: 'string', maxLength: 255 },
          ...finalBookingItemProperties,
        } } },
      paymentSlip: slipSchema,
    } },
  } }, async (request) => ({ result: await updateAdminApplication(request.params.id, request.body, request.user.id) }));
  app.get('/api/admin/payment-slips/:id', { preHandler: requireAdmin, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } } }, async (request, reply) => {
    const slip = await loadAdminPaymentSlip(request.params.id, request.user.id);
    if (!slip) return reply.code(404).send({ error: 'Payment slip is not available' });
    const asciiName = slip.fileName.replace(/[^\x20-\x7e]|["\\]/g, '_').slice(0, 160) || 'payment-slip';
    const encodedName = encodeURIComponent(slip.fileName).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    return reply.header('Content-Type', slip.mimeType)
      .header('Content-Disposition', `inline; filename="${asciiName}"; filename*=UTF-8''${encodedName}`)
      .header('Cache-Control', 'private, no-store')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Payment-Id', slip.paymentId)
      .header('X-Payment-Slip-Id', slip.id)
      .header('X-Payment-Slip-Version', String(slip.version))
      .send(slip.content);
  });
  app.post('/api/admin/payment-slips/:id/confirm-inspection', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', additionalProperties: false, required: ['paymentId', 'slipVersion'], properties: {
      paymentId: { type: 'string', format: 'uuid' },
      slipVersion: { type: 'integer', minimum: 1 },
    } },
  } }, async (request) => confirmAdminPaymentSlipInspection(request.params.id, request.body, request.user.id));
  app.patch('/api/admin/applications/:id/review', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', additionalProperties: false, required: ['decision'], properties: {
      decision: { type: 'string', enum: ['approve', 'slip_issue', 'reject'] },
      reason: { type: 'string', maxLength: 240 },
      paymentId: { type: 'string', format: 'uuid' },
      slipId: { type: 'string', format: 'uuid' },
      slipVersion: { type: 'integer', minimum: 1 },
    } },
  } }, async (request) => reviewApplication(request.params.id, request.body, request.user.id));

  app.delete('/api/admin/applications/:id', { preHandler: requireAdmin, schema: {
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: ['object', 'null'], additionalProperties: false, properties: { reason: { type: 'string', maxLength: 240 } } },
  } }, async (request) => deleteAdminApplication(request.params.id, request.user.id, request.body?.reason || ''));

  app.patch('/api/admin/exams/:id', { preHandler: requireAdmin, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1 } } }, body: { type: 'object', additionalProperties: false, minProperties: 1, properties: { expectedRevision: { type: 'integer', minimum: 1 }, action: { type: 'string', enum: ['save_draft', 'confirm_schedule', 'open_now', 'close_now', 'reopen'] }, title: { type: 'string', minLength: 1 }, openDate: { type: ['string','null'], format: 'date' }, closeDate: { type: ['string','null'], format: 'date' }, editCloseDate: { type: ['string','null'], format: 'date' }, examDate: { type: ['string','null'], format: 'date' }, finalConfirmCloseDate: { type: ['string','null'], format: 'date' }, examStartTime: { type: ['string','null'], pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }, examEndTime: { type: ['string','null'], pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' }, venueName: { type: ['string','null'], maxLength: 255 }, scheduleConfirmed: { type: 'boolean' }, manualOpenOverride: { type: 'boolean' }, manualClosed: { type: 'boolean' }, finalManuallyClosed: { type: 'boolean' }, isOpen: { type: 'boolean' }, accent: { type: ['string','null'] }, logoDataUrl: { type: 'string', maxLength: 7000000 }, description: { type: 'string' }, packagePrices: finalPackagePriceSchema, guestPrice: { type: ['number','null'], minimum: 0 }, prices: { type: 'object', additionalProperties: false, properties: { paperBased: { type: 'number', minimum: 0 }, onlineExam: { type: 'number', minimum: 0 } } }, gradeOptions: { type: 'array', uniqueItems: true, items: { type: 'string' } }, centerIds: { type: 'array', uniqueItems: true, items: { type: 'string' } } } } } }, async (request, reply) => {
    const { expectedRevision: _ignored, ...patch } = request.body;
    const updated = await updateExamRound(request.params.id, patch, request.user.id, extractCatalogRevision(request, { required: true }));
    if (!updated) return reply.code(404).send({ error: 'Exam round not found' });
    return reply.header('ETag', formatCatalogEtag(updated.revision)).send({
      exam: updated.exam,
      exams: updated.exams,
      competitions: updated.competitions,
      revision: updated.revision,
    });
  });
  app.delete('/api/admin/exams/:id', { preHandler: requireAdmin, schema: { params: { type: 'object', required: ['id'], properties: { id: { type: 'string', minLength: 1 } } } } }, async (request, reply) => {
    const archived = await archiveExamRound(request.params.id, request.user.id, extractCatalogRevision(request, { required: true }));
    if (!archived) return reply.code(404).send({ error: 'Exam round not found' });
    return reply.header('ETag', formatCatalogEtag(archived.revision)).send({ ok: true, revision: archived.revision });
  });

  const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  if (existsSync(join(distDir, 'index.html'))) {
    app.register(fastifyStatic, { root: distDir, prefix: '/', setHeaders(reply, path) {
      if (/[-.][a-zA-Z0-9_-]{8}\.woff2$/.test(path)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    } });
    app.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });
      const location = new URL(request.url, 'http://localhost');
      const status = isKnownSpaLocation(location) ? 200 : 404;
      const isTokenBearingPage = location.pathname.startsWith('/slip-replacement')
        || location.pathname.startsWith('/slip-upload')
        || location.searchParams.has('token')
        || location.searchParams.has('invite');
      if (isTokenBearingPage) {
        const html = await readFile(join(distDir, 'index.html'));
        return reply
          .code(status)
          .header('Cache-Control', 'no-store')
          .header('Referrer-Policy', 'no-referrer')
          .type('text/html; charset=utf-8')
          .send(html);
      }
      return reply.code(status).type('text/html').sendFile('index.html');
    });
  }

  return app;
}

export const app = buildApp();
