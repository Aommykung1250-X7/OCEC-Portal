import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import { tmpdir, availableParallelism, totalmem, cpus } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { getPool } from '../../server/db.js';
import { seed } from '../../server/seed.js';

const database = new URL(process.env.TEST_DATABASE_URL || 'http://invalid');
const onRailwayStaging = process.env.RAILWAY_ENVIRONMENT_NAME === 'registration-load-test' &&
  Boolean(process.env.RAILWAY_ENVIRONMENT_ID) && database.hostname.endsWith('.railway.internal');
assert.ok((['127.0.0.1','localhost','[::1]'].includes(database.hostname) || onRailwayStaging) &&
  database.pathname.startsWith('/ocec_test_') &&
  process.env.DATABASE_URL === process.env.TEST_DATABASE_URL && process.env.NODE_ENV === 'test',
'A disposable PostgreSQL database on localhost or Railway registration-load-test is required');

const bucket = await mkdtemp(join(tmpdir(), 'ocec-registration-load-'));
process.env.PORTAL_BUCKET_MOCK_DIR = bucket;
process.env.PORTAL_STAGED_UPLOADS_ENABLED = 'true';
process.env.APP_ORIGIN = 'http://127.0.0.1';
const blockedHosts = new Set();
globalThis.fetch = async input => {
  blockedHosts.add(new URL(input instanceof Request ? input.url : input).hostname);
  throw new Error('External fetch is disabled for this load test');
};
const pool = getPool();
const { app } = await import('../../server/index.js');
app.log.level = 'silent';
const agent = new Agent({ keepAlive: true, maxSockets: 600 });
const hash = value => createHash('sha256').update(value).digest('hex');
const slipBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const roundId = 'bbb-heat-2569';
const warm = process.env.LOAD_WARM === '1';
const trial200 = process.env.LOAD_LIMIT_200 === '1';
const resultsFile = new URL(onRailwayStaging ? './results-limit200-railway.json' :
  trial200 ? './results-limit200-local.json' : warm ? './results-warm.json' : './results.json', import.meta.url);
const result = { commit: process.env.LOAD_COMMIT || 'unknown', node: process.version,
  os: process.platform, arch: process.arch, cpu: cpus()[0]?.model, cores: availableParallelism(),
  ramGiB: totalmem() / 1024 ** 3, stagedSlipBytes: slipBytes.length, schoolStudentsPerRequest: 5,
  serverMode: `Fastify loopback HTTP, ${onRailwayStaging ? 'Railway registration-load-test' : 'local'} PostgreSQL, mock disk bucket, integration workers off`,
  connectionMode: warm ? 'preconnected HTTP sockets per client' : 'shared agent, sockets opened as needed',
  startedAt: new Date().toISOString(), runs: [] };

function call(base, path, { method = 'GET', body, headers = {}, clientAgent = agent } = {}) {
  return new Promise(resolve => {
    const start = performance.now();
    const done = (status, data, retryAfter) => resolve({ status, data, retryAfter, ms: performance.now() - start });
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = request(base + path, { method, agent:clientAgent, headers: {
      ...headers, ...(payload ? { 'content-type':'application/json', 'content-length': payload.length } : {}),
    } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', error => done('network', { error: error.code }));
      response.on('end', () => {
        let data = {};
        try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
        done(response.statusCode, data, response.headers['retry-after']);
      });
    });
    req.setTimeout(30000, () => req.destroy(Object.assign(new Error('request timeout'), { code: 'TIMEOUT' })));
    req.on('error', error => done('network', { error: error.code }));
    req.end(payload);
  });
}

const statusCounts = samples => Object.fromEntries([...new Set(samples.map(sample => sample.status))]
  .map(status => [status, samples.filter(sample => sample.status === status).length]));
function timings(samples) {
  if (!samples.length) return null;
  const sorted = samples.map(sample => sample.ms).sort((a,b) => a-b);
  const percentile = p => Math.round(sorted[Math.ceil(sorted.length * p) - 1] * 10) / 10;
  return { n: sorted.length, p50: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: percentile(1) };
}
const unexpected = samples => [...new Set(samples.filter(item => ![201,429].includes(item.status))
  .map(item => `${item.status}: ${item.data.error || 'unknown'}`))].slice(0,12);

async function limited(tasks, concurrency, fn) {
  let next = 0;
  const output = [];
  await Promise.all(Array.from({length: Math.min(tasks.length, concurrency)}, async () => {
    while (next < tasks.length) {
      const index = next++;
      output[index] = await fn(tasks[index], index);
    }
  }));
  return output;
}

async function stage(cookie) {
  const issue = await app.inject({ method: 'POST', url: '/api/uploads/staged', headers: { cookie },
    payload: { purpose:'registration', kind:'slip', fileName:'slip.png',mimeType:'image/png',
      byteLength:slipBytes.length,sha256:hash(slipBytes) } });
  assert.equal(issue.statusCode,200,issue.body);
  const grant = issue.json();
  const put = await app.inject({method:'PUT',url:grant.url,headers:{...grant.headers,'content-length':slipBytes.length},payload:slipBytes});
  assert.equal(put.statusCode,204,put.body);
  return {uploadId:grant.id};
}

async function counts() {
  const { rows: [counts] } = await pool.query(`SELECT
    (SELECT count(*)::int FROM applications WHERE status <> 'draft') AS applications,
    (SELECT count(*)::int FROM school_batches) AS batches,
    (SELECT count(*)::int FROM payments) AS payments,
    (SELECT count(*)::int FROM payment_slips) AS slips,
    (SELECT count(*)::int FROM integration_jobs WHERE status='pending') AS pending_jobs`);
  return counts;
}

try {
  await seed();
  result.postgres = (await pool.query('SHOW server_version')).rows[0].server_version;
  const gradeId = (await pool.query("SELECT id FROM grade_catalog WHERE label='PRIMARY 1'")).rows[0].id;
  const centerId = (await pool.query("SELECT id FROM exam_centers WHERE code='554'")).rows[0].id;
  await pool.query(`UPDATE exam_rounds SET open_date=(now() AT TIME ZONE 'Asia/Bangkok')::date-1,
    close_date=(now() AT TIME ZONE 'Asia/Bangkok')::date+1, active=true, schedule_confirmed=true, final_manually_closed=false
    WHERE id=$1`,[roundId]);
  const base = await app.listen({host:'127.0.0.1',port:0});
  assert.equal((await call(base,'/api/ready')).status,200);
  for (const kind of ['individual','school']) for (const concurrency of (trial200 ? [100,200,300,500] : warm && kind === 'school' ? [200,300,500,40,60,100] : [200,300,500])) {
    const label = `${kind}-${concurrency}`;
    const endpoint = kind === 'school' ? '/api/school-batches/submit' : '/api/applications/submit';
    const perRequest = kind === 'school' ? 5 : 1;
    const cohort = Array.from({length:concurrency}, (_,i) => ({ name:`load-${label}-${i}`,token:randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','') }));
    await pool.query(`WITH new_users AS (
      INSERT INTO users(google_sub,email,display_name)
      SELECT name, name || '@ocec.test', name FROM unnest($1::text[]) AS t(name) RETURNING id,google_sub
    ) INSERT INTO sessions(token_hash,user_id,expires_at)
      SELECT input.hash,u.id,now()+interval '1 hour' FROM unnest($1::text[],$2::text[]) AS input(name,hash)
      JOIN new_users u ON u.google_sub=input.name`, [cohort.map(c=>c.name),cohort.map(c=>hash(c.token))]);
    const beforePrestage = performance.now();
    const tasks = await limited(cohort, 8, async (person, i) => {
      const cookie = 'ocec_session=' + person.token;
      const slip = await stage(cookie);
      const schoolName = `Load School ${label} ${i}`;
      const applicants = Array.from({length:perRequest}, (_,j) => ({
        applicant:{firstNameEn:'Load',lastNameEn:`Batch${label.replaceAll('-','')}${i}P${j}`,dateOfBirth:'2016-01-01',
          schoolName,contactEmail:`${person.name}-${j}@example.test`,contactPhone:'0812345678'},
        items:[{roundId,gradeId,centerId,format:'paper'}],
      }));
      return { body: kind === 'school' ? {schoolName,applicants,source:'manual',slip} : {...applicants[0],slip},
        headers:{cookie,'idempotency-key':randomUUID(),'x-forwarded-for':`198.18.${Math.floor(i/250)}.${1+i%250}`} };
    });
    const prestageMs = Math.round(performance.now() - beforePrestage);
    if (warm) {
      await limited(tasks, 10, async task => {
        task.clientAgent = new Agent({ keepAlive: true, maxSockets: 1 });
        const response = await call(base, '/api/live', { clientAgent: task.clientAgent });
        assert.equal(response.status, 200);
      });
    }
    const before = await counts();
    const send = (task) => call(base,endpoint,{...task,method:'POST'});
    let peakRss = process.memoryUsage.rss(), peakPoolWait=0;
    const healthSamples = [], probes = new Set();
    const sample = setInterval(() => {
      peakRss = Math.max(peakRss,process.memoryUsage.rss());
      peakPoolWait = Math.max(peakPoolWait,pool.waitingCount);
    },10);
    const probe = (phase) => {
      for (const path of ['/api/live','/api/ready']) {
        const pending = call(base,path).then(sample=>healthSamples.push({phase,path,status:sample.status,ms:sample.ms}));
        probes.add(pending);
        pending.finally(()=>probes.delete(pending));
      }
    };
    const live = setInterval(()=>probe('burst'),100);
    const start = performance.now();
    probe('burst');
    const first = await Promise.all(tasks.map(send));
    const burstMs = Math.round(performance.now() - start);
    clearInterval(live);
    const readyAfter = await call(base,'/api/ready');
    const rejected = tasks.filter((_,i) => first[i].status === 429 || (warm && first[i].status === 'network'));
    const retryAfter = Math.max(0, ...first.map(response => Number(response.retryAfter) || 0));
    if (rejected.length) await delay(retryAfter*1000);
    const retryStart = performance.now();
    const retry = await limited(rejected,24,send);
    const retryMs = Math.round(performance.now()-retryStart);
    clearInterval(sample);
    await Promise.all([...probes]);
    const after = await counts();
    const delta = Object.fromEntries(Object.keys(before).map(key => [key,after[key]-before[key]]));
    const accepted = [...first,...retry].filter(response => response.status===201);
    const appIds = accepted.flatMap(response => kind==='school' ? response.data.batch.applicationIds : [response.data.application.id]);
    const replayIndex = first.findIndex(response => response.status===201);
    const replay = replayIndex < 0 ? null : await send(tasks[replayIndex]);
    const report = { label,kind,concurrency,perRequest,prestageMs,burstMs,retryMs,retryAfter,firstStatuses:statusCounts(first),
      retryStatuses:statusCounts(retry),firstTimings:timings(first),successTimings:timings(first.filter(response=>response.status===201)),
      retryTimings:timings(retry),healthSamples,readyAfter: {status:readyAfter.status,ms:readyAfter.ms},
      peakRssMiB:Math.round(peakRss/1024**2),peakPoolWait,delta,successfulRequests:accepted.length,
      applicationIdsReturned:appIds.length,uniqueApplicationIds:new Set(appIds).size,dbMatchesResponses:delta.applications===appIds.length &&
        delta.payments===accepted.length && delta.slips===accepted.length && delta.batches===(kind==='school'?accepted.length:0),
      sampleReplayStatus:replay?.status ?? null,
      sampleReplaySame:replay?.status===201 && isDeepStrictEqual(replay.data,first[replayIndex].data),
      countAfterReplayUnchanged:JSON.stringify(after)===JSON.stringify(await counts()),
      errors:unexpected([...first,...retry]) };
    for (const task of tasks) task.clientAgent?.destroy();
    result.runs.push(report);
    await writeFile(resultsFile,JSON.stringify(result,null,2));
    console.log(label,JSON.stringify({first:report.firstStatuses,retry:report.retryStatuses,ms:burstMs,p95:report.successTimings?.p95,delta,ready:readyAfter.status,errors:report.errors}));
    if (onRailwayStaging) {
      console.log('OCEC_LOAD_SCENARIO', JSON.stringify({
        ...report, healthSamples: undefined,
        probeStatuses: statusCounts(report.healthSamples),
      }));
    }
  }
} finally {
  result.finishedAt = new Date().toISOString();
  result.blockedExternalHosts = [...blockedHosts];
  if (onRailwayStaging) console.log('OCEC_LOAD_META', JSON.stringify({ ...result, runs: result.runs.length }));
  await writeFile(resultsFile,JSON.stringify(result,null,2));
  agent.destroy();
  await app.close();
  await pool.end();
  await rm(bucket,{recursive:true,force:true});
}
