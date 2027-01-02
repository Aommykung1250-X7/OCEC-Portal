import { clearMockHeatRegistrationDrafts, closeFixtures } from './fixtures.js';
import { nameFixture } from '../nameFixture.js';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { expect, test } from '@playwright/test';
import pg from 'pg';

test.beforeEach(clearMockHeatRegistrationDrafts);
test.afterAll(closeFixtures);
test.skip(process.env.PORTAL_STAGED_UPLOADS_ENABLED !== 'true', 'Requires the staged mock bucket');

const key = '/api/registration-drafts/heat%3A2026';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const photoChunk = Buffer.alloc(1024 * 1024 - png.length, 0x3c);
photoChunk.writeUInt32BE(photoChunk.length - 12);
photoChunk.write('qaST', 4, 'ascii');
photoChunk.writeUInt32BE(crc32(photoChunk.subarray(4, -4)), photoChunk.length - 4);
const photo = Buffer.concat([png.subarray(0, -12), photoChunk, png.subarray(-12)]);
const sha256 = createHash('sha256').update(photo).digest('hex');
const schoolUrl = '/apply?registration=school';
const login = (page, persona) => page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(schoolUrl)}&testPersona=${persona}`);

function student(index, certificatePhoto) {
  const email = `ref-draft-${index}@example.test`;
  return {
    id: `draft-qa-${index}`, firstName: 'Draft', lastName: nameFixture(`Tester${index}`), thaiFirstName: 'ผู้สมัคร', thaiLastName: 'ทดสอบ',
    gender: 'Female', dateOfBirth: '2015-06-15', schoolName: 'Bangkok Patana School', email, phone: '0812345678',
    address1: '123 QA Road', city: 'Bangkok', province: 'Bangkok', postalCode: '10110',
    competitionIds: ['hkiso'], grades: { hkiso: 'PRIMARY 2' }, formats: { hkiso: 'Online Exam' },
    examEmailsByCompetition: { hkiso: email }, pastPaperIds: [], certificatePhoto,
  };
}

function snapshot(applicants) {
  return { step: 4, applicationSource: 'school', form: {}, certificatePhoto: null, finalSelections: {},
    schoolBatch: { groupName: 'Draft group', applicants, activeId: applicants[0].id, source: 'manual', marketingConsent: false } };
}

async function stagePhoto(request, index) {
  const grant = await request.post('/api/uploads/staged', { data: {
    purpose: 'registration', kind: 'photo', fileName: `draft-${index}.png`, mimeType: 'image/png', byteLength: photo.length, sha256,
  } });
  await expect(grant).toBeOK();
  const { id, headers, url } = await grant.json();
  await expect(await request.put(url, { data: photo, headers })).toBeOK();
  const pinned = await request.post(`${key}/photos`, { data: { uploadId: id } });
  await expect(pinned).toBeOK();
  return (await pinned.json()).photo;
}

test('100 one-MiB school photos survive closing the form, reopening and submitting', async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await browser.newContext();
  const page = await owner.newPage();
  await login(page, 'coordinator');
  const applicants = [];
  for (let start = 0; start < 100; start += 4) {
    applicants.push(...await Promise.all(Array.from({ length: 4 }, async (_, offset) => {
      const index = start + offset;
      return student(index, await stagePhoto(owner.request, index));
    })));
  }
  const saved = await owner.request.put(key, { data: { revision: null, snapshot: snapshot(applicants) } });
  await expect(saved).toBeOK();
  await page.close();
  const reopened = await owner.newPage();
  await reopened.goto(schoolUrl);
  const restored = await owner.request.get(key);
  await expect(restored).toBeOK();
  expect((await restored.json()).draft.snapshot.schoolBatch.applicants.map((row) => row.certificatePhoto))
    .toEqual(applicants.map((row) => row.certificatePhoto));
  await expect(reopened.getByText('ชื่อกลุ่ม · Draft group')).toBeVisible();
  await reopened.locator('.member-summary').first().click();
  const preview = reopened.getByRole('img', { name: 'รูปนักเรียนที่เลือก' });
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((image) => image.naturalWidth)).toBe(1);
  const other = await browser.newContext();
  await login(await other.newPage(), 'candidate');
  const pic = `${key}/photos/${applicants[0].certificatePhoto.uploadId}`;
  expect((await other.request.get(pic)).status()).toBe(404);
  expect((await owner.request.get(pic.replace('2026', '2027'))).status()).toBe(404);
  expect((await other.request.put(key, { data: { revision: null, snapshot: snapshot(applicants) } })).status()).toBe(400);
  await other.close();

  await reopened.getByLabel(/แนบหลักฐานการชำระเงิน/).setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: png });
  await reopened.getByRole('checkbox', { name: /ข้าพเจ้าได้ตรวจสอบข้อมูลของผู้สมัครทุกคน/ }).check();
  const submitted = reopened.waitForResponse((response) => new URL(response.url()).pathname === '/api/school-batches/submit/queue');
  await reopened.getByRole('button', { name: 'ส่งใบสมัคร 100 คน', exact: true }).click();
  const response = await submitted;
  expect(response.status(), await response.text()).toBe(202);
  const { receipt } = await response.json();
  await expect(reopened.getByRole('heading', { name: 'ส่งใบสมัครสำเร็จ', exact: true })).toBeVisible();
  const status = await reopened.request.get(`/api/registration-queue/${receipt.id}`);
  expect((await status.json()).receipt.result.batch.applicationIds).toHaveLength(100);
  expect(response.request().postDataJSON().groupName).toBe('Draft group');
  expect(response.request().postDataJSON().applicants.map((row) => row.certificatePhoto.uploadId))
    .toEqual(applicants.map((row) => row.certificatePhoto.uploadId));
  expect((await (await owner.request.get(key)).json()).draft).toBeNull();
  await owner.close();
});

test('legacy Base64 draft opens and converts its photo on the next save', async ({ page }) => {
  await login(page, 'coordinator');
  const db = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await db.connect();
  try {
    await db.query(`INSERT INTO registration_drafts(owner_id,draft_key,revision,snapshot,expires_at)
      SELECT id,'heat:2026',gen_random_uuid(),$1,now()+interval '1 day' FROM users WHERE google_sub='ocec-test-coordinator'`,
    [snapshot([student(700, { fileName: 'legacy.png', mimeType: 'image/png', dataBase64: png.toString('base64') })])]);
  } finally { await db.end(); }
  await page.reload();
  await page.locator('.member-summary').first().click();
  const photoPreview = page.getByRole('img', { name: 'รูปนักเรียนที่เลือก' });
  await expect(photoPreview).toHaveAttribute('src', /^data:image\/png;base64,/);
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith(key));
  await page.getByRole('checkbox', { name: /ข้าพเจ้ายินยอมให้ OCEC/ }).check();
  const response = await saved;
  expect(response.status(), await response.text()).toBe(200);
  const stored = response.request().postDataJSON().snapshot.schoolBatch.applicants[0].certificatePhoto;
  expect(stored).toEqual({ uploadId: expect.any(String), fileName: 'legacy.png', mimeType: 'image/png' });
  await expect(photoPreview).toHaveAttribute('src', new RegExp(stored.uploadId));
  await page.getByRole('button', { name: 'แก้ไขข้อมูลผู้สมัคร', exact: true }).first().click();
  await page.getByLabel('รูปนักเรียน', { exact: true }).setInputFiles({ name: 'browser-photo.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText('browser-photo.png', { exact: true })).toBeVisible();
  await expect(photoPreview).toHaveAttribute('src', /\/photos\//);

  // Corrupt image bytes staged to the mock bucket must still be rejected on pin.
  const corruptBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const corruptGrant = await page.request.post('/api/uploads/staged', {
    data: {
      purpose: 'registration',
      kind: 'photo',
      fileName: 'corrupt-photo.jpg',
      mimeType: 'image/jpeg',
      byteLength: corruptBytes.length,
      sha256: createHash('sha256').update(corruptBytes).digest('hex'),
    },
  });
  await expect(corruptGrant).toBeOK();
  const corruptSigned = await corruptGrant.json();
  await expect(await page.request.put(corruptSigned.url, { data: corruptBytes, headers: corruptSigned.headers })).toBeOK();
  const corruptPin = await page.request.post(`${key}/photos`, { data: { uploadId: corruptSigned.id } });
  expect(corruptPin.status()).toBe(400);
});
