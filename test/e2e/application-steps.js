export async function nextApplicationStep(page) {
  await page.getByRole('button', { name: 'ถัดไป', exact: true }).click();
}

export async function selectApplicationSource(page, source = 'self') {
  await page.locator(`input[name="source"][value="${source}"]`).check();
  await nextApplicationStep(page);
}

export async function selectBirthDate(page, isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  await page.getByRole('button', { name: /Date of Birth \/ วันเกิด/ }).click();
  const calendar = page.getByRole('dialog', { name: 'เลือกวันที่ (ค.ศ.)' });
  await calendar.getByLabel('ปี ค.ศ.', { exact: true }).selectOption(String(year));
  await calendar.getByLabel('เดือน', { exact: true }).selectOption(String(month - 1));
  await calendar.getByRole('button', { name: new RegExp(`^${day} .* ${year}$`) }).click();
}

export async function fillApplicationStudent(page, firstName = 'Test', lastName = 'Applicant') {
  await page.getByLabel('English First Name').fill(firstName);
  await page.getByLabel('English Last Name').fill(lastName);
  await selectBirthDate(page, '2015-06-15');
  await page.getByRole('combobox', { name: /^School Name \/ โรงเรียน/ }).selectOption('Bangkok Patana School');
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
