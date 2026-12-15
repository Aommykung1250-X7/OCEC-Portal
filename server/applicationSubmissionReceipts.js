import { createHash } from 'node:crypto';
import { getPool, transaction } from './db.js';

function stableJson(value) {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function submissionRequestHash(payload) {
  return createHash('sha256').update(stableJson(payload)).digest('hex');
}

export async function submitWithReceipt(scope, requestId, payload, prepare, submit) {
  if (!requestId) {
    const assets = await prepare();
    return transaction((client) => submit(client, assets));
  }
  const requestHash = submissionRequestHash(payload);
  const lookup = async (db) => {
    const { rows: [receipt] } = await db.query(
      'SELECT request_hash,response FROM application_submission_receipts WHERE scope=$1 AND request_id=$2',
      [scope, requestId],
    );
    if (receipt && receipt.request_hash !== requestHash) {
      throw Object.assign(new Error('ข้อมูลการส่งเปลี่ยนไป โปรดเริ่มส่งใบสมัครอีกครั้ง'), { statusCode: 409 });
    }
    return receipt?.response;
  };
  const prior = await lookup(getPool());
  if (prior) return prior;
  let assets;
  try {
    assets = await prepare();
  } catch (error) {
    // Another request may have committed while the files were being checked.
    const committed = await lookup(getPool());
    if (committed) return committed;
    throw error;
  }
  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`submission:${scope}:${requestId}`]);
    const existing = await lookup(client);
    if (existing) return existing;
    const response = await submit(client, assets);
    await client.query('INSERT INTO application_submission_receipts(scope,request_id,request_hash,response) VALUES($1,$2,$3,$4)',
      [scope, requestId, requestHash, response]);
    return response;
  });
}
