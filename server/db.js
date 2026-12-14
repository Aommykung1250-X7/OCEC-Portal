import pg from 'pg';
import { recordMetric } from './portalMetrics.js';

// A PostgreSQL DATE has no timezone. Keep its calendar day intact across hosts.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

let pool;

function databaseConnectionOptions() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  return {
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
    connectionTimeoutMillis: 10_000,
  };
}

export function createDatabaseClient() {
  return new pg.Client(databaseConnectionOptions());
}

export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      ...databaseConnectionOptions(),
      max: 10,
      idleTimeoutMillis: 30_000,
    });
    const connect = pool.connect.bind(pool);
    pool.connect = function measuredConnect(callback) {
      const start = performance.now();
      if (typeof callback === 'function') {
        return connect((...args) => {
          recordMetric('database pool wait', performance.now() - start);
          callback(...args);
        });
      }
      return connect().finally(() => recordMetric('database pool wait', performance.now() - start));
    };
  }
  return pool;
}

export async function transaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const value = await work(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
