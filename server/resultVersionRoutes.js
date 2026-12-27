import { getPool } from './db.js';
import {
  buildDraftSummary,
  cloneVersionToDraft,
  listVersionsForRound,
  loadPublishedVersion,
  publishVersion,
} from './resultVersions.js';

const noStore = (_req, reply, done) => {
  reply.header('Cache-Control', 'no-store');
  done();
};

const uuidParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
};

export function registerResultVersionRoutes(
  app,
  requireAdmin,
  syncHook,
  { previewRightsHook = null, checkCutoverHook = null } = {},
) {
  app.get('/api/admin/result-drafts/:id/summary', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: { params: uuidParams },
  }, async (request) => buildDraftSummary(getPool(), request.params.id, {
    previewRightsHook,
    checkCutoverHook,
  }));

  app.post('/api/admin/result-drafts/:id/publish', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      params: uuidParams,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['revision', 'confirm'],
        properties: {
          revision: { type: 'integer', minimum: 1 },
          confirm: { const: true },
          reason: { type: 'string', maxLength: 500 },
          ack: {
            type: 'array',
            maxItems: 5000,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['rightId', 'reason'],
              properties: {
                rightId: { type: 'string', format: 'uuid' },
                reason: { type: 'string', minLength: 1, maxLength: 500 },
              },
            },
          },
        },
      },
    },
  }, async (request) => {
    const version = await publishVersion(
      {
        draftId: request.params.id,
        revision: request.body.revision,
        actorId: request.user.id,
        reason: request.body.reason || '',
        confirm: request.body.confirm,
        ack: request.body.ack || [],
      },
      syncHook,
      { checkCutoverHook },
    );
    return { published: true, version };
  });

  app.get('/api/admin/exams/:id/result-versions', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', minLength: 1, maxLength: 120 } },
      },
    },
  }, async (request) => listVersionsForRound(request.params.id));

  app.get('/api/admin/result-versions/:id', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: { params: uuidParams },
  }, async (request, reply) => {
    const version = await loadPublishedVersion(getPool(), request.params.id);
    if (!version) return reply.code(404).send({ error: 'ไม่พบเวอร์ชันผลสอบ' });
    return { version };
  });

  app.post('/api/admin/result-versions/:id/clone', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: { params: uuidParams },
  }, async (request, reply) => {
    const cloned = await cloneVersionToDraft(request.params.id, request.user.id);
    return reply.code(201).send(cloned);
  });
}
