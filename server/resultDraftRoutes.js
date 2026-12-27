import {
  MAX_PART_BYTES,
  MAX_PART_ROWS,
  completeDraftUpload,
  createResultDraft,
  getColumnTemplate,
  getDraftWithReview,
  getLatestDraftForRound,
  patchDraftDecisions,
  putDraftPart,
  saveColumnTemplate,
} from './resultDrafts.js';
import { resultModeFor } from './resultMode.js';

const noStore = (_req, reply, done) => {
  reply.header('Cache-Control', 'no-store');
  done();
};

const uuidParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
};

const fileMetaSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    fileName: { type: 'string', maxLength: 255 },
    sheetName: { type: 'string', maxLength: 120 },
    rowCount: { type: 'integer', minimum: 0, maximum: 20000 },
    expectedRows: { type: 'integer', minimum: 0, maximum: 20000 },
    mapping: { type: 'object', additionalProperties: { type: 'string', maxLength: 120 }, maxProperties: 12 },
  },
};

export function registerResultDraftRoutes(app, requireAdmin) {
  app.get('/api/admin/result-mode', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: { roundId: { type: 'string', maxLength: 120 } },
      },
    },
  }, async (request) => ({
    mode: resultModeFor(request.query?.roundId || null),
  }));

  app.post('/api/admin/result-drafts', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['roundId', 'coverage'],
        properties: {
          roundId: { type: 'string', minLength: 1, maxLength: 120 },
          coverage: { type: 'string', enum: ['all', 'winners'] },
          baseVersionId: { type: ['string', 'null'], format: 'uuid' },
          files: {
            type: 'object',
            additionalProperties: false,
            properties: {
              roster: fileMetaSchema,
              awards: fileMetaSchema,
            },
          },
        },
      },
    },
  }, async (request, reply) => {
    const draft = await createResultDraft(request.body, request.user.id);
    return reply.code(201).send({ draft });
  });

  app.get('/api/admin/result-drafts', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        required: ['roundId'],
        properties: { roundId: { type: 'string', minLength: 1, maxLength: 120 } },
      },
    },
  }, async (request) => {
    const result = await getLatestDraftForRound(request.query.roundId);
    return result || { draft: null, review: null };
  });

  app.get('/api/admin/result-drafts/:id', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: { params: uuidParams },
  }, async (request) => getDraftWithReview(request.params.id));

  app.put('/api/admin/result-drafts/:id/parts/:side/:index', {
    onRequest: noStore,
    preHandler: requireAdmin,
    bodyLimit: MAX_PART_BYTES,
    schema: {
      params: {
        type: 'object',
        required: ['id', 'side', 'index'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          side: { type: 'string', enum: ['roster', 'awards'] },
          index: { type: 'integer', minimum: 0, maximum: 1000 },
        },
      },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['rows'],
        properties: {
          rows: {
            type: 'array',
            maxItems: MAX_PART_ROWS,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['line', 'no', 'name', 'school', 'grade'],
              properties: {
                id: { type: 'string', maxLength: 64 },
                side: { type: 'string', enum: ['roster', 'awards'] },
                line: { type: 'integer', minimum: 2 },
                no: { type: 'string', minLength: 1, maxLength: 80 },
                name: { type: 'string', minLength: 1, maxLength: 255 },
                school: { type: 'string', minLength: 1, maxLength: 255 },
                grade: { type: 'string', minLength: 1, maxLength: 120 },
                format: { type: 'string', maxLength: 64 },
                itemId: { type: 'string', maxLength: 255 },
                center: { type: 'string', maxLength: 255 },
                award: { type: 'string', maxLength: 120 },
              },
            },
          },
        },
      },
    },
  }, async (request) => putDraftPart({
    draftId: request.params.id,
    side: request.params.side,
    partIndex: Number(request.params.index),
    rows: request.body.rows,
  }, request.user.id));

  app.post('/api/admin/result-drafts/:id/complete', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: { params: uuidParams },
  }, async (request) => completeDraftUpload(request.params.id, request.user.id));

  app.patch('/api/admin/result-drafts/:id', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      params: uuidParams,
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['revision'],
        properties: {
          revision: { type: 'integer', minimum: 1 },
          actions: { type: 'array', maxItems: 50000, items: { type: 'object' } },
          continuityLinks: {
            type: 'array',
            maxItems: 50000,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['newPersonId', 'decision'],
              properties: {
                newPersonId: { type: 'string', format: 'uuid' },
                oldPersonId: { type: ['string', 'null'], format: 'uuid' },
                decision: { type: 'string', enum: ['same_person', 'new_person'] },
                reason: { type: 'string', maxLength: 500 },
              },
            },
          },
        },
      },
    },
  }, async (request) => patchDraftDecisions({
    draftId: request.params.id,
    revision: request.body.revision,
    actions: request.body.actions,
    continuityLinks: request.body.continuityLinks,
  }, request.user.id));

  app.get('/api/admin/result-templates/:competitionId/:side', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      params: {
        type: 'object',
        required: ['competitionId', 'side'],
        properties: {
          competitionId: { type: 'string', minLength: 1, maxLength: 80 },
          side: { type: 'string', enum: ['roster', 'awards'] },
        },
      },
    },
  }, async (request) => ({
    template: await getColumnTemplate(request.params.competitionId, request.params.side),
  }));

  app.put('/api/admin/result-templates/:competitionId/:side', {
    onRequest: noStore,
    preHandler: requireAdmin,
    schema: {
      params: {
        type: 'object',
        required: ['competitionId', 'side'],
        properties: {
          competitionId: { type: 'string', minLength: 1, maxLength: 80 },
          side: { type: 'string', enum: ['roster', 'awards'] },
        },
      },
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['mapping'],
        properties: {
          mapping: { type: 'object', additionalProperties: { type: 'string', maxLength: 120 }, maxProperties: 12 },
        },
      },
    },
  }, async (request) => ({
    template: await saveColumnTemplate(request.params.competitionId, request.params.side, request.body.mapping, request.user.id),
  }));
}
