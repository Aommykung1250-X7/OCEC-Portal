import { states, date } from './data.js';
export function download(rows, year) {
  const data = [
    [
      'เลขที่ใบสมัคร',
      'ชื่อผู้สมัคร',
      'โรงเรียน',
      'ประเภท',
      'รายการสอบ',
      'รอบ',
      'วันสมัคร',
      'เวลา',
      'ค่าสมัคร',
      'สถานะ',
      'เลขประจำตัวสอบ',
    ],
    ...rows.map((r) => [
      r.id,
      r.name,
      r.school,
      r.source,
      r.competitions.map((c) => c.short).join(' + '),
      r.round,
      date(r.day, year) + ' ' + year,
      r.time,
      r.fee,
      states[r.status],
      r.competitions
        .map((c) => c.number)
        .filter(Boolean)
        .join(' + '),
    ]),
  ];
  const blob = new Blob(
    [
      '\ufeff' +
        data
          .map((row) =>
            row
              .map((v) => {
                const s = String(v ?? '').replace(/^(?=[=+@-])/, "'");
                return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
              })
              .join(','),
          )
          .join('\r\n'),
    ],
    {
      type: 'text/csv;charset=utf-8',
    },
  );
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'OCEC-' + year + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
