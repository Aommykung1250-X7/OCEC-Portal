import sharp from 'sharp';

const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function matchesType(buffer, mimeType) {
  switch (mimeType) {
    case 'application/pdf': return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'image/jpeg': return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png': return buffer.subarray(0, 8).equals(pngHeader);
    case 'image/webp': return buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP';
    default: return false;
  }
}

async function readablePdf(buffer) {
  // PDF.js can recover an incomplete cross-reference table. Require a complete
  // trailer as well as a readable page tree, without rendering submitted files.
  if (!buffer.includes('%%EOF')) return false;
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buffer), stopAtErrors: true, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (!pdf.numPages) return false;
    await pdf.getPage(1);
    return true;
  } finally {
    await task.destroy();
  }
}

export async function isReadableUpload(buffer, mimeType) {
  if (!matchesType(buffer, mimeType)) return false;
  try {
    if (mimeType === 'application/pdf') return await readablePdf(buffer);
    // Metadata alone can succeed for a truncated scan. Decode to a small
    // throwaway image and keep the original bytes for hashing and upload.
    await sharp(buffer, { failOn: 'warning' }).resize(1, 1, { fit: 'fill' }).raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}

export function uploadErrorMessage(kind) {
  return kind === 'slip'
    ? 'ไฟล์หลักฐานการชำระเงินเสียหรือไม่สามารถเปิดอ่านได้ กรุณาเลือกไฟล์ใหม่'
    : 'ไฟล์รูปภาพเสียหรือไม่สามารถเปิดอ่านได้ กรุณาเลือกรูปภาพใหม่';
}
