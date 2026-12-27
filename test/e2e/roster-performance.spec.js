import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

for (const size of [100,1000,5000,10000,20000]) {
  test('results workflow at '+size+' candidates',async({page,browserName})=>{
    test.skip(browserName!=='chromium','Heap metrics use Chromium');
    test.setTimeout(180000);
    const id='load-'+randomBytes(5).toString('hex');
    const db=new pg.Client({connectionString:process.env.DATABASE_URL});
    await db.connect();
    try {
      await db.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,is_open,active)
        VALUES($1,'hkimo',$1,'2026','HEAT',current_date-20,current_date-10,false,true)`,[id]);
      await page.goto('/api/auth/google/start?returnTo=/portal-admin/results&testPersona=admin');
      await expect(page.locator('#result-round-select')).toBeDisabled();
      await page.getByRole('combobox',{ name:'รายการสอบ',exact:true }).selectOption('hkimo');
      await page.locator('#result-round-select').selectOption(id);
      const data=Array.from({length:size},(_,i)=>String(i+1).padStart(6,'0')+',Candidate '+i+',School '+(i%100)+',P4');
      const file=(name,rows)=>({name,mimeType:'text/csv',buffer:Buffer.from(rows.join('\n'))});
      const metrics={size};
      let t=Date.now();
      function mark(label){metrics[label]=Date.now()-t;t=Date.now();}
      const header='ID,Name,School,Grade';
      await page.getByTestId('upload-roster').setInputFiles(file('roster.csv',[header,...data]));
      await page.getByTestId('upload-awards').setInputFiles(file('award.csv',[header+',Award',...data.slice(1).map(r=>r+',MERIT')]));
      await page.getByRole('button',{name:'เริ่มตรวจสอบและจับคู่ผลสอบ'}).click();
      await expect(page.getByTestId('unresolved-counter')).toHaveText('รอตรวจสอบ 1',{timeout:60000});
      mark('importMatchMs');
      await page.getByRole('button',{name:'ถัดไป →'}).click();
      await expect(page.getByText(/หน้า 2 \/ /)).toBeVisible();
      mark('paginationMs');
      const search=page.getByLabel('ค้นหาเลขสอบ ชื่อ โรงเรียน หรือระดับชั้น');
      await search.fill('000001');
      await expect(page.locator('[data-case-kind="unmatched"]')).toHaveCount(1);
      mark('searchMs');
      await page.getByLabel('การแก้ไขหลายรายการ').selectOption('pending');
      await page.getByRole('button',{name:'เลือกทั้งหมดตามตัวกรอง (1)'}).click();
      await page.getByRole('button',{name:'ตรวจสอบที่เลือก (1)'}).click();
      await page.getByRole('button',{name:'ยืนยันแก้ไข 1 รายการ'}).click();
      await expect(page.getByTestId('save-status')).toHaveText('บันทึกแล้ว',{timeout:60000});
      mark('saveMs');
      const cdp=await page.context().newCDPSession(page);
      metrics.reviewHeapMB=Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize/1048576);
      await page.getByRole('button',{name:'ไปสรุปและประกาศผล →'}).click();
      await page.locator('input[type=checkbox]').check();
      await page.getByRole('button',{name:'ประกาศผลสอบ'}).click();
      await expect(page.getByText('ฉบับที่ 1 (ฉบับปัจจุบัน)')).toBeVisible({timeout:60000});
      mark('summaryAndPublishMs');
      console.log(JSON.stringify(metrics));
      const result=await db.query('SELECT count(*)::int n,count(*) FILTER(WHERE status=\'pending\')::int pending FROM result_entries WHERE exam_round_id=$1',[id]);
      expect(result.rows[0]).toEqual({n:size,pending:1});
    } finally {await db.end();}
  });
}
