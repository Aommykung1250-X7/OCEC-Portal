import { expect, test } from '@playwright/test';
import {
  approveApplicationFixture,
  closeFixtures,
  createReviewFixture,
  restoreGoogleWorkspaceConnection,
  snapshotGoogleWorkspaceConnection,
} from './fixtures.js';

let workspaceSnapshot;

test.beforeEach(async () => {
  workspaceSnapshot = await snapshotGoogleWorkspaceConnection();
});

test.afterEach(async () => {
  await restoreGoogleWorkspaceConnection(workspaceSnapshot);
  workspaceSnapshot = null;
});

test.afterAll(closeFixtures);

test('admin can cancel or confirm a Google Workspace disconnect and reconnect', async ({ page }) => {
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/integrations/sheets&testPersona=admin');
  const record=await createReviewFixture();
  await approveApplicationFixture(record.id);
  const status=await (await page.request.get('/api/admin/integrations/status')).json();
  const round=status.copies.rounds.find(r=>r.id==='bbb-heat-2569');
  expect(round.total).toBeGreaterThan(0);
  const check=async()=>{
    const res=await page.request.post('/api/admin/integrations/sheets/check',{data:{year:round.year,competition:round.short_name,repair:true}});
    expect(res.ok(),await res.text()).toBeTruthy();
    return res.json();
  };
  expect((await check()).queued).toBeGreaterThan(0);
  expect((await check()).queued).toBe(0);
  const card = page.locator('.google-drive-connection');
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'รวมสลิปเดิมตามปี' })).toHaveCount(0);
  await card.getByRole('button', { name: 'เตรียมโฟลเดอร์ Drive' }).click();
  await expect(card.getByRole('status')).toContainText('Mock & Past-Paper');
  await expect(card.getByRole('button', { name: 'ตรวจสอบและเตรียมโฟลเดอร์ Drive' })).toBeEnabled();
  const files = page.getByText('ไฟล์ที่ Google Sheet สร้างแล้ว', { exact: true });
  await expect(files.locator('..')).toHaveJSProperty('open', false);
  await files.click();
  await expect(files.locator('..')).toHaveJSProperty('open', true);
  await expect(card.getByRole('button', { name: 'เชื่อมบัญชี Google ใหม่', exact: true })).toBeEnabled();
  const disconnect = card.getByRole('button', { name: 'ยกเลิกการเชื่อมต่อ', exact: true });
  await disconnect.click();
  const dialog = page.getByRole('dialog', { name: 'ยกเลิกการเชื่อมต่อบัญชี Google?' });
  await dialog.getByRole('button', { name: 'กลับ', exact: true }).click();
  await expect(card).toContainText('เชื่อมต่อแล้ว · workspace@ocec.test');

  await disconnect.click();
  await dialog.getByRole('button', { name: 'ยกเลิกการเชื่อมต่อ', exact: true }).click();
  await expect(card.getByRole('status')).toContainText('ยกเลิกการเชื่อมต่อแล้ว');
  await expect(disconnect).toHaveCount(0);
  const offline=await page.request.post('/api/admin/reports/download',{data:{columns:['first','last','school','grade'],mode:'item',name:'offline',format:'csv'}});
  expect(await offline.text()).toContain(record.firstName);

  await page.reload();
  const reconnect = card.getByRole('button', { name: 'เชื่อมบัญชี Google' });
  await expect(reconnect).toBeEnabled();
  const origin = new URL(page.url()).origin;
  const authorization = page.waitForRequest((request) => new URL(request.url()).hostname === 'accounts.google.com');
  await page.route('https://accounts.google.com/**', route => {
    const state = new URL(route.request().url()).searchParams.get('state');
    const callback = new URL('/api/admin/google-workspace/callback', origin);
    callback.search = new URLSearchParams({ code: 'workspace-mock-code', state });
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><script>window.location.replace(${JSON.stringify(callback.href)})</script>`,
    });
  });
  await reconnect.click();
  expect(new URL((await authorization).url()).pathname).toBe('/o/oauth2/v2/auth');
  await expect(card).toContainText('เชื่อมต่อแล้ว · workspace@ocec.test');
  await expect(card.getByText('Drive พร้อมใช้งาน', { exact: true })).toBeVisible();
});

test('integration activity distinguishes Drive, Bucket and Sheets jobs and counts unfinished work', async ({ page }) => {
  await page.route('**/api/admin/integrations/status', (route) => route.fulfill({ json: {
    workspace: { connected: true },
    queue: {
      counts: [
        { kind: 'drive.transfer_upload', status: 'running', count: 1 },
        { kind: 'bucket.delete_upload', status: 'failed', count: 1 },
        { kind: 'sheets.sync_item', status: 'completed', count: 1 },
      ],
      jobs: [
        { id: '1', kind: 'drive.transfer_upload', status: 'running', attempts: 1 },
        { id: '2', kind: 'bucket.delete_upload', status: 'failed', attempts: 1 },
        { id: '3', kind: 'sheets.sync_item', status: 'completed', attempts: 1 },
      ],
    },
  } }));
  await page.goto('/api/auth/google/start?returnTo=/portal-admin/integrations/sheets&testPersona=admin');
  await expect(page.getByText('ส่งไฟล์ไป Google Drive · กำลังดำเนินการ', { exact: true })).toBeVisible();
  await expect(page.getByText('ลบไฟล์พักจาก Bucket · ดำเนินการไม่สำเร็จ', { exact: true })).toBeVisible();
  await expect(page.getByText('ซิงก์ Google Sheets · ดำเนินการสำเร็จ', { exact: true })).toBeVisible();
  const stats = page.getByRole('article');
  await expect(stats.filter({ hasText: 'งานที่รอดำเนินการ' }).locator('strong')).toHaveText('1');
  await expect(stats.filter({ hasText: 'งานที่ต้องตรวจสอบ' }).locator('strong')).toHaveText('1');
});
