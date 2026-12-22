import { expect, test } from '@playwright/test';
import pg from 'pg';
import { closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('admin approves directly after previewing an image slip end-to-end against real API and PostgreSQL', async ({ page }) => {
  const fixture = await createReviewFixture();
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(`/portal-admin/applications/${fixture.id}`)}&testPersona=admin`);
  await expect(page).toHaveURL(new RegExp(`/portal-admin/applications/${fixture.id}`));
  await expect(page.locator('.review-detail')).toBeVisible();

  await expect(page.locator('.review-detail .person h3 + span')).toHaveText(new RegExp(`^OC-\\d{4}-${fixture.id.toUpperCase()}$`));
  await expect(page.locator('.review-detail')).not.toContainText('เลขประจำตัวสอบ');
  await expect(page.locator('.review-slip-image')).toBeVisible();
  const approveButton = page.getByRole('button', { name: 'ยืนยันสลิป', exact: true });
  await expect(approveButton).toBeEnabled();
  await expect(page.getByRole('button', { name: /ยืนยันว่าตรวจ/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'แจ้งปัญหา', exact: true })).toBeEnabled();

  await approveButton.click();
  const confirmDialog = page.getByRole('dialog', { name: 'ยืนยันการชำระเงิน' });
  await expect(confirmDialog).toBeVisible();

  const [approveResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes(`/api/admin/applications/${fixture.id}/review`) && response.request().method() === 'PATCH'),
    confirmDialog.getByRole('button', { name: 'ยืนยันการชำระเงิน', exact: true }).click(),
  ]);
  expect(approveResponse.status()).toBe(200);
  const approveBody = await approveResponse.json();
  expect(approveBody.status).toBe('approved');
  expect(approveBody.slipId).toBe(fixture.slipId);
  expect(approveBody.slipVersion).toBe(fixture.slipVersion);
  await expect(page.locator('.toast')).toContainText('อนุมัติใบสมัครแล้ว');

  // 5) Verify real PostgreSQL state: application approved, payment confirmed, inspection confirmed, and audit records slip version & reviewer
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const appRow = (await db.query('SELECT status,approved_by FROM applications WHERE id=$1', [fixture.id])).rows[0];
    expect(appRow.status).toBe('approved');
    expect(appRow.approved_by).toBeTruthy();

    const payRow = (await db.query('SELECT status,confirmed_by FROM payments WHERE id=$1', [fixture.paymentId])).rows[0];
    expect(payRow.status).toBe('confirmed');
    expect(payRow.confirmed_by).toBe(appRow.approved_by);

    const inspectionRow = (await db.query(
      'SELECT slip_version,inspected_at,confirmed_at FROM payment_slip_inspections WHERE payment_slip_id=$1 AND inspector_user_id=$2',
      [fixture.slipId, appRow.approved_by],
    )).rows[0];
    expect(inspectionRow.slip_version).toBe(fixture.slipVersion);
    expect(inspectionRow.inspected_at).toBeTruthy();
    expect(inspectionRow.confirmed_at).toBeTruthy();

    const auditRow = (await db.query(
      "SELECT actor_user_id,after_data FROM audit_logs WHERE entity_type='application' AND entity_id=$1 AND action='approve' ORDER BY id DESC LIMIT 1",
      [fixture.id],
    )).rows[0];
    expect(auditRow.actor_user_id).toBe(appRow.approved_by);
    expect(auditRow.after_data.paymentId).toBe(fixture.paymentId);
    expect(auditRow.after_data.slipId).toBe(fixture.slipId);
    expect(auditRow.after_data.slipVersion).toBe(fixture.slipVersion);
    expect(auditRow.after_data.reviewerUserId).toBe(appRow.approved_by);
    expect(auditRow.after_data.confirmedAt).toBeTruthy();
  } finally {
    await db.end();
  }
});

test('admin must open PDF slip document viewer before approving against real API and PostgreSQL', async ({ page }) => {
  const fixture = await createReviewFixture({ mimeType: 'application/pdf' });
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(`/portal-admin/applications/${fixture.id}`)}&testPersona=admin`);
  await expect(page).toHaveURL(new RegExp(`/portal-admin/applications/${fixture.id}`));
  await expect(page.locator('.review-detail')).toBeVisible();

  // 1) Showing only the PDF icon card MUST NOT enable approval, and MUST NOT record server inspection
  await expect(page.locator('.review-slip-pdf-card')).toBeVisible();
  const approveButton = page.getByRole('button', { name: 'ยืนยันสลิป', exact: true });
  await expect(approveButton).toBeDisabled();
  await expect(page.getByRole('button', { name: 'ยืนยันว่าตรวจหลักฐานการชำระเงินแล้ว' })).toHaveCount(0);

  // Direct API attempts before opening PDF must fail with 409
  const prematureConfirm = await page.request.post(`/api/admin/payment-slips/${fixture.slipId}/confirm-inspection`, {
    data: { paymentId: fixture.paymentId, slipVersion: fixture.slipVersion },
  });
  expect(prematureConfirm.status()).toBe(409);
  const prematureApprove = await page.request.patch(`/api/admin/applications/${fixture.id}/review`, {
    data: { decision: 'approve', paymentId: fixture.paymentId, slipId: fixture.slipId, slipVersion: fixture.slipVersion },
  });
  expect(prematureApprove.status()).toBe(409);

  // 2) Open the PDF document viewer -> fetches real PDF from API, renders PDF, and enables approval after preview
  const [pdfLoadResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes(`/api/admin/payment-slips/${fixture.slipId}`) && response.request().method() === 'GET'),
    page.getByRole('button', { name: `ขยายดูหลักฐานการชำระเงินของ ${fixture.name}` }).click(),
  ]);
  expect(pdfLoadResponse.status()).toBe(200);
  expect(pdfLoadResponse.headers()['content-type']).toContain('application/pdf');

  const slipDialog = page.getByRole('dialog', { name: `หลักฐานการชำระเงินของ ${fixture.name}` });
  await expect(slipDialog).toBeVisible();
  const preview = slipDialog.locator('canvas:visible');
  await expect(preview).toBeVisible();
  expect(await preview.evaluate(el => [...el.getContext('2d').getImageData(el.width/2, el.height/2, 1, 1).data])).toEqual([0,0,0,255]);
  await slipDialog.getByRole('button', { name: 'ถัดไป' }).click();
  await expect(slipDialog.getByText('หน้า 2 / 2')).toBeVisible();
  await slipDialog.getByRole('button', { name: 'ขยาย PDF' }).click();
  await expect(slipDialog.getByText('125%')).toBeVisible();
  await expect(preview).toBeVisible();
  await expect(slipDialog.getByRole('link', { name: 'ดาวน์โหลด' })).toHaveAttribute('href', /^blob:/);

  await expect(slipDialog.getByRole('button', { name: /ยืนยันว่าตรวจ/ })).toHaveCount(0);
  await slipDialog.getByRole('button', { name: 'ปิดหน้าต่าง' }).click();
  await expect(slipDialog).not.toBeVisible();
  await expect(approveButton).toBeEnabled();
  await approveButton.click();
  const confirmDialog = page.getByRole('dialog', { name: 'ยืนยันการชำระเงิน' });
  await expect(confirmDialog).toBeVisible();
  const [approveResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes(`/api/admin/applications/${fixture.id}/review`) && response.request().method() === 'PATCH'),
    confirmDialog.getByRole('button', { name: 'ยืนยันการชำระเงิน', exact: true }).click(),
  ]);
  expect(approveResponse.status()).toBe(200);
  await expect(page.locator('.toast')).toContainText('อนุมัติใบสมัครแล้ว');

  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const appRow = (await db.query('SELECT status,approved_by FROM applications WHERE id=$1', [fixture.id])).rows[0];
    expect(appRow.status).toBe('approved');
    const inspectionRow = (await db.query(
      'SELECT slip_version,inspected_at,confirmed_at FROM payment_slip_inspections WHERE payment_slip_id=$1 AND inspector_user_id=$2',
      [fixture.slipId, appRow.approved_by],
    )).rows[0];
    expect(inspectionRow.slip_version).toBe(fixture.slipVersion);
    expect(inspectionRow.confirmed_at).toBeTruthy();
    const auditRow = (await db.query(
      "SELECT actor_user_id,after_data FROM audit_logs WHERE entity_type='application' AND entity_id=$1 AND action='approve' ORDER BY id DESC LIMIT 1",
      [fixture.id],
    )).rows[0];
    expect(auditRow.after_data.slipId).toBe(fixture.slipId);
    expect(auditRow.after_data.slipVersion).toBe(fixture.slipVersion);
    expect(auditRow.after_data.reviewerUserId).toBe(appRow.approved_by);
    expect(auditRow.after_data.confirmedAt).toBeTruthy();
  } finally {
    await db.end();
  }
});

test('pending school application explains why a confirmed shared slip cannot be flagged', async ({ page }) => {
  const fixture = await createReviewFixture({ source: 'school' });
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`UPDATE payments SET application_id=NULL, school_batch_id=a.school_batch_id, status='confirmed'
      FROM applications a WHERE payments.id=$1 AND a.id=payments.application_id`, [fixture.paymentId]);
  } finally {
    await db.end();
  }
  await page.goto(`/api/auth/google/start?returnTo=${encodeURIComponent(`/portal-admin/applications/${fixture.id}`)}&testPersona=admin`);
  const drawer = page.locator('.review-detail');
  await expect(drawer.locator('.person h3 + span')).toHaveText(new RegExp(`^OC-\\d{4}-${fixture.id.toUpperCase()}$`));
  await expect(drawer).toContainText('สลิปร่วมของกลุ่มยืนยันแล้ว');
  await expect(drawer.getByRole('button', { name: 'แจ้งปัญหา', exact: true })).toHaveCount(0);
  await expect(drawer.getByRole('button', { name: 'ยืนยันสลิป' })).toBeEnabled();
});
