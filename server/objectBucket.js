import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const operationTimeoutMs = 20_000;
const mockSigningKey = randomBytes(32);
let bucketContext;

function storageError(message, statusCode, code) {
  return Object.assign(new Error(message), { statusCode, code });
}

export function bucketMockEnabled() {
  return process.env.NODE_ENV === 'test' && Boolean(process.env.PORTAL_BUCKET_MOCK_DIR);
}

function mockPath(key) {
  return join(process.env.PORTAL_BUCKET_MOCK_DIR, key);
}

function validateKey(key) {
  if (!/^ocec\/(?:incoming|sealed)\/[0-9a-f-]{36}$/.test(key)) throw new Error('Invalid bucket object key');
}

function getBucket() {
  const endpoint = process.env.PORTAL_BUCKET_ENDPOINT || process.env.AWS_ENDPOINT_URL;
  const bucket = process.env.PORTAL_BUCKET_NAME || process.env.AWS_S3_BUCKET_NAME;
  const accessKeyId = process.env.PORTAL_BUCKET_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.PORTAL_BUCKET_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;
  const region = process.env.PORTAL_BUCKET_REGION || process.env.AWS_DEFAULT_REGION || process.env.AWS_REGION || 'auto';
  const style = process.env.PORTAL_BUCKET_URL_STYLE || process.env.AWS_S3_URL_STYLE || 'virtual';
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw storageError('ระบบจัดเก็บหลักฐานยังไม่พร้อมใช้งาน', 503, 'BUCKET_NOT_CONFIGURED');
  }
  const endpointUrl = URL.parse(endpoint);
  const localTestEndpoint = process.env.NODE_ENV === 'test' && endpointUrl?.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(endpointUrl.hostname);
  if ((!localTestEndpoint && endpointUrl?.protocol !== 'https:') || endpointUrl?.username || endpointUrl?.password) {
    throw storageError('ระบบจัดเก็บหลักฐานยังไม่พร้อมใช้งาน', 503, 'BUCKET_NOT_CONFIGURED');
  }
  const settings = [endpoint, bucket, accessKeyId, secretAccessKey, region, style];
  if (bucketContext?.settings.every((value, index) => value === settings[index])) return bucketContext;
  bucketContext?.client.destroy();
  const client = new S3Client({
    endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: style === 'path',
    maxAttempts: 2, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  bucketContext = { client, bucket, settings };
  return bucketContext;
}

function bucketFailure(error) {
  if (error.code?.startsWith('BUCKET_')) return error;
  if (error.code === 'ENOENT' || (error.$metadata?.httpStatusCode === 404 && error.name !== 'NoSuchBucket')) {
    return storageError('ยังไม่พบไฟล์ที่อัปโหลด', 404, 'BUCKET_OBJECT_NOT_FOUND');
  }
  return storageError('ระบบจัดเก็บหลักฐานขัดข้องชั่วคราว กรุณาลองอีกครั้ง', 503, 'BUCKET_UNAVAILABLE');
}

function mockSignature(id, mimeType, byteLength, sha256, expires) {
  return createHmac('sha256', mockSigningKey).update(JSON.stringify([id, mimeType, byteLength, sha256, expires])).digest('hex');
}

export function validateMockBucketUpload({ id, mimeType, byteLength, sha256, expires, signature }) {
  if (!bucketMockEnabled() || !/^[0-9a-f]{64}$/.test(signature) || Date.now() >= expires) return false;
  const expected = mockSignature(id, mimeType, byteLength, sha256, expires);
  return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
}

export async function createBucketUploadUrl({ key, mimeType, byteLength, sha256, seconds }) {
  validateKey(key);
  const checksum = Buffer.from(sha256, 'hex').toString('base64');
  const expiresAt = new Date(Date.now() + seconds * 1000);
  const headers = { 'content-type': mimeType, 'x-amz-checksum-sha256': checksum };
  if (bucketMockEnabled()) {
    const id = key.split('/').at(-1);
    const expires = expiresAt.getTime();
    const query = new URLSearchParams({
      expires: String(expires), signature: mockSignature(id, mimeType, byteLength, sha256, expires),
    });
    return { url: `/api/uploads/staged/mock/${id}?${query}`, headers, expiresAt };
  }
  const { client, bucket } = getBucket();
  const command = new PutObjectCommand({
    Bucket: bucket, Key: key, ContentType: mimeType, ContentLength: byteLength, ChecksumSHA256: checksum,
  });
  try {
    const url = await getSignedUrl(client, command, {
      expiresIn: seconds,
      signableHeaders: new Set(['content-type', 'content-length']),
      unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
    });
    return { url, headers, expiresAt };
  } catch (error) {
    throw bucketFailure(error);
  }
}

async function writeMockObject(key, bytes, mimeType) {
  const destination = mockPath(key);
  await mkdir(dirname(destination), { recursive: true });
  const temporary = `${destination}.${randomBytes(8).toString('hex')}`;
  try {
    // Keep metadata and bytes in one atomic rename so retries can reuse the same key.
    await writeFile(temporary, Buffer.concat([Buffer.from(`${mimeType}\n`), bytes]), { mode: 0o600 });
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function storeMockBucketUpload(key, bytes, mimeType, sha256) {
  validateKey(key);
  if (!bucketMockEnabled()) throw new Error('Mock bucket is unavailable');
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw storageError('ข้อมูลไฟล์อัปโหลดไม่ตรงกับไฟล์ที่เลือก', 400, 'BUCKET_CHECKSUM_MISMATCH');
  }
  await writeMockObject(key, bytes, mimeType);
}

export async function writeBucketObject(key, bytes, mimeType) {
  validateKey(key);
  try {
    if (bucketMockEnabled()) return await writeMockObject(key, bytes, mimeType);
    const { client, bucket } = getBucket();
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: bytes, ContentLength: bytes.length, ContentType: mimeType,
    }), { abortSignal: AbortSignal.timeout(operationTimeoutMs) });
  } catch (error) {
    throw bucketFailure(error);
  }
}

async function readMockObject(key) {
  const file = await open(mockPath(key), 'r');
  try {
    const info = await file.stat();
    const header = Buffer.alloc(128);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const separator = header.subarray(0, bytesRead).indexOf(10);
    if (separator < 1) throw new Error('Invalid mock bucket object');
    return {
      stream: file.createReadStream({ start: separator + 1 }),
      byteLength: info.size - separator - 1,
      mimeType: header.subarray(0, separator).toString(),
    };
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function loadBucketObject(key, maxBytes) {
  validateKey(key);
  const signal = AbortSignal.timeout(operationTimeoutMs);
  let stream;
  try {
    let byteLength;
    let mimeType;
    if (bucketMockEnabled()) {
      ({ stream, byteLength, mimeType } = await readMockObject(key));
    } else {
      const { client, bucket } = getBucket();
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal });
      ({ Body: stream, ContentLength: byteLength, ContentType: mimeType } = result);
    }
    if (!stream) throw new Error('Bucket returned an empty stream');
    if (!Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > maxBytes) {
      throw storageError('ขนาดไฟล์อัปโหลดไม่ตรงกับที่ระบุ', 400, 'BUCKET_SIZE_MISMATCH');
    }
    const buffer = Buffer.allocUnsafe(byteLength);
    let offset = 0;
    const abort = () => stream.destroy(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    try {
      for await (const bytes of stream) {
        if (offset + bytes.length > byteLength) throw storageError('ขนาดไฟล์อัปโหลดไม่ตรงกับที่ระบุ', 400, 'BUCKET_SIZE_MISMATCH');
        bytes.copy(buffer, offset);
        offset += bytes.length;
      }
    } finally {
      signal.removeEventListener('abort', abort);
    }
    if (offset !== byteLength) throw storageError('อัปโหลดไฟล์ไม่สมบูรณ์', 400, 'BUCKET_SIZE_MISMATCH');
    return { buffer, mimeType };
  } catch (error) {
    throw bucketFailure(error);
  } finally {
    stream?.destroy();
  }
}

export async function readBucketObject(key, maxBytes) {
  return (await loadBucketObject(key, maxBytes)).buffer;
}

export async function deleteBucketObject(key) {
  validateKey(key);
  try {
    if (bucketMockEnabled()) return await rm(mockPath(key), { force: true });
    const { client, bucket } = getBucket();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(operationTimeoutMs),
    });
  } catch (error) {
    // S3 treats DELETE of an absent object as success. An unrelated 404 must remain retryable.
    if (error.name !== 'NoSuchKey') throw error.$metadata?.httpStatusCode === 404
      ? storageError('ระบบจัดเก็บหลักฐานขัดข้องชั่วคราว กรุณาลองอีกครั้ง', 503, 'BUCKET_UNAVAILABLE')
      : bucketFailure(error);
  }
}
