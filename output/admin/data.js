// Fictional records. All totals and visualizations are derived from this same list.
const logos = import.meta.glob('../../src/features/home/exam-logos/*.png', {
  eager: true,
  import: 'default',
});
export const exams = [
  ['TIMO', '#2463f3'],
  ['HKIMO', '#1bc2a5'],
  ['HKISO', '#ffb539'],
  ['BBB', '#fa7b88'],
  ['HKICO', '#80c8ff'],
].map(([name, color]) => ({
  name,
  color,
  logo: logos['../../src/features/home/exam-logos/' + name.toLowerCase() + '.png'],
}));
export const states = {
  pending: 'รอตรวจสลิป',
  confirmed: 'ยืนยันแล้ว',
  issue: 'สลิปมีปัญหา',
  rejected: 'ปฏิเสธแล้ว',
};
export const fmt = (value) => value.toLocaleString('en-US');
export const date = (day, year) =>
  new Date(year, 11, 15 - day).toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short' });
const names = [
  'ณัฐณิชา',
  'กิตติภพ',
  'พิมพ์ชนก',
  'ธนกฤต',
  'ชนัญชิดา',
  'ปุณณภา',
  'ชยพล',
  'สิรภพ',
  'พิชญา',
  'วริศรา',
  'ศุภกร',
  'ภัทรธิดา',
  'ธนภัทร',
  'นภัสสร',
  'ธีรเดช',
  'กวินทร์',
  'วรินดา',
  'ชญานิน',
  'รินรดา',
  'ภาสกร',
  'วีรภัทร',
  'ญาดา',
  'ธัญพิชชา',
];
const surnames = [
  'วัฒนกุล',
  'สุขประเสริฐ',
  'ศรีสวัสดิ์',
  'วงศ์ไพศาล',
  'สุวรรณโชติ',
  'รุ่งเรืองกิจ',
  'สิริวัฒน์',
  'จิตมั่น',
  'เกียรติสกุล',
  'อัครเดชา',
  'ธนพิพัฒน์',
  'แสงทอง',
  'ปัญญาดี',
  'พงษ์วิไล',
  'มีสุข',
  'เลิศวิทยา',
  'พัฒนชัย',
  'พิชิตกุล',
  'อิ่มเอม',
];
const schools = [
  'โรงเรียนสาธิตวิทยา',
  'โรงเรียนปัญญารุ่งเรือง',
  'โรงเรียนต้นกล้า',
  'โรงเรียนพัฒนศึกษา',
  'โรงเรียนธาราวิทย์',
];
export const sources = ['รายบุคคล', 'โรงเรียน'];
export function makeData(year) {
  let seed = year;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows = [];
  const total = year === 2026 ? 2486 : 1842;
  const days = [
    [94, 45],
    [110, 62],
    [74, 32],
    [89, 49],
    [58, 26],
    [68, 34],
    [42, 16],
    [59, 24],
    [91, 48],
    [66, 21],
    [76, 32],
    [41, 14],
    [54, 26],
    [30, 10],
  ];
  for (let day = 0; day < 60; day++) {
    const factor = year === 2026 ? 1 : 0.58 + random() * 0.32;
    const counts = day < 14 ? days[day].map((n) => Math.round(n * factor)) : null;
    const count = counts
      ? counts[0] + counts[1]
      : Math.round(((total - rows.length) / (60 - day)) * (day === 59 ? 1 : 0.55 + random() * 0.9));
    let schoolSlots = counts?.[1] ?? Math.round(count * 0.35);
    for (let j = 0; j < count; j++) {
      const i = rows.length;
      const school = i < 5 ? [false, true, false, false, true][i] : random() < schoolSlots / (count - j);
      if (school) schoolSlots--;
      const percentile = random();
      const exam =
        exams[
          i < 5
            ? [0, 1, 2, 0, 3][i]
            : percentile < 0.36
              ? 0
              : percentile < 0.62
                ? 1
                : percentile < 0.8
                  ? 2
                  : percentile < 0.92
                    ? 3
                    : 4
        ];
      const minutes = Math.round((day === 0 ? 879 : 1380) - (j * (day === 0 ? 455 : 960)) / count);
      const time = [Math.floor(minutes / 60), minutes % 60].map((v) => String(v).padStart(2, '0')).join(':');
      const name =
        names[i % names.length] + ' ' + surnames[(i + Math.floor(i / names.length)) % surnames.length];
      const status =
        ['pending', 'confirmed', 'issue', 'pending', 'confirmed'][i] ||
        (random() < (day < 10 ? [0.18, 0.12, 0.2, 0.13, 0.1, 0.22, 0.15, 0.07, 0.12, 0.08][day] : 0.012)
          ? 'pending'
          : random() < (day < 10 ? 0.043 : 0.011)
            ? 'issue'
            : 'confirmed');
      const round = random() > 0.87 ? (exam.name === 'BBB' && i % 3 === 1 ? 'Final X' : 'Final') : 'Heat';
      const id = 'OC' + String(year).slice(-2) + '-' + String(total - i).padStart(5, '0');
      rows.push({
        id,
        name,
        day,
        time,
        exam,
        round,
        status,
        source: sources[+school],
        school: schools[i % schools.length],
        fee: round === 'Heat' ? 850 : 2450,
        number: status === 'confirmed' && i % 7 ? String(10000 + total - i) : '',
        grade: 'PRIMARY ' + (1 + (i % 6)),
      });
    }
  }
  return rows;
}
