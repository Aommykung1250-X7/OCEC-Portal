import { putWithProgress, retryUpload } from './uploadTransfer.js';

async function jsonResponse(response, fallback) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || fallback), { code: result.code, status: response.status });
  return result;
}

async function uploadFile(file, replacementToken, onProgress) {
  const bytes = file.blob
    ? new Uint8Array(await file.blob.arrayBuffer())
    : Uint8Array.from(atob(file.dataBase64.replace(/^data:[^,]+,/, "")), (character) => character.charCodeAt(0));
  const checksum = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(checksum), (value) => value.toString(16).padStart(2, "0")).join("");
  const purpose = replacementToken ? "slip-replacement" : "registration";
  const issueGrant = async () => jsonResponse(await fetch("/api/uploads/staged", {
    method: "POST", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      purpose, kind: file.kind, fileName: file.fileName, mimeType: file.mimeType,
      byteLength: bytes.byteLength, sha256, ...(replacementToken ? { replacementToken } : {}),
    }),
  }), "ไม่สามารถเริ่มอัปโหลดไฟล์ได้");
  let grant;
  await retryUpload(async () => {
    if (!grant || Date.parse(grant.expiresAt) <= Date.now()) grant = await issueGrant();
    await putWithProgress(grant, bytes, onProgress);
  }, onProgress);
  return { uploadId: grant.id };
}

let stagedAvailability;
const registrationUploads = new WeakMap();
const registrationUploadReuseMs = 118 * 60 * 1000;

export async function stageRegistrationFile(source, file, onProgress) {
  if (!await stagedUploadsAvailable()) return;
  const started = Date.now();
  const reference = await uploadFile(file, undefined, onProgress);
  registrationUploads.set(source, { reference, started });
}

export function forgetRegistrationUploads(files) {
  for (const file of files) if (file?.source) registrationUploads.delete(file.source);
}

async function stagedUploadsAvailable() {
  stagedAvailability ??= retryUpload(() => fetch("/api/uploads/staged/config", { cache: "no-store", signal: AbortSignal.timeout(15000) })
    .then(async (response) => response.status === 404 ? false : (await jsonResponse(response, "ตรวจสอบระบบอัปโหลดไม่สำเร็จ")).enabled === true))
    .catch((error) => {
      stagedAvailability = undefined;
      throw error;
    });
  return stagedAvailability;
}

export function schoolDraftPhotoUrl(draftKey, uploadId) {
  return `/api/registration-drafts/${encodeURIComponent(draftKey)}/photos${uploadId ? `/${encodeURIComponent(uploadId)}` : ""}`;
}

export async function stageSchoolDraftPhoto(draftKey, photo, onProgress) {
  if (!draftKey || !await stagedUploadsAvailable()) return null;
  const { uploadId } = await uploadFile({ ...photo, kind: "photo" }, undefined, onProgress);
  const { photo: reference } = await retryUpload(async () => jsonResponse(await fetch(schoolDraftPhotoUrl(draftKey), {
    method: "POST", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ uploadId }),
  }), "บันทึกรูปนักเรียนในฉบับร่างไม่สำเร็จ"), onProgress);
  return reference;
}

function sameFiles(before, after) {
  return before.length === after.length && before.every((file, index) => (
    file?.fileName === after[index]?.fileName && file?.mimeType === after[index]?.mimeType
    && file?.dataBase64 === after[index]?.dataBase64 && file?.uploadId === after[index]?.uploadId
  ));
}

export async function prepareFileSubmission(ref, fields, files, replacementToken) {
  const signature = JSON.stringify(fields);
  if (!ref.current || ref.current.signature !== signature || !sameFiles(ref.current.files, files)) {
    ref.current = { signature, files, key: crypto.randomUUID(), uploads: new Map() };
  }
  const attempt = ref.current;
  if (attempt.enabled === undefined) attempt.enabled = await stagedUploadsAvailable();
  if (!attempt.enabled) {
    if (files.some((file) => file?.uploadId)) throw new Error("ระบบจัดเก็บรูปฉบับร่างอยู่ระหว่างปรับปรุง กรุณาลองส่งอีกครั้งภายหลัง");
    return { key: attempt.key, files: files.map((file) => file && { fileName: file.fileName, mimeType: file.mimeType, dataBase64: file.dataBase64 }) };
  }
  const references = [];
  // Bound memory and connections even when a school attaches 100 photos.
  for (let start = 0; start < files.length; start += 3) {
    const chunk = files.slice(start, start + 3);
    references.push(...await Promise.all(chunk.map((file, offset) => {
      if (!file) return null;
      if (file.uploadId) return { uploadId: file.uploadId };
      const index = start + offset;
      if (!attempt.uploads.has(index)) {
        const staged = file.source && registrationUploads.get(file.source);
        const upload = staged && Date.now() - staged.started < registrationUploadReuseMs
          ? Promise.resolve(staged.reference) : uploadFile(file, replacementToken);
        attempt.uploads.set(index, upload.catch((error) => {
          attempt.uploads.delete(index);
          throw error;
        }));
      }
      return attempt.uploads.get(index);
    })));
  }
  return { key: attempt.key, files: references, staged: true };
}

export async function postQueuedRegistration(url, request) {
  const retryDelays = [350, 900, 1800];
  for (let index = 0; ; index++) {
    try {
      const response = await fetch(url, { ...request, signal: AbortSignal.timeout(5000) });
      if (![429, 500, 502, 503, 504].includes(response.status) || index === retryDelays.length) return response;
    } catch (error) {
      if (index === retryDelays.length) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, retryDelays[index]));
  }
}
