import test from 'node:test';
import assert from 'node:assert/strict';
import { isReadableUpload } from '../server/uploadIntegrity.js';
import { jpgBytes, pngBytes, reviewPdf } from './uploadFixtures.js';

for (const [mime, bytes] of [['image/jpeg', jpgBytes], ['image/png', pngBytes], ['application/pdf', reviewPdf()]]) {
  test(`UAT-135/154: ${mime} must be readable beyond its signature`, async () => {
    assert.equal(await isReadableUpload(bytes, mime), true);
    assert.equal(await isReadableUpload(bytes.subarray(0, 12), mime), false);
    assert.equal(await isReadableUpload(bytes.subarray(0, Math.floor(bytes.length / 2)), mime), false);
    assert.equal(await isReadableUpload(Buffer.alloc(0), mime), false);
    assert.equal(await isReadableUpload(bytes, mime === 'image/png' ? 'image/jpeg' : 'image/png'), false);
  });
}

test('UAT-154: a PDF header and EOF marker alone do not constitute an openable document', async () => {
  assert.equal(await isReadableUpload(Buffer.from('%PDF-1.4\ncorrupted\n%%EOF'), 'application/pdf'), false);
});
