const maxSamples = 1024;
const series = new Map();

export function recordMetric(name, value) {
  if (!Number.isFinite(value) || value < 0) return;
  if (!series.has(name)) series.set(name, { offset: 0, total: 0, samples: [] });
  const metric = series.get(name);
  metric.samples[metric.offset] = value;
  metric.offset = (metric.offset + 1) % maxSamples;
  metric.total += 1;
}

export function registerPortalMetrics(app) {
  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions?.url;
    if (route && route.startsWith('/api/')) recordMetric(`api ${request.method} ${route}`, reply.elapsedTime);
  });
}

export async function portalMetrics(pool) {
  const { rows } = await pool.query(`SELECT kind,
    count(*) FILTER (WHERE status='pending')::integer AS pending,
    count(*) FILTER (WHERE status='running')::integer AS running,
    count(*) FILTER (WHERE status='failed')::integer AS failed,
    max(extract(epoch FROM (now()-created_at)))::float AS "oldestPendingSeconds"
    FROM integration_jobs WHERE status IN ('pending','running','failed') GROUP BY kind ORDER BY kind`);
  const timingsMs = Object.fromEntries([...series].map(([name, metric]) => {
    const sorted = [...metric.samples].sort((a, b) => a - b);
    return [name, { count: metric.total, sampleCount: sorted.length, p95: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1] * 100) / 100 }];
  }));
  return {
    timingsMs,
    memoryBytes: process.memoryUsage(),
    databasePool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
    queue: rows,
  };
}
