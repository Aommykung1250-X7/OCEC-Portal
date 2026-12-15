import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { isolatedTestEnvironment } from '../../scripts/with-test-db.js';

assert.equal(process.env.RAILWAY_ENVIRONMENT_NAME, 'registration-load-test');
assert.ok(process.env.RAILWAY_ENVIRONMENT_ID);
const url = new URL(process.env.LOAD_DATABASE_URL);
assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
assert.ok(url.hostname.endsWith('.railway.internal'));

const name = `ocec_test_${randomBytes(8).toString('hex')}`;
const postgres = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 10_000 });
await postgres.connect();
try {
  await postgres.query(`CREATE DATABASE "${name}"`);
  try {
    url.pathname = `/${name}`;
    const command = spawn(process.execPath, ['output/registration-load-test/run.mjs'], {
      stdio: 'inherit',
      env: {
        ...isolatedTestEnvironment(url.toString()),
        LOAD_LIMIT_200: '1',
        LOAD_WARM: '1',
        LOAD_COMMIT: process.env.RAILWAY_GIT_COMMIT_SHA ?? 'unknown',
      },
    });
    const status = await new Promise((resolve, reject) => {
      command.once('error', reject);
      command.once('exit', resolve);
    });
    assert.equal(status, 0);
  } finally {
    await postgres.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    console.log('OCEC_LOAD_DATABASE_CLEANED');
  }
} finally {
  await postgres.end();
}
