# Enterprise Code Review — OCEC Portal

ตรวจวันที่ 24 พฤศจิกายน 2026 · ฐาน `main@6eff2275a8b6` รวมการแก้ใน working tree ของ `PublicPortalHeader.jsx`, `PublicPortalLayout.jsx` และ `public-home-theme.css`

## ข้อสรุปสำหรับทีม

**ยังไม่ควรเปิดรับสมัครหรือประกาศผลรอบถัดไปบนระบบนี้จนกว่าจะปิด P0 และผ่าน release gate ด้านล่าง** ระบบมีพื้นฐานที่นำไปต่อได้ ทั้ง PostgreSQL transactions, unique constraints, audit trail, Google OAuth ที่ตรวจ PKCE และ nonce, และ outbox สำหรับงานส่งข้อมูล จุดเร่งด่วนคือสิทธิ์ Final X ของใบสมัครจริง การยืนยันตัวตนเพื่ออ่านและแก้ข้อมูลนักเรียน การตรวจสลิปที่ backend และความคงที่ของผลที่ประกาศแล้ว ควรแก้บน React, Fastify และ PostgreSQL ชุดเดิมโดยทยอยส่งทีละ workflow

| ระดับ | ความหมายในรายงาน | จำนวน |
| --- | --- | ---: |
| P0 | ปิดก่อนเปิด workflow ที่ได้รับผลกระทบให้ผู้ใช้จริง | 4 |
| P1 | ปิดก่อนรับภาระงานเต็มรอบ หรือก่อนเปิดใช้ integration ที่เกี่ยวข้อง | 13 |
| P2 | ทยอยแก้หลังเส้นทางหลักมีเทสต์และวัดผลได้ | 4 |

เริ่มแก้เทสต์พื้นฐานและรวบรวมกติกาที่ต้องตัดสินควบคู่กับ Final X, การอนุมัติสลิป และความคงที่ของผลประกาศ งานยืนยันตัวตนเริ่มออกแบบได้ทันทีและลงมือแก้เมื่อเจ้าของกระบวนการยืนยันว่าใครมีสิทธิ์แทนนักเรียน ดูลำดับครบทั้ง 21 รหัสใน [แผนส่งงานและเกณฑ์เปิดใช้งาน](#แผนส่งงานและเกณฑ์เปิดใช้งาน)

## ขอบเขตและผลตรวจสอบ

สำรวจทั้ง repository รวมไฟล์ JS, JSX, CSS และ SQL ที่ติดตามใน Git 159 ไฟล์ ไล่เส้นทางจาก UI ผ่าน API ไปถึง PostgreSQL และ Google Workspace ครอบคลุมทะเบียนรายบุคคลและโรงเรียน, สลิป, แค็ตตาล็อก, ผลสอบ, Heat/Final/Final X, แพ็กเกจและเสื้อ, อีเมล, Drive/Sheets, มิเกรชัน, เทสต์ และคู่มือ deploy ประเมินจากซอร์สปัจจุบันและการทดสอบภายในเครื่องด้วย Node.js 24.22.0, npm 11.19.1 และ PostgreSQL 16.15 ชั่วคราว โดยใช้ข้อมูลสมมติและ Google mocks ผลประเมิน production proxy, IAM, ปริมาณงานจริง และการกู้คืนไฟล์ Google Workspace ยังต้องยืนยันกับผู้ดูแลระบบ ไฟล์ส่งมอบ Excel และโฟลเดอร์ output เป็นสิ่งประกอบโครงการ ส่วนการตรวจ Excel ครอบคลุมโค้ดและสัญญาการนำเข้า–ส่งออก

| การตรวจ | ผล |
| --- | --- |
| `VITE_BACKEND_ENABLED=true npm run build` | ผ่าน Vite เตือน main JS chunk 969.29 kB หรือ 238.97 kB gzip และ CSS 376.69 kB หรือ 70.24 kB gzip |
| `npm test` | 80 ผ่าน, 3 ล้ม, 7 ข้ามตามเงื่อนไขของ DB runner |
| `npm run test:db -- npm test` | 136 ผ่าน, 4 ล้ม, ไม่มีเคสข้าม มิเกรชัน 001–022 ใช้ได้บนฐานเปล่า |
| รัน `test/database-final-x.test.js` ด้วย DB แยก | 1 ผ่าน แสดงว่าการล้มในชุดรวมเกี่ยวกับข้อมูลทดสอบที่อยู่ร่วมกัน |
| ตรวจ OCEC-01 ด้วย fixture ชั่วคราวตามชนิดใบสมัครจริง | ประกาศ BBB Final ได้และนับผู้มีสิทธิ์ 1 คน แต่เจ้าของใบสมัครชนิด `final` ไม่เห็นรายการ Final X |
| ตรวจ OCEC-04 ด้วย fixture ชั่วคราวใน PostgreSQL | เคสประกาศและล็อกการนำเข้าใหม่ผ่าน เมื่อเจ้าของแก้โปรไฟล์ด้วยเส้นทางปกติ ชื่อและโรงเรียนในข้อมูลผลที่ประกาศแล้วเปลี่ยนตามโปรไฟล์ |
| `npm run test:e2e` | ทั้งชุดและการลองซ้ำเฉพาะ smoke/results ติดที่ Chrome เปิดไม่ได้ใน macOS sandbox ข้อผิดพลาด `Failed to create a ProcessSingleton` เกิดก่อนตรวจพฤติกรรมหน้าเว็บ |
| ตรวจ HTML ของหน้าผลสอบจาก React render | แสดงชื่อและรางวัลของ fixture ได้ พบ locator กับ placeholder เดิมที่ไม่มีใน HTML ปัจจุบันและยังใช้ใน Playwright spec |
| `npm audit --package-lock-only --ignore-scripts` | npm Registry รายงาน dependency 5 รายการที่ได้รับผลกระทบ แบ่งเป็น Moderate 4 และ Low 1 |
| `git diff --check` | ผ่านสำหรับการแก้ที่มีอยู่ใน working tree ณ เวลาตรวจ |

**ฐานที่ควรรักษา** ใช้หน่วยสตางค์ในฐานข้อมูลและคำนวณราคาฝั่ง server, เก็บ snapshot ต้นทุนและศูนย์สอบไว้กับใบสมัคร, scope Final grant ถึง invitation, เก็บ session และ replacement token เป็น hash, และทดสอบหลายชั้นตั้งแต่ Fastify injection ถึง PostgreSQL และ Playwright. [Applications](../server/applications.js#L305) · [Auth](../server/auth.js#L56) · [Outbox](../server/integrationQueue.js#L25) · [Test strategy](testing/test-strategy.md#L30)

## P0 — ความถูกต้องของสิทธิ์ การชำระเงิน และผลสอบ

### OCEC-01 · ผู้สมัคร BBB Final จริงอาจไปต่อ Final X ไม่ได้

**หลักฐานและผลกระทบ** การส่งใบสมัคร Final เก็บ `source='final'` แต่การแสดงสิทธิ์ของเจ้าของบัญชีและการรับสิทธิ์รอบถัดไปยอมรับเฉพาะใบก่อนหน้าที่เป็น `self` หรือ `school` เทสต์เดิมสร้างใบ Heat แบบ `self` แล้วเปลี่ยนรอบใน DB เป็น Final เมื่อปรับ fixture ชั่วคราวให้ใช้ `source='final'` ตามที่ระบบบันทึกจริง การประกาศผลนับสิทธิ์ 1 คนและบัญชีเจ้าของไม่พบรายการ Final X

**แก้และรับงาน** ใช้กฎสิทธิ์จากชนิดรอบและเจ้าของของใบสมัครต้นทาง โดยให้ Final ที่ส่งจริงสืบสิทธิ์ด้วย `owner_user_id` และคงการยืนยันแยกสำหรับ Heat ที่โรงเรียนเป็นเจ้าของ เพิ่ม E2E ส่ง BBB Final ผ่าน API จริงในเครื่อง อนุมัติ นำเข้าผลเหรียญ ประกาศ และส่ง Final X ด้วยบัญชีเจ้าของทั้งที่มาจาก Heat แบบบุคคลและโรงเรียน พร้อมเคสปฏิเสธบัญชีอื่นและเคสรับสิทธิ์ซ้ำ. [บันทึก source](../server/applications.js#L510) · [เงื่อนไขรับสิทธิ์](../server/applications.js#L308) · [เงื่อนไขแสดงสิทธิ์](../server/finalEligibility.js#L107) · [Fixture เดิม](../test/database-final-x.test.js#L23)

### OCEC-02 · ชื่อและเลขท้ายเบอร์เปิดข้อมูลติดต่อและเปลี่ยนช่องทางติดต่อได้

**หลักฐานและผลกระทบ** เส้นทางสาธารณะใช้ชื่อภาษาอังกฤษกับเลขโทรศัพท์ 4 ตัวท้ายเพื่ออ่านอีเมล เบอร์เต็ม และที่อยู่ การแก้โปรไฟล์ใช้หลักฐานชุดเดียวกันและเปลี่ยนเบอร์หรืออีเมลได้เมื่อใบสมัครอนุมัติและอยู่ในช่วงแก้ไข เส้นทางยืนยันสิทธิ์ Final ของโรงเรียนใช้หลักฐานระดับเดียวกันก่อนผูกกับ Google account ที่เลือก การควบคุมปริมาณคำขออยู่ใน `Map` แยกตาม process และใช้ IP จาก proxy แบบเชื่อทุก hop ความเสี่ยงขึ้นกับการตั้งค่าหน้าแอปและเพิ่มขึ้นเมื่อมีหลาย replica

**แก้และรับงาน** ให้เจ้าของที่ลงชื่อเข้าใช้แก้ได้ตามสิทธิ์ ส่วนผู้ที่ไม่มีบัญชีใช้การยืนยันผ่านช่องทางติดต่อเดิมหรือคำเชิญจากผู้ประสานงาน ออก grant อายุสั้นที่ผูกกับผู้สมัคร รายการ และการกระทำ ตรวจซ้ำเมื่อแก้อีเมลหรือเบอร์ ใช้ rate limit ร่วมระหว่าง replica และยืนยันขอบเขต proxy ที่เชื่อถือได้ ทดสอบว่าเพียงชื่อและเลขท้ายเบอร์อ่านข้อมูลส่วนตัว แก้โปรไฟล์ หรือรับ Final ให้บัญชีอื่นไม่ได้ ทดสอบ grant หมดอายุ ใช้ซ้ำ และการล็อกเมื่อพบชื่อซ้ำ. [Public edit API](../server/index.js#L142) · [ฟิลด์ข้อมูลที่คืน](../server/applications.js#L1637) · [กฎแก้โปรไฟล์](../server/applications.js#L1125) · [Final grant](../server/finalEligibility.js#L59) · [Rate limit](../server/index.js#L21)

### OCEC-03 · Backend อนุมัติจากการมีแถวสลิปโดยไม่ผูกกับฉบับที่ตรวจ

**หลักฐานและผลกระทบ** หน้าหลังบ้านปิดปุ่มจนโหลดไฟล์ตัวอย่าง แต่ API รับ `decision` และ `paymentId` เท่านั้น ส่วน service ตรวจเพียงว่ามีแถว `payment_slips` การหายของไฟล์ Drive หรือการเปลี่ยนสลิประหว่างเปิดดูและกดอนุมัติทำให้ระบบยืนยันจากหลักฐานที่เปิดไม่ได้หรือคนละฉบับกับที่ตรวจได้ กติกานี้สำคัญกับทั้งบิลโรงเรียนและยอดชำระเพิ่ม

**แก้และรับงาน** ผูกการอนุมัติกับ `paymentId`, `slipId` หรือ version ล่าสุด และผู้ตรวจที่ยืนยันการตรวจหลักฐานหลังโหลดสำเร็จ ให้ backend ตรวจซ้ำใน transaction และตอบ 409 เมื่อสถานะหรือฉบับสลิปเปลี่ยน บันทึก version และผู้ตรวจใน audit ทดสอบไฟล์หาย การเปลี่ยนฉบับระหว่างตรวจ การกดซ้ำ และการอนุมัติคนละใบที่ใช้บิลโรงเรียนร่วมกัน. [ข้อกำหนดตรวจสลิป](../OCEC-Portal-Requirements.md#L40) · [กฎที่ UI](../src/features/admin/AdminReviewPage.jsx#L245) · [API review](../server/index.js#L385) · [กฎที่ backend](../server/applications.js#L676)

### OCEC-04 · ผลสาธารณะที่ประกาศแล้วเปลี่ยนตามข้อมูลใบสมัครและแค็ตตาล็อก

**หลักฐานและผลกระทบ** `results` เก็บรางวัลและสถานะสิทธิ์ แต่ API สาธารณะอ่านชื่อ โรงเรียน ระดับชั้น เลขสอบ และข้อมูลรอบจากตารางปัจจุบัน การทดสอบบน PostgreSQL ชั่วคราวยืนยันว่าชื่อและโรงเรียนในประกาศเดิมเปลี่ยนหลังเจ้าของแก้โปรไฟล์ตามสิทธิ์ นอกจากนี้ import ใช้ row lock ของรอบ ส่วน publish ใช้ advisory lock และตรวจว่ามีผลประกาศเดิมเฉพาะเมื่อไม่พบ draft จึงไม่มี invariant เดียวปิดช่องว่างระหว่างนำเข้ากับประกาศ

**แก้และรับงาน** ตอนประกาศให้เขียน snapshot ของฟิลด์สาธารณะจากชุดที่ตรวจแล้ว ใช้ source of truth เดียวสำหรับสถานะ publish พร้อม lock ลำดับเดียวและ constraint ที่รับรองว่ารอบมีประกาศที่ใช้งานได้หนึ่งฉบับ หากธุรกิจต้องแก้ประกาศเดิม ให้มี revision ที่ระบุผู้อนุมัติและเหตุผล Backfill จากข้อมูล import ที่เก็บไว้และให้เจ้าของผลตรวจแถวที่กู้ snapshot ได้ไม่ครบ ทดสอบว่าแก้โปรไฟล์หรือชื่อแค็ตตาล็อกแล้วผลเดิมคงเดิม และ import/publish ที่รันพร้อมกันไม่ทิ้ง draft ให้ประกาศทับ. [ข้อกำหนดผลสอบ](../OCEC-Portal-Requirements.md#L93) · [Import lock](../server/results.js#L86) · [Publish](../server/results.js#L161) · [Public query](../server/results.js#L270) · [Results schema](../server/migrations/001_initial.sql#L215)

## P1 — ความเสถียรและความพร้อม release

### OCEC-05 · งานล้าง Google Sheets ใช้เลขแถวที่เคลื่อนเมื่อเรียงข้อมูล

ตอนอัปเดตชีตระบบหาแถวด้วย developer metadata ของ Application Item ID แต่ตอนลบส่งเลขแถวที่เคยบันทึกไว้ หากเจ้าหน้าที่เรียงหรือย้ายแถวก่อน worker ทำงาน จะล้างข้อมูลของคนอื่นหรือทิ้งข้อมูลของรายการที่ถูกลบไว้ ให้ใส่ item ID และปลายทางที่คาดไว้ใน job แล้วค้นจาก metadata ขณะเขียน ใช้การอ้างอิงตาม metadata ในการแก้ค่าถ้ารองรับและให้การลบซ้ำเป็น no-op ทดสอบการเรียงและแทรกแถวระหว่าง enqueue กับ execute รวมถึงข้อมูลที่มี metadata ซ้ำ. [การสร้างงานลบ](../server/applications.js#L987) · [การล้างแถว](../server/googleWorkspace.js#L689) · [การเขียนตาม metadata](../server/applicationSheetLayout.js#L86)

### OCEC-06 · Google Drive อยู่ใน transaction ของเส้นทางรับสมัคร

การส่งใบสมัครและเปลี่ยนสลิปค้าง DB connection และ lock ระหว่างเรียก Drive รวมถึง lock ตั้งชื่อและโฟลเดอร์ ฝั่ง client ของ Google ไม่มี deadline ระดับคำขอที่แอปกำหนด และลบไฟล์ชดเชยด้วย best effort ถ้า Drive ช้าช่วงปิดรับ คนอื่นอาจส่งใบสมัครไม่ได้ และ process ที่หยุดระหว่างอัปโหลดกับ commit อาจทิ้งไฟล์กำพร้าไว้

เพิ่ม timeout และการวัดเวลาตั้งแต่ชั้น adapter จากนั้นแยก upload ออกจาก transaction โดยใช้สถานะ staged พร้อม operation ID ที่ retry ได้ และ job reconcile สำหรับไฟล์ที่ยังไม่ผูกหรือผูกแล้วแต่หาไม่พบ ให้ถือว่าใบสมัครเข้าสู่คิวตรวจหลังผูกหลักฐานครบ ทดสอบ provider ช้า ตัดการเชื่อมต่อหลัง provider รับไฟล์ และ client ส่งซ้ำหลัง response หาย. [อัปโหลดใน transaction](../server/applications.js#L491) · [Submit](../server/applications.js#L510) · [Replacement](../server/applications.js#L1711) · [Drive adapter](../server/googleWorkspace.js#L176) · [การตั้งค่า DB pool](../server/db.js#L8)

### OCEC-07 · Readiness ผ่านได้แม้ schema ที่ binary ต้องการยังขาด

`/api/ready` ใช้ migration 015 เป็นเกณฑ์ ขณะที่โค้ดปัจจุบันอ้าง schema ถึง 022 และคู่มือ Railway ระบุให้ใช้ route นี้ตัดสิน readiness ตัว runner ตรวจเลข migration นอก transaction ของแต่ละไฟล์ จึงยังมีช่องให้ migration job สองตัวเห็นว่าไฟล์เดียวกันยังไม่เคยรัน

ให้ build ประกาศรายการ migration ที่ต้องมีและตรวจว่าครบจากชุดเดียวกับ runner ใช้ lock เดียวครอบ migration job แยก liveness ของ process ออกจาก DB readiness และตรวจ production config ตั้งแต่เริ่ม service เกณฑ์ผ่านคือ DB ที่หยุดที่ 015 หรือขาด migration กลางได้ 503, DB ที่ตรง release ได้ 200 และ runner สองตัวพร้อมกันจบอย่างคาดเดาได้. [Readiness](../server/index.js#L66) · [Migration runner](../server/migrate.js#L8) · [Migration 022](../server/migrations/022_final_overseas_center.sql) · [Runbook](backend/production-runbook.md#L36)

### OCEC-08 · Test baseline ยังแดงและฐานทดสอบรั่วข้าม suite

- Poster ล้ม 2 เคสเพราะเทสต์นำภาพ fallback ขนาด **5,288,240 bytes** ไปทดสอบการอัปโหลดที่จำกัด **5,242,880 bytes** ใช้ fixture จริงที่ต่ำกว่าเพดานสำหรับ acceptance test และแยกทดสอบว่า fallback เสิร์ฟได้กับ boundary ของการอัปโหลด. [Poster tests](../test/center-poster.test.js#L6) · [Upload limit](../server/centerPoster.js#L4)
- การ์ดบัญชีรับโอนมีข้อความ empty state ใหม่ แต่เทสต์ยึดข้อความเก่า ให้ทดสอบว่ากรณีไม่มีบัญชีที่เปิดใช้แสดง empty state และซ่อนเลขบัญชี โดยผูกข้อความตรงตัวเฉพาะเมื่อเป็นข้อกำหนดผลิตภัณฑ์. [Assertion](../test/form-components.test.js#L79) · [Empty state](../src/features/applications/FormOptions.jsx#L53)
- Final X ผ่านเมื่อมี DB ของตัวเอง แต่ในชุดรวม `saveCatalogSnapshot` เจอปี `test-` ที่ยาวเกิน schema ของ service จากเทสต์ Sheets ก่อนถึงเงื่อนไขที่ตั้งใจทดสอบ แยกฐานหรือ schema ต่อ suite ใช้ fixture ที่ตรง contract และทดสอบ validation จาก payload ที่มีเฉพาะข้อมูลของเคสนั้น. [Sheets fixture](../test/database-drafts.test.js#L396) · [Final X assertion](../test/database-final-x.test.js#L44) · [Catalog validation](../server/catalog.js#L187)
- Playwright spec หน้าผลสอบยังอ้าง `.result-target-group-row`, `.results-table-card`, `.results-hero` และ placeholder แบบเดิมที่ไม่มีใน HTML ของหน้าปัจจุบัน ให้ใช้ label ของช่องค้นหาและบทบาทของตารางเพื่อทดสอบพฤติกรรม แล้วรัน E2E ในสภาพแวดล้อมที่เปิด Chromium ได้. [Results spec](../test/e2e/results-page.spec.js#L12) · [Search field ปัจจุบัน](../src/features/results/ResultsPages.jsx#L556)

ใน snapshot ที่ตรวจยังไม่มี workflow CI ที่ติดตามใน Git ให้ PR มี required checks สำหรับ clean install, production build, Node/DB tests และ browser smoke ของเส้นทางหลัก ตรวจว่า DB tests ไม่มี skip จาก config และเทสต์ผ่านเมื่อรันเดี่ยวและรันรวม กำหนด Node LTS และ PostgreSQL เวอร์ชันเดียวกับที่ใช้ deploy ใน CI. [Scripts](../package.json#L6) · [DB runner](../scripts/with-test-db.js#L45) · [Playwright config](../playwright.config.js#L6)

### OCEC-09 · Request logs ใช้ URL เต็ม และ OAuth redirect ขาดการตรวจ origin สุดท้าย

Fastify เปิด request logger ด้วยค่าเริ่มต้นซึ่งเก็บ URL เต็ม ขณะที่ลิงก์แก้สลิปใส่ bearer token ใน query ของหน้า และ callback OAuth ส่ง code/state ผ่าน query การคืนหน้าหลัง login แปลง input เป็น pathname แล้วสร้าง URL อีกครั้ง ทำให้ต้องตรวจ origin ของ URL สุดท้ายที่ส่งจริง

บันทึก route pattern และ request ID โดยตัด query ของเส้นทางที่มีความลับ รวมถึงที่ edge หากมี access log ตั้ง `Referrer-Policy: no-referrer` และ `no-store` ให้หน้า token ปลายทาง OAuth ให้ parse/canonicalize ครั้งเดียว ตรวจ exact origin และอนุญาตเส้นทางใน registry เดิม ทดสอบ valid return paths และกรณี normalization พร้อมตรวจ app/edge logs ด้วย token ทดสอบ ดูสิทธิ์อ่านและอายุของ log จริงก่อนตัดสินผลกระทบย้อนหลัง. [Request logger และ SPA](../server/index.js#L21) · [ลิงก์สลิป](../server/applications.js#L653) · [OAuth return path](../server/auth.js#L22) · [การ redirect](../server/auth.js#L105)

### OCEC-10 · การบันทึกทั้งแค็ตตาล็อกเขียนทับงานจากแท็บหรือแอดมินอื่นได้

UI ส่ง snapshot ทั้งชุด รวมรอบสอบและบัญชีรับเงิน และ API replace ข้อมูลโดยไม่ตรวจ revision เดิม การบันทึกศูนย์สอบจากแท็บเก่าอาจเขียนทับวันปิดรับ ราคา หรือบัญชีที่เพิ่งเปลี่ยนโดยอีกคน Transaction ป้องกันการบันทึกครึ่งชุด แต่ยังรับข้อมูลเก่าที่ format ถูกต้อง

เพิ่ม revision หรือ ETag ที่ตรวจและอัปเดตภายใน transaction เดียว ให้ snapshot เก่าได้ 409/412 พร้อมการโหลดใหม่ แยกคำสั่งแก้บัญชีรับเงินและรอบออกจาก autosave ทั้งชุด และยืนยันการแก้บัญชีที่ต้องแสดงหน้าโอนด้วยขั้นตอนอนุมัติที่ทีมกำหนด ทดสอบสอง session แก้ทรัพยากรเดียวกันและ snapshot เก่าที่มีข้อมูลชำระเงิน. [Client save](../src/App.jsx#L1297) · [Catalog replace](../server/catalog.js#L256) · [บันทึกบัญชีจาก snapshot](../server/catalog.js#L331)

### OCEC-11 · หน้าผลสอบและแอดมินดึงข้อมูลเกินที่ต้องแสดง

`/api/results` ไม่มี default limit และคืน `total` เท่าจำนวนแถวใน response รายการตัวกรอง aggregate ทั้งฐานทุกครั้ง แอปโหลดผลทั้งหมดตั้งแต่หน้าแรก และหน้าผลตัดหน้าที่ browser ทีหลัง ส่วน admin โหลดทุกใบสมัครพร้อมประวัติและข้อมูลติดต่อในการ bootstrap และ refresh หลังบันทึก ทำให้เวลาเปิดหน้าและแรงกดบน DB โตตามจำนวนปีและจำนวนผู้สมัคร

กำหนด page size default/max ที่ backend ใช้ลำดับแบบ deterministic พร้อม ID เป็นตัวตัดสินลำดับ และคืน cursor หรือ count ที่มีความหมาย แยก filter metadata ที่ cache ได้และใช้ projection ของ list กับ detail ให้ต่างกัน ย้ายผลเฉพาะผู้สมัครไปอยู่ในข้อมูลบัญชี แยก fetch ตามหน้าที่ใช้งาน ทดสอบหลายหน้า การค้นข้ามหน้า ชื่อซ้ำ และเพดาน bytes ด้วย fixture ตามขนาดงานจริง. [Results API](../server/index.js#L155) · [SQL และ sort](../server/results.js#L246) · [Client pagination](../src/features/results/ResultsPages.jsx#L375) · [App bootstrap](../src/App.jsx#L941) · [Query รายการใบสมัคร](../server/applications.js#L1384)

### OCEC-12 · อีเมลติดต่อทำหน้าที่เป็นสิทธิ์เข้าถึงกว้างกว่าการเป็นเจ้าของ

`listMyApplications` ใช้เงื่อนไข owner ID **หรือ** contact email โดยไม่มีข้อจำกัดว่าเป็นใบสมัครโรงเรียนหรือพ้นสถานะร่าง ฝั่งจัดการรูปและไซซ์เสื้อมีเงื่อนไขอีเมลลักษณะเดียวกัน ข้อมูลติดต่อที่คนกรอกผิด เปลี่ยนภายหลัง หรือใช้ร่วมกันจึงเปลี่ยนขอบเขตการเข้าถึงได้ รวมถึงชื่อ วันเกิด และรายละเอียดใบสมัครที่ endpoint ส่งในบัญชี

กำหนด policy ของเจ้าของ ผู้ประสานงาน ผู้สมัครที่ได้รับมอบสิทธิ์ และเจ้าหน้าที่ ให้ผูก principal ด้วย user ID หรือการ claim ที่ตรวจสอบได้ จำกัดการอ่านร่างและฟิลด์ตาม role ทดสอบอีเมลซ้ำ เปลี่ยนอีเมล ผู้ประสานงานที่ต่างโรงเรียน และการเข้าถึงรูป/ไซซ์เสื้อแยกตามสิทธิ์. [Query owner/contact](../server/applications.js#L1427) · [Photo permission](../server/applications.js#L1248) · [Shirt permission](../server/finalShirts.js#L14) · [ข้อกำหนดบัญชี](../OCEC-Portal-Requirements.md#L8)

### OCEC-13 · Outbox ยังป้องกัน worker เก่าเขียนทับผลของงานที่ถูก claim ใหม่ไม่ได้

ระบบใช้ `SKIP LOCKED` ตอน claim และกู้ job ที่ lease เกิน 10 นาที แต่ update สำเร็จหรือล้มเหลวอ้างเพียง job ID หาก worker เดิมกลับมาหลัง worker ใหม่รับ job จะเขียนทับสถานะได้ Gmail Message-ID ช่วยตามรอยและยังไม่มีหลักฐานว่าใช้รับประกัน dedupe ของการส่ง ส่วนการซิงก์ชีตอ่านข้อมูลก่อนเข้า year lock จึงอาจเขียน snapshot เก่าทีหลังได้เมื่อมีหลาย worker

เพิ่ม lease owner หรือ attempt generation และ guard ทุก update ให้ตรงผู้ถือ lease กำหนด provider deadline, bounded retry และสถานะรายการที่ต้อง reconcile เมื่อส่งแล้วแต่ไม่ได้ acknowledgement สำหรับ Sheets ให้อ่านข้อมูลล่าสุดหลังได้ lock หรือปฏิเสธ revision เก่าที่ปลายทาง ทดสอบ worker สองตัว, lease หมดอายุ, provider สำเร็จก่อน DB update ล้ม และ jobs ที่มาถึงผิดลำดับ. [Claim และ completion](../server/integrationWorker.js#L7) · [Lease recovery](../server/integrationWorker.js#L59) · [Sheets sync](../server/googleWorkspace.js#L671)

### OCEC-14 · การประกาศ Heat ยังไม่สร้างงานส่งอีเมลให้ผู้ได้สิทธิ์ Final

Requirements ระบุให้ส่งอีเมลเฉพาะผู้ผ่าน แต่ workflow publish เขียนผลและ invitation แล้วจบ โดยไม่มีการ enqueue อีเมล ให้ยืนยันกับเจ้าของกระบวนการว่ากติกานี้ยังใช้ จากนั้นเพิ่ม outbox ใน transaction เดียวกับการประกาศ ใช้ idempotency key ระดับฉบับประกาศและผู้รับ กำหนดเนื้อหาและผู้รับของใบสมัครโรงเรียนให้ชัด เทสต์ต้องพิสูจน์ว่าผู้ผ่านได้ job ครบ ผู้ไม่ผ่านไม่มี job และการกดยืนยันซ้ำไม่สร้างอีเมลเพิ่ม. [ข้อกำหนดอีเมล](../OCEC-Portal-Requirements.md#L59) · [Publish](../server/results.js#L178) · [Outbox](../server/integrationQueue.js#L25)

### OCEC-15 · Lockfile มี dependency ที่ได้รับผลจาก advisory

`npm audit` แจ้ง `@fastify/static@10.1.6`, `fast-uri@3.1.8/4.2.2`, `glob@13.0.6`, `minimatch@10.2.6` ระดับ Moderate และ `fastify@5.12.5` ระดับ Low โดย `@fastify/static` เป็นผลต่อเนื่องจาก dependency ที่ audit ระบุ ทำ PR อัปเดต direct และ transitive ให้พ้นช่วงที่ audit แจ้งด้วยการอัปเกรด upstream ก่อนใช้ override ชั่วคราว ตรวจจาก clean install, รัน audit ซ้ำและทดสอบ static serving, schema validation และ Excel workflow. [Lockfile](../package-lock.json) · [Fastify advisory](https://github.com/advisories/GHSA-389g-gv7q-r4x8) · [fast-uri advisory](https://github.com/advisories/GHSA-w74x-v6f9-j3xg) · [glob advisory](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) · [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)

### OCEC-16 · นำเข้าและประกาศผลใช้ transaction ยาวตามจำนวนแถว

Import ยอมรับถึง 20,000 แถว ตรวจรายการซ้ำด้วยการวนหาแบบกำลังสอง แล้วส่ง INSERT ทีละแถว Publish และการให้ invitation ก็มี SQL หลายรอบต่อผู้สมัคร ฝั่ง browser อ่าน workbook หลังตรวจขนาดไฟล์บีบอัดอย่างเดียว ทีมจึงควรทดสอบเพดานจริงทั้ง DB และ browser ก่อนใช้กับรอบใหญ่

เปลี่ยนการนับซ้ำเป็น `Map` ใช้ bulk insert/update แบบ chunk และ set-based validation ย้าย parse workbook ไป Web Worker หรือ staging job ตามที่ผลวัดบอก กำหนดขนาดข้อมูลหลังคลายไฟล์และจำนวนแถวที่รองรับ ทดสอบไฟล์ตามขนาดสูงสุดพร้อมกับผู้สมัครอีกกลุ่มที่กำลังใช้งาน จากนั้นกำหนดเพดานเวลาและตรวจว่าล้มกลางงานแล้วยังทิ้งสถานะที่นำกลับมาทำต่อได้. [Import](../server/results.js#L76) · [Publish loop](../server/results.js#L173) · [Workbook parser](../src/excel.js#L84)

### OCEC-17 · การปฏิบัติการและการกู้คืนยังขาดหลักฐานที่ใช้ตัดสิน release

มี runbook, request log และหน้าดูคิว แต่ entry point ยังไม่มี signal handler ที่รอ request และ worker ที่กำลังทำงานก่อนปิด ไม่มีหลักฐานใน repo ของ alert สำหรับคิวค้างหรือ provider error และ DB backup อย่างเดียวกู้ไฟล์สลิป/รูปที่เก็บ Drive ไม่ได้

เพิ่ม graceful shutdown, metrics และ alert สำหรับ queue age, งานหมด retry, DB pool wait, เวลา upload และ API error พร้อม correlation ID ที่ไม่เก็บ PII เลือกเจ้าของ on-call และ RPO/RTO ตามปฏิทินสอบ แล้วซ้อม restore PostgreSQL, ไฟล์ Drive และการเข้าถึงด้วยบัญชีบริการใน staging ตรวจว่าใบสมัครที่กู้เปิดหลักฐานได้และ publish/sync ได้โดยไม่ส่งอีเมลซ้ำ. [Entry point](../server/start.js#L1) · [Worker loop](../server/integrationWorker.js#L59) · [Runbook กู้คืน](backend/production-runbook.md#L47)

## P2 — การดูแลระบบและประสบการณ์ผู้ใช้

### OCEC-18 · หน้าผลสอบมี state เก่าค้าง และการโต้ตอบด้วยคีย์บอร์ดไม่ครบ

UI ล้างผลเดิมเมื่อเปลี่ยนตัวกรองที่ใช้ส่งให้ server แต่ request ที่ยังค้างสามารถตอบกลับทีหลังและเขียนผลของตัวกรองชุดเก่าลงใน `searchRows` หรือ `allFetchedRows` ให้ผูก response กับชุดตัวกรองที่แสดงและใช้ abort หรือ sequence guard แสดง loading, empty และ error แยกกัน และทำ tabs ให้มี ID เชื่อมกับ panel, roving focus และการเดินด้วยลูกศร ทดสอบพิมพ์ค้นหาและเปลี่ยนตัวกรองระหว่างรอ API รวมถึง keyboard-only, mobile, 200% zoom และ contrast ของ Pearl/Cobalt form theme ตาม WCAG 2.2 AA. [Request handlers](../src/features/results/ResultsPages.jsx#L287) · [Filter change](../src/features/results/ResultsPages.jsx#L489) · [Tab markup](../src/features/results/ResultsPages.jsx#L461) · [Form theme ใน working tree](../src/components/public/PublicPortalLayout.jsx#L3) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

### OCEC-19 · ต้องโหลด frontend หลาย workflow เข้ามาตั้งแต่เริ่มหน้า

`App.jsx` มีประมาณ 1,900 บรรทัดและรวม bootstrap, admin workflow, modal, routes และการเรียก API ส่วน `applications.js` รวมอีเมล การสมัคร การเงิน การแก้โปรไฟล์ และไฟล์ในไฟล์เดียว ให้เริ่มย้ายทีละ workflow ที่มี regression tests โดยแยก UI ตาม route และให้ route/service/repository ของแต่ละ domain มีสัญญาข้อมูลชัดเจน รวม validation และ policy ที่ใช้ร่วมจริงเข้าที่เดียว ตั้ง bundle budget จากค่าที่วัดได้และ lazy-load งาน Excel/หลังบ้าน โดยตรวจว่าการสลับหน้าและรูปแบบของข้อมูลเก่ายังคงใช้งานได้. [Imports](../src/App.jsx#L1) · [App bootstrap](../src/App.jsx#L900) · [Backend routes](../server/index.js#L257) · [Application service](../server/applications.js#L510)

### OCEC-20 · สิทธิ์ผู้ดูแลและวงจรชีวิตข้อมูลยังผูกกับการตั้งค่าระดับระบบ

Admin เป็น allowlist เดียวที่ทำได้ทั้งตรวจเงิน เปลี่ยนบัญชี ประกาศผล และเชื่อม Google Workspace ตาราง sessions, OAuth attempts, grants, outbox และ audit มีข้อมูลที่ต้องจัดอายุให้สอดคล้องกับงานจริง ให้กำหนด role ขั้นต่ำตามหน้าที่และขั้นตอนออกสิทธิ์/ถอนสิทธิ์ รวมถึงนโยบายข้อมูลนักเรียนสำหรับ PostgreSQL, Drive, Sheets, exports, backups และ logs ให้ผู้ดูแลยืนยันสิทธิ์ภายนอก repo ก่อนเปิดระบบ เกณฑ์รับงานคือทดสอบ role matrix, ถอนสิทธิ์ให้มีผลตาม SLA และมีผลทดสอบ purge/restore โดยเก็บประวัติที่ธุรกิจต้องใช้ตามระยะเวลาที่อนุมัติ. [Admin policy](../server/auth.js#L19) · [ข้อมูลที่เก็บ](../server/migrations/001_initial.sql#L19) · [Audit และ outbox](../server/migrations/001_initial.sql#L232) · [Workspace scopes](../server/googleWorkspace.js#L12)

### OCEC-21 · คู่มือหลักกับบันทึกการตัดสินใจระบุธุรกิจคนละแบบ

Requirements ยังบอก BBB ใช้เกณฑ์เหรียญ, ส่งผ่าน SMTP, school Final ทำต่อโดยไม่ login ได้ และ Sheets ไม่มี manual retry ส่วน test strategy บันทึกเกณฑ์ BBB Heat เป็นอันดับ 1–3, บังคับ Google login หลังยืนยันสิทธิ์ และให้ retry ได้ Runbook เก็บภาพการใช้งาน Gmail API ไว้อีกชุด ควรรวมกฎที่อนุมัติแล้วในเอกสารเดียว โดยระบุเจ้าของและวันที่ของกติกา Heat/Final/Final X, deadline ยืนยันสิทธิ์, อีเมลผลสอบ, เงื่อนไขสร้างเลข Heat อัตโนมัติ และช่วงแก้รูป/เสื้อ เชื่อมแต่ละกติกากับ acceptance test ที่ถูกเรียกใช้ใน CI. [Requirements](../OCEC-Portal-Requirements.md#L59) · [Decision log](testing/test-strategy.md#L9) · [Traceability](testing/feature-traceability.md) · [Production runbook](backend/production-runbook.md#L26)

## แผนส่งงานและเกณฑ์เปิดใช้งาน

ใช้รหัส OCEC เป็นขอบเขตของงานและใช้เกณฑ์ในตารางร่วมกับรายละเอียดของรหัสนั้น งานที่แตะหลายส่วนให้แบ่ง PR ตามขั้นที่ทดสอบได้ เช่น กำหนดสัญญา API, เพิ่มมิเกรชันและข้อมูลย้อนหลัง, แล้วเชื่อม UI หรือเปิดใช้ตามลำดับ คอลัมน์ **เริ่มเมื่อ** ระบุเฉพาะเงื่อนไขที่ต้องประสานก่อนทำงานส่วนนั้น

### ชุด 1 · ตั้งฐานเทสต์และปิด P0

| ลำดับ | รหัส | งานที่สั่งแก้ | เริ่มเมื่อ | เกณฑ์รับงาน |
| ---: | --- | --- | --- | --- |
| 1 | **OCEC-08** | แก้เทสต์แดง แยก DB fixture ปรับ Playwright spec ให้ตรงหน้า และตั้ง CI | ได้ทันที | Build, Node tests และ DB tests ผ่านใน CI ส่วน browser smoke รันบนเครื่องที่เปิด Chromium ได้ |
| 2 | **OCEC-21** | ยืนยันกติกาที่ขัดกันและบันทึกเป็นแหล่งอ้างอิงเดียว | ได้ทันที โดยคุยเรื่องผู้ยืนยันแทนนักเรียนและอีเมลผลสอบก่อน | กติกาแต่ละข้อมีเจ้าของ วันที่ตัดสินใจ และ acceptance test ที่อ้างได้ |
| 3 | **OCEC-01** | แก้การรับสิทธิ์ Final X ของเจ้าของใบสมัคร Final ที่ส่งจริง | ได้ทันทีคู่กับข้อ 1–2 | บัญชีเจ้าของจากทั้ง Heat บุคคลและโรงเรียนส่ง Final X ได้เมื่อเข้าเกณฑ์ บัญชีอื่นและการรับสิทธิ์ซ้ำถูกปฏิเสธ |
| 4 | **OCEC-03** | ผูกการอนุมัติกับหลักฐานฉบับล่าสุดที่เจ้าหน้าที่ตรวจ | ได้ทันทีคู่กับ OCEC-01 | สลิปหายหรือถูกแทนระหว่างตรวจทำให้อนุมัติไม่ได้ และ audit ระบุฉบับพร้อมผู้ตรวจ |
| 5 | **OCEC-04** | เก็บ snapshot ผลสอบที่ประกาศและบังคับกฎการ publish | ได้ทันที ให้เจ้าของผลยืนยันวิธีจัดการประกาศย้อนหลังที่กู้ข้อมูลได้ไม่ครบก่อน backfill | แก้โปรไฟล์แล้วประกาศเดิมคงเดิม และการนำเข้ากับประกาศพร้อมกันสร้างประกาศซ้ำไม่ได้ |
| 6 | **OCEC-02** | เปลี่ยนหลักฐานยืนยันตัวตนสำหรับแก้โปรไฟล์และรับสิทธิ์ผ่านโรงเรียน | ออกแบบได้ทันที ลงมือกับเส้นทางโรงเรียนเมื่อ OCEC-21 ยืนยันผู้รับสิทธิ์และวิธียืนยันในกรณีใช้ข้อมูลติดต่อร่วมกัน ประสานกฎ Final กับ OCEC-01 | ผ่านการทดสอบสิทธิ์เจ้าของ ผู้ประสานงาน และบัญชีอื่น รวมถึงหลักฐานหมดอายุ ใช้ซ้ำ และเปลี่ยนข้อมูลติดต่อ |

**เกณฑ์จบชุด 1** · Backend, Product และ QA ตรวจ P0 ทั้งสี่ด้วยข้อมูลสมมติ รวมเส้นทาง Heat → Final → Final X, สลิปฉบับล่าสุด และผลประกาศที่คงเดิม

### ชุด 2 · เตรียม staging และ pilot

| ลำดับ | รหัส | งานที่สั่งแก้ | เริ่มเมื่อ | เกณฑ์รับงาน |
| ---: | --- | --- | --- | --- |
| 7 | **OCEC-07** | ตรวจ schema readiness ตาม release และจัดลำดับ migration runner | เริ่มคู่กับ OCEC-08 และประสานมิเกรชันกับ OCEC-04 | ฐานเปล่าและฐานจาก release ก่อนหน้า migrate ได้ รุ่น schema ที่ขาดได้ 503 และ runner พร้อมกันทำงานได้ตามที่ออกแบบ |
| 8 | **OCEC-09** | ตัดค่าลับจาก request logs และตรวจ origin สุดท้ายของ OAuth redirect | ได้ทันที ตรวจ edge บน staging ร่วมกับ OCEC-02 | URL หลัง login อยู่ในขอบเขตที่กำหนด และ app/edge logs ไม่มี token หรือ OAuth code จากเคสทดสอบ |
| 9 | **OCEC-15** | อัปเดต dependency ที่ได้รับผลจาก advisory | เริ่มได้ทันที ใช้ CI จาก OCEC-08 ตรวจการเปลี่ยน | Clean install, build และ API tests ผ่าน ผล audit สะท้อนรายการที่แก้แล้ว ส่วนข้อยกเว้นที่ยังจำเป็นมีเจ้าของและวันหมดอายุ |
| 10 | **OCEC-12** | ผูกสิทธิ์บัญชี รูป และไซซ์เสื้อกับเจ้าของหรือผู้ได้รับมอบสิทธิ์ | กติกาเจ้าของและผู้รับมอบสิทธิ์จาก OCEC-02 ชัดเจน | กรณีอีเมลซ้ำหรือเปลี่ยน และผู้ประสานงานต่างโรงเรียน ผ่านการทดสอบสิทธิ์ทั้งอ่านและแก้ |
| 11 | **OCEC-10** | ป้องกันการบันทึกแค็ตตาล็อกเก่าทับราคา รอบสอบ หรือบัญชีรับเงิน | ได้ทันที หากแตะกฎผู้อนุมัติบัญชีให้ประสาน OCEC-20 | ทดสอบแอดมินสอง session แล้ว snapshot เก่าถูกแจ้ง conflict และข้อมูลที่ใหม่กว่ายังคงอยู่ |
| 12 | **OCEC-05** | ล้างแถว Google Sheets ด้วย Application Item ID | ได้ทันที ประสานรูปแบบ job กับ OCEC-13 | เรียงหรือแทรกแถวระหว่าง enqueue กับ execute แล้วล้างเฉพาะรายการเป้าหมาย การทำงานซ้ำไม่กระทบแถวอื่น |

**เกณฑ์จบชุด 2** · Platform, Backend และ QA ตรวจมิเกรชัน การยืนยันตัวตน สิทธิ์ตามบทบาท และ browser smoke บน staging ที่ใช้ข้อมูลแยก ก่อน pilot ที่ใช้ Google Sheets ให้ทดสอบการล้างแถวและตรวจสิทธิ์ Workspace ด้วย

### ชุด 3 · เตรียมรับงานเต็มรอบ

| ลำดับ | รหัส | งานที่สั่งแก้ | เริ่มเมื่อ | เกณฑ์รับงาน |
| ---: | --- | --- | --- | --- |
| 13 | **OCEC-13** | ป้องกัน worker เก่าเขียนทับสถานะ job และจัดการผลจาก provider ที่ไม่แน่นอน | ออกแบบได้ตอนเริ่ม OCEC-05 ใช้สัญญา lease เดียวกับงานใหม่ใน OCEC-06 และ OCEC-14 | ทดสอบ worker สองตัว, lease หมดอายุ, provider สำเร็จแต่ DB update ล้ม และ Sheets job มาผิดลำดับ |
| 14 | **OCEC-06** | ใส่ timeout และแยก Drive upload ออกจาก DB transaction | เริ่มทำ timeout และวัดเวลาได้ทันที ส่วน upload แบบ staged และ reconcile ใช้กฎ retry ที่ตกลงกับ OCEC-13 | provider ช้าและ client ส่งซ้ำแล้วใบสมัครไม่ซ้ำ ไฟล์ที่ยังไม่ผูกตรวจพบและจัดการได้ |
| 15 | **OCEC-14** | ส่งอีเมลแจ้งผลให้ผู้ได้สิทธิ์ Final ผ่าน outbox | เจ้าของกระบวนการยืนยันผู้รับใน OCEC-21 มีฉบับประกาศจาก OCEC-04 และกฎ retry จาก OCEC-13 | ผู้ผ่านมีงานอีเมลครบ ผู้ไม่ผ่านไม่มี และการกดยืนยันซ้ำไม่สร้างงานซ้ำ |
| 16 | **OCEC-11** | ทำ pagination ฝั่ง server และลดข้อมูล bootstrap ของหน้า public/admin | เริ่มส่วน admin ได้ทันที ส่วน public results อิง snapshot จาก OCEC-04 และขอบเขตบัญชีจาก OCEC-12 | ค้นหาข้ามหน้าได้ ลำดับคงที่เมื่อชื่อซ้ำ และ response อยู่ภายในเพดานที่ตกลง |
| 17 | **OCEC-16** | ลดเวลานำเข้าและประกาศผลด้วยการเขียนข้อมูลเป็นชุด | วัด baseline ได้ทันที เปลี่ยนเส้นทาง publish หลัง OCEC-04 ล็อกความถูกต้องของผล | ไฟล์ตามขนาดสูงสุดผ่านภายใต้โหลดที่ตกลง และล้มกลางทางแล้วกู้หรือ retry ได้ตามเกณฑ์ |
| 18 | **OCEC-17** | เพิ่ม metrics, alert, graceful shutdown และซ้อม restore | เริ่มเก็บ metrics ได้ทันที ซ้อมขั้นสุดท้ายหลัง OCEC-06, OCEC-07 และ OCEC-13 | ตรวจพบคิวค้าง กู้ PostgreSQL คู่กับไฟล์ Drive ได้ และ resume งานโดยไม่ส่งอีเมลซ้ำ |
| 19 | **OCEC-20** | แยกสิทธิ์เจ้าหน้าที่และกำหนดอายุการเก็บข้อมูล | ให้เจ้าของข้อมูลและเจ้าของงานเริ่มกำหนด role/retention ตั้งแต่ชุด 2 ประสานกับ OCEC-10 และ OCEC-12 ก่อนเปิดใช้ | role matrix และการถอนสิทธิ์ผ่าน ตรวจการลบข้อมูลตามนโยบายควบคู่กับการกู้ข้อมูลที่ยังต้องเก็บ |

**เกณฑ์จบชุด 3** · Platform, เจ้าหน้าที่สอบและการเงินซ้อมช่วงปิดรับและประกาศผลตามโหลดที่คาด ซ้อม Google outage กู้คิว และกู้ DB ควบคู่กับไฟล์จาก Drive

### ชุด 4 · ปรับหน้าผลสอบและลดภาระดูแล

| ลำดับ | รหัส | งานที่สั่งแก้ | เริ่มเมื่อ | เกณฑ์รับงาน |
| ---: | --- | --- | --- | --- |
| 20 | **OCEC-18** | กัน response เก่าเขียนทับผลค้นหาและรองรับคีย์บอร์ดในแท็บ | ทำ accessibility ได้ทันที ส่วน request state ทดสอบร่วมกับ pagination จาก OCEC-11 | คำตอบที่มาช้าไม่ทับตัวกรองล่าสุด และสลับแท็บด้วยคีย์บอร์ดได้ |
| 21 | **OCEC-19** | แยกโมดูลตาม workflow และ lazy-load โค้ดหลังบ้านกับ Excel | หลัง OCEC-08 มี regression tests และวัด bundle หลัง OCEC-11 ได้ | Bundle หน้าแรกเล็กลงตามเป้าหมาย และเส้นทางเดิมกับข้อมูลเก่ายังผ่านเทสต์ |

**เกณฑ์จบชุด 4** · Frontend และ QA ตรวจ mobile, keyboard, 200% zoom และเทียบ bundle กับ baseline เรื่องที่ทำให้ผู้ใช้เห็นผลสอบผิดให้แก้พร้อม OCEC-11 ได้ก่อนจบชุดนี้

สำหรับการทดสอบโหลด ให้เริ่มจากคาดการณ์ peak ของผู้สมัครและงานประกาศผลโดยเจ้าของระบบ แล้วทดสอบที่ **2 เท่าของ peak ที่คาด** เป็นค่าเสนอเริ่มต้น เก็บ p95 ของ list/search, submission และอายุคิว พร้อมจำนวนใบสมัครซ้ำ สลิปที่ผูกไม่ครบ ผลที่เปลี่ยนหลัง publish และแถว Sheets ที่สูญหาย สำหรับสี่ตัวหลังเกณฑ์รับงานคือ **ศูนย์** ในชุดทดสอบความเสียหาย ตัวเลข latency และ RPO/RTO ให้ตกลงจากปริมาณงานจริงและความเสียหายที่ธุรกิจยอมรับได้

สิ่งที่ต้องยืนยันจาก staging หรือผู้ดูแลระบบคือพฤติกรรม forwarded IP ของ Railway, session/cache/security headers ที่ปลายทาง, IAM และการแชร์ Drive/Sheets, สิทธิ์และ retention ของ logs, การกู้ไฟล์ และข้อตกลงการเปิดเผยผลสอบนักเรียนต่อสาธารณะ รายงานนี้ประเมินความพร้อมทางวิศวกรรมจาก repository และผลทดสอบที่ระบุไว้
