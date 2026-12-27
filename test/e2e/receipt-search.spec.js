import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { approveApplicationFixture, closeFixtures, createReviewFixture } from './fixtures.js';

test.afterAll(closeFixtures);

test('receipt reminder is visible alongside the reference while processing and after completion', async ({ page }) => {
  const id = randomUUID();
  let status = 'processing';
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route('**/api/registration-queue/' + id, route => route.fulfill({ json: { receipt: { id, status } } }));
  await page.goto('/api/auth/google/start?testPersona=candidate&returnTo=/applications/submission/' + id);
  const reminder = page.getByText('กรุณาบันทึกหน้าจอหน้านี้เพื่อเป็นหลักฐานการสมัครสอบ');
  await expect(page.getByText('รับคำขอแล้ว กำลังดำเนินการ')).toBeVisible();
  await expect(reminder).toBeInViewport();
  await expect(page.getByText(id)).toBeInViewport();
  status = 'completed';
  await expect(page.getByText('ส่งใบสมัครสำเร็จ')).toBeVisible();
  await expect(reminder).toBeInViewport();
  await expect(page.getByText(id)).toBeInViewport();
  expect((await page.request.get('/api/admin/registration-queue/' + id)).status()).toBe(403);
});

test('admin search follows registration requests and opens current individual and group records', async ({ page }) => {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const one = await createReviewFixture();
    const a = await createReviewFixture({source:'school'});
    const b = await createReviewFixture({source:'school'});
    const { rows: [batch] } = await db.query('SELECT school_batch_id AS id FROM applications WHERE id=$1', [a.id]);
    await db.query('UPDATE applications SET school_batch_id=$1 WHERE id=$2', [batch.id,b.id]);
    async function receipt(kind, status, result, error) {
      const { rows } = await db.query(`INSERT INTO registration_queue(owner_id,kind,request_id,request_hash,status,result,error,available_at)
        SELECT owner_user_id,$2,gen_random_uuid(),'fixture',$3,$4,$5,now()+interval '1 day' FROM applications WHERE id=$1 RETURNING id`,
        [kind === 'school' ? a.id : one.id,kind,status,result,error]);
      return rows[0].id;
    }
    const single = await receipt('individual','pending');
    const group = await receipt('school','completed',{batch:{id:batch.id,applicationIds:[a.id,b.id]}});
    const failed = await receipt('individual','failed',null,'รายการสอบปิดรับสมัครแล้ว');
    await page.goto('/api/auth/google/start?testPersona=admin&returnTo=/portal-admin');
    const search = page.getByRole('searchbox',{name:'ค้นหาใบสมัคร'});
    const lookup = async value => { await search.fill(value); await search.press('Enter'); };
    const panel = page.locator('.records');
    await lookup(single.toUpperCase());
    await expect(panel).toContainText('ระบบได้รับคำขอแล้ว');
    await db.query("UPDATE registration_queue SET status='completed', result=$2 WHERE id=$1",[single,{application:{id:one.id}}]);
    await expect(panel).toContainText('สมัครสำเร็จ (รอตรวจสลิป)', {timeout:10000});
    await expect(panel.locator('tbody tr')).toHaveCount(1);
    await expect(panel).toContainText(one.name);
    await lookup(failed);
    await expect(panel).toContainText('สมัครไม่สำเร็จ');
    await expect(panel).toContainText('รายการสอบปิดรับสมัครแล้ว');
    await lookup(randomUUID());
    await expect(panel).toContainText('ไม่พบเลขอ้างอิง');
    await lookup('เลขอ้างอิงคำขอ ' + single.slice(0, -1));
    await expect(panel).toContainText('กรุณาตรวจสอบเลขอ้างอิงอีกครั้ง');
    await lookup(one.id);
    await expect(panel).toContainText(one.name);
    await approveApplicationFixture(a.id);
    await lookup('เลขอ้างอิงคำขอ ' + group);
    await expect(panel.locator('tbody tr')).toHaveCount(2);
    await expect(panel.locator('tr').filter({hasText:a.name})).toContainText('ยืนยันแล้ว');
    await expect(panel.locator('tr').filter({hasText:b.name})).toContainText('รอตรวจสลิป');
    await panel.getByRole('button',{name:'ดูใบสมัคร ' + b.name + ' ' + b.id}).click();
    await expect(page.getByText('รายละเอียดใบสมัคร', {exact:true}).first()).toBeVisible();
  } finally {
    await db.end();
  }
});
