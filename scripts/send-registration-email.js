import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registrationEmail, slipIssueEmail, slipReplacedEmail } from '../server/applications.js';
import { getPool } from '../server/db.js';
import { sendGoogleWorkspaceEmail } from '../server/googleWorkspace.js';
import { registrationEmailSample as sample } from './registration-email-sample.js';

const [recipient, ...options] = process.argv.slice(2);
if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(recipient || '') || options.some((option) => !['--send', '--summaries-only'].includes(option))) {
  throw new Error('Usage: npm run email:test -- recipient@example.test [--send] [--summaries-only]');
}

const testMode = true;
const batchTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
}).format(new Date()).replace(',', '');
const schoolBatchName = sample.applicant.schoolName;
const reason = 'ตัวอย่างทดสอบ: กรุณาตรวจสอบยอดเงินและวันเวลาบนสลิป';
const adminEditedAt = '09/12/2026 14:30 น. (เวลาไทย)';
const changed = { ...sample, applicant: { ...sample.applicant, lastNameEn: 'Updated' } };
const onlineHeatItem = {
  ...sample.items[0], format: 'Online Exam', center: 'Online : Home Base',
  examEmail: sample.items[1].examEmail, feeSatang: sample.items[1].feeSatang,
};
const individualHeat = {
  ...sample, items: [onlineHeatItem], registrationTotalSatang: onlineHeatItem.feeSatang,
  totalSatang: onlineHeatItem.feeSatang + sample.paperTotalSatang,
};
const finalSample = (round) => ({
  ...sample, id: `TEST-OCEC-${round.replace(' ', '-')}`, papers: [],
  items: [{ ...sample.items[0], round, year: '2026', packageName: 'Full Student', shirtSize: 'M', guests: [{ shirtSize: 'S' }], guestsTotal: 1200, feeSatang: 420000 }],
  registrationTotalSatang: 420000, paperTotalSatang: 0, totalSatang: 420000,
});
const slipIssue = (school) => slipIssueEmail({
  applications: [sample], reason, testMode,
  schoolBatchName: school, affectedApplications: school ? 2 : 1,
});
const slipReceived = (school) => slipReplacedEmail({
  schoolBatchName: school, affectedApplications: school ? 2 : 1,
});
const messages = [
  ['heat-individual', 'สรุปใบสมัคร HEAT แบบบุคคล', registrationEmail(individualHeat, { testMode })],
  ['heat-school', 'สรุปใบสมัคร HEAT ผ่านโรงเรียน', registrationEmail(sample, { testMode, schoolBatchName })],
  ['final', 'สรุปใบสมัคร FINAL', registrationEmail(finalSample('FINAL'), { testMode })],
  ['final-x', 'สรุปใบสมัคร FINAL X', registrationEmail(finalSample('FINAL X'), { testMode })],
  ...(!options.includes('--summaries-only') ? [
    ['approval', 'ใบสมัครได้รับการอนุมัติ', registrationEmail(sample, { testMode, approved: true })],
    ['rejection', 'แจ้งผลการพิจารณาใบสมัครสอบ', registrationEmail(sample, { testMode, rejectedApplication: true, rejectedReason: 'ตัวอย่างเหตุผลสำหรับทดสอบ' })],
    ['slip-issue-individual', 'กรุณาแก้ไขสลิปชำระเงิน (บุคคล)', slipIssue('')],
    ['slip-issue-school', 'กรุณาแก้ไขสลิปชำระเงิน (โรงเรียน)', slipIssue(schoolBatchName)],
    ['slip-received-individual', 'ได้รับสลิปใหม่แล้ว (บุคคล)', slipReceived('')],
    ['slip-received-school', 'ได้รับสลิปใหม่แล้ว (โรงเรียน)', slipReceived(schoolBatchName)],
    ['admin-edit', `แก้ไขจากแอดมิน · ${adminEditedAt}`, registrationEmail(changed, { testMode, adminEditedAt })],
  ] : []),
].map(([name, heading, { text, html }]) => ({
  name, to: recipient, subject: `[TEST] OCEC | ${heading} · รอบทดสอบ ${batchTime}`,
  text: `อีเมลทดสอบ · ข้อมูลสมมติ\n\n${text}`, html,
}));

if (options.includes('--send')) {
  try {
    for (const { name, ...message } of messages) {
      const result = await sendGoogleWorkspaceEmail(message);
      console.log(`Sent ${name} to ${message.to}${result?.id ? ` (${result.id})` : ''}`);
    }
  } finally {
    await getPool().end();
  }
} else {
  const directory = await mkdtemp(join(tmpdir(), 'ocec-email-preview-'));
  for (const [index, message] of messages.entries()) {
    const base = join(directory, `${String(index + 1).padStart(2, '0')}-${message.name}`);
    await writeFile(`${base}.txt`, `To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`);
    if (message.html) await writeFile(`${base}.html`, message.html);
    console.log(message.subject);
  }
  console.log(`Prepared ${messages.length} previews for ${recipient} in ${directory}`);
}
