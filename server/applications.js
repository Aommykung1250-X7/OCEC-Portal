import { isRegistrationEmail } from "../shared/registrationEmail.js";
import { isReadableUpload, uploadErrorMessage } from './uploadIntegrity.js';
import { checkEnglishNames } from "../shared/englishNames.js";
import { formatCompetitionRoundTitle, formatGregorianCompetitionYear, openEditRoundOptions } from '../shared/competitionDisplay.js';
import { loadPublicCatalog } from './catalog.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getPool, transaction } from './db.js';
import { isCivilDate } from '../shared/civilDate.js';
import { normalizeIdentityText as normalize, registrationIdentity } from '../shared/registrationIdentity.js';
import { notifyApplicationSubmitted } from './applicationReviewEvents.js';
import { deleteRegistrationDraft } from './registrationDrafts.js';
import { applicationEditWindow, assertApplicationAccess, ACCOUNT_APPLICATION_ACCESS_SQL } from './applicationAccess.js';
import { finalGrantHash, ensureFinalXInvitations } from './finalEligibility.js';
import { deleteGoogleDriveFile, downloadGoogleDriveFile, EMAIL_BRAND, uploadGoogleDriveFile } from './googleWorkspace.js';
import { encryptQueuedEmailText, enqueueIntegrationJob } from './integrationQueue.js';
import { paymentSlipDisplayName } from './paymentSlipFiles.js';
import { nextPaymentSlipFileName } from './paymentSlipSequence.js';
import { FINAL_ONSITE_CENTER } from '../shared/finalPackages.js';
import { computeRoundLifecycle, getSourceRoundTypeFor } from '../shared/roundLifecycle.js';
import { isPastPaperCompleteForSale, normalizeSaleAcademicYear, parsePriceToSatang } from '../shared/pastPapers.js';
import { buildCertificatePhotoFileName, certificatePhotoRoundFolder } from './certificatePhotoFiles.js';
import { finalPackageCatalogFields, resolveStoredFinalSelection } from './finalPackages.js';
import { consumeTempLinkInTx, lockAndVerifyTempLinkInTx } from './tempRegistrationLinks.js';
import { consumeStagedFile, prepareStagedFile, stagedStorageEnabled } from './stagedUploads.js';
import { readBucketObject } from './objectBucket.js';
import { submitWithReceipt } from './applicationSubmissionReceipts.js';
import { expandAcademicYearValues, getEffectivePublicStatusYearValues } from './publicVisibility.js';
import { claimResultRight, finalizeClaimResultRight } from './claimResultRight.js';

const duplicateKey = (applicant, roundId) => createHash('sha256').update(registrationIdentity(applicant, roundId)).digest('hex');
const money = (satang) => satang / 100;
const hashToken = (value) => createHash('sha256').update(value).digest('hex');
const EMAIL_FONT_FAMILY = "'Open Sans','Sarabun',Tahoma,Arial,sans-serif";
const EMAIL_FONT_STYLESHEET = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400..800&amp;family=Sarabun:wght@400;500;600;700;800&amp;display=swap">';
const EMAIL_BRAND_HEADING = '<div style="font-size:22px;font-weight:800;letter-spacing:.2px;color:#302b70">OCEC <span style="color:#e9568c">TH</span></div>';

function portalUrl(path) {
  const origin = process.env.APP_ORIGIN || 'http://localhost:3001';
  return new URL(path, origin).toString();
}

async function queueEmail(client, { to, subject, text, html }, dedupeKey, { sensitive = false } = {}) {
  if (!to) return;
  const payload = {
    to,
    subject,
    ...(text ? (sensitive ? { encryptedText: encryptQueuedEmailText(text) } : { text }) : {}),
    ...(html ? (sensitive ? { encryptedHtml: encryptQueuedEmailText(html) } : { html }) : {}),
  };
  await enqueueIntegrationJob(client, 'gmail.send', payload, dedupeKey);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function formatBaht(satang) {
  return `฿${(Number(satang || 0) / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 })}`;
}

function displayDate(value) {
  if (!value) return '—';
  const match = String(value).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
}

function shortEmailHtml(title, content) {
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${EMAIL_FONT_STYLESHEET}</head>
<body style="margin:0;padding:24px 10px;background:#f3f4fb;font-family:${EMAIL_FONT_FAMILY};color:#29345f">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-family:${EMAIL_FONT_FAMILY}"><tr><td align="center">
    <table role="presentation" width="440" cellspacing="0" cellpadding="0" style="width:100%;max-width:440px;font-family:${EMAIL_FONT_FAMILY};background:#ffffff;border:1px solid #e3e6f1;border-radius:16px">
      <tr><td style="padding:24px">${EMAIL_BRAND_HEADING}<h1 style="margin:14px 0 16px;font-size:20px">${escapeHtml(title)}</h1>${content}</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

function approvalEmail(testMode) {
  const message = 'ใบสมัครได้รับการอนุมัติ';
  const actions = [['แก้ไขใบสมัคร', '/edit'], ['ตรวจสอบสถานะ', '/status']];
  const title = testMode ? `${message} · อีเมลทดสอบ` : message;
  const text = [`${EMAIL_BRAND} · ${title}`, ...actions.map(([label, path]) => testMode ? `ตัวอย่างปุ่ม: ${label}` : `${label}: ${portalUrl(path)}`)].join('\n');
  const buttons = actions.map(([label, path]) => {
    const style = 'display:block;padding:13px 16px;margin:8px 0;border-radius:9px;background:#203983;color:#ffffff;text-align:center;text-decoration:none;font-size:14px;font-weight:700';
    return testMode ? `<span style="${style}">ตัวอย่างปุ่ม: ${label}</span>` : `<a href="${escapeHtml(portalUrl(path))}" style="${style}">${label}</a>`;
  }).join('');
  return { text, html: shortEmailHtml(title, buttons) };
}

function formatEmailExam(item) {
  const online = item.format === 'Online Exam';
  const center = online ? item.center?.replace(/^Online\s*:\s*/i, '') : item.center;
  const title = formatCompetitionRoundTitle(item.short || item.competition, item);
  const details = [
    `ระดับชั้น: ${item.grade || '—'}`,
    `รูปแบบ: ${item.format || '—'}`,
    `ศูนย์สอบ: ${center || '—'}`,
  ];
  if (online && item.examEmail) details.push(`อีเมลเข้าสอบ: ${item.examEmail}`);
  if (item.packageName) {
    details.push(`แพ็กเกจ: ${item.packageName} · ไซซ์เสื้อ ${item.shirtSize || '—'}`);
    details.push(`Guest ${item.guests?.length || 0} คน · ${formatBaht(Math.round(Number(item.guestsTotal || 0) * 100))}`);
  }
  return { title, details };
}

function emailExamLines(exams) {
  return exams.map(({ title, details }, index) => `${index + 1}. ${title}\n   ${details.join('\n   ')}`);
}

function emailExamHeader(title, exams, statusLines) {
  const examHeadings = exams.map((exam) => `<div style="margin-top:6px;font-size:15px;font-weight:700;color:#1d39a8">${escapeHtml(exam.title)}</div>`).join('');
  return `<div style="margin-top:22px;padding:15px 16px;border-radius:10px;background:#f3f1ff;text-align:center">
    <div style="font-size:19px;font-weight:750;color:#29345f">${escapeHtml(title)}</div>
    ${examHeadings}
    ${statusLines.length ? `<div style="margin-top:10px;display:inline-block;padding:6px 10px;border-radius:20px;background:#fff2dc;color:#8c5913;font-size:12px;font-weight:700">${statusLines.map(escapeHtml).join('<br>')}</div>` : ''}
  </div>`;
}

function emailExamCards(exams) {
  return exams.map(({ title, details }, index) => `
    <tr><td style="padding:0 0 10px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e4e7f2;border-left:4px solid #6358bd;border-radius:10px;background:#fafaff">
        <tr><td style="padding:14px 16px">
          <div style="color:#29345f;font-size:16px;font-weight:700">${index + 1}. ${escapeHtml(title)}</div>
          <div style="padding-top:9px;color:#424e73;font-size:13px;line-height:1.7;word-break:break-word">${details.map(escapeHtml).join('<br>')}</div>
        </td></tr>
      </table>
    </td></tr>`).join('');
}

export function registrationEmail(summary, { schoolBatchName = '', testMode = false, approved = false, rejectedApplication = false, rejectedReason = '', adminEditedAt = '' } = {}) {
  if (approved) return approvalEmail(testMode);
  const rejected = rejectedApplication || Boolean(rejectedReason);
  const nameEn = [summary.applicant.firstNameEn, summary.applicant.middleNameEn, summary.applicant.lastNameEn].filter(Boolean).join(' ');
  const nameTh = [summary.applicant.firstNameTh, summary.applicant.lastNameTh].filter(Boolean).join(' ') || '—';
  const address = Object.values(summary.applicant.address || {}).map((part) => String(part || '').trim()).filter(Boolean).join(', ') || '—';
  const genderLabels = { Male: 'ชาย / Male', Female: 'หญิง / Female', 'Prefer not to say': 'ไม่ประสงค์ระบุ / Prefer not to say' };
  const applicantText = [
    `ชื่อภาษาอังกฤษ: ${nameEn || '—'}`,
    `ชื่อภาษาไทย: ${nameTh}`,
    `เพศ: ${genderLabels[summary.applicant.gender] || summary.applicant.gender || '—'}`,
    `วันเกิด: ${displayDate(summary.applicant.dateOfBirth)}`,
    `โรงเรียน: ${summary.applicant.schoolName || '—'}`,
    `อีเมล: ${summary.applicant.email || '—'}`,
    `เบอร์โทรศัพท์: ${summary.applicant.phone || '—'}`,
    `ที่อยู่: ${address}`,
  ];
  const exams = summary.items.map(formatEmailExam);
  const examLines = emailExamLines(exams);
  const paperLines = summary.papers.map((paper) => `- ${paper.title}${paper.detail ? ` · ${paper.detail}` : ''} · ${formatBaht(paper.priceSatang)}`);
  const statusLabel = rejected ? `ไม่อนุมัติใบสมัคร${rejectedReason ? ` · เหตุผล: ${rejectedReason}` : ''}`
    : adminEditedAt ? `แก้ไขจากแอดมิน · ${adminEditedAt}`
    : testMode ? 'อีเมลทดสอบ · ข้อมูลตัวอย่าง ไม่ใช่ใบสมัครจริง'
    : schoolBatchName ? `สมัครแบบกลุ่ม · ${schoolBatchName} · รอตรวจสอบการชำระเงิน`
    : 'ได้รับใบสมัครแล้ว · รอเจ้าหน้าที่ตรวจสอบสลิป';
  const emailTypeLabel = rejected ? 'APPLICATION REJECTED' : adminEditedAt ? 'APPLICATION UPDATED' : 'REGISTRATION SUMMARY';
  const emailTitle = rejected ? 'ใบสมัครไม่ผ่านการอนุมัติ' : adminEditedAt ? 'สรุปใบสมัครหลังแก้ไข' : 'สรุปข้อมูลการสมัครสอบ';
  const trackingUrl = portalUrl(adminEditedAt ? '/status' : '/applications');
  const text = [
    `${EMAIL_BRAND} · ${adminEditedAt || rejected ? emailTitle : 'สรุปใบสมัครสอบ'}`,
    ...exams.map(({ title }) => title),
    rejected ? `สถานะ: ใบสมัครไม่ผ่านการอนุมัติ${rejectedReason ? ` · เหตุผล: ${rejectedReason}` : ''}`
      : adminEditedAt ? `สถานะ: ${statusLabel}`
      : testMode ? 'อีเมลทดสอบระบบ · ข้อมูลตัวอย่าง (ไม่ใช่ใบสมัครจริง)'
      : schoolBatchName ? `ชื่อกลุ่ม: ${schoolBatchName} · รอเจ้าหน้าที่ตรวจสอบการชำระเงินของกลุ่ม`
      : 'สถานะ: ได้รับใบสมัครแล้ว · รอเจ้าหน้าที่ตรวจสอบสลิป',
    '',
    'ข้อมูลผู้สมัคร',
    ...applicantText,
    '',
    'รายการสอบ',
    ...(examLines.length ? examLines : ['—']),
    '',
    ...(paperLines.length ? ['ข้อสอบเก่า', ...paperLines, ''] : []),
    `ค่าสมัครรวม: ${formatBaht(summary.registrationTotalSatang)}`,
    `ข้อสอบเก่ารวม: ${formatBaht(summary.paperTotalSatang)}`,
    `ยอดรวม: ${formatBaht(summary.totalSatang)}`,
    '',
    testMode ? 'อีเมลนี้ใช้ทดสอบรูปแบบเท่านั้น ไม่ได้สร้างหรือเปลี่ยนแปลงใบสมัครใด ๆ' : `ติดตามใบสมัคร: ${trackingUrl}`,
  ].join('\n');

  const detailRow = (label, value) => `<tr><td style="padding:7px 12px 7px 0;color:#737d9a;font-size:13px;vertical-align:top;width:150px">${escapeHtml(label)}</td><td style="padding:7px 0;color:#29345f;font-size:14px;font-weight:600;vertical-align:top;word-break:break-word">${escapeHtml(value || '—')}</td></tr>`;
  const examCards = emailExamCards(exams);
  const paperCards = summary.papers.map((paper) => `<tr><td style="padding:10px 12px;border-bottom:1px solid #d9eaf1;color:#344568;font-size:13px">${escapeHtml(paper.title)}${paper.detail ? `<br><span style="color:#74829c;font-size:12px">${escapeHtml(paper.detail)}</span>` : ''}</td><td align="right" style="padding:10px 12px;border-bottom:1px solid #d9eaf1;color:#344568;font-size:13px;font-weight:700;white-space:nowrap">${formatBaht(paper.priceSatang)}</td></tr>`).join('');
  const html = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(emailTitle)} · ${EMAIL_BRAND}</title>
  ${EMAIL_FONT_STYLESHEET}
</head>
<body style="margin:0;padding:24px 10px;background:#f3f4fb;font-family:${EMAIL_FONT_FAMILY};color:#29345f">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-family:${EMAIL_FONT_FAMILY}">
    <tr>
      <td align="center">
        <table role="presentation" width="640" cellspacing="0" cellpadding="0" style="width:100%;max-width:640px;font-family:${EMAIL_FONT_FAMILY};background:#ffffff;border:1px solid #e3e6f1;border-radius:16px;overflow:hidden">
          <tr><td height="6" style="height:6px;background:#6158b4;border-top:3px solid #e9568c;border-bottom:3px solid #f5ac36;font-size:0;line-height:0">&nbsp;</td></tr>
          <tr>
            <td style="padding:25px 30px 20px">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    ${EMAIL_BRAND_HEADING}
                    <div style="margin-top:3px;color:#77819e;font-size:12px">ระบบสมัครสอบ · OCEC Thailand</div>
                  </td>
                  <td align="right" style="color:#f0a337;font-size:12px;font-weight:700">${emailTypeLabel}</td>
                </tr>
              </table>
              ${emailExamHeader(emailTitle, exams, [statusLabel])}
            </td>
          </tr>
          <tr>
            <td style="padding:0 30px 22px">
              ${rejectedReason ? `<div style="margin-bottom:18px;padding:13px 15px;border:1px solid #f1c8d0;border-radius:9px;background:#fff5f6;color:#8a3043;font-size:14px;line-height:1.7"><strong>เหตุผลที่ไม่อนุมัติ</strong><br>${escapeHtml(rejectedReason)}</div>` : ''}
              <div style="padding-bottom:9px;border-bottom:1px solid #e8eaf2;color:#302b70;font-size:15px;font-weight:750">ข้อมูลผู้สมัคร</div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding-top:8px">
                ${[detailRow('Student Name (English)', nameEn), detailRow('ชื่อ - สกุล (ภาษาไทย)', nameTh), detailRow('Gender / เพศ', genderLabels[summary.applicant.gender] || summary.applicant.gender || '—'), detailRow('Date of Birth', displayDate(summary.applicant.dateOfBirth)), detailRow('School Name', summary.applicant.schoolName), detailRow('Email', summary.applicant.email), detailRow('เบอร์โทรศัพท์', summary.applicant.phone), detailRow('Address / ที่อยู่', address)].join('')}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 30px 22px">
              <div style="padding-bottom:9px;border-bottom:1px solid #e8eaf2;color:#302b70;font-size:15px;font-weight:750">รายการสอบ</div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:12px">
                ${examCards || '<tr><td style="color:#75809a;font-size:13px">ไม่มีรายการสอบ</td></tr>'}
              </table>
            </td>
          </tr>
          ${summary.papers.length ? `
          <tr>
            <td style="padding:0 30px 22px">
              <div style="padding-bottom:9px;border-bottom:1px solid #e8eaf2;color:#302b70;font-size:15px;font-weight:750">ข้อสอบเก่าที่เลือก</div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:12px;border:1px solid #d9eaf1;border-radius:10px;background:#f2faff;overflow:hidden">
                ${paperCards}
              </table>
            </td>
          </tr>` : ''}
          <tr>
            <td style="padding:0 30px 26px">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #e6e8f0">
                <tr>
                  <td style="padding:12px 0;color:#687594;font-size:13px">ค่าสมัครรวม</td>
                  <td align="right" style="padding:12px 0;color:#344568;font-size:14px;font-weight:700">${formatBaht(summary.registrationTotalSatang)}</td>
                </tr>
                ${summary.papers.length ? `<tr>
                  <td style="padding:0 0 12px;color:#687594;font-size:13px">ข้อสอบเก่ารวม</td>
                  <td align="right" style="padding:0 0 12px;color:#344568;font-size:14px;font-weight:700">${formatBaht(summary.paperTotalSatang)}</td>
                </tr>` : ''}
                <tr>
                  <td style="padding:13px 14px;border-radius:9px 0 0 9px;background:#f3f1ff;color:#5147a5;font-size:15px;font-weight:750">ยอดรวม</td>
                  <td align="right" style="padding:13px 14px;border-radius:0 9px 9px 0;background:#f3f1ff;color:#5147a5;font-size:20px;font-weight:800">${formatBaht(summary.totalSatang)}</td>
                </tr>
              </table>
              <div style="margin-top:20px;text-align:center">
                ${testMode ? '<span style="display:inline-block;padding:12px 22px;border-radius:8px;background:#302b70;color:#ffffff;font-size:14px;font-weight:700">ตัวอย่างปุ่มติดตามใบสมัคร</span>' : `<a href="${escapeHtml(trackingUrl)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#302b70;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700">ติดตามใบสมัคร</a>`}
              </div>
              <div style="margin-top:16px;color:#7b849c;font-size:12px;line-height:1.7;text-align:center">${testMode ? 'อีเมลนี้จัดส่งเพื่อทดสอบรูปแบบเท่านั้น ไม่ได้สร้างหรือเปลี่ยนแปลงใบสมัครใด ๆ' : 'ระบบได้รับข้อมูลใบสมัครของคุณแล้ว หากพบปัญหาเกี่ยวกับข้อมูล กรุณาติดต่อเจ้าหน้าที่ OCEC Thailand'}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:15px 30px;background:#fafaff;border-top:1px solid #eceef5;color:#8790a8;font-size:11px;text-align:center">${EMAIL_BRAND} · ระบบสมัครสอบ OCEC Thailand</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  return { text, html };
}

export function slipIssueEmail({ applications = [], schoolBatchName = '', affectedApplications = 1, reason, replacementUrl = '', testMode = false }) {
  const groups = applications.map((application) => {
    const applicantName = [application.applicant?.firstNameEn, application.applicant?.middleNameEn, application.applicant?.lastNameEn].filter(Boolean).join(' ') || '—';
    return { applicantName, exams: (application.items || []).map(formatEmailExam) };
  });
  const examHeadings = [...new Map(groups.flatMap(({ exams }) => exams.map((exam) => [exam.title, exam]))).values()];
  const headerStatus = [];
  if (testMode) headerStatus.push('อีเมลทดสอบ · ข้อมูลตัวอย่าง ไม่มีผลกับใบสมัครจริง');
  if (schoolBatchName) {
    headerStatus.push(`ใบชำระเงินของกลุ่ม ${schoolBatchName}`, `ใบสมัครที่ได้รับผล ${Number(affectedApplications) || 1} ใบ`);
  }
  const text = [
    `${EMAIL_BRAND} · แจ้งให้แก้ไขสลิปชำระเงิน`,
    ...examHeadings.map(({ title }) => title),
    testMode ? 'อีเมลทดสอบระบบ · ข้อมูลตัวอย่าง (ไม่มีผลกับใบสมัครจริง)' : '',
    schoolBatchName ? `ใบชำระเงินของกลุ่ม ${schoolBatchName}` : '',
    schoolBatchName ? `จำนวนใบสมัครที่ได้รับผล: ${affectedApplications} ใบ` : '',
    '',
    `เหตุผล: ${reason || 'ต้องตรวจสอบสลิป'}`,
    ...(groups.length ? ['', 'รายการสอบ', ...groups.flatMap(({ applicantName, exams }) => [applicantName, ...emailExamLines(exams)])] : []),
    '',
    testMode ? 'ปุ่มส่งสลิปใหม่เป็นตัวอย่างและไม่มีลิงก์ใช้งานจริง' : `ส่งสลิปใหม่ได้หนึ่งครั้งภายใน 3 วัน: ${replacementUrl}`,
    schoolBatchName ? 'ลิงก์นี้ใช้แทนสลิปของทั้งชุด ใบสมัครที่อนุมัติแล้วจะคงสถานะเดิม' : '',
    testMode ? 'อีเมลนี้จัดส่งเพื่อทดสอบรูปแบบเท่านั้น ไม่ได้สร้างหรือเปลี่ยนแปลงใบสมัครใด ๆ' : 'หากลิงก์หมดอายุหรือพบปัญหา กรุณาติดต่อเจ้าหน้าที่ OCEC Thailand',
  ].filter((line) => line !== '').join('\n');

  const examRows = groups.map(({ applicantName, exams }) => `<tr><td style="padding:6px 0 8px;color:#29345f;font-size:14px;font-weight:700">${escapeHtml(applicantName)}</td></tr>${emailExamCards(exams)}`).join('');
  const issueAction = testMode
    ? '<span style="display:inline-block;padding:13px 22px;border-radius:8px;background:#302b70;color:#ffffff;font-size:14px;font-weight:700">ตัวอย่างปุ่มส่งสลิปใหม่</span>'
    : `<a href="${escapeHtml(replacementUrl)}" style="display:inline-block;padding:13px 22px;border-radius:8px;background:#302b70;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700">ส่งสลิปใหม่</a>`;
  const html = `<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>แจ้งให้แก้ไขสลิป OCEC</title>${EMAIL_FONT_STYLESHEET}</head>
<body style="margin:0;padding:24px 10px;background:#f3f4fb;font-family:${EMAIL_FONT_FAMILY};color:#29345f">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-family:${EMAIL_FONT_FAMILY}"><tr><td align="center">
    <table role="presentation" width="640" cellspacing="0" cellpadding="0" style="width:100%;max-width:640px;font-family:${EMAIL_FONT_FAMILY};background:#ffffff;border:1px solid #e3e6f1;border-radius:16px;overflow:hidden">
      <tr><td height="6" style="height:6px;background:#6158b4;border-top:3px solid #e9568c;border-bottom:3px solid #f5ac36;font-size:0;line-height:0">&nbsp;</td></tr>
      <tr><td style="padding:25px 30px 20px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td>${EMAIL_BRAND_HEADING}<div style="margin-top:3px;color:#77819e;font-size:12px">ระบบสมัครสอบ · OCEC Thailand</div></td><td align="right" style="color:#f0a337;font-size:12px;font-weight:700">PAYMENT SLIP UPDATE${testMode ? ' · TEST' : ''}</td></tr></table>
        ${emailExamHeader('กรุณาแก้ไขสลิปชำระเงิน', examHeadings, headerStatus)}
      </td></tr>
      <tr><td style="padding:0 30px 22px"><div style="padding:13px 15px;border-radius:9px;background:#fff9ed;color:#704b1b;font-size:14px;line-height:1.7"><strong>เหตุผลที่ต้องแก้ไข</strong><br>${escapeHtml(reason || 'ต้องตรวจสอบสลิป')}</div>
        ${examRows ? `<div style="margin-top:18px;padding-bottom:8px;border-bottom:1px solid #e8eaf2;color:#302b70;font-size:15px;font-weight:750">รายการสอบ</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:11px">${examRows}</table>` : ''}
      </td></tr>
      <tr><td align="center" style="padding:0 30px 26px">${issueAction}<div style="margin-top:12px;color:#7b849c;font-size:12px;line-height:1.7">${testMode ? 'ตัวอย่างปุ่มนี้ไม่มีลิงก์ใช้งานจริง และอีเมลนี้ไม่เปลี่ยนแปลงใบสมัครใด ๆ' : 'ลิงก์นี้ใช้ส่งสลิปใหม่ได้หนึ่งครั้งภายใน 3 วัน'}${schoolBatchName && !testMode ? '<br>ลิงก์นี้ใช้แทนสลิปของทั้งชุด ใบสมัครที่อนุมัติแล้วจะคงสถานะเดิม' : ''}</div></td></tr>
      <tr><td style="padding:15px 30px;background:#fafaff;border-top:1px solid #eceef5;color:#8790a8;font-size:11px;text-align:center">${EMAIL_BRAND} · ระบบสมัครสอบ OCEC Thailand</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  return { text, html };
}

function invalid(message, statusCode = 400, extra = {}) {
  const error = new Error(message);
  error.statusCode = statusCode;
  Object.assign(error, extra);
  return error;
}

const canonicalYearKey = (value) => formatGregorianCompetitionYear(value) || String(value ?? '').trim();
const yearQueryValues = (value) => {
  const expanded = expandAcademicYearValues([value]);
  return expanded.length ? expanded : [String(value ?? '').trim()];
};

async function hasSourcePublishedInTx(client, competitionId, year, roundType) {
  const sourceType = getSourceRoundTypeFor(roundType);
  if (!sourceType) return true;
  const res = await client.query(
    `SELECT 1 FROM (
       SELECT sr.id FROM results res
       JOIN application_items ai ON ai.id = res.application_item_id
       JOIN exam_rounds sr ON sr.id = ai.exam_round_id
       WHERE sr.competition_id = $1 AND sr.year = ANY($2::text[]) AND sr.round_type = $3
         AND res.published_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = sr.id)
       UNION ALL
       SELECT sr.id FROM result_heads h
       JOIN exam_rounds sr ON sr.id = h.exam_round_id
       WHERE sr.competition_id = $1 AND sr.year = ANY($2::text[]) AND sr.round_type = $3
     ) published_sources
     LIMIT 1`,
    [competitionId, yearQueryValues(year), sourceType],
  );
  return res.rowCount > 0;
}

async function resolveDraft(client, candidate, ownerId, finalGrantToken = null, requireFinalDetails = false, options = {}) {
  const tempLink = options.tempLink || null;
  const roundTypes = await client.query('SELECT id,round_type FROM exam_rounds WHERE id=ANY($1::text[])', [candidate.items.map(item => item.roundId)]);
  const overseasRoundIds = new Set(roundTypes.rows.filter(round => ['FINAL','FINAL_X'].includes(round.round_type)).map(round => round.id));
  const bookingItems = candidate.items.map(item => overseasRoundIds.has(item.roundId) && item.format === 'paper'
    ? { ...item, centerId: FINAL_ONSITE_CENTER.id } : item);
  const itemIds = bookingItems.map((item) => item.roundId);
  if (new Set(itemIds).size !== itemIds.length) throw invalid('An exam round can only appear once per application');
  const centerIds = [...new Set(bookingItems.map((item) => item.centerId))];
  const paperCenterIds = new Set(bookingItems.filter((item) => item.format === 'paper').map((item) => item.centerId));
  if (paperCenterIds.size > 1) throw invalid('All paper-based exams for one applicant must use the same exam center');
  const result = await client.query(`SELECT r.*, c.short_name, c.name AS competition_name, c.subject AS competition_subject, g.id AS grade_id, g.label AS grade_label,
    ec.id AS center_id, ec.code AS center_code, ec.name AS center_name
    FROM exam_rounds r
    JOIN competitions c ON c.id=r.competition_id
    JOIN exam_round_grades rg ON rg.exam_round_id=r.id
    JOIN grade_catalog g ON g.id=rg.grade_id AND g.active=true
    JOIN exam_centers ec ON ec.id=ANY($2::text[]) AND (ec.active=true OR (ec.id='center-final-overseas' AND r.round_type IN ('FINAL','FINAL_X')))
    WHERE r.id=ANY($1::text[]) AND g.id=ANY($3::text[])`, [itemIds, centerIds, bookingItems.map((item) => item.gradeId)]);
  const resolved = [];
  let roundKey = '';
  const todayResult = await client.query(
    "SELECT (COALESCE($1::timestamptz, now()) AT TIME ZONE 'Asia/Bangkok')::date AS today",
    [options.acceptedAt ?? null],
  );
  const today = dateOnly(todayResult.rows[0].today);
  if (!isCivilDate(candidate.applicant.dateOfBirth)) throw invalid('วันเกิดไม่ถูกต้อง');
  if (candidate.applicant.dateOfBirth > today) throw invalid('วันเกิดต้องไม่เกินวันที่ปัจจุบัน');
  for (const item of bookingItems) {
    const round = result.rows.find((row) => row.id === item.roundId && row.grade_id === item.gradeId && row.center_id === item.centerId);
    if (!round) throw invalid(`Exam round or grade unavailable: ${item.roundId}`);
    const nextRoundKey = `${canonicalYearKey(round.year)}::${round.round_type}`;
    if (roundKey && roundKey !== nextRoundKey) throw invalid('One application can only contain items from the same academic year and exam round');
    roundKey = nextRoundKey;
    if (round.round_type === 'FINAL_X' && round.competition_id !== 'bbb') throw invalid('Final X เปิดให้เฉพาะ BBB', 403);
    if (!round.active) throw invalid(`Exam round is closed: ${item.roundId}`);
    const openDate = dateOnly(round.open_date);
    const closeDate = dateOnly(round.close_date);
    const sourcePublished = await hasSourcePublishedInTx(client, round.competition_id, round.year, round.round_type);
    const tempLinkCoversRound = Boolean(tempLink && tempLink.exam_round_id === item.roundId);
    if (tempLinkCoversRound) {
      if (!sourcePublished) throw invalid(`Exam round requires published source results: ${item.roundId}`, 403);
    } else {
      const lifecycle = computeRoundLifecycle({
        id: round.id,
        competitionId: round.competition_id,
        year: round.year,
        roundType: round.round_type,
        openDate,
        closeDate,
        examDate: dateOnly(round.exam_date),
        scheduleConfirmed: round.schedule_confirmed,
        manualOpenOverride: round.manual_open_override,
        finalManuallyClosed: round.final_manually_closed,
        venueName: round.venue_name,
        ...finalPackageCatalogFields(round),
        sourceResultsPublished: sourcePublished,
      }, { today });
      if (!lifecycle.isOpen) {
        if (lifecycle.status === 'waiting_source_results') throw invalid(`Exam round requires published source results: ${item.roundId}`, 403);
        throw invalid(`Exam round is closed: ${item.roundId}`);
      }
    }
    if (item.format === 'online') {
      if (round.center_code !== '500' || !item.examEmail) throw invalid('Online exams require center 500 and an exam email');
    } else if (!overseasRoundIds.has(round.id)) {
      if (round.center_code === '500') throw invalid('Paper exams require an onsite center');
      const enabled = await client.query('SELECT 1 FROM exam_round_centers WHERE exam_round_id=$1 AND center_id=$2', [item.roundId, item.centerId]);
      if (!enabled.rowCount) throw invalid(`Exam center is not open for ${item.roundId}`);
    }
    let finalInvitationId = null;
    let finalGrantId = null;
    let sourceResultRightId = null;
    if (round.round_type === 'FINAL_X' && round.competition_id !== 'bbb') throw invalid('Final X เปิดให้เฉพาะ BBB', 403);
    if (['FINAL', 'FINAL_X'].includes(round.round_type)) {
      const hasRightSource = Boolean(candidate.sourceResultRightId);
      const hasLegacySource = Boolean(candidate.sourceHeatApplicationId || candidate.sourceApplicationItemId);
      if (hasRightSource && hasLegacySource) {
        throw invalid('กรุณาเลือกแหล่งสิทธิ์สมัครรอบถัดไปเพียงหนึ่งชนิด (sourceResultRightId หรือใบสมัครต้นทางเดิม)', 400);
      }
      if (hasRightSource) {
        const right = await claimResultRight(client, {
          grantHash: finalGrantHash(finalGrantToken), acceptedAt: options.acceptedAt ?? null,
          sourceResultRightId: candidate.sourceResultRightId,
          targetRoundId: item.roundId,
          userId: ownerId,
          tempLinkRightId: tempLinkCoversRound ? (tempLink.source_result_right_id || null) : null,
        });
        finalGrantId = right.grantId || null;
        sourceResultRightId = candidate.sourceResultRightId;
      } else {
        await ensureFinalXInvitations(client);
        if (!candidate.sourceHeatApplicationId) throw invalid('Final registration requires an eligible previous-round application', 403);
        const invitation = await client.query(`SELECT fi.id,fg.id AS grant_id FROM final_invitations fi
        JOIN application_items heat_item ON heat_item.id=fi.heat_application_item_id
        JOIN applications heat_application ON heat_application.id=heat_item.application_id AND heat_application.deleted_at IS NULL
        JOIN applicants heat_ap ON heat_ap.id=heat_application.applicant_id
        JOIN exam_rounds heat_round ON heat_round.id=heat_item.exam_round_id
        JOIN results res ON res.application_item_id=heat_item.id AND res.eligible_for_final=true AND res.published_at IS NOT NULL
        LEFT JOIN final_verification_grants fg ON fg.final_invitation_id=fi.id
          AND fg.heat_application_id=heat_application.id AND fg.heat_application_item_id=heat_item.id
          AND fg.token_hash=$6 AND fg.verified_user_id=$3
          AND fg.expires_at>COALESCE($11::timestamptz, now()) AND fg.claimed_at IS NULL
        WHERE fi.final_exam_round_id=$1 AND heat_application.id=$2
          AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id=heat_item.exam_round_id)
          AND ((heat_round.round_type='HEAT' AND heat_application.source='self' AND heat_application.owner_user_id=$3)
            OR (heat_round.round_type='FINAL' AND heat_application.source IN ('final','self') AND heat_application.owner_user_id=$3)
            OR (heat_application.source='school' AND fg.id IS NOT NULL)
            OR ($9::text IS NOT NULL AND (lower(heat_ap.contact_email)=lower($9) OR ($10::uuid IS NOT NULL AND heat_item.id=$10::uuid))))
          AND (
            NOT EXISTS (
              SELECT 1 FROM result_import_batches rb_any
              WHERE rb_any.exam_round_id=heat_item.exam_round_id AND rb_any.status='published'
            )
            OR EXISTS (
              SELECT 1 FROM result_import_batches rb_active
              WHERE rb_active.id=res.published_batch_id AND rb_active.status='published'
            )
            OR (
              res.published_batch_id IS NULL
              AND EXISTS (
                SELECT 1 FROM result_import_rows ir_active
                JOIN result_import_batches rb_active ON rb_active.id=ir_active.batch_id AND rb_active.status='published'
                WHERE ir_active.application_item_id=res.application_item_id
              )
            )
          )
          AND heat_round.year=ANY($7::text[]) AND (
            (heat_round.round_type='HEAT' AND $8::text='FINAL' AND (
              (heat_round.competition_id='bbb' AND upper(trim(res.award)) ~ '^(1ST|2ND|3RD)( (AWARD|PLACE|PRIZE))?$')
              OR (heat_round.competition_id<>'bbb' AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$')
            ))
            OR (heat_round.round_type='FINAL' AND $8::text='FINAL_X' AND heat_round.competition_id='bbb'
              AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$'))
          AND heat_round.competition_id=$4 AND ($5::uuid IS NULL OR heat_item.id=$5::uuid) AND fi.claimed_application_id IS NULL
        LIMIT 1 FOR UPDATE OF fi`, [
            item.roundId,
            candidate.sourceHeatApplicationId,
            ownerId,
            round.competition_id,
            candidate.sourceApplicationItemId || null,
            finalGrantHash(finalGrantToken),
            yearQueryValues(round.year),
            round.round_type,
            tempLinkCoversRound ? tempLink.recipient_email : null,
            tempLinkCoversRound ? (tempLink.source_application_item_id || null) : null,
            options.acceptedAt ?? null,
          ]);
        if (!invitation.rowCount) throw invalid('This application is not eligible for the selected Final round', 403);
        finalInvitationId = invitation.rows[0].id;
        finalGrantId = invitation.rows[0].grant_id;
      }
    }
    const key = duplicateKey(candidate.applicant, item.roundId);
    const duplicate = await client.query(`SELECT ai.application_id, a.owner_user_id FROM application_items ai
      JOIN applications a ON a.id=ai.application_id WHERE ai.duplicate_key=$1 AND a.deleted_at IS NULL`, [key]);
    if (duplicate.rowCount) throw invalid('Duplicate application', 409, { existingApplicationId: duplicate.rows[0].owner_user_id === ownerId ? duplicate.rows[0].application_id : null });
    const isFinal = ['FINAL','FINAL_X'].includes(round.round_type);
    if (!isFinal && (item.packageCode || item.shirtSize || item.guests?.length)) throw invalid('แพ็กเกจและ Guest ใช้เฉพาะรอบ Final');
    const finalSelection = isFinal && (requireFinalDetails || item.packageCode !== undefined) ? resolveStoredFinalSelection(round,item) : null;
    const fee = finalSelection ? Math.round(finalSelection.total*100) : item.format === 'online' ? round.online_price_satang : round.paper_price_satang;
    resolved.push({ input: item, round, fee, key, finalInvitationId, finalGrantId, sourceResultRightId, finalSelection });
  }
  const paperIds = candidate.pastPaperIds || [];
  if (new Set(paperIds).size !== paperIds.length) throw invalid('ไม่สามารถเลือกข้อสอบเก่าซ้ำรายการเดิมได้');
  const papers = paperIds.length
    ? await client.query(
      `SELECT pp.*, c.short_name AS competition_short_name
       FROM past_papers pp
       LEFT JOIN competitions c ON c.id = pp.competition_id
       WHERE pp.id = ANY($1::text[]) AND pp.active = true AND pp.archived = false`,
      [paperIds],
    )
    : { rows: [] };
  if (papers.rows.length !== paperIds.length) {
    throw invalid('ข้อสอบเก่าบางรายการถูกปิดใช้งานหรือยกเลิกแล้ว กรุณาตรวจสอบรายการข้อสอบเก่าอีกครั้ง', 400, {
      code: 'PAST_PAPER_NOT_FOR_SALE',
    });
  }
  const incompletePapers = papers.rows.filter((paper) => !isPastPaperCompleteForSale(paper));
  if (incompletePapers.length > 0) {
    throw invalid(
      'ข้อสอบเก่าบางรายการยังไม่พร้อมเปิดขาย (รอตรวจสอบข้อมูลในคลัง) กรุณาตรวจสอบรายการและยอดชำระอีกครั้ง',
      400,
      { code: 'PAST_PAPER_NOT_FOR_SALE', invalidPastPaperIds: incompletePapers.map((paper) => paper.id) },
    );
  }
  if (papers.rows.length > 0) {
    const rawYear = resolved[0]?.round?.year || '';
    const appYear = normalizeSaleAcademicYear(rawYear) || String(rawYear || '').trim();
    const appRoundType = String(resolved[0]?.round?.round_type || 'HEAT').trim().toUpperCase();
    // Strict explicit allowlist from central past_paper_sale_settings.
    // FINAL_X checks explicit FINAL_X setting first, then FINAL for the same academic year.
    // HEAT and FINAL never fall back to each other, to another year, or to all papers.
    let saleSettingRes = await client.query(
      `SELECT s.id, COALESCE(array_agg(i.past_paper_id) FILTER (WHERE i.past_paper_id IS NOT NULL), ARRAY[]::text[]) AS paper_ids
       FROM past_paper_sale_settings s
       LEFT JOIN past_paper_sale_items i ON i.sale_setting_id = s.id
       WHERE s.academic_year = $1 AND s.registration_round_type = $2
       GROUP BY s.id`,
      [appYear, appRoundType],
    );
    if (!saleSettingRes.rowCount && appRoundType === 'FINAL_X') {
      saleSettingRes = await client.query(
        `SELECT s.id, COALESCE(array_agg(i.past_paper_id) FILTER (WHERE i.past_paper_id IS NOT NULL), ARRAY[]::text[]) AS paper_ids
         FROM past_paper_sale_settings s
         LEFT JOIN past_paper_sale_items i ON i.sale_setting_id = s.id
         WHERE s.academic_year = $1 AND s.registration_round_type = 'FINAL'
         GROUP BY s.id`,
        [appYear],
      );
    }
    const allowedSet = new Set(saleSettingRes.rows[0]?.paper_ids || []);
    const disallowed = papers.rows.filter((paper) => !allowedSet.has(paper.id));
    if (!saleSettingRes.rowCount || disallowed.length > 0) {
      throw invalid(
        'ข้อสอบเก่าบางรายการไม่ได้เปิดขายในรอบและปีการศึกษานี้ กรุณาตรวจสอบรายการและยอดชำระอีกครั้ง',
        400,
        { code: 'PAST_PAPER_NOT_FOR_SALE', invalidPastPaperIds: disallowed.map((paper) => paper.id) },
      );
    }
    if (candidate.expectedPastPaperPrices && typeof candidate.expectedPastPaperPrices === 'object') {
      const priceMismatches = [];
      for (const paper of papers.rows) {
        if (!Object.hasOwn(candidate.expectedPastPaperPrices, paper.id)) continue;
        const expectedSatang = parsePriceToSatang(candidate.expectedPastPaperPrices[paper.id]);
        if (expectedSatang !== null && expectedSatang !== Number(paper.price_satang)) {
          priceMismatches.push(paper.id);
        }
      }
      if (priceMismatches.length > 0) {
        throw invalid(
          'ราคาข้อสอบเก่ามีการเปลี่ยนแปลงระหว่างกรอกฟอร์ม กรุณาตรวจสอบรายการและยอดชำระใหม่อีกครั้ง',
          409,
          { code: 'PAST_PAPER_PRICE_CHANGED', changedPastPaperIds: priceMismatches },
        );
      }
    }
  }
  return { items: resolved, papers: papers.rows };
}

async function insertDraft(client, candidate, ownerId, source, batchId = null, status = 'draft', finalGrantToken = null, options = {}) {
  if (batchId && (!candidate.applicant.schoolName?.trim() || candidate.applicant.schoolName.trim() === 'Other')) throw invalid('กรุณาระบุโรงเรียนของผู้สมัครแต่ละคน');
  const { items, papers } = await resolveDraft(client, candidate, ownerId, finalGrantToken, status !== 'draft', options);
  const hasFinal = items.some(({ round }) => ['FINAL', 'FINAL_X'].includes(round.round_type));
  if (status !== 'draft' && hasFinal && source !== 'final') throw invalid('Final registration requires the Final flow', 403);
  if (status !== 'draft' && hasFinal && !candidate.certificatePhoto) throw invalid('กรุณาแนบรูปนักเรียนก่อนส่งใบสมัคร Final / Final X');
  if (items.some(({ finalGrantId }) => finalGrantId) && items.length !== 1) throw invalid('Verify each school Final exam separately', 403);
  const p = candidate.applicant;
  const applicant = await client.query(`INSERT INTO applicants(first_name_en,middle_name_en,last_name_en,first_name_th,last_name_th,date_of_birth,school_name,contact_email,contact_phone,address,gender,certificate_school_name)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [p.firstNameEn.trim(), p.middleNameEn?.trim() || '', p.lastNameEn.trim(), p.firstNameTh || null, p.lastNameTh || null, p.dateOfBirth, p.schoolName.trim(), p.contactEmail.trim(), p.contactPhone.trim(), p.address || {}, p.gender || null, p.certificateSchoolName?.trim() || null]);
  const registration = items.reduce((sum, item) => sum + item.fee, 0);
  const paperTotal = papers.reduce((sum, paper) => sum + paper.price_satang, 0);
  const application = await client.query(`INSERT INTO applications(applicant_id,owner_user_id,school_batch_id,source,status,registration_total_satang,paper_total_satang,source_heat_application_id,marketing_consent,template_publication_opt_out,submitted_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11::timestamptz,now())) RETURNING id`,
  [applicant.rows[0].id, ownerId, batchId, source, status, registration, paperTotal, candidate.sourceHeatApplicationId || null,
    Boolean(candidate.marketingConsent), candidate.templatePublicationOptOut ?? null, options.acceptedAt ?? null]);
  for (const { input, round, fee, key, finalInvitationId, finalGrantId, sourceResultRightId, finalSelection } of items) {
    const centerName = ['FINAL', 'FINAL_X'].includes(round.round_type) && input.format !== 'online'
      ? (String(round.venue_name || '').trim() || round.center_name)
      : round.center_name;
    const snapshot = { competitionId: round.competition_id, competition: round.competition_name, short: round.short_name, roundId: round.id, roundTitle: round.title, year: round.year, grade: round.grade_label, venueName: round.venue_name || null, center: { id: round.center_id, code: round.center_code, name: centerName }, format: input.format, fee: money(fee), ...(finalSelection ? {package:{code:finalSelection.code,label:finalSelection.label,basePrice:finalSelection.basePrice,guestPrice:finalSelection.guestPrice}} : {}) };
    const insertedItem = await client.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,online_exam_email,fee_satang,snapshot,duplicate_key,shirt_size,final_package_code,final_package_price_satang,final_guest_price_satang,final_guests)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [application.rows[0].id, input.roundId, input.gradeId, input.format, input.centerId, input.format === 'online' ? input.examEmail : null, fee, snapshot, key,
        finalSelection?.shirtSize || null, finalSelection?.code || null, finalSelection ? Math.round(finalSelection.basePrice*100) : null, finalSelection && finalSelection.guestPrice != null ? Math.round(finalSelection.guestPrice*100) : null, JSON.stringify(finalSelection?.guests || [])]);
    if (sourceResultRightId && status !== 'draft') {
      await finalizeClaimResultRight(client, {
        sourceResultRightId,
        userId: ownerId,
        applicationId: application.rows[0].id,
        itemId: insertedItem.rows[0].id,
      });
    }
    if (finalInvitationId && status !== 'draft') {
      const claimed = await client.query('UPDATE final_invitations SET claimed_application_id=$1 WHERE id=$2 AND claimed_application_id IS NULL', [application.rows[0].id, finalInvitationId]);
      if (!claimed.rowCount) throw invalid('Final eligibility was already used by another application', 409);
    }
    if (status !== 'draft' && finalGrantId) {
        const consumed = await client.query(`UPDATE final_verification_grants SET claimed_at=now()
          WHERE id=$1 AND verified_user_id=$2 AND expires_at>COALESCE($3::timestamptz,now()) AND claimed_at IS NULL RETURNING id`,
          [finalGrantId, ownerId, options.acceptedAt ?? null]);
        if (!consumed.rowCount) throw invalid('Final verification expired or already used', 403);
    }
  }
  for (const paper of papers) {
    const unitPriceSatang = Number(paper.price_satang || 0);
    const paperSnapshot = {
      id: paper.id,
      title: paper.title,
      detail: paper.detail || '',
      competitionId: paper.competition_id || null,
      competitionShort: paper.competition_short_name || null,
      paperYear: paper.paper_year != null ? Number(paper.paper_year) : null,
      paperRoundType: paper.paper_round_type || null,
      quantity: 1,
      unitPrice: money(unitPriceSatang),
      price: money(unitPriceSatang),
      totalPrice: money(unitPriceSatang),
    };
    await client.query(
      `INSERT INTO application_past_papers(
         application_id, past_paper_id, price_satang, quantity, unit_price_satang, total_satang,
         title_snapshot, competition_id_snapshot, competition_short_snapshot,
         paper_year_snapshot, paper_round_type_snapshot, snapshot
       ) VALUES($1,$2,$3,1,$3,$3,$4,$5,$6,$7,$8,$9)`,
      [
        application.rows[0].id,
        paper.id,
        unitPriceSatang,
        paper.title,
        paper.competition_id || null,
        paper.competition_short_name || null,
        paper.paper_year != null ? Number(paper.paper_year) : null,
        paper.paper_round_type || null,
        paperSnapshot,
      ],
    );
  }
  await client.query('INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data) VALUES($1,$2,$3,$4,$5)', [ownerId, 'application', application.rows[0].id, status === 'draft' ? 'create_draft' : 'submit', { source, registration: money(registration), papers: money(paperTotal), status, ...(options.tempLink ? { tempLinkId: options.tempLink.id } : {}) }]);
  return {
    id: application.rows[0].id,
    hasFinal,
    total: money(registration + paperTotal),
    emailSummary: {
      id: application.rows[0].id,
      applicant: {
        firstNameEn: p.firstNameEn.trim(), middleNameEn: p.middleNameEn?.trim() || '', lastNameEn: p.lastNameEn.trim(),
        firstNameTh: p.firstNameTh || '', lastNameTh: p.lastNameTh || '', gender: p.gender || '', dateOfBirth: p.dateOfBirth,
        schoolName: p.schoolName.trim(), email: p.contactEmail.trim(), phone: p.contactPhone.trim(), address: p.address || {},
      },
      items: items.map(({ input, round, fee, finalSelection }) => ({
        competition: round.competition_name, short: round.short_name,
        round: round.title, roundType: round.round_type, year: round.year, grade: round.grade_label,
        format: input.format === 'online' ? 'Online Exam' : 'Paper-Based',
        center: ['FINAL', 'FINAL_X'].includes(round.round_type) && input.format !== 'online' ? (String(round.venue_name || '').trim() || round.center_name) : round.center_name,
        examEmail: input.format === 'online' ? input.examEmail : '', feeSatang: fee,
        ...(finalSelection ? {packageName:finalSelection.label,packageFee:finalSelection.basePrice,guests:finalSelection.guests,guestUnitPrice:finalSelection.guestPrice,guestsTotal:finalSelection.guestTotal,shirtSize:finalSelection.shirtSize} : {}),
      })),
      papers: papers.map((paper) => ({ title: paper.title, detail: paper.detail, priceSatang: paper.price_satang })),
      registrationTotalSatang: registration,
      paperTotalSatang: paperTotal,
      totalSatang: registration + paperTotal,
    },
  };
}

export async function createIndividualDraft(candidate, ownerId, finalGrantToken = null) {
  try {
    const source = candidate.source === 'final' ? 'final' : 'self';
    const { emailSummary, ...draft } = await transaction((client) => insertDraft(client, candidate, ownerId, source, null, 'draft', finalGrantToken));
    return draft;
  }
  catch (error) { throw await clarifyDuplicate(error, [candidate], ownerId); }
}

async function insertGroup(client, batch, ownerId, coordinatorEmail, status) {
  // A sibling row in this transaction cannot be opened as an existing application after rollback.
  const firstMember = new Map();
  for (const [index, candidate] of batch.applicants.entries()) {
    for (const { roundId } of candidate.items) {
      const key = duplicateKey(candidate.applicant, roundId);
      const previous = firstMember.get(key);
      if (previous !== undefined && previous !== index) {
        throw invalid(`ผู้สมัครคนที่ ${index + 1} มีรายการสอบซ้ำกับคนที่ ${previous + 1} กรุณาตรวจสอบข้อมูล`, 409);
      }
      firstMember.set(key, index);
    }
  }
  const id = randomUUID();
  const code = id.slice(0, 8).toUpperCase();
  // Legacy clients still submit a shared school name. Never use it as a student's school.
  const legacyName = batch.groupName == null ? batch.schoolName?.trim() : '';
  const groupName = batch.groupName?.trim() || legacyName || `กลุ่มผู้สมัคร #${code}`;
  const slipOwner = legacyName || `GROUP-${code}`;
  await client.query(`INSERT INTO school_batches(id,coordinator_user_id,coordinator_email,school_name,source,total_satang,status,group_name)
    VALUES($1,$2,$3,$4,$5,0,$6,$7)`, [id, ownerId, coordinatorEmail, slipOwner, batch.source, status, groupName]);
  return { id, groupName, slipOwner };
}

export async function createSchoolDraft(batch, ownerId, coordinatorEmail) {
  try { return await transaction(async (client) => {
    const group = await insertGroup(client, batch, ownerId, coordinatorEmail, 'draft');
    const applicationIds = [];
    let total = 0;
    for (const candidate of batch.applicants) {
      const draft = await insertDraft(client, candidate, ownerId, 'school', group.id);
      applicationIds.push(draft.id);
      total += Math.round(draft.total * 100);
    }
    await client.query('UPDATE school_batches SET total_satang=$1 WHERE id=$2', [total, group.id]);
    return { id: group.id, applicationIds, total: money(total) };
  }); }
  catch (error) { throw await clarifyDuplicate(error, batch.applicants, ownerId); }
}

async function parsePaymentSlip(slip) {
  if (!slip || typeof slip.dataBase64 !== 'string') throw invalid('A payment slip is required');
  const mimeType = String(slip.mimeType || '').toLowerCase();
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(mimeType)) throw invalid('Payment slip must be a PDF, JPG, or PNG file');
  const fileName = String(slip.fileName || 'payment-slip').replace(/^.*[\\/]/, '').replace(/[\r\n\x00]/g, '').trim().slice(0, 180) || 'payment-slip';
  const encoded = slip.dataBase64.replace(/^data:[^,]+,/, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) throw invalid('Payment slip data is invalid');
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw invalid('Payment slip must be no larger than 10 MB');
  if (!await isReadableUpload(buffer, mimeType)) throw invalid(uploadErrorMessage('slip'));
  return { buffer, fileName, mimeType, sha256: createHash('sha256').update(buffer).digest('hex') };
}

function prepareSubmissionFile(input, scope, kind) {
  if (input?.uploadId) return prepareStagedFile({ ...scope, uploadId: input.uploadId, kind });
  if (stagedStorageEnabled()) throw invalid('โปรดอัปโหลดไฟล์อีกครั้งก่อนส่ง');
  return kind === 'photo' ? parseCertificatePhoto(input) : parsePaymentSlip(input);
}

async function prepareApplicationAssets(slip, candidates, scope) {
  const preparedSlip = await prepareSubmissionFile(slip, scope, 'slip');
  const photos = [];
  for (let offset = 0; offset < candidates.length; offset += 3) {
    photos.push(...await Promise.all(candidates.slice(offset, offset + 3).map(({ certificatePhoto }) => (
      certificatePhoto ? prepareSubmissionFile(certificatePhoto, scope, 'photo') : null
    ))));
  }
  return { slip: preparedSlip, photos };
}

function enqueueDriveUpload(client, uploadId, targetType, targetId) {
  return enqueueIntegrationJob(client, 'drive.transfer_upload', { uploadId, targetType, targetId },
    `drive-transfer:${uploadId}:${targetType}:${targetId}`);
}

async function activePaymentAccountIdForGroup(client, formGroup = 'heat') {
  const column = formGroup === 'final' ? 'show_in_final_form' : 'show_in_heat_form';
  const res = await client.query(
    `SELECT id FROM payment_accounts WHERE active=true AND ${column}=true ORDER BY id LIMIT 1`,
  );
  if (res.rowCount) return res.rows[0].id;
  const fallback = await client.query(
    'SELECT id FROM payment_accounts WHERE active=true AND show_in_form=true ORDER BY id LIMIT 1',
  );
  return fallback.rows[0]?.id || null;
}

async function createPaymentWithSlip(client, { applicationId = null, batchId = null, expectedSatang, slip, ownerId, owner, formGroup = 'heat' }) {
  const paymentAccountId = await activePaymentAccountIdForGroup(client, formGroup);
  const payment = await client.query(`INSERT INTO payments(application_id,school_batch_id,expected_satang,payment_account_id,status)
    VALUES($1,$2,$3,$4,'pending') RETURNING id`, [applicationId, batchId, expectedSatang, paymentAccountId]);
  const slipRecord = await createAndUploadPaymentSlip(client, {
    paymentId: payment.rows[0].id,
    slip,
    owner,
    uploadedBy: ownerId,
  });
  return { paymentId: payment.rows[0].id, paymentAccountId, driveFileId: slipRecord.driveFileId };
}

async function createAndUploadPaymentSlip(client, { paymentId, slip, owner, uploadedBy = null, version = 1 }) {
  const displayName = paymentSlipDisplayName(owner);
  const { fileName, uploadedAt } = await nextPaymentSlipFileName(client, displayName, slip.mimeType);
  if (slip.uploadId) await consumeStagedFile(client, slip);
  const slipRecord = await client.query(`INSERT INTO payment_slips(payment_id,file_name,mime_type,sha256,version,uploaded_by,uploaded_at,staged_upload_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [paymentId, fileName, slip.mimeType, slip.sha256, version, uploadedBy, uploadedAt, slip.uploadId || null]);
  if (slip.uploadId) {
    await enqueueDriveUpload(client, slip.uploadId, 'slip', slipRecord.rows[0].id);
    return { ...slipRecord.rows[0], fileName, uploadedAt };
  }
  let driveFileId = '';
  try {
    const driveFile = await uploadGoogleDriveFile({ category: 'slips', uploadedAt, name: fileName,
      mimeType: slip.mimeType, buffer: slip.buffer, appProperties: { ocecPaymentSlipId: slipRecord.rows[0].id },
      folderLockClient: client, folderLockTransactional: true });
    driveFileId = driveFile.id;
    await client.query('UPDATE payment_slips SET drive_file_id=$1 WHERE id=$2', [driveFile.id, slipRecord.rows[0].id]);
    return { ...slipRecord.rows[0], driveFileId, fileName, uploadedAt };
  } catch (error) {
    if (driveFileId) await deleteGoogleDriveFile(driveFileId).catch(() => {});
    throw error;
  }
}

export async function submitIndividualApplication(candidate, ownerId, finalGrantToken = null, options = {}) {
  checkEnglishNames(candidate.applicant);
  let uploadedFileId = '';
  const uploadedPhotoIds = [];
  try {
    return await submitWithReceipt(`individual:${ownerId}`, options.requestId, candidate,
      () => prepareApplicationAssets(candidate.slip, [candidate], { ownerId }), async (client, { slip, photos: [photo] }) => {
      let tempLink = null;
      if (candidate.tempLinkToken) {
        let userEmail = options.userEmail || '';
        let isAdmin = Boolean(options.isAdmin);
        if (!userEmail && ownerId) {
          const userRow = (await client.query('SELECT email, is_admin FROM users WHERE id=$1', [ownerId])).rows[0];
          userEmail = userRow?.email || '';
          isAdmin = Boolean(userRow?.is_admin);
        }
        tempLink = await lockAndVerifyTempLinkInTx(client, candidate.tempLinkToken, {
          roundIds: (candidate.items || []).map((item) => item.roundId),
          userEmail,
          isAdmin,
          acceptedAt: options.acceptedAt,
        });
      }
      const source = candidate.source === 'final' ? 'final' : candidate.source === 'guest' ? 'guest' : 'self';
      const application = await insertDraft(client, candidate, ownerId, source, null, 'pending', finalGrantToken, { tempLink, acceptedAt: options.acceptedAt });
      const totalSatang = Math.round(application.total * 100);
      const payment = await createPaymentWithSlip(client, {
        applicationId: application.id,
        expectedSatang: totalSatang,
        slip,
        ownerId,
        owner: candidate.applicant,
        formGroup: application.hasFinal ? 'final' : 'heat',
      });
      uploadedFileId = payment.driveFileId;
      if (photo) await uploadInitialCertificatePhoto(client, application.id, photo, ownerId, uploadedPhotoIds);
      if (tempLink) await consumeTempLinkInTx(client, tempLink.id, application.id);
      const email = registrationEmail(application.emailSummary);
      await queueEmail(client, {
        to: candidate.applicant.contactEmail,
        subject: 'OCEC | สรุปใบสมัครสอบ',
        ...email,
      }, `application-submitted:${application.id}`, { sensitive: true });
      await deleteRegistrationDraft(client, ownerId, candidate.registrationDraftKey);
      await notifyApplicationSubmitted(client);
      return { id: application.id, paymentId: payment.paymentId, total: application.total };
    });
  } catch (error) {
    if (uploadedFileId) await deleteGoogleDriveFile(uploadedFileId).catch(() => {});
    await Promise.all(uploadedPhotoIds.map((id) => deleteGoogleDriveFile(id).catch(() => {})));
    throw await clarifyDuplicate(error, [candidate], ownerId);
  }
}

export async function submitSchoolBatch(batch, ownerId, coordinatorEmail, requestId, options = {}) {
  for (const candidate of batch.applicants) checkEnglishNames(candidate.applicant);
  let uploadedFileId = '';
  const uploadedPhotoIds = [];
  try {
    return await submitWithReceipt(`school:${ownerId}`, requestId, batch,
      () => prepareApplicationAssets(batch.slip, batch.applicants, { ownerId, draftKey: batch.registrationDraftKey }), async (client, { slip, photos }) => {
      if (batch.registrationDraftKey) {
        await client.query('SELECT 1 FROM registration_drafts WHERE owner_id=$1 AND draft_key=$2 FOR UPDATE',
          [ownerId, batch.registrationDraftKey]);
      }
      const group = await insertGroup(client, batch, ownerId, coordinatorEmail, 'pending');
      const applicationIds = [];
      let totalSatang = 0;
      for (const [index, candidate] of batch.applicants.entries()) {
        const application = await insertDraft(client, candidate, ownerId, 'school', group.id, 'pending', null, options);
        applicationIds.push(application.id);
        totalSatang += Math.round(application.total * 100);
        if (photos[index]) {
          await uploadInitialCertificatePhoto(client, application.id, photos[index], ownerId, uploadedPhotoIds);
        }
        const email = registrationEmail(application.emailSummary, { schoolBatchName: group.groupName });
        await queueEmail(client, {
          to: candidate.applicant.contactEmail,
          subject: 'OCEC | สรุปใบสมัครสอบ',
          ...email,
        }, `application-submitted:${application.id}`, { sensitive: true });
      }
      await client.query('UPDATE school_batches SET total_satang=$1 WHERE id=$2', [totalSatang, group.id]);
      const payment = await createPaymentWithSlip(client, {
        batchId: group.id,
        expectedSatang: totalSatang,
        slip,
        ownerId,
        owner: { isSchoolBatch: true, schoolName: group.slipOwner },
        formGroup: 'heat',
      });
      uploadedFileId = payment.driveFileId;
      await client.query('INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data) VALUES($1,$2,$3,$4,$5)', [ownerId, 'school_batch', group.id, 'submit', { applicationIds, total: money(totalSatang), paymentId: payment.paymentId }]);
      await deleteRegistrationDraft(client, ownerId, batch.registrationDraftKey);
      await notifyApplicationSubmitted(client);
      return { id: group.id, applicationIds, paymentId: payment.paymentId, total: money(totalSatang) };
    });
  } catch (error) {
    if (uploadedFileId) await deleteGoogleDriveFile(uploadedFileId).catch(() => {});
    await Promise.all(uploadedPhotoIds.map((id) => deleteGoogleDriveFile(id).catch(() => {})));
    throw await clarifyDuplicate(error, batch.applicants, ownerId);
  }
}

async function loadReviewEmailApplications(client, applicationIds, schoolBatchId = null, { fullSummary = false } = {}) {
  const ids = Array.isArray(applicationIds) ? applicationIds : [applicationIds];
  const applications = await client.query(`SELECT a.id,a.version,a.status,a.deleted_at,a.registration_total_satang,a.paper_total_satang,a.total_satang,
      ap.first_name_en,ap.middle_name_en,ap.last_name_en,ap.first_name_th,ap.last_name_th,
      ap.school_name,ap.contact_email,ap.contact_phone,ap.gender,ap.date_of_birth,ap.address,
      (SELECT coalesce(json_agg(json_build_object('title', p.snapshot->>'title', 'detail', p.snapshot->>'detail', 'priceSatang', p.price_satang)
        ORDER BY p.past_paper_id), '[]'::json) FROM application_past_papers p WHERE p.application_id=a.id) AS papers
    FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
    WHERE ($2::uuid IS NOT NULL AND a.school_batch_id=$2 AND a.status='slip_issue') OR a.id=ANY($1::uuid[])
    ORDER BY a.submitted_at,a.id`, [ids, schoolBatchId]);
  if (!applications.rowCount) return [];
  const itemRows = await client.query(`SELECT ai.application_id,ai.format,ai.online_exam_email,ai.fee_satang,ai.snapshot,ai.shirt_size,ai.final_guests,ai.final_guest_price_satang,
      r.title AS round_title,r.year,r.round_type,r.venue_name,c.name AS competition_name,c.short_name,c.subject,g.label AS grade_label,ec.name AS center_name
    FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id JOIN grade_catalog g ON g.id=ai.grade_id
    JOIN exam_centers ec ON ec.id=ai.center_id
    WHERE ai.application_id=ANY($1::uuid[]) ORDER BY r.year,r.title,c.name,ai.id`, [applications.rows.map((row) => row.id)]);
  return applications.rows.map((row) => ({
    id: row.id, version: row.version, status: row.status, deletedAt: row.deleted_at,
    registrationTotalSatang: row.registration_total_satang, paperTotalSatang: row.paper_total_satang,
    totalSatang: row.total_satang, papers: row.papers,
    applicant: {
      firstNameEn: row.first_name_en, middleNameEn: row.middle_name_en, lastNameEn: row.last_name_en,
      firstNameTh: row.first_name_th, lastNameTh: row.last_name_th, schoolName: row.school_name,
      email: row.contact_email, phone: row.contact_phone,
      ...(fullSummary ? { gender: row.gender, dateOfBirth: dateOnly(row.date_of_birth), address: row.address } : {}),
    },
    items: itemRows.rows.filter((item) => item.application_id === row.id).map((item) => ({
      competition: item.competition_name, short: item.short_name,
      round: item.round_title, roundType: item.round_type, year: item.year, grade: item.grade_label,
      format: item.format === 'online' ? 'Online Exam' : 'Paper-Based',
      center: item.format !== 'online' && ['FINAL','FINAL_X'].includes(item.round_type)
        ? (item.snapshot?.venueName || item.venue_name || item.center_name) : item.center_name,
      examEmail: item.format === 'online' ? item.online_exam_email : '',
      feeSatang: item.fee_satang,
      packageName:item.snapshot?.package?.label || null,shirtSize:item.shirt_size,guests:item.final_guests || [],guestsTotal:Number(item.final_guest_price_satang || 0)*(item.final_guests || []).length/100,
    })),
  }));
}

function missingFile(error) {
  return [404, 410].includes(error?.statusCode || error?.status || error?.$metadata?.httpStatusCode);
}

async function readApplicationFile(file, reloadCurrentFile) {
  if (!file.staged_upload_id) return file.drive_file_id ? downloadGoogleDriveFile(file.drive_file_id) : file.content_bytes;
  const { rows: [upload] } = await getPool().query('SELECT object_key,byte_length,bucket_deleted_at FROM staged_uploads WHERE id=$1', [file.staged_upload_id]);
  if (!upload || upload.bucket_deleted_at) return file.drive_file_id ? downloadGoogleDriveFile(file.drive_file_id) : null;
  try {
    return await readBucketObject(upload.object_key, Number(upload.byte_length));
  } catch (error) {
    if (file.drive_file_id) return downloadGoogleDriveFile(file.drive_file_id);
    if (!missingFile(error)) throw error;
    const current = await reloadCurrentFile();
    if (current?.staged_upload_id === file.staged_upload_id && current?.drive_file_id) {
      return downloadGoogleDriveFile(current.drive_file_id);
    }
    return null;
  }
}

async function verifySlipStorageReadable(slip, missingMessage = 'ไม่พบไฟล์หลักฐานการชำระเงินฉบับล่าสุด จึงไม่สามารถอนุมัติได้') {
  if (slip.has_content_bytes && !slip.drive_file_id && !slip.staged_upload_id) return;
  try {
    const bytes = await readApplicationFile(slip, async () => (
      await getPool().query('SELECT staged_upload_id,drive_file_id FROM payment_slips WHERE id=$1', [slip.latest_slip_id || slip.id])
    ).rows[0]);
    if (bytes?.length) return;
  } catch (error) {
    if (!missingFile(error)) throw error;
  }
  throw invalid(missingMessage, 409);
}

function sameSlipStorage(latest, verified) {
  return latest.staged_upload_id
    ? latest.staged_upload_id === verified.staged_upload_id
    : !verified.staged_upload_id && latest.drive_file_id === verified.drive_file_id;
}

export async function loadAdminPaymentSlip(slipId, adminUserId) {
  const load = async () => (await getPool().query(`SELECT id,payment_id,version,file_name,mime_type,content_bytes,drive_file_id,staged_upload_id
    FROM payment_slips WHERE id=$1`, [slipId])).rows[0];
  const slip = await load();
  if (!slip) return null;
  let content;
  try {
    content = await readApplicationFile(slip, load);
  } catch (error) {
    if (missingFile(error)) return null;
    throw error;
  }
  if (!content || !content.length) return null;
  if (adminUserId) {
    // Loading the preview records that this admin opened the slip, NOT that they confirmed inspection.
    await getPool().query(`INSERT INTO payment_slip_inspections(payment_slip_id,payment_id,slip_version,inspector_user_id,inspected_at)
      VALUES($1,$2,$3,$4,now())
      ON CONFLICT (payment_slip_id,inspector_user_id) DO UPDATE SET
        payment_id=excluded.payment_id,
        slip_version=excluded.slip_version,
        inspected_at=now()`, [slip.id, slip.payment_id, slip.version, adminUserId]);
  }
  return {
    id: slip.id,
    paymentId: slip.payment_id,
    version: slip.version,
    fileName: slip.file_name,
    mimeType: slip.mime_type,
    content,
  };
}

export async function confirmAdminPaymentSlipInspection(slipId, { paymentId, slipVersion } = {}, adminUserId) {
  if (!slipId || !paymentId || !Number.isInteger(slipVersion) || slipVersion < 1) {
    throw invalid('ข้อมูลสลิปสำหรับยืนยันการตรวจไม่ครบถ้วน', 409);
  }
  // Phase 1 (outside DB lock): verify the admin already loaded this slip and the underlying file is still readable.
  const precheck = await getPool().query(`SELECT ps.id,ps.payment_id,ps.version,ps.drive_file_id,ps.staged_upload_id,
      ps.content_bytes IS NOT NULL AS has_content_bytes,
      ins.inspected_at
    FROM payment_slips ps
    LEFT JOIN payment_slip_inspections ins
      ON ins.payment_slip_id=ps.id AND ins.payment_id=ps.payment_id
      AND ins.slip_version=ps.version AND ins.inspector_user_id=$4
    WHERE ps.id=$1 AND ps.payment_id=$2 AND ps.version=$3`, [slipId, paymentId, slipVersion, adminUserId]);
  if (!precheck.rowCount) throw invalid('ไม่พบหลักฐานการชำระเงินฉบับที่ระบุ หรือสลิปมีการเปลี่ยนแปลงแล้ว', 409);
  const candidateSlip = precheck.rows[0];
  if (!candidateSlip.inspected_at) {
    throw invalid('โปรดเปิดดูไฟล์หลักฐานการชำระเงินก่อนกดยืนยันการตรวจ', 409);
  }
  await verifySlipStorageReadable(candidateSlip, 'ไม่พบไฟล์หลักฐานการชำระเงิน จึงไม่สามารถยืนยันการตรวจได้');

  // Phase 2 (short atomic transaction, zero Drive I/O): verify this slip is still the latest version and record explicit confirmation.
  return transaction(async (client) => {
    const payment = await client.query('SELECT id,status FROM payments WHERE id=$1 FOR UPDATE', [paymentId]);
    if (!payment.rowCount) throw invalid('Payment record not found', 409);
    const latest = await client.query(`SELECT id,payment_id,version,drive_file_id,staged_upload_id,
        content_bytes IS NOT NULL AS has_content_bytes
      FROM payment_slips WHERE payment_id=$1 ORDER BY version DESC,uploaded_at DESC,id DESC LIMIT 1 FOR UPDATE`, [paymentId]);
    if (!latest.rowCount) throw invalid('Payment slip not found', 409);
    const latestSlip = latest.rows[0];
    if (latestSlip.id !== slipId || Number(latestSlip.version) !== Number(slipVersion) || !sameSlipStorage(latestSlip, candidateSlip)) {
      throw invalid('หลักฐานการชำระเงินมีการเปลี่ยนแปลงเป็นฉบับใหม่แล้ว โปรดโหลดสลิปฉบับล่าสุดก่อนยืนยันการตรวจ', 409);
    }
    if (!latestSlip.drive_file_id && !latestSlip.staged_upload_id && !latestSlip.has_content_bytes) {
      throw invalid('ไม่พบไฟล์หลักฐานการชำระเงินฉบับล่าสุด', 409);
    }
    const confirmed = await client.query(`UPDATE payment_slip_inspections
      SET confirmed_at=now()
      WHERE payment_slip_id=$1 AND payment_id=$2 AND slip_version=$3 AND inspector_user_id=$4
      RETURNING inspected_at,confirmed_at`, [latestSlip.id, paymentId, latestSlip.version, adminUserId]);
    if (!confirmed.rowCount) throw invalid('โปรดเปิดดูไฟล์หลักฐานการชำระเงินก่อนกดยืนยันการตรวจ', 409);
    return {
      confirmed: true,
      paymentId,
      slipId: latestSlip.id,
      slipVersion: latestSlip.version,
      inspectedAt: confirmed.rows[0].inspected_at,
      confirmedAt: confirmed.rows[0].confirmed_at,
    };
  });
}

export async function reviewApplication(applicationId, review, adminUserId) {
  let verifiedSlipSnapshot = null;
  if (review.decision === 'approve') {
    if (!review.paymentId || !review.slipId || !Number.isInteger(review.slipVersion) || review.slipVersion < 1) {
      throw invalid('โปรดเปิดดูหลักฐานการชำระเงินฉบับล่าสุดก่อนอนุมัติ', 409);
    }
    // Phase 1 (outside DB lock): verify the preview and check the file is still readable from Drive with deadline.
    const precheck = await getPool().query(`SELECT a.status AS application_status,a.school_batch_id,
        p.id AS payment_id,p.status AS payment_status,
        latest.id AS latest_slip_id,latest.version AS latest_slip_version,
        latest.drive_file_id,latest.staged_upload_id,latest.has_content_bytes,
        ins.inspected_at
      FROM applications a
      LEFT JOIN payments p ON p.id=$2 AND (p.application_id=a.id OR (a.school_batch_id IS NOT NULL AND p.school_batch_id=a.school_batch_id))
      LEFT JOIN LATERAL (
        SELECT ps.id,ps.version,ps.drive_file_id,ps.staged_upload_id,ps.content_bytes IS NOT NULL AS has_content_bytes
        FROM payment_slips ps WHERE ps.payment_id=p.id
        ORDER BY ps.version DESC,ps.uploaded_at DESC,ps.id DESC LIMIT 1
      ) latest ON true
      LEFT JOIN payment_slip_inspections ins
        ON ins.payment_slip_id=latest.id AND ins.payment_id=p.id
        AND ins.slip_version=latest.version AND ins.inspector_user_id=$3
      WHERE a.id=$1`, [applicationId, review.paymentId, adminUserId]);
    if (!precheck.rowCount) throw invalid('Application not found', 404);
    const row = precheck.rows[0];
    if (!['pending', 'approved'].includes(row.application_status)) {
      throw invalid('Application is not awaiting review or is blocked by a slip issue', 409);
    }
    if (!row.payment_id) throw invalid('Payment record not found', 409);
    if (row.application_status === 'approved' && row.payment_status !== 'pending') {
      throw invalid('ไม่พบรายการชำระเงินที่อยู่ระหว่างตรวจสอบ', 409);
    }
    if (row.payment_status === 'slip_issue') {
      throw invalid('โปรดรอหลักฐานการชำระเงินฉบับใหม่ก่อนอนุมัติใบสมัคร', 409);
    }
    if (!row.latest_slip_id) throw invalid('Payment slip not found', 409);
    if (row.latest_slip_id !== review.slipId || Number(row.latest_slip_version) !== Number(review.slipVersion)) {
      throw invalid('หลักฐานการชำระเงินมีการเปลี่ยนแปลงเป็นฉบับใหม่แล้ว โปรดเปิดดูสลิปฉบับล่าสุดก่อนอนุมัติ', 409);
    }
    if (!row.inspected_at) {
      throw invalid('โปรดเปิดดูหลักฐานการชำระเงินฉบับล่าสุดก่อนอนุมัติ', 409);
    }
    await verifySlipStorageReadable(row);
    verifiedSlipSnapshot = row;
  }

  return transaction(async (client) => {
    const priorResult = await client.query(`SELECT a.*,ap.contact_email,ap.first_name_en,ap.middle_name_en,ap.last_name_en,
        ap.first_name_th,ap.last_name_th,ap.school_name AS applicant_school_name,
        sb.coordinator_email,coalesce(sb.group_name,sb.school_name) AS batch_school_name
      FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
      LEFT JOIN school_batches sb ON sb.id=a.school_batch_id
      WHERE a.id=$1 FOR UPDATE OF a`, [applicationId]);
    if (!priorResult.rowCount) throw invalid('Application not found', 404);
    const prior = priorResult.rows[0];
    if (review.decision === 'reject') {
      if (!['pending', 'slip_issue'].includes(prior.status)) throw invalid('Only applications awaiting review can be rejected', 409);
      const reason = String(review.reason || '').trim().slice(0, 240);
      const rejected = await client.query("UPDATE applications SET status='rejected',review_note=$1,version=version+1 WHERE id=$2 RETURNING version", [reason || null, applicationId]);
      await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
        VALUES($1,'application',$2,'reject',$3,$4)`, [adminUserId, applicationId, prior, { status: 'rejected', reviewNote: reason || null }]);
      const emailApplications = await loadReviewEmailApplications(client, applicationId);
      const applicant = emailApplications[0]?.applicant || {};
      const rejectionEmail = registrationEmail({
        id: applicationId,
        applicant: { ...applicant, firstNameEn: prior.first_name_en, middleNameEn: prior.middle_name_en,
          lastNameEn: prior.last_name_en, firstNameTh: prior.first_name_th, lastNameTh: prior.last_name_th,
          schoolName: prior.applicant_school_name },
        items: emailApplications[0]?.items || [], papers: [],
        registrationTotalSatang: Number(prior.registration_total_satang || 0),
        paperTotalSatang: Number(prior.paper_total_satang || 0), totalSatang: Number(prior.total_satang || 0),
      }, { rejectedApplication: true, rejectedReason: reason });
      await queueEmail(client, { to: prior.contact_email, subject: 'OCEC | แจ้งผลการพิจารณาใบสมัครสอบ', ...rejectionEmail },
        `application-rejected:${applicationId}:v${rejected.rows[0].version}`, { sensitive: true });
      return { id: applicationId, status: 'rejected', reason };
    }
    if (review.decision === 'slip_issue') {
      if (!['pending', 'slip_issue'].includes(prior.status)) throw invalid('Only pending applications can be marked with a slip issue', 409);
      const note = String(review.reason || '').trim().slice(0, 240) || 'ต้องตรวจสอบสลิป';
      const paymentResult = await client.query(`SELECT * FROM payments WHERE (application_id=$1 OR ($2::uuid IS NOT NULL AND school_batch_id=$2))
        AND ($3::uuid IS NULL OR id=$3) ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [applicationId, prior.school_batch_id, review.paymentId || null]);
      if (!paymentResult.rowCount) throw invalid('Payment record not found', 409);
      const payment = paymentResult.rows[0];
      if (prior.school_batch_id) {
        const pendingBatchApplications = await client.query("SELECT id,status,review_note FROM applications WHERE school_batch_id=$1 AND status IN ('pending','slip_issue') FOR UPDATE", [prior.school_batch_id]);
        await client.query("UPDATE applications SET status='slip_issue',review_note=$1,version=version+1 WHERE school_batch_id=$2 AND status IN ('pending','slip_issue')", [note, prior.school_batch_id]);
        for (const batchApplication of pendingBatchApplications.rows) {
          await client.query('INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,$2,$3,$4,$5,$6)', [adminUserId, 'application', batchApplication.id, 'mark_slip_issue', { status: batchApplication.status, reviewNote: batchApplication.review_note }, { status: 'slip_issue', reviewNote: note }]);
        }
      } else {
        await client.query("UPDATE applications SET status='slip_issue',review_note=$1,version=version+1 WHERE id=$2", [note, applicationId]);
        await client.query('INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,$2,$3,$4,$5,$6)', [adminUserId, 'application', applicationId, 'mark_slip_issue', prior, { status: 'slip_issue', reviewNote: note }]);
      }
      await client.query("UPDATE payments SET status='slip_issue' WHERE id=$1", [payment.id]);
      if (prior.school_batch_id) await client.query("UPDATE school_batches SET status='slip_issue' WHERE id=$1", [prior.school_batch_id]);
      const recipient = prior.school_batch_id ? prior.coordinator_email : prior.contact_email;
      const { token, replacementUrl } = await issueSlipLink(client, payment.id, recipient);
      const relatedApplications = await loadReviewEmailApplications(client, applicationId, prior.school_batch_id);
      const slipEmail = slipIssueEmail({
        applications: relatedApplications,
        schoolBatchName: prior.batch_school_name || '',
        affectedApplications: relatedApplications.length || 1,
        reason: note,
        replacementUrl,
      });
      await queueEmail(client, {
        to: recipient,
        subject: 'OCEC | กรุณาแก้ไขสลิปชำระเงิน',
        ...slipEmail,
      }, `slip-replacement:${payment.id}:${hashToken(token)}`, { sensitive: true });
      return { id: applicationId, paymentId: payment.id, status: 'slip_issue', reviewNote: note, emailRecipient: prior.school_batch_id ? 'coordinator' : 'applicant' };
    }
    if (review.decision !== 'approve') throw invalid('Unsupported review decision');
    if (!['pending','approved'].includes(prior.status)) throw invalid('Application is not awaiting review or is blocked by a slip issue', 409);
    if (!review.paymentId || !review.slipId || !Number.isInteger(review.slipVersion) || review.slipVersion < 1) {
      throw invalid('โปรดเปิดตรวจสอบหลักฐานการชำระเงินฉบับล่าสุดก่อนอนุมัติ', 409);
    }
    const paymentResult = await client.query(`SELECT * FROM payments WHERE (application_id=$1 OR ($2::uuid IS NOT NULL AND school_batch_id=$2))
      AND id=$3 FOR UPDATE`, [applicationId, prior.school_batch_id, review.paymentId]);
    if (!paymentResult.rowCount) throw invalid('Payment record not found', 409);
    const payment = paymentResult.rows[0];
    const slipResult = await client.query(`SELECT id,payment_id,version,file_name,mime_type,drive_file_id,staged_upload_id,
        content_bytes IS NOT NULL AS has_content_bytes
      FROM payment_slips WHERE payment_id=$1 ORDER BY version DESC,uploaded_at DESC,id DESC LIMIT 1 FOR UPDATE`, [payment.id]);
    if (!slipResult.rowCount) throw invalid('Payment slip not found', 409);
    const latestSlip = slipResult.rows[0];
    if (latestSlip.id !== review.slipId || Number(latestSlip.version) !== Number(review.slipVersion)
      || !sameSlipStorage(latestSlip, verifiedSlipSnapshot)) {
      throw invalid('หลักฐานการชำระเงินมีการเปลี่ยนแปลงเป็นฉบับใหม่แล้ว โปรดเปิดดูสลิปฉบับล่าสุดก่อนอนุมัติ', 409);
    }
    if (!latestSlip.drive_file_id && !latestSlip.staged_upload_id && !latestSlip.has_content_bytes) {
      throw invalid('ไม่พบไฟล์หลักฐานการชำระเงินฉบับล่าสุด จึงยังไม่สามารถอนุมัติได้', 409);
    }
    const inspectionResult = await client.query(`UPDATE payment_slip_inspections SET confirmed_at=COALESCE(confirmed_at,now())
      WHERE payment_slip_id=$1 AND payment_id=$2 AND slip_version=$3 AND inspector_user_id=$4
      RETURNING inspected_at,confirmed_at`, [
      latestSlip.id, payment.id, latestSlip.version, adminUserId,
    ]);
    if (!inspectionResult.rowCount) {
      throw invalid('โปรดเปิดดูหลักฐานการชำระเงินฉบับล่าสุดก่อนอนุมัติ', 409);
    }
    const slipAudit = {
      paymentId: payment.id,
      slipId: latestSlip.id,
      slipVersion: latestSlip.version,
      inspectedAt: inspectionResult.rows[0].inspected_at,
      confirmedAt: inspectionResult.rows[0].confirmed_at,
      reviewerUserId: adminUserId,
    };
    if (prior.status === 'approved') {
      if (payment.status !== 'pending') throw invalid('ไม่พบรายการชำระเงินที่อยู่ระหว่างตรวจสอบ', 409);
      await client.query("UPDATE payments SET payment_account_id=NULL,confirmed_satang=NULL,confirmed_transfer_at=NULL,confirmed_account_number=NULL,confirmed_by=$1,confirmed_at=now(),status='confirmed' WHERE id=$2", [adminUserId,payment.id]);
      await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
        VALUES($1,'payment',$2,'confirm_additional_payment',$3,$4)`, [adminUserId,payment.id,{ status: payment.status, expectedSatang: payment.expected_satang },{ status: 'confirmed', applicationId, ...slipAudit }]);
      return { id: applicationId, status: 'approved', paymentId: payment.id, slipId: latestSlip.id, slipVersion: latestSlip.version, paymentOnly: true };
    }
    if (payment.status === 'slip_issue') throw invalid('โปรดรอหลักฐานการชำระเงินฉบับใหม่ก่อนอนุมัติใบสมัคร', 409);
    if (payment.status !== 'confirmed') {
      await client.query("UPDATE payments SET payment_account_id=NULL,confirmed_satang=NULL,confirmed_transfer_at=NULL,confirmed_account_number=NULL,confirmed_by=$1,confirmed_at=now(),status='confirmed' WHERE id=$2", [adminUserId, payment.id]);
    }
    const approved = await client.query("UPDATE applications SET status='approved',approved_by=$1,approved_at=now(),review_note=NULL,version=version+1 WHERE id=$2 RETURNING version", [adminUserId, applicationId]);
    if (prior.school_batch_id) {
      const state = await client.query(`SELECT count(*) AS total, count(*) FILTER (WHERE status='approved') AS approved
        FROM applications WHERE school_batch_id=$1`, [prior.school_batch_id]);
      const nextStatus = Number(state.rows[0].total) === Number(state.rows[0].approved) ? 'approved' : 'partially_approved';
      await client.query('UPDATE school_batches SET status=$1 WHERE id=$2', [nextStatus, prior.school_batch_id]);
    }
    await client.query('INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,$2,$3,$4,$5,$6)', [adminUserId, 'application', applicationId, 'approve', prior, { status: 'approved', ...slipAudit }]);
    await queueEmail(client, {
      to: prior.contact_email,
      subject: 'OCEC | ใบสมัครได้รับการอนุมัติ',
      ...approvalEmail(false),
    }, `application-approved:${applicationId}`, { sensitive: true });
    const items = await client.query('SELECT id FROM application_items WHERE application_id=$1', [applicationId]);
    for (const item of items.rows) {
      await enqueueIntegrationJob(client, 'sheets.sync_item', { applicationItemId: item.id }, `sheets-item:${item.id}:v${approved.rows[0].version}`);
    }
    return { id: applicationId, status: 'approved', paymentId: payment.id, slipId: latestSlip.id, slipVersion: latestSlip.version };
  });
}

function dateOnly(value) {
  if (!value) return '';
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function normalizeAddressObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input)
      .map(([key, value]) => [String(key), String(value ?? '').trim()])
      .filter(([, value]) => value),
  );
}

function adminAddress(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('Address must be an object');
  const entries = Object.entries(input).map(([key, value]) => [String(key).slice(0, 80), String(value ?? '').trim()]).filter(([, value]) => value);
  if (entries.some(([, value]) => value.length > 255) || entries.length > 20) throw invalid('Address is too long');
  return Object.fromEntries(entries);
}

async function cancelExamNumber(client, item, applicationId, adminId, reason) {
  if (!item.exam_number) return null;
  await client.query(`INSERT INTO application_item_exam_number_history
    (application_id,application_item_id,exam_round_id,center_id,exam_number,reason,previous_data,canceled_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (exam_round_id,exam_number) DO NOTHING`, [applicationId, item.id, item.exam_round_id, item.center_id,
    item.exam_number, reason, { roundType: item.round_type, centerCode: item.center_code, gradeId: item.grade_id }, adminId]);
  return { applicationItemId: item.id, examNumber: item.exam_number, roundId: item.exam_round_id, centerId: item.center_id, reason };
}

async function assignNextHeatNumber(client, roundId, centerId) {
  const center = await client.query('SELECT code FROM exam_centers WHERE id=$1', [centerId]);
  if (!center.rowCount) throw invalid('Exam center not found', 409);
  const code = String(center.rows[0].code).trim();
  const used = await client.query(`SELECT ai.exam_number,ec.code FROM application_items ai JOIN exam_centers ec ON ec.id=ai.center_id
      WHERE ai.exam_round_id=$1 AND ai.exam_number IS NOT NULL
    UNION ALL
    SELECT h.exam_number,ec.code FROM application_item_exam_number_history h JOIN exam_centers ec ON ec.id=h.center_id
      WHERE h.exam_round_id=$1`, [roundId]);
  let maximum = 0;
  for (const row of used.rows) {
    const usedCode = String(row.code).trim();
    const number = String(row.exam_number || '');
    const suffix = Number.parseInt(number.slice(usedCode.length), 10);
    if (usedCode === code && number.startsWith(code) && Number.isFinite(suffix)) maximum = Math.max(maximum, suffix);
  }
  return `${code}${String(maximum + 1).padStart(4, '0')}`;
}

/** Admin-only edit path. Applicant profile APIs intentionally keep their existing approval and deadline checks. */
export async function updateAdminApplication(applicationId, input, adminUserId) {
  const paymentSlip = input.paymentSlip ? await parsePaymentSlip(input.paymentSlip) : null;
  let uploadedDriveFileId = '';
  const deletedPhotoDriveIds = [];
  try {
    const outcome = await transaction(async (client) => {
      const found = await client.query(`SELECT a.*,ap.first_name_en,ap.middle_name_en,ap.last_name_en,ap.first_name_th,ap.last_name_th,ap.date_of_birth,
          ap.school_name,ap.contact_email,ap.contact_phone,ap.address,
          sb.school_name AS batch_school_name
        FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
        LEFT JOIN school_batches sb ON sb.id=a.school_batch_id
        WHERE a.id=$1 FOR UPDATE OF a,ap`, [applicationId]);
      if (!found.rowCount) throw invalid('Application not found', 404);
      const application = found.rows[0];
      const currentItemsResult = await client.query(`SELECT ai.*,r.year,r.round_type,r.exam_date,r.competition_id,r.title AS round_title,
          c.short_name,c.name AS competition_name,c.subject,g.label AS grade_label,ec.code AS center_code,ec.name AS center_name
        FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
        JOIN grade_catalog g ON g.id=ai.grade_id JOIN exam_centers ec ON ec.id=ai.center_id
        WHERE ai.application_id=$1 ORDER BY ai.id FOR UPDATE OF ai`, [applicationId]);
      if (!currentItemsResult.rowCount) throw invalid('Application has no exam items', 409);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['heat-exam-number-generation']);
      const todayResult = await client.query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today");
      const today = dateOnly(todayResult.rows[0].today);
      const currentItems = currentItemsResult.rows;
      const currentById = new Map(currentItems.map((item) => [item.id, item]));
      const primaryRoundType = currentItems[0].round_type;
      const primaryYear = currentItems[0].year;

      const profileInput = input.profile || {};
      const nextProfile = {
        firstName: String(profileInput.firstNameEn ?? application.first_name_en).trim(),
        middleName: String(profileInput.middleNameEn ?? application.middle_name_en ?? '').trim(),
        lastName: String(profileInput.lastNameEn ?? application.last_name_en).trim(),
        thaiFirstName: String(profileInput.firstNameTh ?? application.first_name_th ?? '').trim(),
        thaiLastName: String(profileInput.lastNameTh ?? application.last_name_th ?? '').trim(),
        school: String(profileInput.schoolName ?? application.school_name).trim(),
        email: String(profileInput.contactEmail ?? application.contact_email).trim(),
        phone: String(profileInput.contactPhone ?? application.contact_phone).trim(),
        address: adminAddress(profileInput.address ?? application.address ?? {}),
      };
      if (profileInput.firstNameEn != null || profileInput.lastNameEn != null || profileInput.middleNameEn != null) checkEnglishNames(nextProfile);
      if (!nextProfile.firstName || !nextProfile.lastName || !nextProfile.school || !nextProfile.email || !nextProfile.phone) throw invalid('โปรดกรอกชื่อ นามสกุล โรงเรียน อีเมล และหมายเลขโทรศัพท์');
      if (!isRegistrationEmail(nextProfile.email)) throw invalid('รูปแบบอีเมลติดต่อไม่ถูกต้อง');
      if (nextProfile.phone.replace(/\D/g, '').length < 4) throw invalid('หมายเลขโทรศัพท์ต้องมีตัวเลขอย่างน้อย 4 หลัก');

      if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 30) throw invalid('โปรดระบุรายการสอบอย่างน้อย 1 รายการ');
      const itemIds = input.items.map((item) => item.applicationItemId).filter(Boolean);
      const roundIds = input.items.map((item) => item.roundId);
      if (new Set(itemIds).size !== itemIds.length || new Set(roundIds).size !== roundIds.length) throw invalid('พบรายการสอบซ้ำกันในใบสมัคร');
      if (itemIds.some((id) => !currentById.has(id))) throw invalid('พบรายการสอบที่ไม่อยู่ในใบสมัครนี้', 403);

      const prepared = [];
      for (const submittedItem of input.items) {
        const prior = submittedItem.applicationItemId ? currentById.get(submittedItem.applicationItemId) : null;
        const overseas = ['FINAL','FINAL_X'].includes(primaryRoundType) && submittedItem.format === 'paper';
        const retainedOnsite = prior?.exam_round_id === submittedItem.roundId && prior.format === 'paper';
        const itemInput = overseas ? { ...submittedItem, centerId: retainedOnsite ? prior.center_id : FINAL_ONSITE_CENTER.id } : submittedItem;
        const roundResult = await client.query(`SELECT r.*,c.short_name,c.name AS competition_name,c.subject,
            g.id AS selected_grade_id,g.label AS selected_grade_label,g.active AS selected_grade_active,
            ec.id AS selected_center_id,ec.code AS selected_center_code,ec.name AS selected_center_name,ec.active AS selected_center_active,
            EXISTS(SELECT 1 FROM exam_round_grades rg WHERE rg.exam_round_id=r.id AND rg.grade_id=g.id) AS grade_available,
            EXISTS(SELECT 1 FROM exam_round_centers rc WHERE rc.exam_round_id=r.id AND rc.center_id=ec.id) AS center_available
          FROM exam_rounds r JOIN competitions c ON c.id=r.competition_id
          JOIN grade_catalog g ON g.id=$2 JOIN exam_centers ec ON ec.id=$3
          WHERE r.id=$1`, [itemInput.roundId,itemInput.gradeId,itemInput.centerId]);
        if (!roundResult.rowCount) throw invalid(`ไม่พบรอบสอบ ระดับชั้น หรือศูนย์สอบของ ${itemInput.roundId}`);
        const round = roundResult.rows[0];
        if (round.round_type !== primaryRoundType || canonicalYearKey(round.year) !== canonicalYearKey(primaryYear)) throw invalid('รายการสอบในใบสมัครต้องอยู่ในปีการศึกษาและรอบสอบเดียวกัน');
        const retained = Boolean(prior && prior.exam_round_id === round.id);
        if (!retained && !round.active) throw invalid(`รอบสอบ ${round.title} ไม่เปิดให้เพิ่มในใบสมัคร`);
        const registrationOpen = Boolean(round.open_date && round.close_date && !round.final_manually_closed
          && dateOnly(round.open_date) <= today && today <= dateOnly(round.close_date));
        if (!retained && !registrationOpen) throw invalid(`รอบสอบ ${round.title} ปิดรับสมัครแล้ว จึงเพิ่มในใบสมัครไม่ได้`, 409);
        if (!retained && (!round.selected_grade_active || (!overseas && !round.selected_center_active))) throw invalid('ระดับชั้นหรือศูนย์สอบที่เลือกไม่ได้เปิดใช้งาน');
        const todayDate = round.exam_date ? dateOnly(round.exam_date) : '';
        const isPastSelectionLock = Boolean(todayDate && today >= todayDate);
        const isPastFormatLock = Boolean(todayDate && today > todayDate);
        if (!round.grade_available && !(retained && prior.grade_id === itemInput.gradeId)) throw invalid(`ระดับชั้นไม่เปิดใน ${round.title}`);
        const format = itemInput.format;
        if (!['paper','online'].includes(format)) throw invalid('รูปแบบการสอบไม่ถูกต้อง');
        if (format === 'online') {
          if (round.selected_center_code !== '500') throw invalid('การสอบรูปแบบ Online Exam ต้องเลือกศูนย์สอบ Online : Home Base');
          if (!isRegistrationEmail(String(itemInput.examEmail || '').trim())) throw invalid(`กรอกอีเมลเข้าสอบให้ถูกต้องสำหรับ ${round.short_name}`);
        } else if (!overseas) {
          if (round.selected_center_code === '500') throw invalid('การสอบรูปแบบ Paper-Based ต้องเลือกศูนย์สอบที่กำหนด');
          const sameCenter = retained && prior.center_id === itemInput.centerId;
          if (!round.center_available && !sameCenter) throw invalid(`ศูนย์สอบนี้ไม่เปิดใน ${round.title}`);
        }
        const gradeChanged = retained && prior.grade_id !== itemInput.gradeId;
        const formatChanged = retained && prior.format !== format;
        const centerChanged = retained && prior.center_id !== itemInput.centerId;
        const emailChanged = retained && prior.format === format && String(prior.online_exam_email || '') !== String(format === 'online' ? itemInput.examEmail || '' : '');
        if (gradeChanged && !round.selected_grade_active) throw invalid('ระดับชั้นที่เลือกไม่ได้เปิดใช้งาน');
        if (retained && emailChanged && isPastSelectionLock) throw invalid(`ถึงวันสอบแล้ว จึงแก้อีเมลเข้าสอบของ ${round.short_name} ไม่ได้`, 409);
        if (retained && formatChanged && isPastFormatLock) throw invalid(`วันสอบของ ${round.short_name} ผ่านไปแล้ว จึงแก้รูปแบบสอบไม่ได้`, 409);
        if (centerChanged && !overseas && !round.selected_center_active) throw invalid('ศูนย์สอบที่เลือกไม่ได้เปิดใช้งาน');
        if (!retained && isPastSelectionLock) throw invalid(`ถึงวันสอบแล้ว จึงเพิ่มหรือเปลี่ยนรายการ ${round.short_name} ไม่ได้`, 409);

        let finalInvitationId = null;
        if (round.round_type === 'FINAL_X' && round.competition_id !== 'bbb') throw invalid('Final X เปิดให้เฉพาะ BBB', 403);
        if (['FINAL', 'FINAL_X'].includes(round.round_type)) {
          if (round.round_type === 'FINAL_X') await ensureFinalXInvitations(client);
          if (!application.source_heat_application_id) throw invalid('ไม่พบใบสมัครรอบก่อนหน้าที่ใช้ยืนยันสิทธิ์', 403);
          const invitation = await client.query(`SELECT fi.id FROM final_invitations fi
            JOIN application_items heat_item ON heat_item.id=fi.heat_application_item_id
            JOIN applications heat_application ON heat_application.id=heat_item.application_id
            JOIN exam_rounds heat_round ON heat_round.id=heat_item.exam_round_id
            JOIN results res ON res.application_item_id=heat_item.id AND res.eligible_for_final=true AND res.published_at IS NOT NULL
            WHERE fi.final_exam_round_id=$1 AND heat_application.id=$2
              AND heat_round.year=ANY($6::text[]) AND ((heat_round.round_type='HEAT' AND $7::text='FINAL')
                OR (heat_round.round_type='FINAL' AND $7::text='FINAL_X' AND heat_round.competition_id='bbb'
                  AND upper(trim(res.award)) ~ '^(GOLD|SILVER|BRONZE)( (MEDAL|AWARD))?$'))
              AND heat_round.competition_id=$3
              AND (fi.claimed_application_id IS NULL OR (fi.claimed_application_id=$4 AND $5::boolean))
            LIMIT 1 FOR UPDATE OF fi`, [round.id,application.source_heat_application_id,round.competition_id,
            applicationId,Boolean(retained),yearQueryValues(round.year),round.round_type]);
          if (!invitation.rowCount) throw invalid(`ไม่พบสิทธิ์สมัคร FINAL สำหรับ ${round.short_name} ระดับ ${round.selected_grade_label}`, 403);
          finalInvitationId = invitation.rows[0].id;
        }

        let finalSelection=null;
        if(['FINAL','FINAL_X'].includes(round.round_type) && (!retained || prior.final_package_code || itemInput.packageCode || formatChanged)){
          const packageCode=itemInput.packageCode ?? prior?.final_package_code;
          let selectedRound=round;
          if(retained && packageCode===prior.final_package_code){
            const currentPrices=finalPackageCatalogFields(round).packagePrices;
            selectedRound={...round,final_package_prices:{...Object.fromEntries(Object.entries(currentPrices).map(([code,amount])=>[code,Math.round(amount*100)])),[packageCode]:prior.final_package_price_satang},final_guest_price_satang:prior.final_guest_price_satang};
          }
          finalSelection=resolveStoredFinalSelection(selectedRound,{...itemInput,packageCode,shirtSize:itemInput.shirtSize ?? prior?.shirt_size,guests:itemInput.guests ?? prior?.final_guests ?? []});
          if (retained && prior.shirt_size !== finalSelection.shirtSize &&
              (application.status !== 'approved' || !(await applicationEditWindow(client, applicationId)).editable)) {
            throw invalid('ใบสมัครนี้ยังไม่เปิดให้เปลี่ยนไซซ์เสื้อ', 409);
          }
        } else if(itemInput.guests?.length || itemInput.packageCode)throw invalid('ข้อมูล Guest ต้องใช้แพ็กเกจรอบ Final ที่ถูกต้อง');
        const feeSatang = finalSelection ? Math.round(finalSelection.total*100) : retained && prior.format === format
          ? Number(prior.fee_satang)
          : Number(format === 'online' ? round.online_price_satang : round.paper_price_satang);
        const priorGuests=Array.isArray(prior?.final_guests)?prior.final_guests:[];
        const guestsChanged=Boolean(finalSelection && (priorGuests.length!==finalSelection.guests.length || priorGuests.some((guest,index)=>
          guest.firstNameEn!==finalSelection.guests[index].firstNameEn || guest.lastNameEn!==finalSelection.guests[index].lastNameEn || guest.shirtSize!==finalSelection.guests[index].shirtSize)));
        const finalChanged=Boolean(finalSelection && (!retained || prior.final_package_code!==finalSelection.code || prior.shirt_size!==finalSelection.shirtSize || guestsChanged));
        const center = { id: round.selected_center_id, code: round.selected_center_code, name: round.selected_center_name };
        const snapshot = {
          ...(retained && prior.snapshot && typeof prior.snapshot === 'object' ? prior.snapshot : {}),
          competitionId: round.competition_id, competition: round.competition_name, short: round.short_name,
          roundId: round.id, roundTitle: round.title, year: round.year, grade: round.selected_grade_label,
          center, format, fee: money(feeSatang),
          ...(finalSelection ? {package:{code:finalSelection.code,label:finalSelection.label,basePrice:finalSelection.basePrice,guestPrice:finalSelection.guestPrice}} : {}),
        };
        const identity = {
          firstNameEn: nextProfile.firstName, middleNameEn: nextProfile.middleName, lastNameEn: nextProfile.lastName,
          dateOfBirth: dateOnly(application.date_of_birth), schoolName: nextProfile.school,
        };
        prepared.push({ input: itemInput, prior, retained, round, center, gradeId: itemInput.gradeId, gradeLabel: round.selected_grade_label,
          format, examEmail: format === 'online' ? String(itemInput.examEmail || '').trim() : null,
          feeSatang, snapshot, finalInvitationId, key: duplicateKey(identity, round.id), todayDate, isPastSelectionLock, isPastFormatLock,
          formatChanged, centerChanged, gradeChanged, emailChanged,finalSelection,finalChanged });
      }

      const retainedIds = new Set(prepared.filter((item) => item.retained).map((item) => item.prior.id));
      const removedItems = currentItems.filter((item) => !retainedIds.has(item.id));
      for (const item of removedItems) {
        const examDate = dateOnly(item.exam_date);
        if (examDate && today >= examDate) throw invalid(`ถึงวันสอบแล้ว จึงลบหรือเปลี่ยนรายการ ${item.short_name} ไม่ได้`, 409);
      }

      const editedItemIds = prepared.filter((item) => item.retained && (item.finalChanged || item.gradeChanged || item.formatChanged || item.centerChanged || item.emailChanged || item.feeSatang !== Number(item.prior.fee_satang))).map((item) => item.prior.id);
      const protectedItemIds = [...new Set([...removedItems.map((item) => item.id), ...editedItemIds])];
      const results = protectedItemIds.length ? await client.query('SELECT application_item_id FROM results WHERE application_item_id=ANY($1::uuid[]) LIMIT 1', [protectedItemIds]) : { rowCount: 0 };
      if (results.rowCount) throw invalid('ไม่สามารถเปลี่ยนแปลงรายการสอบที่ประกาศผลแล้วได้', 409);

      const keys = prepared.map((item) => item.key);
      if (new Set(keys).size !== keys.length) throw invalid('ข้อมูลนี้ทำให้เกิดใบสมัครซ้ำกัน', 409);
      const duplicateConflict = await client.query(`SELECT application_id FROM application_items
        WHERE duplicate_key=ANY($1::text[]) AND application_id<>$2 LIMIT 1`, [keys, applicationId]);
      if (duplicateConflict.rowCount) throw invalid('ข้อมูลนี้ซ้ำกับใบสมัครอื่น', 409);

      const canceledNumbers = [];
      const deletedPhotoDriveIds = [];
      const deletedSheetRows = [];
      const removedIds = removedItems.map((item) => item.id);
      if (removedIds.length) {
        for (const item of removedItems) {
          const canceled = await cancelExamNumber(client, item, applicationId, adminUserId, 'application_item_replaced');
          if (canceled) canceledNumbers.push(canceled);
        }
        const claimedInvitations = await client.query('SELECT id FROM final_invitations WHERE heat_application_item_id=ANY($1::uuid[]) AND claimed_application_id IS NOT NULL LIMIT 1', [removedIds]);
        if (claimedInvitations.rowCount) throw invalid('รายการสอบนี้มีผู้สมัครยืนยันสิทธิ์รอบ Final แล้ว จึงเปลี่ยนรายการไม่ได้', 409);
        await client.query(`UPDATE result_import_rows ir SET application_item_id=NULL,match_status='unmatched',match_note='รายการสอบถูกเปลี่ยนโดยแอดมิน'
          FROM result_import_batches b WHERE b.id=ir.batch_id AND b.status='draft' AND ir.application_item_id=ANY($1::uuid[])`, [removedIds]);
        await client.query(`UPDATE final_id_import_rows SET application_item_id=NULL,match_status='unmatched',match_note='รายการสอบถูกเปลี่ยนโดยแอดมิน'
          WHERE application_item_id=ANY($1::uuid[])`, [removedIds]);
        await client.query('DELETE FROM final_invitations WHERE heat_application_item_id=ANY($1::uuid[])', [removedIds]);
        await client.query('UPDATE final_invitations SET claimed_application_id=NULL WHERE claimed_application_id=$1 AND final_exam_round_id=ANY($2::text[])', [applicationId, removedItems.filter((item) => item.round_type === 'FINAL').map((item) => item.exam_round_id)]);
        const photos = await client.query('SELECT drive_file_id FROM certificate_photos WHERE application_item_id=ANY($1::uuid[])', [removedIds]);
        deletedPhotoDriveIds.push(...photos.rows.map((row) => row.drive_file_id).filter(Boolean));
        await client.query('DELETE FROM certificate_photos WHERE application_item_id=ANY($1::uuid[])', [removedIds]);
        const sheetRows = await client.query(`SELECT r.application_item_id, r.exam_round_id, r.spreadsheet_row,
            t.sheet_id, t.title AS sheet_title,
            s.drive_file_id AS spreadsheet_id, s.academic_year,
            c.short_name AS competition_short_name,
            g.label AS grade_label
          FROM google_workspace_sheet_rows r
          LEFT JOIN google_workspace_sheet_tabs t ON t.exam_round_id = r.exam_round_id
          LEFT JOIN google_workspace_spreadsheets s ON s.academic_year = t.academic_year
          LEFT JOIN application_items ai ON ai.id = r.application_item_id
          LEFT JOIN exam_rounds er ON er.id = ai.exam_round_id
          LEFT JOIN competitions c ON c.id = er.competition_id
          LEFT JOIN grade_catalog g ON g.id = ai.grade_id
          WHERE r.application_item_id = ANY($1::uuid[])`, [removedIds]);
        deletedSheetRows.push(...sheetRows.rows);
        for (const row of sheetRows.rows) {
          await enqueueIntegrationJob(
            client,
            'sheets.clear_row',
            {
              applicationItemId: row.application_item_id,
              examRoundId: row.exam_round_id,
              academicYear: row.academic_year || null,
              spreadsheetId: row.spreadsheet_id || null,
              sheetId: row.sheet_id ?? null,
              sheetTitle: row.sheet_title || null,
              legacySpreadsheetRow: row.spreadsheet_row,
              expectedRowIdentity: {
                competition: row.competition_short_name || '',
                grade: row.grade_label || '',
                firstNameEn: application.first_name_en || '',
                lastNameEn: application.last_name_en || '',
                contactEmail: application.contact_email || '',
                contactPhone: application.contact_phone || '',
              },
            },
            `sheets-clear:${row.exam_round_id}:${row.application_item_id}`,
          );
        }
        await client.query('DELETE FROM application_items WHERE id=ANY($1::uuid[])', [removedIds]);
      }
      await client.query("UPDATE application_items SET duplicate_key='admin-edit-'||id::text WHERE application_id=$1", [applicationId]);

      const profileChanges = [
        ['ชื่อภาษาอังกฤษ', application.first_name_en, nextProfile.firstName], ['ชื่อกลางภาษาอังกฤษ', application.middle_name_en, nextProfile.middleName],
        ['นามสกุลภาษาอังกฤษ', application.last_name_en, nextProfile.lastName],
        ['ชื่อภาษาไทย', application.first_name_th, nextProfile.thaiFirstName], ['นามสกุลภาษาไทย', application.last_name_th, nextProfile.thaiLastName],
        ['โรงเรียน', application.school_name, nextProfile.school], ['อีเมลติดต่อ', application.contact_email, nextProfile.email],
        ['เบอร์โทรศัพท์', application.contact_phone, nextProfile.phone],
      ].filter(([, before, after]) => String(before ?? '') !== String(after ?? ''));
      const previousAddress = normalizeAddressObject(application.address);
      if (!isDeepStrictEqual(previousAddress, nextProfile.address)) {
        profileChanges.push(['ที่อยู่', JSON.stringify(previousAddress), JSON.stringify(nextProfile.address)]);
      }
      const changedApplicationIds = [];
      await client.query(`UPDATE applicants SET first_name_en=$1,middle_name_en=$2,last_name_en=$3,first_name_th=$4,last_name_th=$5,school_name=$6,
          contact_email=$7,contact_phone=$8,address=$9::jsonb WHERE id=$10`, [nextProfile.firstName,nextProfile.middleName,nextProfile.lastName,
        nextProfile.thaiFirstName,nextProfile.thaiLastName,nextProfile.school,nextProfile.email,nextProfile.phone,JSON.stringify(nextProfile.address),application.applicant_id]);
      const itemChanges = [];
      let adjustmentIncrease = removedItems.reduce((sum, item) => sum + Number(item.fee_satang), 0);
      const itemsToReassign = [];
      const priorHeatNumbered = currentItems.some((item) => item.round_type === 'HEAT' && item.exam_number);
      for (const item of prepared) {
        const selection=item.finalSelection;
        const finalColumns=selection ? [selection.shirtSize,selection.code,Math.round(selection.basePrice*100),selection.guestPrice == null ? null : Math.round(selection.guestPrice*100),JSON.stringify(selection.guests)] : [item.prior?.shirt_size || null,item.prior?.final_package_code || null,item.prior?.final_package_price_satang ?? null,item.prior?.final_guest_price_satang ?? null,JSON.stringify(item.prior?.final_guests || [])];
        if (item.retained) {
          const oldFee = Number(item.prior.fee_satang);
          if (item.feeSatang < oldFee) adjustmentIncrease += oldFee - item.feeSatang;
          const numberMoved = item.prior.center_id !== item.center.id && Boolean(item.prior.exam_number);
          if (numberMoved) {
            const canceled = await cancelExamNumber(client, item.prior, applicationId, adminUserId, 'exam_center_changed');
            if (canceled) canceledNumbers.push(canceled);
            await client.query('UPDATE application_items SET exam_number=NULL WHERE id=$1', [item.prior.id]);
            if (item.round.round_type === 'HEAT') itemsToReassign.push({ id: item.prior.id, roundId: item.round.id, centerId: item.center.id });
          }
          await client.query(`UPDATE application_items SET grade_id=$1,format=$2,center_id=$3,online_exam_email=$4,
              fee_satang=$5,snapshot=$6,duplicate_key=$7,shirt_size=$8,final_package_code=$9,final_package_price_satang=$10,final_guest_price_satang=$11,final_guests=$12 WHERE id=$13`, [item.gradeId,item.format,item.center.id,item.examEmail,
            item.feeSatang,item.snapshot,item.key,...finalColumns,item.prior.id]);
          if (item.finalChanged || item.gradeChanged || item.formatChanged || item.centerChanged || item.emailChanged || item.feeSatang !== oldFee) itemChanges.push({
            label: `${item.round.short_name} · รายละเอียดสอบ`, oldValue: `${item.prior.grade_label} · ${item.prior.format === 'online' ? 'Online Exam' : 'Paper-Based'} · ${item.prior.center_name}${item.prior.online_exam_email ? ` · อีเมล ${item.prior.online_exam_email}` : ''} · ${money(oldFee)} บาท`,
            newValue: `${item.gradeLabel} · ${item.format === 'online' ? 'Online Exam' : 'Paper-Based'} · ${item.center.name}${item.examEmail ? ` · อีเมล ${item.examEmail}` : ''} · ${money(item.feeSatang)} บาท`,
          });
        } else {
          const inserted = await client.query(`INSERT INTO application_items(application_id,exam_round_id,grade_id,format,center_id,online_exam_email,fee_satang,snapshot,duplicate_key,shirt_size,final_package_code,final_package_price_satang,final_guest_price_satang,final_guests)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, [applicationId,item.round.id,item.gradeId,item.format,item.center.id,item.examEmail,item.feeSatang,item.snapshot,item.key,...finalColumns]);
          item.applicationItemId = inserted.rows[0].id;
          if (item.round.round_type === 'HEAT' && priorHeatNumbered) itemsToReassign.push({ id: item.applicationItemId, roundId: item.round.id, centerId: item.center.id });
          itemChanges.push({ label: `${item.round.short_name} · เพิ่มรายการสอบ`, oldValue: 'ไม่มี', newValue: `${item.gradeLabel} · ${item.format === 'online' ? 'Online Exam' : 'Paper-Based'} · ${item.center.name}${item.examEmail ? ` · อีเมล ${item.examEmail}` : ''} · ${money(item.feeSatang)} บาท` });
        }
      }
      for (const item of prepared.filter((entry) => ['FINAL', 'FINAL_X'].includes(entry.round.round_type) && entry.finalInvitationId && !entry.retained)) {
        const claimed = await client.query('UPDATE final_invitations SET claimed_application_id=$1 WHERE id=$2 AND claimed_application_id IS NULL', [applicationId,item.finalInvitationId]);
        if (!claimed.rowCount) throw invalid('สิทธิ์สมัครรอบ FINAL ถูกใช้ไปแล้ว โปรดตรวจสอบข้อมูลแล้วดำเนินการอีกครั้ง', 409);
      }
      for (const removed of removedItems) itemChanges.push({ label: `${removed.short_name} · ลบรายการสอบ`, oldValue: `${removed.grade_label} · ${removed.format === 'online' ? 'Online Exam' : 'Paper-Based'} · ${removed.center_name} · ${money(removed.fee_satang)} บาท${removed.exam_number ? ` · เลข ${removed.exam_number}` : ''}`, newValue: 'ยกเลิก' });

      const numberAssignments = [];
      for (const item of itemsToReassign) {
        const number = await assignNextHeatNumber(client, item.roundId, item.centerId);
        await client.query('UPDATE application_items SET exam_number=$1 WHERE id=$2', [number,item.id]);
        numberAssignments.push({ applicationItemId: item.id, examNumber: number });
      }

      const registrationSatang = prepared.reduce((sum, item) => sum + item.feeSatang, 0);
      const nextAdjustment = Number(application.non_refundable_adjustment_satang || 0) + adjustmentIncrease;
      const nextTotalSatang = registrationSatang + Number(application.paper_total_satang || 0) + nextAdjustment;
      const additionalDue = Math.max(0, nextTotalSatang - Number(application.total_satang || 0));
      if (additionalDue > 0 && !paymentSlip) throw invalid(`โปรดแนบหลักฐานการชำระเงินส่วนที่เพิ่มจำนวน ${money(additionalDue).toLocaleString('th-TH')} บาทก่อนบันทึก`);
      if (profileChanges.length || itemChanges.length || nextAdjustment !== Number(application.non_refundable_adjustment_satang || 0)) {
        const changeList = [...profileChanges.map(([label, oldValue, newValue]) => ({ label, oldValue: oldValue || '', newValue: newValue || '' })), ...itemChanges];
        if (nextAdjustment !== Number(application.non_refundable_adjustment_satang || 0)) changeList.push({ label: 'ส่วนต่างที่ไม่คืน/ไม่นำไปหัก', oldValue: money(application.non_refundable_adjustment_satang || 0), newValue: money(nextAdjustment) });
        if (numberAssignments.length) changeList.push({ label: 'เลขประจำตัวสอบใหม่', oldValue: canceledNumbers.map((item) => item.examNumber).join(', ') || '—', newValue: numberAssignments.map((item) => item.examNumber).join(', ') });
        await client.query(`UPDATE applications SET registration_total_satang=$1,non_refundable_adjustment_satang=$2,version=version+1 WHERE id=$3`, [registrationSatang,nextAdjustment,applicationId]);
        changedApplicationIds.push(applicationId);
        await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
          VALUES($1,'application',$2,'admin_edit',$3,$4)`, [adminUserId,applicationId,
          { status: application.status, fields: Object.fromEntries(profileChanges.map(([label, before]) => [label, before])), examNumbersCanceled: canceledNumbers },
          { changes: changeList, examNumbersAssigned: numberAssignments, additionalDue: money(additionalDue), status: application.status }]);
      }

      if (application.school_batch_id && nextTotalSatang !== Number(application.total_satang || 0)) {
        await client.query(`UPDATE school_batches SET total_satang=(SELECT coalesce(sum(total_satang),0) FROM applications WHERE school_batch_id=$1) WHERE id=$1`, [application.school_batch_id]);
      }
      if (additionalDue > 0) {
        const payment = await createPaymentWithSlip(client, { applicationId: application.school_batch_id ? null : applicationId,
          batchId: application.school_batch_id || null, expectedSatang: additionalDue, slip: paymentSlip, ownerId: adminUserId,
          owner: application.school_batch_id ? { isSchoolBatch: true, schoolName: application.batch_school_name || nextProfile.school } : {
            firstNameEn: nextProfile.firstName, middleNameEn: nextProfile.middleName, lastNameEn: nextProfile.lastName,
          } });
        uploadedDriveFileId = payment.driveFileId;
      }

      const affectedItemIds = await client.query('SELECT id FROM application_items WHERE application_id=$1', [applicationId]);
      const version = await client.query('SELECT version,statement_timestamp() AS edited_at FROM applications WHERE id=$1', [applicationId]);
      if (changedApplicationIds.length) {
        const editedAt = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
        }).format(version.rows[0].edited_at).replace(',', '');
        const adminEditedAt = `${editedAt} น. (เวลาไทย)`;
        const summaries = await loadReviewEmailApplications(client, changedApplicationIds, null, { fullSummary: true });
        for (const summary of summaries) {
          if (summary.status === 'draft' || summary.deletedAt) continue;
          await queueEmail(client, {
            to: summary.applicant.email,
            subject: `OCEC | แก้ไขจากแอดมิน · ${adminEditedAt}`,
            ...registrationEmail(summary, { adminEditedAt }),
          }, `application-admin-edited:${summary.id}:v${summary.version}`, { sensitive: true });
        }
      }
      if (application.status === 'approved') {
        for (const item of affectedItemIds.rows) await enqueueIntegrationJob(client, 'sheets.sync_item', { applicationItemId: item.id }, `sheets-item:${item.id}:v${version.rows[0].version}`);
      }
      return { id: applicationId, version: version.rows[0].version, total: money(nextTotalSatang), additionalDue: money(additionalDue), canceledNumbers, numberAssignments };
    });
    for (const fileId of deletedPhotoDriveIds) await deleteGoogleDriveFile(fileId).catch(() => {});
    return outcome;
  } catch (error) {
    if (uploadedDriveFileId) await deleteGoogleDriveFile(uploadedDriveFileId).catch(() => {});
    throw error;
  }
}

async function updateApplicationProfile(applicationId, input, { ownerId = null, publicIdentity = null } = {}) {
  return transaction(async (client) => {
    const found = await client.query(`SELECT a.id AS application_id,a.applicant_id,a.owner_user_id,a.school_batch_id,a.template_publication_opt_out,a.status,a.version,
      ap.first_name_en,ap.middle_name_en,ap.last_name_en,ap.first_name_th,ap.last_name_th,ap.date_of_birth,ap.school_name,ap.contact_email,ap.contact_phone,ap.address
      FROM applications a JOIN applicants ap ON ap.id=a.applicant_id WHERE a.id=$1 AND a.deleted_at IS NULL FOR UPDATE OF a,ap`, [applicationId]);
    if (!found.rowCount) throw invalid('Application not found', 404);
    const target = found.rows[0];
    if (ownerId && target.owner_user_id !== ownerId) throw invalid('You do not have permission to edit this application', 403);
    if (publicIdentity) {
      const grant = await client.query(`SELECT 1 FROM public_edit_access
        WHERE application_id=$1 AND token_hash=$2 AND application_version=$3 AND expires_at>clock_timestamp()`,
      [applicationId, hashToken(publicIdentity.accessToken || ''), target.version]);
      if (!grant.rowCount) throw invalid('สิทธิ์แก้ไขหมดอายุหรือข้อมูลมีการเปลี่ยนแปลง กรุณายืนยันตัวตนใหม่', 403);
    }
    async function withPublicView(updated) {
      if (!publicIdentity) return updated;
      const [app] = await queryApplications({ applicationId, client });
      return { ...updated, application: publicEditApplication(app) };
    }
    if (!ownerId && !publicIdentity) throw invalid('You do not have permission to edit this application', 403);
    if (target.status !== 'approved') throw invalid('Application details can only be edited after approval', 409);

    const deadline = await applicationEditWindow(client, applicationId);
    if (!deadline.editable) throw invalid('The application edit window is closed or has not been configured', 409);

    const next = {
      firstName: String(input.firstNameEn || '').trim(), middleName: String(input.middleNameEn || '').trim(), lastName: String(input.lastNameEn || '').trim(),
      thaiFirstName: String(input.firstNameTh ?? target.first_name_th ?? '').trim(), thaiLastName: String(input.lastNameTh ?? target.last_name_th ?? '').trim(),
      schoolName: String(input.schoolName || '').trim(), contactEmail: String(input.contactEmail || '').trim(), contactPhone: String(input.contactPhone || '').trim(),
      address: Object.fromEntries(Object.entries(input.address || {}).map(([key, value]) => [key, String(value || '').trim()]).filter(([, value]) => value)),
    };
    checkEnglishNames(next);
    if (!next.firstName || !next.lastName || !next.schoolName || !next.contactEmail || !next.contactPhone) throw invalid('First name, last name, school, contact email, and phone are required');
    if (next.contactPhone.replace(/\D/g, '').length < 4) throw invalid('หมายเลขโทรศัพท์ต้องมีตัวเลขอย่างน้อย 4 หลัก');
    const identity = {
      firstNameEn: next.firstName, middleNameEn: next.middleName, lastNameEn: next.lastName,
      dateOfBirth: target.date_of_birth, schoolName: next.schoolName,
    };
    const items = await client.query('SELECT id,exam_round_id FROM application_items WHERE application_id=$1', [applicationId]);
    const duplicateUpdates = items.rows.map((item) => ({ itemId: item.id, key: duplicateKey(identity, item.exam_round_id) }));
    const keys = duplicateUpdates.map((row) => row.key);
    if (new Set(keys).size !== keys.length) throw invalid('These details would create a duplicate application', 409);
    const conflicts = await client.query(`SELECT application_id FROM application_items
      WHERE duplicate_key=ANY($1::text[]) AND application_id<>$2 LIMIT 1`, [keys, applicationId]);
    if (conflicts.rowCount) throw invalid('These details would create a duplicate application', 409);

    const targetChanges = [
      ['ชื่อภาษาอังกฤษ', target.first_name_en, next.firstName], ['ชื่อกลางภาษาอังกฤษ', target.middle_name_en || '', next.middleName],
      ['นามสกุลภาษาอังกฤษ', target.last_name_en, next.lastName], ['ชื่อภาษาไทย', target.first_name_th || '', next.thaiFirstName],
      ['นามสกุลภาษาไทย', target.last_name_th || '', next.thaiLastName], ['โรงเรียน', target.school_name, next.schoolName],
      ['อีเมลติดต่อ', target.contact_email, next.contactEmail], ['เบอร์โทรศัพท์', target.contact_phone, next.contactPhone],
    ].filter(([, before, after]) => String(before ?? '') !== String(after ?? ''));
    const withdrawOptOut = input.templatePublicationOptOut === false && target.template_publication_opt_out === true;
    if (withdrawOptOut) targetChanges.push(['งดเผยแพร่เทมเพลต', 'งดเผยแพร่', 'ไม่ได้เลือก']);
    const previousTargetAddress = normalizeAddressObject(target.address);
    if (!isDeepStrictEqual(previousTargetAddress, next.address)) {
      targetChanges.push(['ที่อยู่', JSON.stringify(previousTargetAddress), JSON.stringify(next.address)]);
    }
    if (!targetChanges.length) return withPublicView({ id: applicationId, status: 'approved', editDeadline: deadline.edit_deadline });

    await client.query(`UPDATE applicants SET first_name_en=$1,middle_name_en=$2,last_name_en=$3,first_name_th=$4,last_name_th=$5,school_name=$6,
      contact_email=$7,contact_phone=$8,address=$9::jsonb WHERE id=$10`, [next.firstName, next.middleName, next.lastName, next.thaiFirstName, next.thaiLastName, next.schoolName, next.contactEmail, next.contactPhone, JSON.stringify(next.address), target.applicant_id]);
    const updated = await client.query(`UPDATE applications SET version=version+1,
      template_publication_opt_out=CASE WHEN $2 THEN false ELSE template_publication_opt_out END
      WHERE id=$1 RETURNING version`, [applicationId, withdrawOptOut]);
    if (publicIdentity) await client.query('UPDATE public_edit_access SET application_version=$2 WHERE application_id=$1', [applicationId, updated.rows[0].version]);
    for (const duplicateUpdate of duplicateUpdates) {
      await client.query('UPDATE application_items SET duplicate_key=$1 WHERE id=$2', [duplicateUpdate.key, duplicateUpdate.itemId]);
    }
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
      VALUES($1,'application',$2,$3,$4,$5)`, [ownerId, applicationId, publicIdentity ? 'edit_profile_public' : 'edit_profile',
      { fields: Object.fromEntries(targetChanges.map(([label, before]) => [label, before])) },
      { changes: targetChanges.map(([label, before, after]) => ({ label, oldValue: before || '', newValue: after || '' })) }]);
    for (const item of items.rows) {
      await enqueueIntegrationJob(client, 'sheets.sync_item', { applicationItemId: item.id }, `sheets-item:${item.id}:v${updated.rows[0].version}`);
    }
    return withPublicView({ id: applicationId, status: 'approved', version: updated.rows[0].version, editDeadline: deadline.edit_deadline });
  });
}

export async function updateOwnedApplicationProfile(applicationId, input, ownerId) {
  return updateApplicationProfile(applicationId, input, { ownerId });
}

export async function updatePublicApplicationProfile(applicationId, input, identity) {
  return updateApplicationProfile(applicationId, input, { publicIdentity: identity });
}

export async function parseCertificatePhoto(photo) {
  if (!photo || typeof photo.dataBase64 !== 'string') throw invalid('โปรดเลือกไฟล์ภาพก่อนอัปโหลด');
  const mimeType = String(photo.mimeType || '').toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw invalid('ไฟล์ภาพเกียรติบัตรต้องเป็น JPG, PNG หรือ WebP');
  const encoded = photo.dataBase64.replace(/^data:[^,]+,/, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) throw invalid('ข้อมูลไฟล์ภาพไม่ถูกต้อง');
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw invalid('รูปภาพต้องมีขนาดไม่เกิน 10 MB');
  if (!await isReadableUpload(buffer, mimeType)) throw invalid(uploadErrorMessage('photo'));
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp';
  const baseName = String(photo.fileName || 'certificate-photo').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').normalize('NFKC').replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 120) || 'certificate-photo';
  return { buffer, mimeType, extension, fileName: `${baseName}.${extension}`, sha256: createHash('sha256').update(buffer).digest('hex') };
}

async function getPhotoUploadContext(applicationId, userId, _userEmail, isAdmin) {
  const application = await assertApplicationAccess(getPool(), applicationId, { id: userId, is_admin: isAdmin }, {
    action: 'photo',
    notFoundMessage: 'ไม่พบใบสมัคร',
    forbiddenMessage: 'ไม่มีสิทธิ์จัดการภาพของใบสมัครนี้',
  });
  const items = await getPool().query(`SELECT ai.id AS application_item_id,ai.exam_number,r.id AS round_id,r.year,r.round_type,
      c.short_name,c.name AS competition_name
    FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id JOIN competitions c ON c.id=r.competition_id
    WHERE ai.application_id=$1 ORDER BY ai.id`, [applicationId]);
  assertCertificatePhotoState(application.status, await applicationEditWindow(getPool(), applicationId));
  return { application, items: items.rows };
}

function assertCertificatePhotoState(status, eligibility) {
  if (status !== 'approved') throw invalid('สามารถอัปโหลดภาพได้หลังผู้ดูแลระบบอนุมัติใบสมัครแล้วเท่านั้น', 409);
  if (!eligibility.editable) throw invalid('สามารถจัดการรูปนักเรียนได้เฉพาะในช่วงแก้ไขข้อมูลใบสมัครเท่านั้น', 409);
}

async function assertCertificatePhotoPermission(db, applicationId, userId, _userEmail, isAdmin) {
  const application = await assertApplicationAccess(db, applicationId, { id: userId, is_admin: isAdmin }, {
    action: 'photo',
    forUpdate: true,
    notFoundMessage: 'ไม่พบใบสมัคร',
    forbiddenMessage: 'ไม่มีสิทธิ์จัดการภาพของใบสมัครนี้',
  });
  assertCertificatePhotoState(application.status, await applicationEditWindow(db, applicationId));
}

function certificatePhotoFileName(application, item, mimeType, existingFileName = '') {
  return buildCertificatePhotoFileName({
    applicationId: application.id || item.application_id || '',
    examNumber: item.exam_number || '',
    firstNameEn: application.first_name_en,
    middleNameEn: application.middle_name_en,
    lastNameEn: application.last_name_en,
    mimeType,
    existingFileName,
  });
}

async function uploadInitialCertificatePhoto(client, applicationId, photo, userId, uploadedIds) {
  const context = await client.query(`SELECT ai.id AS application_item_id, ai.application_id, ai.exam_number, r.year, r.round_type, c.short_name,
    ap.first_name_en, ap.middle_name_en, ap.last_name_en FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id JOIN applications a ON a.id=ai.application_id
    JOIN applicants ap ON ap.id=a.applicant_id WHERE ai.application_id=$1 ORDER BY ai.id`, [applicationId]);
  if (photo.uploadId) await consumeStagedFile(client, photo);
  for (const item of context.rows) {
    const fileName = certificatePhotoFileName({ ...item, id: applicationId }, item, photo.mimeType, photo.fileName);
    if (photo.uploadId) {
      await client.query(`INSERT INTO certificate_photos(application_item_id,staged_upload_id,file_name,uploaded_by,mime_type,sha256,file_size,uploaded_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,now(),now())`,
      [item.application_item_id, photo.uploadId, fileName, userId, photo.mimeType, photo.sha256, photo.byteLength]);
      await enqueueDriveUpload(client, photo.uploadId, 'photo', item.application_item_id);
      continue;
    }
    const roundFolder = certificatePhotoRoundFolder(item.round_type);
    const file = await uploadGoogleDriveFile({
      category: 'photos',
      folders: [String(item.year), item.short_name, roundFolder],
      name: fileName,
      mimeType: photo.mimeType,
      buffer: photo.buffer,
      appProperties: { ocecApplicationItemId: item.application_item_id },
      folderLockClient: client,
      folderLockTransactional: true,
    });
    uploadedIds.push(file.id);
    await client.query(`INSERT INTO certificate_photos(application_item_id,drive_file_id,file_name,uploaded_by,mime_type,sha256,file_size,uploaded_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now(),now())`, [item.application_item_id, file.id, fileName, userId, photo.mimeType, photo.sha256, photo.buffer.length]);
  }
}

export async function uploadCertificatePhoto(applicationId, photoInput, userId, userEmail, isAdmin = false) {
  const photo = await parseCertificatePhoto(photoInput);
  const { application, items } = await getPhotoUploadContext(applicationId, userId, userEmail, isAdmin);
  const uploads = [];
  try {
    for (const item of items) {
      const roundFolder = certificatePhotoRoundFolder(item.round_type);
      const fileName = certificatePhotoFileName(application, item, photo.mimeType, photo.fileName);
      const driveFile = await uploadGoogleDriveFile({
        category: 'photos',
        folders: [String(item.year), item.short_name, roundFolder],
        name: fileName,
        mimeType: photo.mimeType,
        buffer: photo.buffer,
        appProperties: { ocecApplicationItemId: item.application_item_id },
      });
      uploads.push({ ...item, driveFileId: driveFile.id, fileName });
    }
    const oldFileIds = await transaction(async (client) => {
      await assertCertificatePhotoPermission(client, applicationId, userId, userEmail, isAdmin);
      const prior = await client.query('SELECT application_item_id,drive_file_id FROM certificate_photos WHERE application_item_id=ANY($1::uuid[]) FOR UPDATE', [items.map((item) => item.application_item_id)]);
      for (const upload of uploads) await client.query(`INSERT INTO certificate_photos(application_item_id,drive_file_id,file_name,uploaded_by,mime_type,sha256,file_size,uploaded_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,now(),now()) ON CONFLICT(application_item_id) DO UPDATE SET
        drive_file_id=excluded.drive_file_id,staged_upload_id=NULL,file_name=excluded.file_name,uploaded_by=excluded.uploaded_by,mime_type=excluded.mime_type,
        sha256=excluded.sha256,file_size=excluded.file_size,uploaded_at=now(),replaced_at=now(),updated_at=now()`,
      [upload.application_item_id,upload.driveFileId,upload.fileName,userId,photo.mimeType,photo.sha256,photo.buffer.length]);
      await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
        VALUES($1,'application',$2,'upload_certificate_photo',$3)`, [userId,applicationId,{ itemCount: uploads.length, fileName: uploads[0]?.fileName, replaced: prior.rowCount > 0 }]);
      return prior.rows.map((row) => row.drive_file_id).filter(Boolean);
    });
    await Promise.all(oldFileIds.map((fileId) => deleteGoogleDriveFile(fileId).catch(() => {})));
    return { applicationId, photo: { name: uploads[0]?.fileName || photo.fileName, uploadedAt: new Date().toISOString(), itemCount: uploads.length } };
  } catch (error) {
    await Promise.all(uploads.map((upload) => deleteGoogleDriveFile(upload.driveFileId).catch(() => {})));
    throw error;
  }
}

export async function removeCertificatePhoto(applicationId, userId, userEmail, isAdmin = false) {
  const { items } = await getPhotoUploadContext(applicationId,userId,userEmail,isAdmin);
  if(items.some(item=>['FINAL','FINAL_X'].includes(item.round_type)))throw invalid('รูปเกียรติบัตรรอบ Final เป็นข้อมูลบังคับ กรุณาเปลี่ยนรูปแทนการลบ',409);
  const removed = await transaction(async (client) => {
    await assertCertificatePhotoPermission(client, applicationId, userId, userEmail, isAdmin);
    const existing = await client.query('SELECT cp.application_item_id,cp.drive_file_id FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id WHERE ai.application_id=$1 FOR UPDATE OF cp', [applicationId]);
    await client.query('DELETE FROM certificate_photos cp USING application_items ai WHERE cp.application_item_id=ai.id AND ai.application_id=$1', [applicationId]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
      VALUES($1,'application',$2,'remove_certificate_photo',$3)`, [userId,applicationId,{ removed: existing.rowCount }]);
    return existing.rows.map((row) => row.drive_file_id).filter(Boolean);
  });
  await Promise.all(removed.map((fileId) => deleteGoogleDriveFile(fileId).catch(() => {})));
  return { removed: removed.length, itemCount: items.length };
}

export async function downloadCertificatePhoto(applicationItemId, userId, _userEmail, isAdmin = false) {
  const load = async () => (await getPool().query(`SELECT cp.drive_file_id,cp.staged_upload_id,cp.file_name,cp.mime_type,a.id AS application_id
    FROM certificate_photos cp JOIN application_items ai ON ai.id=cp.application_item_id
    JOIN applications a ON a.id=ai.application_id WHERE ai.id=$1`, [applicationItemId])).rows[0];
  const photo = await load();
  if (!photo) throw invalid('ไม่พบรูปสำหรับเกียรติบัตร',404);
  await assertApplicationAccess(getPool(), photo.application_id, { id: userId, is_admin: isAdmin }, {
    action: 'photo',
    notFoundMessage: 'ไม่พบใบสมัคร',
    forbiddenMessage: 'ไม่มีสิทธิ์ดูภาพนี้',
  });
  const content = await readApplicationFile(photo, load);
  if (!content?.length) throw invalid('ไม่พบรูปสำหรับเกียรติบัตร',404);
  return { content, fileName: photo.file_name, mimeType: photo.mime_type };
}

async function clarifyDuplicate(error, candidates, ownerId) {
  if (error.code !== '23505' || error.constraint !== 'application_items_duplicate_key_key') return error;
  const keys = candidates.flatMap((candidate) => candidate.items.map((item) => duplicateKey(candidate.applicant, item.roundId)));
  const result = await getPool().query('SELECT a.id FROM application_items ai JOIN applications a ON a.id=ai.application_id WHERE ai.duplicate_key=ANY($1::text[]) AND a.owner_user_id=$2 AND a.deleted_at IS NULL LIMIT 1', [keys, ownerId]);
  return invalid('Duplicate application', 409, { existingApplicationId: result.rows[0]?.id || null });
}

export async function deleteAdminApplication(applicationId, adminId, reason = '') {
  const cleanReason = String(reason || '').trim().slice(0, 240);
  return transaction(async (client) => {
    const existing = await client.query(
      'SELECT id, status, source, deleted_at FROM applications WHERE id=$1 FOR UPDATE',
      [applicationId],
    );
    if (!existing.rowCount || existing.rows[0].deleted_at) {
      throw invalid('ไม่พบใบสมัครที่ต้องการลบ', 404);
    }
    const appRow = existing.rows[0];
    await client.query(
      'UPDATE applications SET deleted_at=now(), deleted_by=$2, delete_reason=$3, version=version+1 WHERE id=$1',
      [applicationId, adminId, cleanReason || null],
    );
    await client.query(
      `UPDATE application_items
       SET duplicate_key = 'deleted:' || id::text || ':' || duplicate_key
       WHERE application_id=$1 AND duplicate_key NOT LIKE 'deleted:%'`,
      [applicationId],
    );
    await client.query(
      'UPDATE final_invitations SET claimed_application_id=NULL WHERE claimed_application_id=$1',
      [applicationId],
    );
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data)
       VALUES($1,'application',$2,'admin_delete',$3,$4)`,
      [adminId, applicationId, { status: appRow.status, source: appRow.source }, { deleted: true, reason: cleanReason || null }],
    );
    return { deleted: true, id: applicationId };
  });
}

async function queryApplications({ adminDetail = false, userId = null, excludeDrafts = false, applicationId = null, client = getPool() } = {}) {
  const result = await client.query(`SELECT a.id AS application_id, a.source, a.status AS application_status, a.submitted_at,
      a.approved_at, a.school_batch_id, a.registration_total_satang, a.paper_total_satang, a.non_refundable_adjustment_satang, a.total_satang,
      a.source_heat_application_id, a.marketing_consent, a.template_publication_opt_out, a.review_note, edit_rule.edit_deadline, edit_rule.editable AS edit_window_open,
      edit_history.change_history,
      ${adminDetail ? `EXISTS (SELECT 1 FROM audit_logs al WHERE al.entity_type='application'
        AND al.entity_id=a.id::text AND al.action='mark_slip_issue') AS has_slip_history,` : ''}
      ap.first_name_en, ap.middle_name_en, ap.last_name_en, ap.first_name_th, ap.last_name_th,
      ap.gender, ap.certificate_school_name, ap.date_of_birth, ap.school_name, ap.contact_email,
      ap.contact_phone, ap.address,
      coalesce(sb.group_name,sb.school_name) AS group_name, sb.total_satang AS batch_total_satang, sb.coordinator_email, sb.source AS batch_source,
      submission_email.payload->>'to' AS submission_email_recipient, submission_email.status AS submission_email_status,
      ai.id AS application_item_id, ai.exam_round_id, ai.grade_id, ai.format, ai.center_id,
      ai.online_exam_email, ai.fee_satang, ai.snapshot, ai.exam_number, ai.shirt_size,
      ai.final_package_code,ai.final_package_price_satang,ai.final_guest_price_satang,ai.final_guests,
      cp.file_name AS certificate_photo_file_name,cp.mime_type AS certificate_photo_mime_type,cp.uploaded_at AS certificate_photo_uploaded_at,
      r.year AS academic_year, r.round_type, r.title AS round_title, r.exam_date, r.close_date::text AS registration_close_date, r.venue_name AS round_venue_name,
      c.id AS competition_id, c.short_name, c.name AS competition_name, c.subject,
      g.label AS grade_label, ec.code AS center_code,
      coalesce(ai.snapshot->'center'->>'name', ec.name) AS center_name,
      (SELECT coalesce(json_agg(json_build_object(
        'id', p.past_paper_id,
        'title', coalesce(nullif(btrim(p.title_snapshot), ''), nullif(btrim(p.snapshot->>'title'), ''), pp.title),
        'detail', coalesce(nullif(btrim(p.snapshot->>'detail'), ''), pp.detail, ''),
        'competitionId', coalesce(nullif(btrim(p.competition_id_snapshot), ''), nullif(btrim(p.snapshot->>'competitionId'), ''), pp.competition_id),
        'competitionShort', coalesce(nullif(btrim(p.competition_short_snapshot), ''), nullif(btrim(p.snapshot->>'competitionShort'), ''), c_pp.short_name),
        'paperYear', coalesce(p.paper_year_snapshot, pp.paper_year),
        'paperRoundType', coalesce(p.paper_round_type_snapshot, pp.paper_round_type),
        'group', pp.group_name,
        'name', CASE
          WHEN coalesce(nullif(btrim(p.snapshot->>'detail'), ''), pp.detail, '') <> ''
          THEN coalesce(nullif(btrim(p.title_snapshot), ''), nullif(btrim(p.snapshot->>'title'), ''), pp.title) || ' — ' || coalesce(nullif(btrim(p.snapshot->>'detail'), ''), pp.detail, '')
          ELSE coalesce(nullif(btrim(p.title_snapshot), ''), nullif(btrim(p.snapshot->>'title'), ''), pp.title)
        END,
        'quantity', coalesce(p.quantity, 1),
        'unitPrice', coalesce(p.unit_price_satang, p.price_satang) / 100.0,
        'totalPrice', coalesce(p.total_satang, p.price_satang) / 100.0,
        'fee', coalesce(p.total_satang, p.price_satang) / 100.0
      ) ORDER BY coalesce(p.paper_year_snapshot, pp.paper_year) DESC NULLS LAST, coalesce(nullif(btrim(p.title_snapshot), ''), pp.title), p.past_paper_id), '[]'::json)
        FROM application_past_papers p
        LEFT JOIN past_papers pp ON pp.id=p.past_paper_id
        LEFT JOIN competitions c_pp ON c_pp.id=coalesce(nullif(btrim(p.competition_id_snapshot), ''), pp.competition_id)
        WHERE p.application_id=a.id) AS past_papers,
      pay.id AS payment_id, pay.status AS payment_status, pay.payment_account_id,
      pay.expected_satang, pay.confirmed_satang, pay.confirmed_transfer_at, pay.confirmed_account_number,
      pa.category AS payment_account_type, pa.bank_name, pa.account_name, pa.account_number,
      slip.id AS slip_id, slip.version AS slip_version, slip.file_name AS slip_file_name, slip.mime_type AS slip_mime_type,
      (SELECT coalesce(json_agg(json_build_object('id',p.id,'status',p.status,'expectedSatang',p.expected_satang,'createdAt',p.created_at,
        'slip',CASE WHEN latest_slip.id IS NULL THEN NULL ELSE json_build_object('id',latest_slip.id,'version',latest_slip.version,'name',latest_slip.file_name,
          'type',latest_slip.mime_type,'url','/api/admin/payment-slips/'||latest_slip.id::text) END)
        ORDER BY p.created_at DESC),'[]'::json)
        FROM payments p LEFT JOIN LATERAL (SELECT ps.id,ps.version,ps.file_name,ps.mime_type FROM payment_slips ps
          WHERE ps.payment_id=p.id ORDER BY ps.version DESC,ps.uploaded_at DESC,ps.id DESC LIMIT 1) latest_slip ON true
        WHERE p.application_id=a.id OR (a.school_batch_id IS NOT NULL AND p.school_batch_id=a.school_batch_id)) AS payment_records
    FROM applications a
    JOIN applicants ap ON ap.id=a.applicant_id
    LEFT JOIN school_batches sb ON sb.id=a.school_batch_id
    LEFT JOIN integration_jobs submission_email ON a.school_batch_id IS NOT NULL
      AND submission_email.kind='gmail.send' AND submission_email.dedupe_key='application-submitted:'||a.id::text
    JOIN application_items ai ON ai.application_id=a.id
    JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id
    JOIN grade_catalog g ON g.id=ai.grade_id
    JOIN exam_centers ec ON ec.id=ai.center_id
    LEFT JOIN LATERAL (SELECT p.* FROM payments p WHERE p.application_id=a.id OR (a.school_batch_id IS NOT NULL AND p.school_batch_id=a.school_batch_id) ORDER BY p.created_at DESC LIMIT 1) pay ON true
    LEFT JOIN certificate_photos cp ON cp.application_item_id=ai.id
    LEFT JOIN payment_accounts pa ON pa.id=pay.payment_account_id
    LEFT JOIN LATERAL (SELECT ps.id, ps.version, ps.file_name, ps.mime_type FROM payment_slips ps WHERE ps.payment_id=pay.id ORDER BY ps.version DESC, ps.uploaded_at DESC, ps.id DESC LIMIT 1) slip ON true
    LEFT JOIN LATERAL (SELECT min(r2.edit_close_date)::text AS edit_deadline,
      bool_and(r2.edit_close_date IS NOT NULL AND (now() AT TIME ZONE 'Asia/Bangkok')::date <= r2.edit_close_date) AS editable
      FROM application_items ai2 JOIN exam_rounds r2 ON r2.id=ai2.exam_round_id WHERE ai2.application_id=a.id) edit_rule ON true
    LEFT JOIN LATERAL (SELECT coalesce(json_agg(json_build_object('id',al.id,'editor',CASE WHEN al.action='edit_profile_public' THEN 'ผู้สมัคร (ยืนยันเบอร์โทรศัพท์)' ELSE coalesce(u.display_name,'ผู้ดูแลระบบ') END,
      'at',al.created_at,'changes',al.after_data->'changes') ORDER BY al.created_at DESC),'[]'::json) AS change_history
      FROM audit_logs al LEFT JOIN users u ON u.id=al.actor_user_id
      WHERE al.entity_type='application' AND al.entity_id=a.id::text AND al.action IN ('edit_profile','edit_profile_public','admin_edit')) edit_history ON true
    WHERE ${ACCOUNT_APPLICATION_ACCESS_SQL}
      AND (NOT $2::boolean OR a.status <> 'draft')
      AND ($3::uuid IS NULL OR a.id=$3)
    ORDER BY a.submitted_at DESC, r.year DESC, c.short_name`, [userId, excludeDrafts, applicationId]);
  const applications = new Map();
  for (const row of result.rows) {
    let application = applications.get(row.application_id);
    if (!application) {
      const status = row.application_status === 'approved' ? 'confirmed' : row.application_status === 'slip_issue' ? 'pending' : row.application_status;
      const transferAt = row.confirmed_transfer_at ? new Date(row.confirmed_transfer_at).toISOString() : '';
      const transferAtInput = transferAt ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(transferAt)).replace(' ', 'T') : '';
      const address = row.address && typeof row.address === 'object' ? row.address : {};
      application = {
        id: row.application_id,
        owner: row.source === 'school' ? 'coordinator' : row.source === 'guest' ? 'guest' : 'candidate',
        source: row.source === 'school' ? 'school' : row.source === 'guest' ? 'guest' : 'self',
        kind: row.round_type === 'HEAT' ? 'Heat' : 'Final',
        roundType: row.round_type,
        year: row.academic_year,
        status,
        slipIssue: row.application_status === 'slip_issue' ? (row.review_note || 'รอตรวจสอบสลิป') : '',
        submitted: row.submitted_at?.toISOString?.() || row.submitted_at,
        approvedAt: row.approved_at?.toISOString?.() || row.approved_at || '',
        editDeadline: row.edit_deadline || '',
        canEdit: row.application_status === 'approved' && Boolean(row.edit_window_open),
        batchId: row.school_batch_id || '',
        groupName: row.group_name || '',
        ...(adminDetail && { hasSlipHistory: row.has_slip_history,
          ...(row.school_batch_id && { coordinatorEmail: row.coordinator_email }) }),
        ...(row.submission_email_recipient ? { submissionEmail: {
          recipient: row.submission_email_recipient, status: row.submission_email_status,
        } } : {}),
        invoiceTotal: row.batch_total_satang == null ? 0 : money(row.batch_total_satang),
        paymentId: row.payment_id || '',
        paymentStatus: row.payment_status || '',
        paymentAccountId: row.payment_account_id || '',
        paymentAccountType: row.payment_account_type || '',
        paymentAccountSnapshot: row.payment_account_id ? { id: row.payment_account_id, category: row.payment_account_type, bankName: row.bank_name, accountName: row.account_name, accountNumber: row.account_number } : null,
        transferAmount: row.confirmed_satang == null ? null : money(row.confirmed_satang),
        transferDateTime: transferAt,
        transferDateTimeInput: transferAtInput,
        expectedPayment: money(row.expected_satang || row.total_satang),
        paymentRecords: (row.payment_records || []).map((payment) => ({ ...payment,
          expectedAmount: money(payment.expectedSatang), createdAt: payment.createdAt?.toISOString?.() || payment.createdAt,
          slipFile: payment.slip || null })),
        slipFileName: row.slip_file_name || '',
        slipFile: row.slip_id ? { id: row.slip_id, version: Number(row.slip_version || 1), name: row.slip_file_name, type: row.slip_mime_type, url: `/api/admin/payment-slips/${row.slip_id}` } : null,
        candidate: [row.first_name_en, row.middle_name_en, row.last_name_en].filter(Boolean).join(' '),
        nameParts: { firstName: row.first_name_en, middleName: row.middle_name_en || '', lastName: row.last_name_en },
        school: row.school_name,
        contactEmail: row.contact_email,
        phoneLast4: row.contact_phone.slice(-4),
        studentInformation: { firstName: row.first_name_en, middleName: row.middle_name_en || '', lastName: row.last_name_en, thaiFirstName: row.first_name_th || '', thaiLastName: row.last_name_th || '', gender: row.gender || '', certificateSchoolName: row.certificate_school_name || '', dateOfBirth: row.date_of_birth?.toISOString?.().slice(0, 10) || row.date_of_birth, email: row.contact_email, phone: row.contact_phone, ...address },
        sourceHeatId: row.source_heat_application_id || '',
        marketingConsent: Boolean(row.marketing_consent),
        templatePublicationOptOut: row.template_publication_opt_out,
        registrationFee: money(row.registration_total_satang),
        pastPapersTotal: money(row.paper_total_satang),
        nonRefundableAdjustment: money(row.non_refundable_adjustment_satang || 0),
        totalPayment: money(row.total_satang),
        competitions: [],
        pastPapers: row.past_papers || [],
        changeHistory: (row.change_history || []).map((entry) => ({ ...entry, at: entry.at?.toISOString?.() || entry.at, changes: entry.changes || [] })),
      };
      applications.set(row.application_id, application);
    }
    const centerSnapshot = { id: row.center_id, code: row.center_code, name: row.center_name };
    application.competitions.push({
      id: row.competition_id, applicationItemId: row.application_item_id, gradeId: row.grade_id, short: row.short_name, name: row.competition_name, subject: row.subject,
      grade: row.grade_label, format: row.format === 'online' ? 'Online Exam' : 'Paper-Based',
      examEmail: row.online_exam_email || '', fee: money(row.fee_satang), chargedFee: money(row.fee_satang),
      shirtSize: row.shirt_size || null,
      packageCode:row.final_package_code || null,packageName:row.snapshot?.package?.label || null,
      packageFee:row.final_package_price_satang == null ? null : money(row.final_package_price_satang),
      guestUnitPrice:row.final_guest_price_satang == null ? null : money(row.final_guest_price_satang),
      guests:row.final_guests || [],guestsTotal:money(Number(row.final_guest_price_satang || 0)*(row.final_guests || []).length),
      center: row.center_name, centerId: row.center_id, centerCode: row.center_code, centerSnapshot, venueName: row.round_venue_name || '',
      roundId: row.exam_round_id, roundType: row.round_type, examDate: row.exam_date?.toISOString?.().slice(0, 10) || row.exam_date || '', closeDate: row.registration_close_date || '', examNumber: row.exam_number || '',
      certificatePhoto: row.certificate_photo_file_name ? { name: row.certificate_photo_file_name, type: row.certificate_photo_mime_type, uploadedAt: row.certificate_photo_uploaded_at?.toISOString?.() || row.certificate_photo_uploaded_at, url: `/api/certificate-photos/${row.application_item_id}` } : null,
    });
  }
  return [...applications.values()].map((application) => {
    application.examIds = application.competitions.map((item) => item.id);
    application.exam = application.competitions.map((item) => `${item.short} · ${item.grade}`).join(', ');
    application.grade = application.competitions.map((item) => `${item.short}: ${item.grade}`).join(' · ');
    application.format = new Set(application.competitions.map((item) => item.format)).size > 1 ? 'Mixed' : application.competitions[0]?.format || 'Paper-Based';
    application.center = [...new Set(application.competitions.map((item) => item.center))].join(' · ');
    application.centerId = application.competitions[0]?.centerId || '';
    application.centerCode = application.competitions[0]?.centerCode || '';
    application.centerSnapshot = application.competitions[0]?.centerSnapshot || null;
    application.examEmail = application.competitions.find((item) => item.format === 'Online Exam')?.examEmail || '';
    application.heatId = application.kind === 'Heat' ? (application.competitions.find((item) => item.roundType === 'HEAT')?.examNumber || '') : '';
    application.finalId = application.kind === 'Final' ? (application.competitions.find((item) => ['FINAL','FINAL_X'].includes(item.roundType))?.examNumber || '') : '';
    application.certificatePhoto = application.competitions.find((item) => item.certificatePhoto)?.certificatePhoto || null;
    return application;
  });
}

export async function listMyApplications(userId, _userEmail = null) { return queryApplications({ userId }); }
export async function listAllApplications() { return queryApplications({ excludeDrafts: true }); }
export async function getAdminApplication(applicationId) {
  return (await queryApplications({ applicationId, excludeDrafts: true, adminDetail: true }))[0] || null;
}

async function issueSlipLink(client, paymentId, recipient) {
  const token = randomBytes(32).toString('base64url');
  await client.query(`UPDATE slip_replacement_tokens SET used_at=now(),revoked_at=now()
    WHERE payment_id=$1 AND used_at IS NULL AND revoked_at IS NULL`, [paymentId]);
  const { rows: [link] } = await client.query(`INSERT INTO slip_replacement_tokens(token_hash,payment_id,recipient_email,expires_at)
    VALUES($1,$2,$3,now()+interval '3 days') RETURNING expires_at`, [hashToken(token), paymentId, recipient]);
  return { token, replacementUrl: portalUrl(`/slip-replacement?token=${encodeURIComponent(token)}`), expiresAt: link.expires_at };
}

export async function createAdminSlipLink(applicationId, paymentId, adminId) {
  return transaction(async (client) => {
    // Lock the active token before the payment, as in replacePaymentSlip.
    await client.query(`SELECT 1 FROM slip_replacement_tokens
      WHERE payment_id=$1 AND used_at IS NULL AND revoked_at IS NULL FOR UPDATE`, [paymentId]);
    const { rows: [payment] } = await client.query(`SELECT p.school_batch_id,
        CASE WHEN p.school_batch_id IS NULL THEN ap.contact_email ELSE sb.coordinator_email END AS recipient
      FROM payments p JOIN applications a ON a.id=$1 AND
        (p.application_id=a.id OR p.school_batch_id=a.school_batch_id)
      JOIN applicants ap ON ap.id=a.applicant_id
      LEFT JOIN school_batches sb ON sb.id=p.school_batch_id
      WHERE p.id=$2 AND p.status='slip_issue' AND a.status='slip_issue' AND a.deleted_at IS NULL
      FOR UPDATE OF p,a`, [applicationId, paymentId]);
    if (!payment) throw invalid('ใบสมัครหรือยอดชำระนี้ไม่ได้อยู่ระหว่างรอสลิปใหม่', 409);
    const { replacementUrl, expiresAt } = await issueSlipLink(client, paymentId, payment.recipient);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
      SELECT $1,'application',id::text,'create_slip_link',jsonb_build_object('paymentId',$2::uuid)
      FROM applications WHERE (id=$3 OR school_batch_id=$4) AND status='slip_issue' AND deleted_at IS NULL`,
    [adminId, paymentId, applicationId, payment.school_batch_id]);
    return { replacementUrl, expiresAt };
  });
}

export async function listSlipIssueHistory(applicationId) {
  // Each affected application gets an audit entry in the same transaction as the
  // replacement token. PostgreSQL now() is shared by those writes, including older issues.
  const result = await getPool().query(`SELECT al.created_at AS "createdAt",
      al.after_data->>'reviewNote' AS reason, t.recipient_email AS recipient,
      CASE WHEN al.action='create_slip_link' THEN 'not_sent'
        WHEN j.last_error LIKE 'MANUAL_REVIEW_REQUIRED:%' THEN 'manual' ELSE j.status END AS status,
      j.completed_at AS "sentAt", t.expires_at AS "expiresAt",
      CASE WHEN replaced.id IS NOT NULL THEN 'replaced' WHEN t.revoked_at IS NOT NULL THEN 'revoked'
        WHEN t.expires_at <= now() THEN 'expired' WHEN t.used_at IS NULL AND t.token_hash IS NOT NULL THEN 'active' END AS "linkStatus"
    FROM audit_logs al JOIN applications a ON a.id=$1::uuid AND al.entity_id=a.id::text
    LEFT JOIN slip_replacement_tokens t ON t.created_at=al.created_at AND t.payment_id IN (
      SELECT p.id FROM payments p WHERE p.application_id=a.id OR p.school_batch_id=a.school_batch_id)
    LEFT JOIN integration_jobs j ON j.kind='gmail.send'
      AND j.dedupe_key='slip-replacement:'||t.payment_id::text||':'||t.token_hash
    LEFT JOIN audit_logs replaced ON replaced.entity_type='application' AND replaced.entity_id=al.entity_id
      AND replaced.action='replace_payment_slip' AND replaced.created_at=t.used_at
      AND replaced.after_data->>'paymentId'=t.payment_id::text
    WHERE al.entity_type='application' AND al.action IN ('mark_slip_issue','create_slip_link') AND al.entity_id=$1::uuid::text
    ORDER BY al.created_at DESC,al.id DESC`, [applicationId]);
  return result.rows;
}

function mapAdminApplicationNote(row) {
  return {
    id: row.id,
    applicationId: row.application_id,
    body: row.body,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at || null,
  };
}

function validatedAdminNoteBody(body) {
  const value = String(body || '').trim();
  if (!value) throw invalid('โปรดระบุข้อความก่อนบันทึก');
  if (value.length > 4000) throw invalid('ข้อความต้องมีความยาวไม่เกิน 4,000 ตัวอักษร');
  return value;
}

export async function createApplicationAdminNote(applicationId, body, adminUserId) {
  const value = validatedAdminNoteBody(body);
  return transaction(async (client) => {
    const application = await client.query('SELECT id FROM applications WHERE id=$1', [applicationId]);
    if (!application.rowCount) throw invalid('Application not found', 404);
    const inserted = await client.query(`INSERT INTO application_admin_notes(application_id,body,created_by,updated_by)
      VALUES($1,$2,$3,$3) RETURNING *`, [applicationId, value, adminUserId]);
    const note = inserted.rows[0];
    await client.query(`INSERT INTO application_admin_note_history(note_id,application_id,actor_user_id,action,after_body)
      VALUES($1,$2,$3,'create',$4)`, [note.id, applicationId, adminUserId, value]);
    return mapAdminApplicationNote(note);
  });
}

export async function listApplicationAdminNotes(applicationId, { includeHistory = false } = {}) {
  const application = await getPool().query('SELECT id FROM applications WHERE id=$1', [applicationId]);
  if (!application.rowCount) throw invalid('Application not found', 404);
  const notes = await getPool().query(`SELECT * FROM application_admin_notes
    WHERE application_id=$1 AND deleted_at IS NULL ORDER BY created_at,id`, [applicationId]);
  const response = { notes: notes.rows.map(mapAdminApplicationNote) };
  if (includeHistory) {
    const history = await getPool().query(`SELECT h.*,u.display_name AS actor_name,u.email AS actor_email
      FROM application_admin_note_history h JOIN users u ON u.id=h.actor_user_id
      WHERE h.application_id=$1 ORDER BY h.id`, [applicationId]);
    response.history = history.rows.map((row) => ({
      id: row.id,
      noteId: row.note_id,
      action: row.action,
      actor: { id: row.actor_user_id, name: row.actor_name, email: row.actor_email },
      createdAt: row.created_at,
      before: row.before_body === null ? null : { body: row.before_body },
      after: row.after_body === null ? null : { body: row.after_body },
    }));
  }
  return response;
}

export async function updateApplicationAdminNote(applicationId, noteId, body, adminUserId) {
  const value = validatedAdminNoteBody(body);
  return transaction(async (client) => {
    const current = await client.query(`SELECT * FROM application_admin_notes
      WHERE id=$1 AND application_id=$2 AND deleted_at IS NULL FOR UPDATE`, [noteId, applicationId]);
    if (!current.rowCount) throw invalid('Application note not found', 404);
    const prior = current.rows[0];
    const updated = await client.query(`UPDATE application_admin_notes SET body=$1,updated_by=$2,updated_at=now()
      WHERE id=$3 RETURNING *`, [value, adminUserId, noteId]);
    await client.query(`INSERT INTO application_admin_note_history(note_id,application_id,actor_user_id,action,before_body,after_body)
      VALUES($1,$2,$3,'edit',$4,$5)`, [noteId, applicationId, adminUserId, prior.body, value]);
    return mapAdminApplicationNote(updated.rows[0]);
  });
}

export async function deleteApplicationAdminNote(applicationId, noteId, adminUserId) {
  return transaction(async (client) => {
    const current = await client.query(`SELECT * FROM application_admin_notes
      WHERE id=$1 AND application_id=$2 AND deleted_at IS NULL FOR UPDATE`, [noteId, applicationId]);
    if (!current.rowCount) throw invalid('Application note not found', 404);
    const note = current.rows[0];
    await client.query(`UPDATE application_admin_notes SET deleted_at=now(),updated_by=$1,updated_at=now() WHERE id=$2`, [adminUserId, noteId]);
    await client.query(`INSERT INTO application_admin_note_history(note_id,application_id,actor_user_id,action,before_body)
      VALUES($1,$2,$3,'delete',$4)`, [noteId, applicationId, adminUserId, note.body]);
  });
}

const publicApplicationStatus = (status) => status === 'approved' ? 'confirmed' : status === 'rejected' ? 'rejected' : 'pending';

export async function searchPublicApplicationStatuses(name) {
  const normalizedName = normalize(name);
  if (normalizedName.length < 3) throw invalid('โปรดระบุชื่อภาษาอังกฤษอย่างน้อย 3 ตัวอักษร');
  const visibleStatusYears = await getEffectivePublicStatusYearValues();
  if (!visibleStatusYears.length) return [];
  const escapedName = normalizedName.replace(/[!%_]/g, '!$&');
  const result = await getPool().query(`SELECT a.status AS application_status,a.review_note,a.submitted_at,
      concat_ws(' ',ap.first_name_en,NULLIF(ap.middle_name_en,''),ap.last_name_en) AS candidate,
      COALESCE((SELECT string_agg(concat_ws(' ',c.short_name,CASE r.round_type WHEN 'HEAT' THEN 'HEAT' WHEN 'FINAL' THEN 'FINAL' ELSE 'FINAL X' END,CASE WHEN r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END),', '
        ORDER BY r.year DESC,c.short_name,g.label)
        FROM application_items ai JOIN exam_rounds r ON r.id=ai.exam_round_id
        JOIN competitions c ON c.id=r.competition_id JOIN grade_catalog g ON g.id=ai.grade_id
        WHERE ai.application_id=a.id),'') AS exam
    FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
    WHERE a.status <> 'draft' AND a.deleted_at IS NULL
      AND lower(regexp_replace(trim(concat_ws(' ',ap.first_name_en,NULLIF(ap.middle_name_en,''),ap.last_name_en)),'[[:space:]]+',' ','g')) LIKE $1 ESCAPE '!'
      AND EXISTS (
        SELECT 1 FROM application_items ai_vis JOIN exam_rounds r_vis ON r_vis.id=ai_vis.exam_round_id
        WHERE ai_vis.application_id=a.id AND r_vis.year=ANY($2::text[])
      )
    ORDER BY a.submitted_at DESC LIMIT 100`, [`%${escapedName}%`, visibleStatusYears]);
  return result.rows.map((row) => ({
    candidate: row.candidate,
    exam: row.exam,
    status: publicApplicationStatus(row.application_status),
    ...(row.application_status === 'rejected' && row.review_note ? { reason: row.review_note } : {}),
  }));
}

function publicEditApplication(application) {
  const information = application.studentInformation || {};
  return {
    id: application.id,
    source: application.source,
    kind: application.kind,
    year: application.year,
    status: application.status,
    canEdit: application.canEdit,
    templatePublicationOptOut: application.templatePublicationOptOut,
    editDeadline: application.editDeadline,
    candidate: application.candidate,
    nameParts: application.nameParts,
    school: application.school,
    contactEmail: application.contactEmail,
    phoneLast4: application.phoneLast4,
    exam: application.exam,
    grade: application.grade,
    competitions: application.competitions.map((item) => ({
      id: item.id,
      short: item.short,
      name: item.name,
      grade: item.grade,
      format: item.format,
      center: item.center,
      centerSnapshot: item.centerSnapshot,
      roundType: item.roundType,
    })),
    studentInformation: {
      firstName: information.firstName,
      middleName: information.middleName || '',
      lastName: information.lastName,
      thaiFirstName: information.thaiFirstName || '',
      thaiLastName: information.thaiLastName || '',
      email: information.email,
      phone: information.phone,
      address1: information.address1 || '',
      address2: information.address2 || '',
      city: information.city || '',
      province: information.province || '',
      postalCode: information.postalCode || '',
    },
  };
}

const editYear = `CASE WHEN r.year ~ '^[0-9]{4}$' THEN
  CASE WHEN r.year::integer >= 2400 THEN (r.year::integer - 543)::text ELSE r.year END ELSE r.year END`;
const editRoundLabel = `concat_ws(' ', c.short_name,
  CASE r.round_type WHEN 'HEAT' THEN 'HEAT' WHEN 'FINAL' THEN 'FINAL' ELSE 'FINAL X' END,
  ${editYear})`;

export async function listPublicEditRounds() {
  const { exams, competitions, publicStatusYears } = await loadPublicCatalog();
  return openEditRoundOptions(exams, competitions, publicStatusYears);
}

export async function searchPublicEditApplications(candidateName, roundId) {
  const name = normalize(candidateName);
  if (!name.includes(' ')) throw invalid('กรุณากรอกชื่อและนามสกุลภาษาอังกฤษให้ครบ');
  const visibleStatusYears = await getEffectivePublicStatusYearValues();
  if (!visibleStatusYears.length) return [];
  // Filter applications, not individual items. Keep every exam on a matching application.
  const result = await getPool().query(`SELECT a.id, a.status,
      concat_ws(' ',ap.first_name_en,NULLIF(ap.middle_name_en,''),ap.last_name_en) AS candidate,
      json_agg(json_build_object('label',${editRoundLabel},'grade',g.label) ORDER BY c.short_name,r.id) AS exams,
      min(r.edit_close_date)::text AS "editDeadline",
      a.status='approved' AND bool_and(r.edit_close_date IS NOT NULL AND
        (now() AT TIME ZONE 'Asia/Bangkok')::date <= r.edit_close_date) AS "canEdit"
    FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
    JOIN application_items ai ON ai.application_id=a.id JOIN exam_rounds r ON r.id=ai.exam_round_id
    JOIN competitions c ON c.id=r.competition_id JOIN grade_catalog g ON g.id=ai.grade_id
    WHERE a.status <> 'draft' AND a.deleted_at IS NULL
      AND lower(regexp_replace(trim(concat_ws(' ',ap.first_name_en,NULLIF(ap.middle_name_en,''),ap.last_name_en)),'[[:space:]]+',' ','g'))=$1
    GROUP BY a.id,ap.id HAVING ($2::text IS NULL OR bool_or(r.id=$2)) AND bool_or(r.year=ANY($3::text[]))
    ORDER BY a.submitted_at DESC LIMIT 100`, [name, roundId || null, visibleStatusYears]);
  return result.rows.map(row => ({ ...row, status: publicApplicationStatus(row.status) }));
}

const AMBIGUOUS_PUBLIC_EDIT_MESSAGE = 'พบใบสมัครที่ตรงกันมากกว่า 1 รายการ ไม่สามารถแยกใบสมัครได้ กรุณาติดต่อเจ้าหน้าที่ OCEC';

async function findPublicEditLineageMatches(client, { normalizedName, phoneLast4, visibleStatusYears }) {
  const { rows } = await client.query(`
    WITH RECURSIVE matched AS (
      SELECT a.id, a.source_heat_application_id, a.submitted_at
      FROM applications a
      JOIN applicants ap ON ap.id = a.applicant_id
      WHERE a.status <> 'draft'
        AND a.deleted_at IS NULL
        AND lower(regexp_replace(trim(concat_ws(' ', ap.first_name_en, NULLIF(ap.middle_name_en, ''), ap.last_name_en)), '[[:space:]]+', ' ', 'g')) = $1
        AND right(regexp_replace(ap.contact_phone, '[^0-9]', '', 'g'), 4) = $2
        AND EXISTS (
          SELECT 1
          FROM application_items ai_vis
          JOIN exam_rounds r_vis ON r_vis.id = ai_vis.exam_round_id
          WHERE ai_vis.application_id = a.id
            AND r_vis.year = ANY($3::text[])
        )
    ), lineage(app_id, current_id, parent_id, depth) AS (
      SELECT id, id, source_heat_application_id, 0 FROM matched
      UNION ALL
      SELECT l.app_id, parent.id, parent.source_heat_application_id, l.depth + 1
      FROM lineage l
      JOIN applications parent ON parent.id = l.parent_id
      WHERE l.parent_id IS NOT NULL AND l.depth < 4
    )
    SELECT m.id,
      (SELECT l.current_id FROM lineage l WHERE l.app_id = m.id ORDER BY l.depth DESC LIMIT 1) AS root_id
    FROM matched m
    ORDER BY m.submitted_at DESC`, [normalizedName, phoneLast4, visibleStatusYears]);
  const distinctRoots = new Set(rows.map((item) => item.root_id));
  return { rows, distinctRootCount: distinctRoots.size };
}

export async function verifyPublicEditAccess({ applicationId, candidateName, phoneLast4 }) {
  const result = await transaction(async client => {
    const visibleStatusYears = await getEffectivePublicStatusYearValues(client);
    if (!visibleStatusYears.length) return null;
    // Serialize attempts across all clients. Return failed attempts so the transaction commits them.
    const { rows: [row] } = await client.query(`SELECT a.version,ap.contact_phone,
      concat_ws(' ',ap.first_name_en,NULLIF(ap.middle_name_en,''),ap.last_name_en) AS candidate
      FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
      WHERE a.id=$1 AND a.deleted_at IS NULL AND a.status='approved'
        AND EXISTS (
          SELECT 1 FROM application_items ai_vis JOIN exam_rounds r_vis ON r_vis.id=ai_vis.exam_round_id
          WHERE ai_vis.application_id=a.id AND r_vis.year=ANY($2::text[])
        )
      FOR UPDATE OF a,ap`, [applicationId, visibleStatusYears]);
    if (!row || normalize(row.candidate) !== normalize(candidateName)) return null;
    const { rows: [state] } = await client.query(`SELECT blocked_until > now() AS blocked,
      ARRAY(SELECT t FROM unnest(failures) t WHERE t > now()-interval '15 minutes') AS recent
      FROM public_edit_access WHERE application_id=$1`, [applicationId]);
    if (state?.blocked) return { blocked: true };
    if (!/^\d{4}$/.test(phoneLast4) || row.contact_phone.replace(/\D/g, '').slice(-4) !== phoneLast4) {
      const recent = state?.recent || [];
      const blocked = recent.length >= 4;
      await client.query(`INSERT INTO public_edit_access(application_id,failures,blocked_until)
        VALUES ($1,array_append($2::timestamptz[],now()),CASE WHEN $3 THEN now()+interval '15 minutes' END)
        ON CONFLICT(application_id) DO UPDATE SET failures=excluded.failures,blocked_until=excluded.blocked_until`,
      [applicationId, recent, blocked]);
      return { blocked };
    }
    const { distinctRootCount } = await findPublicEditLineageMatches(client, {
      normalizedName: normalize(candidateName),
      phoneLast4,
      visibleStatusYears,
    });
    if (distinctRootCount > 1) throw invalid(AMBIGUOUS_PUBLIC_EDIT_MESSAGE, 409);
    const [app] = await queryApplications({ applicationId, client });
    if (!app?.canEdit) throw invalid('ใบสมัครนี้ยังไม่เปิดให้แก้ไขหรือพ้นกำหนดแล้ว', 409);
    const accessToken = randomBytes(32).toString('hex');
    const grant = await client.query(`INSERT INTO public_edit_access(application_id,token_hash,application_version,expires_at)
      VALUES ($1,$2,$3,now()+interval '15 minutes')
      ON CONFLICT(application_id) DO UPDATE SET failures='{}',blocked_until=NULL,token_hash=excluded.token_hash,
        application_version=excluded.application_version,expires_at=excluded.expires_at RETURNING expires_at`,
    [applicationId, hashToken(accessToken), row.version]);
    return { application: publicEditApplication(app), accessToken, expiresAt: grant.rows[0].expires_at };
  });
  if (result?.blocked) throw invalid('ยืนยันไม่สำเร็จ 5 ครั้ง กรุณารอ 15 นาทีแล้วลองใหม่', 429);
  if (!result?.application) throw invalid('ข้อมูลไม่ตรงกับใบสมัคร กรุณาตรวจสอบเลขท้ายเบอร์โทรศัพท์', 403);
  return result;
}

export async function getPublicApplicationForEdit(candidateName, phoneLast4, applicationId = null) {
  const normalizedName = normalize(candidateName);
  const normalizedLastFour = String(phoneLast4 || '');
  if (normalizedName.length < 3 || !/^\d{4}$/.test(normalizedLastFour)) throw invalid('ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้าย', 403);
  const visibleStatusYears = await getEffectivePublicStatusYearValues();
  if (!visibleStatusYears.length) throw invalid('ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้าย', 403);
  const { rows, distinctRootCount } = await findPublicEditLineageMatches(getPool(), {
    normalizedName,
    phoneLast4: normalizedLastFour,
    visibleStatusYears,
  });
  if (!rows.length) throw invalid('ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้าย', 403);
  if (distinctRootCount > 1 || (!applicationId && rows.length > 1)) {
    throw invalid(AMBIGUOUS_PUBLIC_EDIT_MESSAGE, 409);
  }
  const matchedId = applicationId ? rows.find((item) => item.id === applicationId)?.id : rows[0].id;
  if (!matchedId) throw invalid('ไม่พบข้อมูลที่ตรงกัน โปรดตรวจสอบชื่อภาษาอังกฤษและหมายเลขโทรศัพท์ 4 หลักท้าย', 403);
  const applications = await queryApplications({ applicationId: matchedId });
  if (!applications[0]) throw invalid('ไม่พบใบสมัคร', 404);
  return publicEditApplication(applications[0]);
}

export async function getSlipReplacementStatus(token) {
  if (!/^[A-Za-z0-9_-]{32,100}$/.test(String(token || ''))) throw invalid('This slip link is invalid or has expired', 410);
  const result = await getPool().query(`SELECT t.expires_at,t.used_at,t.revoked_at,p.school_batch_id,coalesce(sb.group_name,sb.school_name) AS school_name,
      (SELECT count(*)::integer FROM applications a WHERE (p.school_batch_id IS NOT NULL AND a.school_batch_id=p.school_batch_id OR p.school_batch_id IS NULL AND a.id=p.application_id) AND a.status='slip_issue') AS affected_applications
    FROM slip_replacement_tokens t JOIN payments p ON p.id=t.payment_id
    LEFT JOIN school_batches sb ON sb.id=p.school_batch_id
    WHERE t.token_hash=$1`, [hashToken(token)]);
  const link = result.rows[0];
  const valid = Boolean(link && !link.used_at && !link.revoked_at && new Date(link.expires_at).getTime() > Date.now() && link.affected_applications > 0);
  if (!valid) throw invalid('This slip link is invalid, expired, or has already been used', 410);
  return { valid: true, expiresAt: link.expires_at, schoolName: link.school_name || null, applicationCount: link.affected_applications };
}

export function slipReplacedEmail({ schoolBatchName, affectedApplications }) {
  const subject = 'OCEC ได้รับสลิปใหม่แล้ว';
  const reference = schoolBatchName ? `ใบชำระเงินของกลุ่ม ${schoolBatchName}` : 'ใบสมัครของคุณ';
  const text = `ระบบได้รับสลิปใหม่สำหรับ ${reference} แล้ว มี ${affectedApplications} ใบสมัครกลับเข้าสู่คิวตรวจสอบ${schoolBatchName ? ' โดยใบสมัครที่อนุมัติแล้วคงสถานะเดิม' : ''}`;
  return { subject, text: `${EMAIL_BRAND} · ได้รับสลิปใหม่แล้ว\n\n${text}`, html: shortEmailHtml('ได้รับสลิปใหม่แล้ว', `<p style="margin:0;line-height:1.6">${escapeHtml(text)}</p>`) };
}

export async function replacePaymentSlip(token, slipInput, requestId) {
  if (!/^[A-Za-z0-9_-]{32,100}$/.test(String(token || ''))) throw invalid('This slip link is invalid or has expired', 410);
  let uploadedFileId = '';
  try {
    return await submitWithReceipt(`replacement:${hashToken(token)}`, requestId, slipInput,
      () => prepareSubmissionFile(slipInput, { replacementToken: token }, 'slip'), async (client, slip) => {
      const tokenResult = await client.query(`SELECT * FROM slip_replacement_tokens
        WHERE token_hash=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now() FOR UPDATE`, [hashToken(token)]);
      if (!tokenResult.rowCount) throw invalid('This slip link is invalid, expired, or has already been used', 410);
      const link = tokenResult.rows[0];
      const paymentResult = await client.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [link.payment_id]);
      if (!paymentResult.rowCount) throw invalid('Payment record not found', 404);
      const payment = paymentResult.rows[0];
      const applicationResult = await client.query(`SELECT a.id,a.status,a.applicant_id,ap.contact_email,
          ap.first_name_en,ap.middle_name_en,ap.last_name_en,ap.first_name_th,ap.last_name_th,
          sb.coordinator_email,sb.school_name,coalesce(sb.group_name,sb.school_name) AS group_name
        FROM applications a JOIN applicants ap ON ap.id=a.applicant_id
        LEFT JOIN school_batches sb ON sb.id=a.school_batch_id
        WHERE (a.id=$1 OR ($2::uuid IS NOT NULL AND a.school_batch_id=$2)) AND a.status='slip_issue'
        FOR UPDATE OF a`, [payment.application_id, payment.school_batch_id]);
      if (!applicationResult.rowCount) throw invalid('No application is waiting for a replacement slip', 409);
      const version = await client.query('SELECT coalesce(max(version),0)+1 AS next_version FROM payment_slips WHERE payment_id=$1', [payment.id]);
      const slipOwner = payment.school_batch_id
        ? { isSchoolBatch: true, schoolName: applicationResult.rows[0].school_name }
        : {
          firstNameEn: applicationResult.rows[0].first_name_en,
          middleNameEn: applicationResult.rows[0].middle_name_en,
          lastNameEn: applicationResult.rows[0].last_name_en,
        };
      const uploadedSlip = await createAndUploadPaymentSlip(client, { paymentId: payment.id, slip, owner: slipOwner, version: version.rows[0].next_version });
      uploadedFileId = uploadedSlip.driveFileId;
      const affectedIds = applicationResult.rows.map((application) => application.id);
      await client.query(`UPDATE applications SET status='pending',review_note=NULL,version=version+1
        WHERE id=ANY($1::uuid[]) AND status='slip_issue'`, [affectedIds]);
      await client.query("UPDATE payments SET status='pending' WHERE id=$1", [payment.id]);
      if (payment.school_batch_id) {
        const batchState = await client.query(`SELECT count(*) FILTER (WHERE status='approved')::integer AS approved,
            count(*) FILTER (WHERE status IN ('pending','slip_issue'))::integer AS pending
          FROM applications WHERE school_batch_id=$1`, [payment.school_batch_id]);
        const batchStatus = batchState.rows[0].approved > 0 ? 'partially_approved' : 'pending';
        await client.query('UPDATE school_batches SET status=$1 WHERE id=$2', [batchStatus, payment.school_batch_id]);
      }
      await client.query(`UPDATE slip_replacement_tokens SET used_at=coalesce(used_at,now()),revoked_at=now()
        WHERE payment_id=$1 AND used_at IS NULL AND revoked_at IS NULL`, [payment.id]);
      for (const application of applicationResult.rows) {
        await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
          VALUES(NULL,'application',$1,'replace_payment_slip',jsonb_build_object('status','slip_issue'),jsonb_build_object('status','pending','paymentId',$2::uuid,'slipVersion',$3::integer))`,
        [application.id, payment.id, version.rows[0].next_version]);
      }
      const recipient = payment.school_batch_id ? applicationResult.rows[0].coordinator_email : applicationResult.rows[0].contact_email;
      await queueEmail(client, {
        to: recipient,
        ...slipReplacedEmail({
          schoolBatchName: payment.school_batch_id ? applicationResult.rows[0].group_name : '',
          affectedApplications: affectedIds.length,
        }),
      }, `slip-replaced:${payment.id}:${version.rows[0].next_version}`);
      await notifyApplicationSubmitted(client);
      return { paymentId: payment.id, replacedApplications: affectedIds.length, slipVersion: version.rows[0].next_version };
    });
  } catch (error) {
    if (uploadedFileId) await deleteGoogleDriveFile(uploadedFileId).catch(() => {});
    throw error;
  }
}
