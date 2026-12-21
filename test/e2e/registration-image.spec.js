import { test, expect } from '@playwright/test';

test('optimizes large images at full resolution, preserves small photos and PDF slips', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { optimizeRegistrationImage } = await import('/src/features/applications/registrationImage.js');
    const canvas = document.createElement('canvas');
    canvas.width = 1800;
    canvas.height = 1600;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    let seed = 17;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = Math.imul(1664525, seed) + 1013904223 | 0;
      pixels.data.fill(seed >>> 24, i, i + 3);
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const original = new File([await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 1))],
      'image.jpg', { type: 'image/jpeg' });
    const photo = await optimizeRegistrationImage(original, 'photo');
    const slip = await optimizeRegistrationImage(original, 'slip');
    const bitmap = await createImageBitmap(photo);
    ctx.drawImage(bitmap, 0, 0);
    const decoded = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let difference = 0;
    for (let i = 0; i < decoded.length; i += 4) difference += Math.abs(pixels.data[i] - decoded[i]);
    const small = new File(['small'], 'small.jpg', { type: 'image/jpeg' });
    const pdf = new File([original], 'slip.pdf', { type: 'application/pdf' });
    return {
      original: original.size, photo: photo.size, slip: slip.size,
      width: bitmap.width, height: bitmap.height, error: difference / (bitmap.width * bitmap.height),
      smallUnchanged: await optimizeRegistrationImage(small, 'photo') === small,
      pdfUnchanged: await optimizeRegistrationImage(pdf, 'slip') === pdf,
    };
  });
  console.log('Image test', result);
  expect(result).toMatchObject({ width: 1800, height: 1600, pdfUnchanged: true, smallUnchanged: true });
  expect(result.photo).toBeLessThan(result.original);
  expect(result.slip).toBeLessThan(result.photo);
  expect(result.error).toBeLessThan(3);
});
