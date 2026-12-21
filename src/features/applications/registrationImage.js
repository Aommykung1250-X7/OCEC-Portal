// Preserve pixel dimensions and transparency. Small images and PDFs pass through.
export async function optimizeRegistrationImage(file, kind) {
  const photo = kind === 'photo';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    || file.size < (photo ? 2 : 1) * 1024 * 1024) return file;
  let bitmap;
  let canvas;
  try {
    bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    // Avoid large canvas allocations on mobile.
    if (width * height > 16_000_000 || Math.max(width, height) > 8192) return file;
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, file.type, photo ? 0.97 : 0.94));
    if (!blob || blob.type !== file.type || !blob.size || blob.size > file.size * 0.9) return file;
    return new File([blob], file.name, { type: file.type, lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
