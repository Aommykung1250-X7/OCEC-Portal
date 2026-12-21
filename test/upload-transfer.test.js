import test from 'node:test';
import assert from 'node:assert/strict';
import { retryUpload } from '../src/uploadTransfer.js';
import { prepareFileSubmission, stageRegistrationFile } from '../src/stagedFileSubmission.js';

test('transient upload retries use 1, 3, 5 seconds and stop after four attempts', async t => {
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => { delays.push(ms); callback(); });
  let calls = 0;
  await assert.rejects(retryUpload(() => {
    calls++;
    throw Object.assign(new Error('busy'), { status: 503 });
  }), /busy/);
  assert.equal(calls, 4);
  assert.deepEqual(delays, [1000, 3000, 5000]);
  await assert.rejects(retryUpload(() => { throw Object.assign(new Error('invalid'), { status: 400 }); }), /invalid/);
  assert.equal(delays.length, 3);
});

test('a network interruption reuses the signed grant and registration files are reusable for nearly two hours', async t => {
  let grants = 0;
  let puts = 0;
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', callback => callback());
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('/config')
    ? { enabled: true } : { id: ++grants, url: '/bucket', headers: {} }));
  const original = globalThis.XMLHttpRequest;
  t.after(() => {
    if (original === undefined) delete globalThis.XMLHttpRequest;
    else globalThis.XMLHttpRequest = original;
  });
  globalThis.XMLHttpRequest = class {
    upload = {};
    open() {}
    send(bytes) {
      if (++puts === 1) return this.onerror();
      this.upload.onprogress({ loaded: bytes.length / 2 });
      this.status = 204;
      this.onload();
    }
  };
  const progress = [];
  const file = { source: {}, kind: 'slip', dataBase64: 'AQI=' };
  await stageRegistrationFile(file.source, file, event => progress.push(event.percent));
  assert.deepEqual(progress, [0, 0, 50, 100]);
  now += 117 * 60000;
  assert.deepEqual((await prepareFileSubmission({}, {}, [file])).files, [{ uploadId: 1 }]);
  now += 3 * 60000;
  assert.deepEqual((await prepareFileSubmission({}, {}, [file])).files, [{ uploadId: 2 }]);
  assert.equal(puts, 3);
});
