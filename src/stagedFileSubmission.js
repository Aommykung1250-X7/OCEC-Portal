async function jsonResponse(response, fallback) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || fallback), { code: result.code });
  return result;
}

async function uploadFile(file, replacementToken) {
  const decoded = atob(file.dataBase64.replace(/^data:[^,]+,/, ""));
  const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  const checksum = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(checksum), (value) => value.toString(16).padStart(2, "0")).join("");
  const purpose = replacementToken ? "slip-replacement" : "registration";
  const grant = await jsonResponse(await fetch("/api/uploads/staged", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      purpose, kind: file.kind, fileName: file.fileName, mimeType: file.mimeType,
      byteLength: bytes.byteLength, sha256, ...(replacementToken ? { replacementToken } : {}),
    }),
  }), "ไม่สามารถเริ่มอัปโหลดไฟล์ได้");
  const stored = await fetch(grant.url, { method: "PUT", credentials: "omit", headers: grant.headers, body: bytes });
  if (!stored.ok) throw new Error("อัปโหลดไฟล์ไม่สำเร็จ กรุณาลองอีกครั้ง");
  return { uploadId: grant.id };
}

function sameFiles(before, after) {
  return before.length === after.length && before.every((file, index) => (
    file?.fileName === after[index]?.fileName && file?.mimeType === after[index]?.mimeType
    && file?.dataBase64 === after[index]?.dataBase64
  ));
}

export async function prepareFileSubmission(ref, fields, files, replacementToken) {
  const signature = JSON.stringify(fields);
  if (!ref.current || ref.current.signature !== signature || !sameFiles(ref.current.files, files)) {
    ref.current = { signature, files, key: crypto.randomUUID(), uploads: new Map() };
  }
  const attempt = ref.current;
  if (attempt.enabled === undefined) {
    const response = await fetch("/api/uploads/staged/config", { cache: "no-store" });
    attempt.enabled = response.status === 404 ? false : (await jsonResponse(response, "ตรวจสอบระบบอัปโหลดไม่สำเร็จ")).enabled === true;
  }
  if (!attempt.enabled) {
    return { key: attempt.key, files: files.map((file) => file && { fileName: file.fileName, mimeType: file.mimeType, dataBase64: file.dataBase64 }) };
  }
  const references = [];
  // Bound memory and connections even when a school attaches 100 photos.
  for (let start = 0; start < files.length; start += 3) {
    const chunk = files.slice(start, start + 3);
    references.push(...await Promise.all(chunk.map((file, offset) => {
      if (!file) return null;
      const index = start + offset;
      if (!attempt.uploads.has(index)) {
        attempt.uploads.set(index, uploadFile(file, replacementToken).catch((error) => {
          attempt.uploads.delete(index);
          throw error;
        }));
      }
      return attempt.uploads.get(index);
    })));
  }
  return { key: attempt.key, files: references };
}
