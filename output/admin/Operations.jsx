import React, { useState } from 'react';
import {
  FileSpreadsheet,
  UploadCloud,
  Download,
  RefreshCw,
  FileCheck2,
  Users,
  BookOpen,
  Cloud,
  Check,
  Link2,
  FolderOpen,
  History,
  FileWarning,
  Medal,
  GraduationCap,
  CheckCircle2,
} from 'lucide-react';
import { downloadWorkbook } from '../../src/excel';
import { isEligibleForNextRound, nextExamRoundType } from '../../shared/examProgression';
import { Box, Head, Field, Tabs, Grid, Popup } from './Common';
import { isoDay, roundName, displayDate, examLogo } from './model';
import { fmt } from './data';
const normalize = (v) =>
  String(v || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
const badge = (text, status = 'open') => <span className={'flag ' + status}>{text}</span>;
function Kpis({ values }) {
  return (
    <div className="stats">
      {values.map(([label, v, I]) => (
        <article key={label}>
          <span className="stamp">
            <I size={21} />
          </span>
          <div>
            {label}
            <strong>{fmt(v)}</strong>
          </div>
        </article>
      ))}
    </div>
  );
}
function candidates(rows, id) {
  return rows
    .filter((r) => r.status === 'confirmed')
    .flatMap((r) =>
      r.competitions
        .filter((c) => c.roundId === id)
        .map((c) => ({
          key: c.applicationItemId,
          candidateNo: c.number,
          candidateName: r.candidate,
          grade: c.grade,
          schoolName: r.school,
          id: r.id,
        })),
    );
}
const importModes = [
  ['results', 'ผลสอบ', Medal],
  ['final', 'เลขประจำตัว Final', GraduationCap],
];

export function ImportPage(props) {
  const { year, catalog, final, go } = props;
  const mode = final ? 'final' : 'results';
  const [exam, chooseExam] = useState('');
  const [roundsByExam, remember] = useState({});
  const rounds = catalog.rounds.filter((r) => +r.year === year && (!final || r.roundType !== 'HEAT'));
  const exams = new Map(rounds.map((r) => [r.competitionId, r.title]));
  const competition = exams.has(exam) ? exam : rounds[0]?.competitionId;
  const options = rounds.filter((r) => r.competitionId === competition);
  const selected = roundsByExam[competition] || {};
  const preferred = selected[mode] ?? selected[final ? 'results' : 'final'];
  const target = options.find((r) => r.roundType === preferred) || options[0];
  function chooseRound(roundType) {
    remember({ ...roundsByExam, [competition]: { ...selected, [mode]: roundType } });
  }
  function switchMode(value) {
    if (value === mode) return;
    if (target) chooseRound(target.roundType);
    go(value);
  }
  return (
    <>
      <Head title="นำเข้าข้อมูลสอบ" sub="เลือกประเภทข้อมูลและรอบสอบ แล้วตรวจสอบรายชื่อก่อนยืนยัน" />
      <section className="panel import-panel">
        <div className="import-modes" role="group" aria-label="ประเภทข้อมูลที่นำเข้า">
          {importModes.map(([value, label, Icon]) => (
            <button key={value} aria-pressed={value === mode} onClick={() => switchMode(value)}>
              <Icon size={20} />
              {label}
            </button>
          ))}
        </div>
        {target ? (
          <ImportWorkspace
            {...props}
            key={mode + target.id}
            target={target}
            exams={[...exams]}
            options={options}
            chooseExam={chooseExam}
            chooseRound={chooseRound}
          />
        ) : (
          <p role="status">ยังไม่มีรอบสอบสำหรับข้อมูลประเภทนี้ในปี {year}</p>
        )}
      </section>
    </>
  );
}

function ImportWorkspace({
  rows,
  year,
  catalog,
  final,
  books,
  saveBooks,
  assignNumbers,
  notify,
  saveCatalog,
  target,
  exams,
  options,
  chooseExam,
  chooseRound,
}) {
  const [error, fail] = useState(''),
    [choice, set] = useState('all'),
    [panel, show] = useState(null),
    [busy, wait] = useState(false);
  const id = target.id;
  const key = (final ? 'numbers' : 'results') + id;
  const pool = candidates(rows, id);
  const book = books[key] || { items: [] };
  const ready = book.items.filter((v) => v.key),
    issues = book.items.filter((v) => !v.key);
  const next = nextExamRoundType(target?.competitionId, target?.roundType);
  const columns = ['CANDIDATE NO', 'GRADE', 'SCHOOL NAME', 'CANDIDATE NAME', ...(final ? [] : ['AWARD'])];
  const action = final ? 'บันทึกเลขประจำตัวสอบ' : 'ประกาศผลสอบ';
  const persist = (patch) => saveBooks((prev) => ({ ...prev, [key]: { ...book, ...patch } }));
  function template() {
    const data = pool
      .filter((c) => final || c.candidateNo)
      .slice(0, 8)
      .map((c, i) => [
        final ? String(810001 + i) : c.candidateNo,
        c.grade,
        c.schoolName,
        c.candidateName,
        ...(final
          ? []
          : [
              target.competitionId === 'bbb'
                ? '1ST AWARD'
                : ['GOLD AWARD', 'SILVER AWARD', 'MERIT AWARD'][i % 3],
            ]),
      ]);
    downloadWorkbook(
      [{ name: 'Import', rows: [columns, ...data] }],
      target.title + '-' + roundName[target.roundType] + (final ? '-IDs-' : '-results-') + year + '.xlsx',
    );
  }
  async function read(file) {
    if (!file || book.locked || busy) return;
    fail('');
    wait(true);
    try {
      const { parseAdminWorkbook } = await import('./portal.js');
      const data = await parseAdminWorkbook(file, !final);
      const numbers = new Set(),
        matched = new Set();
      const items = data.map((v, i) => {
        if (!v.candidateNo || !v.candidateName || !v.schoolName || (!final && (!v.grade || !v.award)))
          throw Error('แถว ' + (i + 2) + ' มีข้อมูลไม่ครบ');
        if (numbers.has(v.candidateNo)) throw Error('พบเลขประจำตัวสอบซ้ำ ' + v.candidateNo);
        numbers.add(v.candidateNo);
        const found = pool.filter((p) =>
          final
            ? normalize(p.candidateName) === normalize(v.candidateName) &&
              normalize(p.schoolName) === normalize(v.schoolName)
            : p.candidateNo === v.candidateNo,
        );
        const hit = found.length === 1 ? found[0] : null;
        const ok =
          hit &&
          !matched.has(hit.key) &&
          ['candidateName', 'schoolName', 'grade'].every(
            (k) => !v[k] || normalize(v[k]) === normalize(hit[k]),
          );
        if (ok) matched.add(hit.key);
        return { ...v, id: i, key: ok ? hit.key : '', suggested: hit?.key || '' };
      });
      persist({ items, file: file.name });
      set('all');
    } catch (e) {
      fail(e.message);
    } finally {
      wait(false);
    }
  }
  function resolve(e) {
    e.preventDefault();
    const c = pool.find((p) => p.key === panel.pick);
    if (!c) return;
    persist({
      items: book.items.map((v) =>
        v.id !== panel.id
          ? v
          : { ...v, key: c.key, candidateName: c.candidateName, grade: c.grade, schoolName: c.schoolName },
      ),
    });
    show(null);
  }
  function commit() {
    if (final) assignNumbers(Object.fromEntries(ready.map((v) => [v.key, v.candidateNo])));
    else
      saveCatalog({
        ...catalog,
        rounds: catalog.rounds.map((r) =>
          r.year === target.year && r.competitionId === target.competitionId && r.roundType === next
            ? { ...r, sourceResultsPublished: true }
            : r,
        ),
      });
    persist({ locked: true });
    show(null);
    notify(action + 'ในพรีวิวแล้ว');
  }
  const score = (c) =>
    Number(normalize(c.candidateName) === normalize(panel?.candidateName)) * 4 +
    Number(normalize(c.schoolName) === normalize(panel?.schoolName)) * 2 +
    Number(normalize(c.grade) === normalize(panel?.grade));
  const taken = new Set(ready.map((v) => v.key));
  const available =
    panel && !panel.commit ? pool.filter((p) => !taken.has(p.key)).sort((a, b) => score(b) - score(a)) : [];
  return (
    <>
      <div className="import-pair">
        <div className="import-settings">
          <div className="import-selectors">
            <Field
              label="รายการสอบ"
              choices={exams}
              value={target.competitionId}
              disabled={busy}
              onChange={chooseExam}
            />
            <Field
              label="รอบสอบ"
              choices={options.map((r) => [r.roundType, roundName[r.roundType]])}
              value={target.roundType}
              disabled={busy || options.length < 2}
              onChange={chooseRound}
            />
          </div>
          <div className="selected-exam">
            {examLogo(target.competitionId) && <img src={examLogo(target.competitionId)} alt="" />}
            <div>
              <strong>
                {target.title} · {roundName[target.roundType]} {year}
              </strong>
              <p>ยืนยันใบสมัครแล้ว {fmt(pool.length)} คน</p>
            </div>
          </div>
        </div>
        <div className="import-file">
          <div className="import-file-head">
            <h2>{final ? 'ไฟล์เลขประจำตัวสอบ' : 'ไฟล์ผลสอบ'}</h2>
            <button className="link" onClick={template}>
              <Download size={16} />
              ดาวน์โหลดไฟล์ตัวอย่าง
            </button>
          </div>
          <label
            className={'upload ' + (book.locked ? 'locked' : '')}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) read(e.dataTransfer.files[0]);
            }}
          >
            {book.locked ? <CheckCircle2 /> : <UploadCloud />}
            <strong>
              {busy
                ? 'กำลังตรวจข้อมูล…'
                : book.locked
                  ? action + 'แล้ว'
                  : book.file || 'ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์'}
            </strong>
            <small>{book.locked ? 'ล็อกชุดข้อมูลนี้แล้ว' : 'Excel (.xlsx) หรือ CSV ขนาดไม่เกิน 25 MB'}</small>
            <input
              className="file-picker"
              type="file"
              aria-label="นำเข้าไฟล์"
              disabled={book.locked || busy}
              accept=".xlsx,.csv"
              onChange={(e) => {
                read(e.target.files[0]);
                e.target.value = '';
              }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
        </div>
      </div>
      <Box
        cls="import-review"
        title="ตรวจสอบการจับคู่"
        icon={FileCheck2}
        action={
          <button
            className="btn primary"
            disabled={!ready.length || issues.length > 0 || busy || book.locked || !!error}
            onClick={() => show({ commit: true })}
          >
            <Check />
            {action}
          </button>
        }
      >
        {book.items.length ? (
          <>
            <Tabs
              value={choice}
              change={set}
              options={[
                ['all', 'ทั้งหมด ' + book.items.length],
                ['match', 'จับคู่แล้ว ' + ready.length],
                ['issues', 'ต้องตรวจ ' + issues.length],
              ]}
            />
            {!final && next && (
              <p>
                มีสิทธิ์สมัคร {roundName[next]} จำนวน{' '}
                {
                  ready.filter((v) => isEligibleForNextRound(v.award, target.competitionId, target.roundType))
                    .length
                }{' '}
                คน
              </p>
            )}
            <Grid
              key={choice + key}
              rows={choice === 'all' ? book.items : choice === 'match' ? ready : issues}
              labels={['เลขสอบ', 'ผู้สมัคร', 'โรงเรียน', 'ระดับชั้น', ...(final ? [] : ['รางวัล']), 'สถานะ']}
              render={(r) => [
                r.candidateNo,
                r.candidateName,
                r.schoolName,
                r.grade || '—',
                ...(final ? [] : [r.award]),
                r.key ? (
                  badge('จับคู่แล้ว')
                ) : (
                  <button
                    className="btn small"
                    onClick={() => show({ ...r, pick: taken.has(r.suggested) ? '' : r.suggested })}
                  >
                    เลือกใบสมัคร
                  </button>
                ),
              ]}
            />
          </>
        ) : (
          <div className="empty">
            <FileSpreadsheet />
            <h3>{final ? 'จับคู่ด้วยชื่อผู้สมัครและโรงเรียน' : 'จับคู่ด้วยเลขประจำตัวสอบ'}</h3>
            <p>เริ่มจากไฟล์ตัวอย่างของรอบนี้ หรือเตรียมคอลัมน์ดังนี้</p>
            <div className="columns">
              {columns.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </div>
        )}
      </Box>
      {panel && (
        <Popup title={panel.commit ? action : 'จับคู่กับใบสมัคร'} close={() => show(null)}>
          {panel.commit ? (
            <>
              <p>
                {target.title} {roundName[target.roundType]} {year} · {ready.length} รายการ
              </p>
              <p>หลังยืนยันจะล็อกข้อมูลชุดนี้ในพรีวิวเท่านั้น</p>
              <button className="btn primary" onClick={commit}>
                ยืนยัน{action}
              </button>
            </>
          ) : (
            <form onSubmit={resolve}>
              <p>
                {panel.candidateNo} · {panel.candidateName} · {panel.schoolName} · {panel.grade}
              </p>
              <Field
                required
                label="เลือกใบสมัครที่ตรงกัน"
                choices={[
                  ['', 'เลือกผู้สมัคร'],
                  ...available.map((c) => [
                    c.key,
                    c.candidateName + ' · ' + c.grade + ' · ' + c.schoolName + ' · ' + c.id,
                  ]),
                ]}
                value={panel.pick}
                onChange={(pick) => show({ ...panel, pick })}
              />
              <button className="btn primary" disabled={!panel.pick}>
                ใช้ข้อมูลจากใบสมัคร
              </button>
            </form>
          )}
        </Popup>
      )}
    </>
  );
}

const defaults = { exam: '', grade: '', start: '', end: '', search: '', paper: '' };
export function Mock({ rows, year, notify, sync, setSync, go }) {
  const [tab, select] = useState('mock'),
    [f, change] = useState(defaults);
  const mock = tab === 'mock';
  const items = rows
    .filter((r) => !mock || ['confirmed', 'pending', 'issue'].includes(r.status))
    .flatMap((r) =>
      (mock ? r.competitions : r.pastPapers).map((c) => ({
        r,
        c,
        id: r.id + c.id,
        exam: mock ? c.short : r.exam.name,
        day: isoDay(r.day, year),
      })),
    );
  const unique = (k, arr) => [...new Set(arr.map(k))].sort();
  const list = items.filter(
    ({ exam, c, r, day }) =>
      (!f.exam || exam === f.exam) &&
      (!f.grade || f.grade === c.grade) &&
      (!f.start || day >= f.start) &&
      (!f.end || day <= f.end) &&
      (!f.paper || f.paper === c.name) &&
      normalize(r.name + r.candidate + r.school + r.id + c.name).includes(normalize(f.search)),
  );
  const field = (k, label, values) => (
    <Field
      label={label}
      type={['start', 'end'].includes(k) ? 'date' : 'search'}
      value={f[k]}
      onChange={(v) => change({ ...f, [k]: v, ...(k === 'exam' ? { grade: '' } : {}) })}
      choices={values ? [['', 'ทั้งหมด'], ...values] : null}
    />
  );
  const output = list.map(({ r, c, exam, day }) =>
    mock
      ? [day, r.candidate, r.contactEmail, r.phone, r.school, exam, c.grade]
      : [r.id, r.candidate, r.contactEmail, r.school, exam, c.name, c.detail, 1, c.price, year],
  );
  const headers = mock
    ? ['วันที่สมัคร', 'ชื่อผู้สมัคร', 'อีเมล', 'โทรศัพท์', 'โรงเรียน', 'รายการสอบ', 'ระดับชั้น']
    : [
        'APPLICATION ID',
        'CANDIDATE NAME',
        'EMAIL',
        'SCHOOL',
        'COMPETITION',
        'PAST PAPER',
        'DETAIL',
        'QUANTITY',
        'UNIT PRICE (THB)',
        'ACADEMIC YEAR',
      ];
  const download = () =>
    downloadWorkbook(
      [{ name: mock ? 'Mock' : 'Past Papers', rows: [headers, ...output] }],
      'ocec-' + tab + '-' + year + '.xlsx',
    );
  const ready = f.exam && f.grade && f.start && f.end && f.start <= f.end && list.length;
  function add() {
    const map = new Map(sync.mock.map((v) => [v.id, v]));
    list.forEach((v, i) => map.set(v.id, { id: v.id, row: output[i] }));
    setSync({
      ...sync,
      mock: [...map.values()],
      jobs: [{ name: 'รายชื่อ Mock · ' + f.exam, count: list.length }, ...sync.jobs],
    });
    notify('อัปเดตรายชื่อจำลอง ' + list.length + ' รายการ');
  }
  return (
    <>
      <Head
        title="รายชื่อ Mock และข้อสอบเก่า"
        sub={'ปีการศึกษา ' + year + ' · สรุปรายชื่อผู้สมัครและรายการสั่งซื้อ'}
      >
        <button className="btn primary" onClick={download} disabled={!list.length}>
          <Download />
          ส่งออก Excel
        </button>
      </Head>
      <Kpis
        values={[
          ['ผู้สมัครทั้งหมด', rows.length, Users],
          ['สมัครผ่านโรงเรียน', rows.filter((r) => r.source === 'โรงเรียน').length, GraduationCap],
          ['ชุดข้อสอบเก่า', rows.reduce((a, r) => a + r.pastPapers.length, 0), BookOpen],
        ]}
      />
      <Box
        title={mock ? 'รายชื่อผู้เข้าสอบ Mock' : 'รายการข้อสอบเก่า'}
        action={
          <Tabs
            value={tab}
            change={(v) => {
              select(v);
              change(defaults);
            }}
            options={[
              ['mock', 'Mock'],
              ['papers', 'ข้อสอบเก่า'],
            ]}
          />
        }
      >
        <div className="filter-set">
          {field(
            'exam',
            'รายการสอบ',
            unique((i) => i.exam, items),
          )}
          {mock ? (
            <>
              {field(
                'grade',
                'ระดับชั้น',
                unique(
                  (i) => i.c.grade,
                  items.filter((i) => !f.exam || f.exam === i.exam),
                ),
              )}
              {field('start', 'วันที่เริ่มต้น')}
              {field('end', 'วันที่สิ้นสุด')}
            </>
          ) : (
            field(
              'paper',
              'ชื่อข้อสอบ',
              unique((i) => i.c.name, items),
            )
          )}
          {field('search', 'ค้นหาผู้สมัคร')}
          <button className="link" onClick={() => change(defaults)}>
            ล้างตัวกรอง
          </button>
        </div>
        <div className="context tools">
          <strong>
            พบ {fmt(list.length)} {mock ? 'รายการ' : 'ชุด · ฿' + fmt(list.reduce((s, i) => s + i.c.price, 0))}
          </strong>
          {mock && (
            <>
              {!sync.connected ? (
                <button className="link" onClick={() => go('sheets')}>
                  เชื่อมบัญชีตัวอย่าง
                </button>
              ) : !ready ? (
                <span>เลือกรายการสอบ ชั้นเรียน และช่วงวันที่ให้ครบก่อนเพิ่มลงชีต</span>
              ) : null}
              <button className="btn small" onClick={add} disabled={!ready || !sync.connected}>
                <FileSpreadsheet />
                เพิ่มลง Google Sheets จำลอง
              </button>
            </>
          )}
        </div>
        <Grid
          key={tab + JSON.stringify(f)}
          rows={list}
          labels={mock ? headers : ['ผู้สมัคร', 'โรงเรียน', 'รายการสอบ', 'ข้อสอบเก่า', 'ราคา']}
          render={({ r, c, exam, day }) =>
            mock
              ? [displayDate(day), r.candidate, r.contactEmail, r.phone, r.school, exam, c.grade]
              : [r.candidate, r.school, exam, c.name, '฿' + fmt(c.price)]
          }
        />
      </Box>
    </>
  );
}
export function Sheets({ sync, setSync, rows, year, notify }) {
  const [confirm, ask] = useState(false);
  const approved = rows.filter((r) => r.status === 'confirmed');
  const jobs = [
    ...sync.jobs,
    { name: 'เตรียมโฟลเดอร์ Drive', count: 1 },
    { name: 'คิวอีเมลยืนยัน', count: 1, failed: !sync.retried },
  ];
  function job(name, count, patch = {}) {
    setSync({ ...sync, ...patch, jobs: [{ name, count }, ...sync.jobs] });
    notify('บันทึกในพรีวิวแล้ว');
  }
  function send() {
    const data = approved.map((r) => [
      r.id,
      r.candidate,
      r.school,
      r.contactEmail,
      r.competitions.map((c) => c.short).join(', '),
    ]);
    job('ซิงก์ใบสมัครปี ' + year, approved.length, {
      count: data.length,
      files: [{ year, data }, ...sync.files.filter((f) => f.year !== year)],
    });
  }
  const files = sync.files.map((v) => ({
    name: 'OCEC ' + v.year,
    rows: [['ID', 'Name', 'School', 'Email', 'Exam'], ...v.data],
  }));
  if (sync.mock.length)
    files.push({
      name: 'Mock',
      rows: [
        ['วันที่สมัคร', 'ชื่อ', 'อีเมล', 'โทรศัพท์', 'โรงเรียน', 'รายการสอบ', 'ระดับชั้น'],
        ...sync.mock.map((v) => v.row),
      ],
    });
  return (
    <>
      <Head title="Google Sheets" sub="จำลองงาน Google Drive, Gmail และ Sheets โดยไม่เชื่อมบัญชีจริง">
        <button disabled={!sync.connected} className="btn primary" onClick={send}>
          <RefreshCw />
          ซิงก์ใบสมัครที่ยืนยันแล้ว
        </button>
      </Head>
      <Box
        title="บัญชี Google"
        icon={Cloud}
        action={badge(
          sync.connected ? 'เชื่อมต่อจำลองแล้ว' : 'ยังไม่เชื่อมต่อ',
          sync.connected ? 'open' : 'closed',
        )}
      >
        <div className="connection">
          <div>
            <strong>{sync.connected ? 'admin@ocec.example' : 'เชื่อมบัญชีตัวอย่างเพื่อทดลองซิงก์'}</strong>
            <p>
              ผู้สมัครที่ยืนยันแล้วในปี {year} จำนวน {fmt(approved.length)} คน
            </p>
          </div>
          <div className="tools">
            {sync.connected && (
              <>
                <button
                  className="btn"
                  onClick={() => job('เตรียมโฟลเดอร์ Drive', 1, { folders: true })}
                  disabled={sync.folders}
                >
                  <FolderOpen />
                  {sync.folders ? 'Drive พร้อมใช้งาน' : 'เตรียมโฟลเดอร์'}
                </button>
                <button className="btn" onClick={() => job('รวมสลิปเดิมตามปี', approved.length)}>
                  รวมสลิปตามปี
                </button>
              </>
            )}
            <button
              className="btn"
              onClick={() => (sync.connected ? ask(true) : setSync({ ...sync, connected: true }))}
            >
              <Link2 />
              {sync.connected ? 'ตัดการเชื่อมต่อ' : 'เชื่อมบัญชีตัวอย่าง'}
            </button>
          </div>
        </div>
      </Box>
      <Kpis
        values={[
          ['ซิงก์ล่าสุด', sync.count, CheckCircle2],
          ['รายชื่อ Mock', sync.mock.length, Users],
          ['งานที่ต้องตรวจ', +!sync.retried, FileWarning],
        ]}
      />
      <Box title="ไฟล์ Google Sheets จำลอง" icon={FileSpreadsheet}>
        {files.length ? (
          files.map((f) => (
            <div className="connection" key={f.name}>
              <strong>
                {f.name} · {fmt(f.rows.length - 1)} รายการ
              </strong>
              <button className="btn small" onClick={() => downloadWorkbook([f], f.name + '.xlsx')}>
                <Download />
                ดาวน์โหลด Excel
              </button>
            </div>
          ))
        ) : (
          <p>กดซิงก์ใบสมัครที่ยืนยันแล้วเพื่อสร้างไฟล์ตัวอย่างในเครื่อง</p>
        )}
      </Box>
      <Box title="รายการดำเนินการล่าสุด" icon={History}>
        <Grid
          labels={['งาน', 'จำนวนรายการ', 'สถานะ', 'ดำเนินการ']}
          rows={jobs}
          render={(v) => [
            v.name,
            fmt(v.count),
            badge(v.failed ? 'ไม่สำเร็จ' : 'สำเร็จ', v.failed ? 'closed' : 'open'),
            v.failed ? (
              <button
                className="link"
                disabled={!sync.connected}
                onClick={() => job('ลองส่งอีเมลอีกครั้ง', 1, { retried: true })}
              >
                ลองอีกครั้ง
              </button>
            ) : (
              '—'
            ),
          ]}
        />
      </Box>
      {confirm && (
        <Popup title="ตัดการเชื่อมต่อบัญชีตัวอย่าง" close={() => ask(false)}>
          <p>งานซิงก์จะหยุดจนกว่าจะเชื่อมบัญชีใหม่</p>
          <button
            className="btn danger"
            onClick={() => {
              setSync({ ...sync, connected: false, folders: false });
              ask(false);
            }}
          >
            ยืนยันตัดการเชื่อมต่อ
          </button>
        </Popup>
      )}
    </>
  );
}
