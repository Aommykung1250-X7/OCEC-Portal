import { fileURLToPath } from 'node:url';
import { CANONICAL_GRADES, getCompetitionGradeLabels } from '../shared/competitionGrades.js';
import { DEFAULT_CENTER_CATALOG } from '../src/centers.js';
import { getPool, transaction } from './db.js';
import { migrate } from './migrate.js';

function bangkokOffsetIsoDate(daysOffset) {
  const date = new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

const competitions = [
  { id: 'bbb', short: 'BBB', name: 'Big Bay Bei (BBB)', subject: 'Mathematics', grades: getCompetitionGradeLabels('bbb'), start: '11:15', end: '12:30', accent: 'coral' },
  { id: 'hkiso', short: 'HKISO', name: 'HKISO', subject: 'Science', grades: getCompetitionGradeLabels('hkiso'), start: '09:45', end: '10:45', accent: 'violet' },
  { id: 'hkico', short: 'HKICO', name: 'HKICO', subject: 'Computer', grades: getCompetitionGradeLabels('hkico'), start: '08:30', end: '09:30', accent: 'pink' },
];
const competitionChoices = [
  ['hkimo', 'HKIMO', 'HKIMO', 'Mathematics'],
  ['hkiso', 'HKISO', 'HKISO', 'Science'],
  ['hkico', 'HKICO', 'HKICO', 'Computer'],
  ['timo', 'TIMO', 'TIMO', 'Mathematics'],
  ['bbb', 'BBB', 'Big Bay Bei (BBB)', 'Mathematics'],
];

const pastPapers = [
  ['hkiso-2023', 'hkiso', 'HKISO Past Papers', 'HKISO Heat Round 2023–2024', 'English Version', 200, 'HEAT', 2023],
  ['hkiso-2024', 'hkiso', 'HKISO Past Papers', 'HKISO Heat Round 2024–2025', 'English Version', 200, 'HEAT', 2024],
  ['hkico-2023', 'hkico', 'HKICO Past Papers', 'HKICO Heat Round 2023–2024', 'English Version', 250, 'HEAT', 2023],
  ['hkico-2024', 'hkico', 'HKICO Past Papers', 'HKICO Heat Round 2024–2025', 'English Version', 250, 'HEAT', 2024],
  ['bbb-2024', 'bbb', 'Big Bay Bei Past Papers', 'Qualifier Round 2024', 'PDF English + Thai · Thai VDO', 250, 'HEAT', 2024],
  ['bbb-2025', 'bbb', 'Big Bay Bei Past Papers', 'Qualifier Round 2025', 'PDF English + Thai · Thai VDO', 250, 'HEAT', 2025],
  ['bbb-2026', 'bbb', 'Big Bay Bei Past Papers', 'Qualifier Round 2026', 'PDF English + Thai · Thai VDO', 250, 'HEAT', 2026],
];

export async function seed() {
  await migrate();
  await transaction(async (client) => {
    for (const grade of CANONICAL_GRADES) {
      await client.query(
        'INSERT INTO grade_catalog(id, label, sort_order) VALUES($1,$2,$3) ON CONFLICT (label) DO UPDATE SET sort_order=EXCLUDED.sort_order',
        [grade.id, grade.label, grade.sortOrder],
      );
    }
    for (const center of DEFAULT_CENTER_CATALOG) {
      await client.query('INSERT INTO exam_centers(id, code, name, active) VALUES($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING', [center.id, center.code, center.name, center.active]);
    }
    for (const [id, short, name, subject] of competitionChoices) {
      await client.query('INSERT INTO competitions(id, short_name, name, subject) VALUES($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING', [id, short, name, subject]);
      const labels = getCompetitionGradeLabels(id);
      for (const [index, label] of labels.entries()) {
        await client.query(
          `INSERT INTO competition_grade_sets(competition_id, grade_id, sort_order)
           SELECT $1, id, $2 FROM grade_catalog WHERE label=$3
           ON CONFLICT (competition_id, grade_id) DO UPDATE SET sort_order=EXCLUDED.sort_order`,
          [id, index + 1, label],
        );
      }
    }
    const todayMinus7 = bangkokOffsetIsoDate(-7);
    const seedOpenDate = todayMinus7 < '2026-10-01' ? todayMinus7 : '2026-10-01';
    const seedCloseDate = bangkokOffsetIsoDate(30);
    const seedExamDate = bangkokOffsetIsoDate(45);
    for (const competition of competitions) {
      const roundId = `${competition.id}-heat-2569`;
      await client.query(`INSERT INTO exam_rounds(id, competition_id, title, year, round_type, open_date, close_date, edit_close_date, exam_date, exam_start_time, exam_end_time, schedule_confirmed, manual_open_override, is_open, accent, paper_price_satang, online_price_satang, description)
        VALUES($1,$2,$3,'2569','HEAT',$4,$5,$5,$6,$7,$8,true,false,true,$9,75500,65500,$10) ON CONFLICT (id) DO NOTHING`, [roundId, competition.id, competition.name, seedOpenDate, seedCloseDate, seedExamDate, competition.start, competition.end, competition.accent, `${competition.name} · HEAT ROUND · ปีการศึกษา 2569`]);
      for (const grade of competition.grades) {
        await client.query('INSERT INTO exam_round_grades(exam_round_id, grade_id) SELECT $1,id FROM grade_catalog WHERE label=$2 ON CONFLICT DO NOTHING', [roundId, grade]);
      }
      for (const center of DEFAULT_CENTER_CATALOG.filter((item) => item.code !== '500')) {
        await client.query('INSERT INTO exam_round_centers(exam_round_id, center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [roundId, center.id]);
      }
    }
    for (const [id, competitionId, group, title, detail, price, paperRoundType, paperYear] of pastPapers) {
      await client.query(
        `INSERT INTO past_papers(id, competition_id, group_name, title, detail, price_satang, paper_round_type, paper_year, needs_review)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,false) ON CONFLICT (id) DO NOTHING`,
        [id, competitionId, group, title, detail, price * 100, paperRoundType, paperYear],
      );
    }
    const existingSale = await client.query(
      "SELECT id FROM past_paper_sale_settings WHERE academic_year='2026' AND registration_round_type='HEAT'",
    );
    if (!existingSale.rowCount) {
      const createdSale = await client.query(
        "INSERT INTO past_paper_sale_settings(academic_year, registration_round_type) VALUES('2026', 'HEAT') RETURNING id",
      );
      for (const [id] of pastPapers) {
        await client.query(
          'INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id) VALUES($1, $2) ON CONFLICT DO NOTHING',
          [createdSale.rows[0].id, id],
        );
      }
    }
    await client.query(`INSERT INTO payment_accounts(id, bank_name, account_name, account_number, category, show_in_form, show_in_heat_form, show_in_final_form, active)
      VALUES('ocec-main-account','Kasikorn Bank','บจก. โอซีอีซี (ไทยแลนด์)','219-3-78805-2','president',true,true,true,true) ON CONFLICT (id) DO NOTHING`);
  });
  process.stdout.write('Seed catalog ready\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  seed().then(() => getPool().end()).catch((error) => { console.error(error); process.exitCode = 1; getPool().end().catch(() => {}); });
}
