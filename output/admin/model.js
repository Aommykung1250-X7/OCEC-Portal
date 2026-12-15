import { DEFAULT_CENTER_CATALOG } from '../../src/centers.js';
import { DEFAULT_COMPETITION_CATALOG } from '../../src/features/admin/adminCatalogDefaults.js';
import { DEMO_PAST_PAPERS } from '../../src/features/applications/formCatalog.js';
import { getCompetitionGradeLabels } from '../../shared/competitionGrades.js';
import { computeRoundLifecycle, getExpectedYearlyRoundTypes } from '../../shared/roundLifecycle.js';
import { exams } from './data.js';

export const roundName = { HEAT: 'Heat', FINAL: 'Final', FINAL_X: 'Final X' };
export const examLogo = (id) => exams.find((e) => e.name.toLowerCase() === id)?.logo;
export const displayDate = (v) =>
  v
    ? new Date(v + 'T12:00:00').toLocaleDateString('th-TH-u-ca-gregory', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'ยังไม่กำหนด';
export const isoDay = (day, year) => new Date(Date.UTC(year, 11, 15 - day)).toISOString().slice(0, 10);
export function createRounds(c, year, seed = false) {
  return getExpectedYearlyRoundTypes(c.id).map((roundType, i) => {
    const month = String(i + 1).padStart(2, '0');
    const demo = seed && roundType !== 'FINAL_X';
    return {
      id: [c.id, year, roundType].join('-'),
      year: String(year),
      roundType,
      title: c.name,
      competitionId: c.id,
      gradeOptions: getCompetitionGradeLabels(c.id),
      centerIds: DEFAULT_CENTER_CATALOG.slice(1, 10).map((v) => v.id),
      prices: { paperBased: 850, onlineExam: 750 },
      venueName: demo ? 'Bangkok Convention Hall' : '',
      packagePrices: { onsite: 2450, onsite_ceremony: 3900, online: 2200 },
      guestPrice: 1250,
      openDate: demo ? year + '-10-01' : '',
      closeDate: demo ? year + '-12-25' : '',
      editCloseDate: demo ? year + '-12-27' : '',
      examDate: demo ? +year + 1 + '-' + month + '-17' : '',
      examStartTime: '09:00',
      examEndTime: '10:30',
      scheduleConfirmed: demo,
      sourceResultsPublished: demo,
      selectedPastPaperIds: [],
      description: '',
    };
  });
}
export function newCatalog() {
  const competitions = exams.map((e) => DEFAULT_COMPETITION_CATALOG.find((c) => c.short === e.name));
  return {
    competitions,
    centers: DEFAULT_CENTER_CATALOG,
    papers: DEMO_PAST_PAPERS,
    accounts: [
      {
        id: 'a1',
        bankName: 'ธนาคารกสิกรไทย',
        accountName: 'OCEC ตัวอย่าง',
        accountNumber: 'XXX-X-12345-X',
        category: 'president',
        heat: true,
        final: true,
        active: true,
      },
      {
        id: 'a2',
        bankName: 'ธนาคารกรุงเทพ',
        accountName: 'ฝ่ายจัดสอบ',
        accountNumber: 'XXX-X-67890-X',
        category: 'other',
        active: true,
      },
    ],
    rounds: competitions.flatMap((c) => [...createRounds(c, 2026, true), ...createRounds(c, 2025, true)]),
  };
}
export function activeRounds(catalog) {
  return catalog.rounds.map((r) => ({ ...r, isOpen: computeRoundLifecycle(r).isOpen }));
}
const first = [
  'Nattanicha',
  'Kittiphop',
  'Pimchanok',
  'Thanakrit',
  'Chananchida',
  'Punnapa',
  'Chayapon',
  'Siraphop',
  'Pichaya',
  'Warisara',
  'Supakorn',
  'Pattaratida',
  'Thanapat',
  'Napasorn',
  'Teeradech',
  'Kawin',
  'Warinda',
  'Chayanin',
  'Rinrada',
  'Pasakorn',
  'Weerapat',
  'Yada',
  'Thanyapitcha',
];
const last = [
  'Wattanakul',
  'Sukprasert',
  'Srisawat',
  'Wongpaisan',
  'Suwannachot',
  'Rungreungkit',
  'Siriwat',
  'Chitman',
  'Kiattisakul',
  'Akharadecha',
  'Thanapipat',
  'Saengthong',
  'Panyadee',
  'Pongwilai',
  'MeeSuk',
  'Lertwittaya',
  'Pattanachai',
  'Pichitkul',
  'Imem',
];
export function populate(row, i, year) {
  const id = row.exam.name.toLowerCase(),
    isFinal = row.round !== 'Heat';
  const roundType = row.round === 'Final X' ? 'FINAL_X' : isFinal ? 'FINAL' : 'HEAT';
  const online = !isFinal && i % 3 === 1;
  const center = DEFAULT_CENTER_CATALOG[online ? 0 : 4];
  const grade = getCompetitionGradeLabels(id)[i % 6] || row.grade;
  const contactEmail = 'candidate' + (i + 1) + '@school.example';
  const fee = online ? 750 : row.fee;
  const paper = DEMO_PAST_PAPERS.find((p) => p.id.startsWith(id));
  const pastPapers = paper && i % 3 === 0 ? [{ ...paper, name: paper.title, fee: paper.price }] : [];
  const pastPapersTotal = pastPapers.reduce((sum, p) => sum + p.fee, 0);
  const [thaiFirstName, thaiLastName] = row.name.split(' ');
  return {
    ...row,
    year: String(year),
    grade,
    kind: row.round,
    roundType,
    candidate: first[i % first.length] + ' ' + last[(i + Math.floor(i / first.length)) % last.length],
    contactEmail,
    phone: '080000' + String(i).padStart(4, '0'),
    studentInformation: {
      thaiFirstName,
      thaiLastName,
      address1: 'ถนนพหลโยธิน',
      city: 'พญาไท',
      province: 'กรุงเทพมหานคร',
      postalCode: '10400',
    },
    batchId: row.source === 'โรงเรียน' ? 'SCH-' + String(Math.floor(i / 10) + 1).padStart(4, '0') : '',
    pastPapers,
    pastPapersTotal,
    totalPayment: fee + pastPapersTotal,
    fee: fee + pastPapersTotal,
    history: [],
    competitions: [
      {
        id,
        short: row.exam.name,
        name: row.exam.name,
        applicationItemId: row.id + '-' + id,
        grade,
        roundType,
        roundId: [id, year, roundType].join('-'),
        format: online ? 'Online' : 'Paper-Based',
        examEmail: online ? contactEmail : '',
        fee,
        centerId: center.id,
        center: isFinal ? 'Onsite' : center.name,
        centerCode: center.code,
        number: row.number,
        ...(isFinal ? { packageCode: 'onsite', packageFee: fee, shirtSize: 'M', guests: [] } : {}),
      },
    ],
  };
}
export function afterEdit(row, patch, catalog) {
  const student = patch.studentInformation;
  const competitions = patch.competitions.map((c) => {
    const previous = row.competitions.find((prev) => prev.id === c.id);
    const round = catalog.rounds.find((r) => r.id === c.roundId);
    const guestUnitPrice = Number(
      (previous?.packageCode === c.packageCode ? previous?.guestUnitPrice : null) ?? round?.guestPrice ?? 0,
    );
    return {
      ...c,
      applicationItemId: c.applicationItemId || row.id + '-' + c.id,
      number: previous?.number || '',
      ...(c.packageCode
        ? { guestUnitPrice, packageFee: c.fee - guestUnitPrice * (c.guests?.length || 0) }
        : {}),
    };
  });
  const primary = competitions[0];
  return {
    ...row,
    ...patch,
    payments: patch.additionalFee
      ? [
          ...(row.payments || [{ amount: row.fee }]),
          { amount: patch.additionalFee, slip: patch.adminEditPayload.paymentSlip },
        ]
      : row.payments,
    competitions,
    exam: exams.find((e) => e.name.toLowerCase() === primary.id) || { name: primary.short },
    name: [student.thaiFirstName, student.thaiLastName].filter(Boolean).join(' ') || patch.candidate,
    number: primary.number,
    fee: patch.totalPayment,
    status: patch.additionalFee ? 'pending' : row.status,
    slip: patch.adminEditPayload.paymentSlip || row.slip,
    history: [
      'แก้ไขข้อมูลใบสมัคร · ' +
        competitions.map((c) => c.short).join(', ') +
        (patch.additionalFee ? ' · ชำระเพิ่ม ฿' + patch.additionalFee : ''),
      ...row.history,
    ],
  };
}
