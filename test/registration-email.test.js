import assert from 'node:assert/strict';
import test from 'node:test';
import { registrationEmail, slipIssueEmail, slipReplacedEmail } from '../server/applications.js';
import { registrationEmailSample } from '../scripts/registration-email-sample.js';

const emailOrigin = process.env.APP_ORIGIN || 'http://localhost:3001';

test('Final email summarizes the package, applicant size and Guest charges without a public roster',()=>{
  const sample=structuredClone(registrationEmailSample);
  sample.items[0]={...sample.items[0],packageName:'Onsite + เข้าร่วมรับรางวัล',shirtSize:'SS',guests:[{firstNameEn:'PrivateParent',lastNameEn:'Smith',shirtSize:'XL'}],guestsTotal:4500};
  const {text,html}=registrationEmail(sample);
  for(const output of [text,html]){assert.match(output,/Onsite \+ เข้าร่วมรับรางวัล/);assert.match(output,/SS/);assert.match(output,/Guest 1/);assert.match(output,/4,500/);assert.doesNotMatch(output,/PrivateParent/);}
});

test('registration email includes applicant, exam, past-paper, and separated payment details', () => {
  const { text, html } = registrationEmail(registrationEmailSample);

  assert.match(text, /Sample Candidate/);
  assert.match(text, /ผู้ทดสอบ ระบบ/);
  assert.match(text, /รูปแบบ: Paper-Based\n\s+ศูนย์สอบ: Bangkok/);
  assert.match(text, /รูปแบบ: Online Exam\n\s+ศูนย์สอบ: Home Base\n\s+อีเมลเข้าสอบ: candidate@example\.test/);
  assert.match(text, /Qualifier Round 2025/);
  assert.match(text, /ค่าสมัครรวม: ฿1,410/);
  assert.match(text, /ข้อสอบเก่ารวม: ฿500/);
  assert.match(text, /ยอดรวม: ฿1,910/);
  assert.match(html, /OCEC <span style="color:#e9568c">TH<\/span>/);
  assert.match(html, /REGISTRATION SUMMARY/);
  assert.ok(html.includes(`href="${emailOrigin}/applications`));
  assert.match(html, /background:#f2faff/);
  for (const body of [text, html]) {
    assert.doesNotMatch(body, /เลขที่ใบสมัคร/);
    assert.ok(!body.includes(registrationEmailSample.id));
  }
});

test('summary header lists every exam and cards display the short round title, grade and format', () => {
  const sample = structuredClone(registrationEmailSample);
  sample.items[0].competition = 'Big Bay Bei (BBB)';
  sample.items[1].center = 'Online : Home Base';
  const { text, html } = registrationEmail(sample);
  const header = html.slice(0, html.indexOf('ข้อมูลผู้สมัคร'));
  assert.match(header, /สรุปข้อมูลการสมัครสอบ[\s\S]*BBB HEAT ROUND 2026[\s\S]*HKICO HEAT ROUND 2026/);
  assert.match(header, /background:#f3f1ff;text-align:center">/);
  assert.equal([...header.matchAll(/color:#1d39a8">(?:BBB|HKICO) HEAT ROUND 2026<\/div>/g)].length, 2);
  assert.match(text, /1\. BBB HEAT ROUND 2026\n\s+ระดับชั้น: Senior Secondary\n\s+รูปแบบ: Paper-Based\n\s+ศูนย์สอบ: Bangkok/);
  assert.match(html, /2\. HKICO HEAT ROUND 2026<\/div>\s*<div[^>]*>ระดับชั้น:.*<br>รูปแบบ: Online Exam<br>ศูนย์สอบ: Home Base<br>อีเมลเข้าสอบ: candidate@example\.test/);
  for (const body of [text, html]) assert.doesNotMatch(body, /Big Bay Bei|Mathematics|Computer|2569|Online : Home Base/);
});

test('all applicant email templates use OCEC TH branding and the portal font stack', () => {
  const messages = [
    registrationEmail(registrationEmailSample),
    registrationEmail(registrationEmailSample, { approved: true }),
    registrationEmail(registrationEmailSample, { rejectedApplication: true }),
    registrationEmail(registrationEmailSample, { adminEditedAt: '09/12/2026 14:30 น.' }),
    slipIssueEmail({ applications: [registrationEmailSample] }),
    slipReplacedEmail({ affectedApplications: 1 }),
  ];
  for (const { html, text } of messages) {
    assert.match(html, /OCEC <span style="color:#e9568c">TH<\/span>/);
    assert.match(text, /^OCEC TH · /);
    assert.doesNotMatch(`${html}${text}`, /OCEC Portal/);
    assert.match(html, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Open\+Sans:wght@400\.\.800&amp;family=Sarabun/);
    assert.match(html, /<table[^>]+width="(?:440|640)"[^>]+style="[^"]*font-family:'Open Sans','Sarabun',Tahoma,Arial,sans-serif/);
  }
});

test('admin edit and rejection emails show the updated header and competition cards', () => {
  for (const options of [{ adminEditedAt: '10/12/2026 13:45 น.' }, { rejectedApplication: true }]) {
    const { text, html } = registrationEmail(registrationEmailSample, options);
    const header = html.slice(0, html.indexOf('ข้อมูลผู้สมัคร'));
    assert.match(header, /BBB HEAT ROUND 2026[\s\S]*HKICO HEAT ROUND 2026/);
    assert.match(header, /background:#f3f1ff;text-align:center">/);
    assert.equal([...header.matchAll(/color:#1d39a8">(?:BBB|HKICO) HEAT ROUND 2026<\/div>/g)].length, 2);
    assert.match(html, /รูปแบบ: Online Exam<br>ศูนย์สอบ: Home Base<br>อีเมลเข้าสอบ:/);
    for (const body of [text, html]) assert.doesNotMatch(body, /เลขที่ใบสมัคร|TEST-OCEC-EMAIL|Big Bay Bei/);
  }
});

test('slip correction uses the same round titles and competition cards without application numbers', () => {
  const { text, html } = slipIssueEmail({ applications: [registrationEmailSample] });
  const header = html.slice(0, html.indexOf('เหตุผลที่ต้องแก้ไข'));
  assert.match(header, /กรุณาแก้ไขสลิปชำระเงิน[\s\S]*BBB HEAT ROUND 2026[\s\S]*HKICO HEAT ROUND 2026/);
  assert.match(header, /background:#f3f1ff;text-align:center">/);
  assert.equal([...header.matchAll(/color:#1d39a8">(?:BBB|HKICO) HEAT ROUND 2026<\/div>/g)].length, 2);
  assert.match(text, /1\. BBB HEAT ROUND 2026\n\s+ระดับชั้น: Senior Secondary\n\s+รูปแบบ: Paper-Based\n\s+ศูนย์สอบ: Bangkok/);
  assert.match(html, /รูปแบบ: Online Exam<br>ศูนย์สอบ: Home Base<br>อีเมลเข้าสอบ: candidate@example\.test/);
  for (const body of [text, html]) assert.doesNotMatch(body, /TEST-OCEC-EMAIL|Big Bay Bei|Mathematics|2569/);
});

test('slip receipt keeps its short confirmation and omits the application number', () => {
  const { text, html } = slipReplacedEmail({ applicationId: registrationEmailSample.id, affectedApplications: 1 });
  for (const body of [text, html]) {
    assert.match(body, /ได้รับสลิปใหม่/);
    assert.doesNotMatch(body, /TEST-OCEC-EMAIL|รายการสอบ/);
  }
});

test('registration test mode is clearly labeled and does not use a localhost tracking link', () => {
  const { text, html } = registrationEmail(registrationEmailSample, { testMode: true });

  assert.match(text, /อีเมลทดสอบระบบ/);
  assert.match(text, /ไม่ใช่ใบสมัครจริง/);
  assert.match(html, /อีเมลทดสอบ · ข้อมูลตัวอย่าง ไม่ใช่ใบสมัครจริง/);
  assert.match(html, /ตัวอย่างปุ่มติดตามใบสมัคร/);
  assert.match(html, /ไม่ได้สร้างหรือเปลี่ยนแปลงใบสมัครใด ๆ/);
  assert.doesNotMatch(html, /localhost:3001/);
});

test('registration email escapes applicant values before putting them in HTML', () => {
  const malicious = structuredClone(registrationEmailSample);
  malicious.applicant.firstNameEn = '<img src=x onerror=alert(1)>';
  const { html } = registrationEmail(malicious);

  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x onerror=alert\(1\)>/);
});

test('approved application email has only the approval message and edit and status actions', () => {
  const { text, html } = registrationEmail(registrationEmailSample, { approved: true });

  assert.match(text, /ใบสมัครได้รับการอนุมัติ/);
  assert.match(text, /แก้ไขใบสมัคร: .*\/edit/);
  assert.match(text, /\/status/);
  assert.match(html, /ใบสมัครได้รับการอนุมัติ/);
  assert.ok(html.includes(`href="${emailOrigin}/edit"`));
  assert.ok(html.includes(`href="${emailOrigin}/status"`));
  assert.equal([...html.matchAll(/<a href=/g)].length, 2);
  for (const body of [text, html]) assert.doesNotMatch(body, /Sample Candidate|BBB|HKICO|Paper-Based|Online Exam|TEST-OCEC-EMAIL|ข้อมูลผู้สมัคร|ยอดรวม|ข้อสอบเก่า/);
});

test('approved test email renders inert edit buttons and clearly says it is synthetic', () => {
  const { text, html } = registrationEmail(registrationEmailSample, { approved: true, testMode: true });

  assert.match(text, /อีเมลทดสอบ/);
  assert.match(html, /ตัวอย่างปุ่ม: แก้ไขใบสมัคร/);
  assert.match(html, /ตัวอย่างปุ่ม: ตรวจสอบสถานะ/);
  assert.doesNotMatch(html, /<a\b[^>]*href=/);
});

test('slip issue email shares the OCEC theme and uses an inert action in test mode', () => {
  const { text, html } = slipIssueEmail({
    applications: [{ id: registrationEmailSample.id, applicant: registrationEmailSample.applicant, items: registrationEmailSample.items }],
    reason: 'ยอดเงินในสลิปไม่ตรง',
    testMode: true,
  });

  assert.match(text, /ยอดเงินในสลิปไม่ตรง/);
  assert.match(text, /Paper-Based/);
  assert.match(text, /Online Exam/);
  assert.match(text, /ปุ่มส่งสลิปใหม่เป็นตัวอย่าง/);
  assert.match(html, /OCEC <span style="color:#e9568c">TH<\/span>/);
  assert.match(html, /PAYMENT SLIP UPDATE · TEST/);
  assert.match(html, /ตัวอย่างปุ่มส่งสลิปใหม่/);
  assert.match(html, /ไม่มีลิงก์ใช้งานจริง/);
  assert.doesNotMatch(html, /<a\b[^>]*href=/);
});

test('production slip issue email links to the supplied one-time replacement URL and escapes its reason', () => {
  const { text, html } = slipIssueEmail({
    reason: '<script>alert(1)</script>',
    replacementUrl: 'https://portal.example/slip-replacement?token=abc123',
  });

  assert.match(html, /href="https:\/\/portal\.example\/slip-replacement\?token=abc123"/);
  assert.match(text, /หนึ่งครั้งภายใน 3 วัน/);
  assert.match(html, /หนึ่งครั้งภายใน 3 วัน/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
});

test('school batch slip email explains that one link replaces the shared slip and approved applications stay approved', () => {
  const applications = [
    { id: 'A1', applicant: { firstNameEn: 'Ada', lastNameEn: 'One' }, items: [{ competition: 'BBB', round: 'Heat', format: 'Paper-Based' }] },
    { id: 'A2', applicant: { firstNameEn: 'Ben', lastNameEn: 'Two' }, items: [{ competition: 'BBB', round: 'Heat', format: 'Paper-Based' }] },
  ];
  const { text, html } = slipIssueEmail({
    schoolBatchName: 'Example School', affectedApplications: 2, applications,
    reason: 'เปิดสลิปไม่ได้', replacementUrl: 'https://portal.example/slip-replacement?token=batch',
  });
  assert.match(text, /จำนวนใบสมัครที่ได้รับผล: 2 ใบ/);
  assert.match(text, /Ada One\n1\. BBB HEAT ROUND/);
  assert.match(text, /Ben Two\n1\. BBB HEAT ROUND/);
  for (const body of [text, html]) assert.doesNotMatch(body, /\bA[12]\b/);
  assert.match(text, /ลิงก์นี้ใช้แทนสลิปของทั้งชุด/);
  assert.match(text, /ใบสมัครที่อนุมัติแล้วจะคงสถานะเดิม/);
  assert.match(html, /href="https:\/\/portal\.example\/slip-replacement\?token=batch"/);
});

test('applicant and reviewer text stays escaped in registration HTML', () => {
  const sample = structuredClone(registrationEmailSample);
  sample.applicant.firstNameEn = 'A & B <student>';
  const { html } = registrationEmail(sample, { rejectedReason: '<review> & details' });
  assert.match(html, /A &amp; B &lt;student&gt;/);
  assert.match(html, /&lt;review&gt; &amp; details/);
  assert.doesNotMatch(html, /<student>|<review>/);
});
