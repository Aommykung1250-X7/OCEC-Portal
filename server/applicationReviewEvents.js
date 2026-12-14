import { PassThrough } from 'node:stream';
import { requireAdmin } from './auth.js';
import { createDatabaseClient } from './db.js';

const channel = 'ocec_application_review_changed';
const heartbeatMs = 20_000;
const streamLifetimeMs = 5 * 60_000;

function writeEvent(stream, event) {
  if (!stream.writableEnded && !stream.destroyed && !stream.write(event)) stream.end();
}

export function notifyApplicationSubmitted(client) {
  // PostgreSQL delivers this only after the submission commits.
  return client.query("SELECT pg_notify($1, '')", [channel]);
}

export function registerApplicationReviewEvents(app) {
  let listener;
  let closing = false;

  function stopListening(subscription) {
    if (listener !== subscription) return;
    listener = undefined;
    for (const stream of subscription.streams) stream.end();
    return subscription.client.end().catch(() => {});
  }

  function listen() {
    if (listener) return listener;

    const client = createDatabaseClient();
    const subscription = { client, streams: new Set(), ready: null };
    listener = subscription;
    client.on('notification', ({ channel: notifiedChannel }) => {
      if (notifiedChannel !== channel) return;
      for (const stream of subscription.streams) writeEvent(stream, 'data: submitted\n\n');
    });
    client.on('error', (error) => {
      app.log.warn({ code: error.code }, 'Application review listener disconnected');
      void stopListening(subscription);
    });
    client.once('end', () => { void stopListening(subscription); });
    subscription.ready = client.connect().then(() => client.query(`LISTEN ${channel}`)).catch(async (error) => {
      await stopListening(subscription);
      throw error;
    });
    return subscription;
  }

  app.addHook('preClose', async () => {
    closing = true;
    if (listener) await stopListening(listener);
  });

  app.get('/api/admin/applications/events', { preHandler: requireAdmin, exposeHeadRoute: false }, async (_request, reply) => {
    if (closing) return reply.code(503).send();
    const subscription = listen();
    await subscription.ready;
    if (listener !== subscription || closing) return reply.code(503).send();
    if (reply.raw.destroyed) return;

    const stream = new PassThrough();
    subscription.streams.add(stream);
    const heartbeat = setInterval(() => writeEvent(stream, ': heartbeat\n\n'), heartbeatMs);
    // Reconnect periodically so the request rechecks the admin session.
    const expires = setTimeout(() => stream.end(), streamLifetimeMs);
    reply.raw.once('close', () => {
      subscription.streams.delete(stream);
      clearInterval(heartbeat);
      clearTimeout(expires);
      stream.destroy();
    });
    stream.write(': connected\n\n');
    return reply
      .header('Content-Type', 'text/event-stream')
      .header('Cache-Control', 'private, no-store, no-transform')
      .header('X-Accel-Buffering', 'no')
      .send(stream);
  });
}
