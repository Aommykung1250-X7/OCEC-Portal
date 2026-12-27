import { createHash } from 'node:crypto';
import { expect } from '@playwright/test';

export async function registrationFile(request, kind, bytes) {
  const file = { fileName: kind + '.png', mimeType: 'image/png' };
  if (process.env.PORTAL_STAGED_UPLOADS_ENABLED !== 'true') {
    return { ...file, dataBase64: bytes.toString('base64') };
  }
  const issued = await request.post('/api/uploads/staged', {
    data: {
      purpose: 'registration', kind, ...file,
      byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  });
  expect(issued.status(), await issued.text()).toBe(200);
  const grant = await issued.json();
  expect(grant.url).toMatch(/^\/api\/uploads\/staged\/mock\//);
  const uploaded = await request.put(grant.url, { headers: grant.headers, data: bytes });
  expect(uploaded.status(), await uploaded.text()).toBe(204);
  return { uploadId: grant.id };
}

export async function nextApplicationStep(page) {
  await page.getByRole('button', { name: 'ถัดไป', exact: true }).click();
}

export async function selectApplicationSource(page, source = 'self') {
  await page.locator(`input[name="source"][value="${source}"]`).check();
  await nextApplicationStep(page);
}

export async function selectBirthDate(page, isoDate) {
  await selectCalendarDate(page, /Date of Birth \/ วันเกิด/, isoDate);
}

export async function selectCalendarDate(scope, name, isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  await scope.getByRole('button', { name }).click();
  const calendar = scope.getByRole('dialog', { name: 'เลือกวันที่ (ค.ศ.)' });
  await calendar.getByLabel('ปี ค.ศ.', { exact: true }).selectOption(String(year));
  await calendar.getByLabel('เดือน', { exact: true }).selectOption(String(month - 1));
  await calendar.getByRole('button', { name: new RegExp(`^${day} .* ${year}$`) }).click();
}

export async function fillApplicationStudent(page, firstName = 'Test', lastName = 'Applicant') {
  await page.getByLabel('English First Name').fill(firstName);
  await page.getByLabel('English Last Name').fill(lastName);
  await selectBirthDate(page, '2015-06-15');
  await selectSchool(page);
  await page.getByLabel('Email / อีเมล').fill('candidate@example.test');
  await page.getByLabel('Phone Number / หมายเลขโทรศัพท์').fill('0812345678');
  await fillApplicationContactDetails(page);
}

export async function fillApplicationContactDetails(page) {
  await page.getByLabel('ชื่อ (ภาษาไทย)').fill('ผู้สมัคร');
  await page.getByLabel('นามสกุล (ภาษาไทย)').fill('ทดสอบ');
  await page.getByRole('radio', { name: 'หญิง', exact: true }).check();
  await page.getByLabel('Address Line 1 / ที่อยู่').fill('123 Main Road');
  await page.getByLabel('District / City / เขตหรืออำเภอ').fill('Bangkok');
  await page.getByLabel('Province / จังหวัด').fill('Bangkok');
  await page.getByLabel('Postal Code / รหัสไปรษณีย์').fill('10110');
}

export async function selectSchool(page) {
  const input = page.getByRole('combobox', { name: /^School Name \/ โรงเรียน/ });
  await input.fill('PaTaNa');
  await page.getByRole('option', { name: 'Bangkok Patana School', exact: true }).click();
  await expect(input).toHaveValue('Bangkok Patana School');
}

export async function expectOversizedSlipError(page) {
  const input = page.locator('.registration-slip input');
  await input.setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  const message = 'ไฟล์มีขนาดใหญ่เกินไป กรุณาใช้ไฟล์ขนาดไม่เกิน 10 MB';
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(input).toHaveAccessibleDescription(message);
}
