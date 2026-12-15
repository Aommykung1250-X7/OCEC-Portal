import React, { useState } from 'react';
import {
  CalendarDays,
  Plus,
  School,
  CreditCard,
  BookOpen,
  GraduationCap,
  PencilLine,
  Trash2,
  Upload,
  Clock3,
  MapPin,
  Tag,
  Ticket,
  ChevronRight,
  Check,
  Link2,
  Image as Photo,
} from 'lucide-react';
import { computeRoundLifecycle, getBangkokTodayISO } from '../../shared/roundLifecycle';
import { readWorkbook, worksheetRows } from '../../src/excel';
import { parseCenterRows } from '../../src/centers';
import { FORM_PAST_PAPER_GROUPS } from '../../src/features/applications/formCatalog';
import { Head, Box, Tabs, Popup, Toggle, Field, Grid } from './Common';
import { createRounds, displayDate, examLogo, roundName } from './model';
import { fmt } from './data';
import poster from '../../public/paper-based-centers-poster.png';

function Picture({ label, value, onChange }) {
  const [error, fail] = useState('');
  return (
    <div className="picture">
      {value && <img src={value} alt={label} />}
      <label className="btn small">
        <Photo />
        {label}
        <input
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files[0];
            if (!f) return;
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 5 * 1024 * 1024) {
              fail('เลือกรูป PNG, JPG หรือ WebP ไม่เกิน 5 MB');
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              fail('');
              onChange(reader.result);
            };
            reader.readAsDataURL(f);
          }}
        />
      </label>
      {value && value !== poster && (
        <button type="button" className="link" onClick={() => onChange('')}>
          นำรูปออก
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
function RoundForm({ round, catalog, save, close }) {
  const [r, set] = useState(round),
    [error, fail] = useState('');
  const field = (k, label, type = 'date', parent) => (
    <Field
      key={k}
      label={label}
      type={type}
      min={type === 'number' ? 0 : undefined}
      step={type === 'number' ? '0.01' : undefined}
      value={parent ? r[parent]?.[k] : r[k]}
      onChange={(v) => {
        const val = type === 'number' && v !== '' ? Number(v) : v;
        set(parent ? { ...r, [parent]: { ...r[parent], [k]: val } } : { ...r, [k]: val });
      }}
    />
  );
  const checkboxes = (key, items) =>
    items.map((c) => (
      <Toggle
        key={c.id}
        label={c.title || c.name}
        value={r[key].includes(c.id)}
        onChange={(v) => set({ ...r, [key]: v ? [...r[key], c.id] : r[key].filter((id) => id !== c.id) })}
      />
    ));
  const centers = catalog.centers.filter((c) => c.active && c.code !== '500');
  const papers = catalog.papers.filter(
    (p) => p.active && p.group === FORM_PAST_PAPER_GROUPS.find((g) => g.id === r.competitionId)?.title,
  );
  function submit(e) {
    e.preventDefault();
    const draft = e.nativeEvent.submitter?.value === 'draft';
    const schedule = {
      ...r,
      packagePrices: Object.fromEntries(Object.entries(r.packagePrices).filter(([, v]) => v !== '')),
      guestPrice: r.guestPrice === '' ? null : r.guestPrice,
      scheduleConfirmed: !draft,
      manualOpenOverride: false,
    };
    if (r.examStartTime && r.examEndTime && r.examStartTime >= r.examEndTime)
      return fail('เวลาเริ่มต้องมาก่อนเวลาสิ้นสุด');
    const errors = computeRoundLifecycle(schedule).configBlockers;
    if (!draft && errors.length) return fail(errors.join(' · '));
    save(schedule);
  }
  return (
    <Popup wide title={'แก้ไขรอบ ' + roundName[r.roundType] + ' · ' + r.title + ' ' + r.year} close={close}>
      <form className="round-form" onSubmit={submit}>
        <h3>กำหนดการ</h3>
        <div className="fields">
          {field('openDate', 'เปิดรับสมัคร')}
          {field('closeDate', 'ปิดรับสมัคร')}
          {field('editCloseDate', 'แก้ไขใบสมัครได้ถึง')}
          {field('examDate', 'วันสอบ')}
          {field('examStartTime', 'เวลาเริ่มสอบ', 'time')}
          {field('examEndTime', 'เวลาสิ้นสุด', 'time')}
        </div>
        {field('description', 'รายละเอียดเพิ่มเติม', 'text')}
        {r.roundType === 'HEAT' ? (
          <>
            <h3>ค่าสมัคร (บาท)</h3>
            <div className="fields">
              {field('paperBased', 'Paper-Based', 'number', 'prices')}
              {field('onlineExam', 'Online Exam', 'number', 'prices')}
            </div>
            <h3>ศูนย์สอบ · {r.centerIds.length} แห่ง</h3>
            <div className="checklist">{checkboxes('centerIds', centers)}</div>
          </>
        ) : (
          <>
            <h3>สถานที่และราคาแพ็กเกจ</h3>
            {field('venueName', 'สถานที่จัดสอบ', 'text')}
            <p>เว้นว่างเพื่อปิดตัวเลือก กรอก 0 สำหรับรายการฟรี</p>
            <div className="fields">
              {field('onsite', 'Competition Only', 'number', 'packagePrices')}
              {field('onsite_ceremony', 'Full Student', 'number', 'packagePrices')}
              {field('online', 'Online', 'number', 'packagePrices')}
              {field('guestPrice', 'Guest', 'number')}
            </div>
            <div className="tools">
              {['chart', 'sample'].map((k, i) => (
                <Picture
                  key={k}
                  label={i ? 'ตัวอย่างเสื้อ' : 'ตารางไซซ์เสื้อ'}
                  value={r[k]}
                  onChange={(v) => set({ ...r, [k]: v })}
                />
              ))}
            </div>
          </>
        )}
        {!!papers.length && (
          <>
            <h3>ข้อสอบเก่าที่เปิดขาย</h3>
            {checkboxes('selectedPastPaperIds', papers)}
          </>
        )}
        <div className="form-end">
          {error && <p role="alert">{error}</p>}
          <div className="tools">
            <button type="button" className="btn" onClick={close}>
              ยกเลิก
            </button>
            <button className="btn" value="draft">
              บันทึกร่าง
            </button>
            <button className="btn primary" value="save">
              <Check />
              ยืนยันกำหนดการ
            </button>
          </div>
        </div>
      </form>
    </Popup>
  );
}

export function Rounds({ catalog, saveCatalog, notify, rows, assignNumbers, year }) {
  const [id, select] = useState('timo'),
    [y, selectYear] = useState(String(year)),
    [panel, show] = useState(null);
  const [cy, chooseYear] = useState(String(year + 1)),
    [cid, choose] = useState(id),
    [error, fail] = useState('');
  const [until, extend] = useState(''),
    [link, setLink] = useState('');
  const competition = catalog.competitions.find((c) => c.id === id) || catalog.competitions[0];
  const rounds = catalog.rounds.filter((r) => r.competitionId === competition.id && r.year === y);
  const years = [...new Set([y, ...catalog.rounds.map((r) => r.year)])].sort().reverse();
  const close = () => {
    show(null);
    fail('');
    extend('');
    setLink('');
  };
  const save = (r) => {
    saveCatalog({ ...catalog, rounds: catalog.rounds.map((old) => (old.id === r.id ? r : old)) });
    close();
    notify('บันทึกรอบ ' + roundName[r.roundType] + ' แล้ว');
  };
  function create(e) {
    e.preventDefault();
    const existing = catalog.rounds.filter((r) => r.year === cy && r.competitionId === cid);
    const newRounds = createRounds(
      catalog.competitions.find((c) => c.id === cid),
      cy,
    ).filter((r) => !existing.some((o) => o.id === r.id));
    if (!newRounds.length) return fail('มีรายการสอบปีนี้แล้ว เลือกปีหรือรายการอื่น');
    saveCatalog({ ...catalog, rounds: [...newRounds, ...catalog.rounds] });
    select(cid);
    selectYear(cy);
    close();
    notify('สร้างรอบสอบฉบับร่างแล้ว');
  }
  const forRound = (r) =>
    rows.flatMap((a) => a.competitions.filter((c) => c.roundId === r.id).map((c) => ({ a, c })));
  const needs = panel?.round
    ? forRound(panel.round).filter(({ a, c }) => a.status === 'confirmed' && !c.number)
    : [];
  return (
    <>
      <Head title="จัดการรายการสอบ" sub="ตั้งกำหนดการ ค่าสมัคร และศูนย์สอบของแต่ละรอบ">
        <button
          className="btn primary"
          onClick={() => {
            choose(competition.id);
            chooseYear(rounds.length ? String(+y + 1) : y);
            show({ create: true });
          }}
        >
          <Plus />
          สร้างรายการสอบประจำปี
        </button>
      </Head>
      <div className="exam-tabs">
        {catalog.competitions.map((c) => (
          <button key={c.id} aria-pressed={competition.id === c.id} onClick={() => select(c.id)}>
            {examLogo(c.id) ? <img src={examLogo(c.id)} alt="" /> : <GraduationCap />}
            <span>
              {c.short}
              <small>{c.subject || c.name}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="round-title">
        <div>
          <h2>
            {competition.name} · {y}
          </h2>
          <span>{rounds.length} รอบสอบ</span>
        </div>
        <Field label="ปีการศึกษา" choices={years} value={y} onChange={selectYear} />
      </div>
      <div className="round-grid">
        {rounds.map((r) => {
          const life = computeRoundLifecycle(r),
            heat = r.roundType === 'HEAT';
          const items = forRound(r);
          return (
            <Box
              key={r.id}
              cls="round-card"
              icon={heat ? CalendarDays : GraduationCap}
              title={roundName[r.roundType]}
              action={<span className={'flag ' + life.status}>{life.label}</span>}
            >
              <div className="round-dates">
                <span>
                  เปิดรับสมัคร<strong>{displayDate(r.openDate)}</strong>
                </span>
                <ChevronRight size={17} />
                <span>
                  ปิดรับสมัคร<strong>{displayDate(r.closeDate)}</strong>
                </span>
              </div>
              <ul className="facts">
                <li>
                  <CalendarDays />
                  วันสอบ<b>{displayDate(r.examDate)}</b>
                </li>
                <li>
                  <Clock3 />
                  เวลาสอบ
                  <b>
                    {r.examStartTime || '—'} – {r.examEndTime || '—'}
                  </b>
                </li>
                <li>
                  <MapPin />
                  {heat ? 'ศูนย์สอบ' : 'สถานที่สอบ'}
                  <b>{heat ? r.centerIds.length + ' แห่ง' : r.venueName || 'ยังไม่กำหนด'}</b>
                </li>
                <li>
                  <Tag />
                  ค่าสมัครเริ่มต้น
                  <b>
                    {(heat ? Object.values(r.prices) : Object.values(r.packagePrices)).length
                      ? '฿' + fmt(Math.min(...Object.values(heat ? r.prices : r.packagePrices)))
                      : '—'}
                  </b>
                </li>
                {+y === year && (
                  <li>
                    <Ticket />
                    ใบสมัคร<b>{fmt(items.length)} ใบ</b>
                  </li>
                )}
              </ul>
              <p className="context">{life.reason}</p>
              <div className="tools">
                <button className="btn primary" onClick={() => show({ edit: r })}>
                  <PencilLine />
                  แก้ไขรอบสอบ
                </button>
                {life.canCloseNow && (
                  <button className="btn" onClick={() => show({ round: r, action: 'close' })}>
                    ปิดรับสมัคร
                  </button>
                )}
                {life.canOpenNow && (
                  <button className="btn" onClick={() => show({ round: r, action: 'open' })}>
                    เปิดรับตอนนี้
                  </button>
                )}
                {life.canReopen && (
                  <button className="btn" onClick={() => show({ round: r, action: 'reopen' })}>
                    เปิดรับสมัครต่อ
                  </button>
                )}
                {life.canCreateTempLink && (
                  <button className="btn" onClick={() => show({ round: r, action: 'link' })}>
                    <Link2 />
                    ลิงก์ชั่วคราว
                  </button>
                )}
                {life.canGenerateHeatIds && +y === year && (
                  <button className="btn" onClick={() => show({ round: r, action: 'ids' })}>
                    ออกเลขสอบ Heat
                  </button>
                )}
              </div>
            </Box>
          );
        })}
      </div>
      {!rounds.length && (
        <section className="panel empty">ยังไม่มีรอบในปีนี้ กดสร้างรายการสอบประจำปีเพื่อเริ่มตั้งค่า</section>
      )}
      {panel?.edit && <RoundForm round={panel.edit} catalog={catalog} close={close} save={save} />}
      {panel?.create && (
        <Popup title="สร้างรายการสอบประจำปี" close={close}>
          <form onSubmit={create}>
            <Field
              label="รายการสอบ"
              choices={catalog.competitions.map((c) => [c.id, c.short])}
              value={cid}
              onChange={choose}
            />
            <Field
              label="ปีการศึกษา (ค.ศ.)"
              type="number"
              min="1000"
              max="9999"
              required
              value={cy}
              onChange={chooseYear}
            />
            <p>สร้าง Heat และ Final เป็นฉบับร่าง{cid === 'bbb' ? ' รวมถึง Final X สำหรับ BBB' : ''}</p>
            {error && <p role="alert">{error}</p>}
            <button className="btn primary">สร้างรายการสอบ</button>
          </form>
        </Popup>
      )}
      {panel?.action && (
        <Popup
          title={
            {
              open: 'เปิดรับตอนนี้',
              close: 'ปิดรับสมัคร',
              reopen: 'เปิดรับสมัครต่อ',
              link: 'ลิงก์สมัครชั่วคราว',
              ids: 'ออกเลขประจำตัวสอบ Heat',
            }[panel.action]
          }
          close={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const r = panel.round;
              if (panel.action === 'ids') {
                assignNumbers(
                  Object.fromEntries(
                    needs.map(({ c }, i) => [c.applicationItemId, String(500000 + i + itemsOffset(r))]),
                  ),
                );
                close();
                notify('ออกเลขสอบในพรีวิวแล้ว');
                return;
              }
              if (panel.action === 'link') {
                setLink('https://portal.example/apply?invite=' + crypto.randomUUID());
                return;
              }
              save({
                ...r,
                finalManuallyClosed: panel.action === 'close',
                manualOpenOverride: panel.action !== 'close',
                scheduleConfirmed: true,
                closeDate: until || r.closeDate,
              });
            }}
          >
            <p>
              {competition.short} · {roundName[panel.round.roundType]} {y}
            </p>
            {panel.action === 'reopen' && (
              <Field
                required
                type="date"
                min={getBangkokTodayISO()}
                label="วันปิดรับสมัครใหม่"
                value={until}
                onChange={extend}
              />
            )}
            {panel.action === 'ids' && <p>อนุมัติแล้วและยังไม่มีเลขสอบ {needs.length} คน</p>}
            {panel.action === 'link' && (
              <>
                <p>ลิงก์ตัวอย่างเท่านั้น ไม่สามารถใช้สมัครจริงได้</p>
                {link && <code>{link}</code>}
              </>
            )}
            <button className="btn primary" disabled={panel.action === 'ids' && !needs.length}>
              {panel.action === 'link' ? 'สร้างลิงก์ตัวอย่าง' : 'ยืนยัน'}
            </button>
          </form>
        </Popup>
      )}
    </>
  );
  function itemsOffset(r) {
    return Math.max(0, ...forRound(r).map(({ c }) => Number(c.number) - 499999 || 0));
  }
}

const types = {
  accounts: ['บัญชีรับโอนเงิน', CreditCard, 'บัญชี'],
  centers: ['ศูนย์สอบกลาง', School, 'ศูนย์สอบ'],
  papers: ['ข้อสอบเก่าและราคา', BookOpen, 'ข้อสอบเก่า'],
  competitions: ['รายการสอบทั้งหมด', GraduationCap, 'รายการสอบ'],
};
export function Options({ catalog, saveCatalog, notify }) {
  const [key, select] = useState('accounts'),
    [draft, set] = useState(null),
    [remove, drop] = useState(false),
    [q, search] = useState(''),
    [err, fail] = useState('');
  const [preview, stage] = useState(null);
  const [title, Icon, single] = types[key],
    accounts = key === 'accounts',
    centers = key === 'centers',
    papers = key === 'papers';
  const list = catalog[key].filter((v) => Object.values(v).join(' ').toLowerCase().includes(q.toLowerCase()));
  const close = () => {
    set(null);
    drop(false);
    fail('');
    stage(null);
  };
  const save = (items) => {
    const next = { ...catalog, [key]: items };
    if (key === 'competitions')
      next.rounds = catalog.rounds.map((r) => ({
        ...r,
        title: items.find((c) => c.id === r.competitionId)?.name || r.title,
      }));
    if (papers)
      next.rounds = catalog.rounds.map((r) => ({
        ...r,
        selectedPastPaperIds: r.selectedPastPaperIds.filter((id) =>
          items.some((p) => p.id === id && p.active),
        ),
      }));
    if (centers)
      next.rounds = catalog.rounds.map((r) => ({
        ...r,
        centerIds: r.centerIds.filter((id) => items.some((c) => c.id === id && c.active)),
      }));
    saveCatalog(next);
    close();
    notify('บันทึกข้อมูลตัวอย่างแล้ว');
  };
  function submit(e) {
    e.preventDefault();
    const rest = catalog[key].filter((v) => v.id !== draft.id);
    if (
      key === 'competitions' &&
      rest.some((c) => c.short.toLowerCase() === draft.short.trim().toLowerCase())
    )
      return fail('ชื่อย่อนี้มีอยู่แล้ว');
    if (centers && (draft.code === '000' || rest.some((c) => c.code === draft.code)))
      return fail('รหัสศูนย์ไม่ถูกต้องหรือซ้ำกับที่มีอยู่');
    if (remove && key === 'competitions' && catalog.rounds.some((r) => r.competitionId === draft.id))
      return fail('รายการนี้มีรอบสอบที่ใช้อยู่');
    if (remove) return save(rest);
    const item = {
      ...draft,
      id:
        draft.id ||
        (centers
          ? 'center-' + draft.code
          : key === 'competitions'
            ? draft.short.trim().toLowerCase()
            : crypto.randomUUID()),
    };
    if (accounts && !item.active) {
      item.heat = false;
      item.final = false;
    }
    if (papers) item.price = Number(item.price);
    const values = draft.id
      ? catalog[key].map((c) => (c.id === draft.id ? item : c))
      : [...catalog[key], item];
    save(
      values.map((v) =>
        accounts && v.id !== item.id
          ? { ...v, heat: v.heat && !item.heat, final: v.final && !item.final }
          : v,
      ),
    );
  }
  const field = (k, label, props = {}) => (
    <Field label={label} value={draft[k]} required onChange={(v) => set({ ...draft, [k]: v })} {...props} />
  );
  const toggle = (k, label) => (
    <Toggle label={label} value={draft[k]} onChange={(v) => set({ ...draft, [k]: v })} />
  );
  async function read(file) {
    try {
      const wb = await readWorkbook(file);
      stage(parseCenterRows(worksheetRows(wb, wb.SheetNames[0]), catalog.centers));
    } catch (e) {
      notify(e.message);
    }
  }
  const actions = (v) =>
    v.code === '500' ? (
      <small>ศูนย์ออนไลน์หลัก</small>
    ) : (
      <div className="tools">
        <button
          className="icon"
          aria-label={'แก้ไข ' + (v.bankName || v.title || v.name)}
          onClick={() => set(v)}
        >
          <PencilLine />
        </button>
        <button
          className="icon"
          aria-label={'ลบ ' + (v.bankName || v.title || v.name)}
          onClick={() => {
            drop(true);
            set(v);
          }}
        >
          <Trash2 />
        </button>
      </div>
    );
  return (
    <>
      <Head title="ข้อมูลตัวเลือกในแบบฟอร์ม" sub="จัดการข้อมูลที่ผู้สมัครเลือกได้ในแต่ละรอบสอบ" />
      <Tabs
        value={key}
        change={(v) => {
          select(v);
          search('');
        }}
        options={Object.entries(types).map(([k, [label, icon]]) => [k, label, icon])}
      />
      <Box
        title={title}
        icon={Icon}
        action={
          <button
            className="btn primary"
            onClick={() => set({ active: true, category: 'other', group: FORM_PAST_PAPER_GROUPS[0].title })}
          >
            <Plus />
            เพิ่ม{single}
          </button>
        }
      >
        {accounts && (
          <div className="account-pair">
            {['heat', 'final'].map((k, i) => {
              const v = catalog.accounts.find((a) => a[k]);
              return (
                <div key={k}>
                  <CreditCard />
                  <div>
                    <small>บัญชีสำหรับ {i ? 'Final / Final X' : 'Heat'}</small>
                    <strong>{v?.bankName || 'ยังไม่ได้เลือกบัญชี'}</strong>
                    <p>{v?.accountNumber}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="tools">
          <Field label={'ค้นหา' + single} value={q} placeholder="พิมพ์เพื่อค้นหา" onChange={search} />
          {centers && (
            <label className="btn">
              <Upload />
              นำเข้าศูนย์สอบ
              <input
                hidden
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => {
                  if (e.target.files[0]) read(e.target.files[0]);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
        <Grid
          key={key + q}
          rows={list}
          labels={[
            ...(accounts
              ? ['ธนาคาร', 'ชื่อบัญชี', 'เลขบัญชี', 'แสดงในฟอร์ม']
              : centers
                ? ['รหัส', 'ชื่อศูนย์สอบ']
                : papers
                  ? ['กลุ่มข้อสอบ', 'ชุดข้อสอบ', 'ราคา']
                  : ['ชื่อย่อ', 'ชื่อรายการสอบ', 'วิชา']),
            'สถานะ',
            'จัดการ',
          ]}
          render={(v) => [
            ...(accounts
              ? [
                  v.bankName,
                  v.accountName,
                  v.accountNumber,
                  [v.heat ? 'Heat' : '', v.final ? 'Final' : ''].filter(Boolean).join(' / ') || '—',
                ]
              : centers
                ? [v.code, v.name]
                : papers
                  ? [v.group, v.title, '฿' + fmt(v.price)]
                  : [v.short, v.name, v.subject]),
            <span className={'flag ' + (v.active ? 'open' : 'closed')}>
              {v.active ? 'ใช้งาน' : 'ปิดใช้งาน'}
            </span>,
            actions(v),
          ]}
        />
      </Box>
      {centers && (
        <Box title="โปสเตอร์ศูนย์สอบ" icon={Photo}>
          <Picture
            label="เปลี่ยนโปสเตอร์"
            value={catalog.poster || poster}
            onChange={(poster) => saveCatalog({ ...catalog, poster })}
          />
        </Box>
      )}
      {preview && (
        <Popup close={close} title="ตรวจไฟล์ศูนย์สอบ">
          <p>
            พบ {preview.centers.length} ศูนย์รวม Online · ข้าม {preview.issues.length} แถวที่มีปัญหา
          </p>
          {preview.issues.slice(0, 5).map((v) => (
            <p key={v.row}>
              แถว {v.row} · {v.message}
            </p>
          ))}
          <button
            disabled={preview.centers.length < 2}
            className="btn primary"
            onClick={() => save(preview.centers)}
          >
            แทนที่รายชื่อด้วยข้อมูลที่ถูกต้อง
          </button>
        </Popup>
      )}
      {draft && (
        <Popup close={close} title={(remove ? 'ลบ' : draft.id ? 'แก้ไข' : 'เพิ่ม') + single}>
          <form onSubmit={submit}>
            {remove ? (
              <p>ยืนยันการลบ {draft.accountName || draft.title || draft.name} ออกจากตัวเลือกหรือไม่</p>
            ) : (
              <>
                {accounts ? (
                  <>
                    {field('bankName', 'ธนาคาร')}
                    {field('accountName', 'ชื่อบัญชี')}
                    {field('accountNumber', 'เลขที่บัญชี')}
                    {field('category', 'ประเภทบัญชี', {
                      choices: [
                        ['other', 'บัญชีอื่น'],
                        ['president', 'บัญชีประธาน'],
                      ],
                    })}
                    {toggle('heat', 'แสดงในฟอร์ม Heat')}
                    {toggle('final', 'แสดงในฟอร์ม Final / Final X')}
                  </>
                ) : centers ? (
                  <>
                    {field('code', 'รหัสศูนย์สอบ 3 หลัก', { pattern: '[0-9]{3}' })}
                    {field('name', 'ชื่อศูนย์สอบ')}
                  </>
                ) : papers ? (
                  <>
                    {field('group', 'กลุ่มข้อสอบ', { choices: FORM_PAST_PAPER_GROUPS.map((g) => g.title) })}
                    {field('title', 'ชื่อข้อสอบเก่า')}
                    {field('detail', 'รายละเอียด', { required: false })}
                    {field('price', 'ราคา (บาท)', { type: 'number', min: 0, step: 0.01 })}
                  </>
                ) : (
                  <>
                    {field('short', 'ชื่อย่อ')}
                    {field('name', 'ชื่อรายการสอบ')}
                    {field('subject', 'วิชา', { required: false })}
                  </>
                )}
                {toggle('active', 'เปิดใช้งาน')}
              </>
            )}
            {err && <p role="alert">{err}</p>}
            <div className="tools">
              <button type="button" className="btn" onClick={close}>
                ยกเลิก
              </button>
              <button className={'btn ' + (remove ? 'danger' : 'primary')}>
                {remove ? 'ยืนยันการลบ' : 'บันทึก'}
              </button>
            </div>
          </form>
        </Popup>
      )}
    </>
  );
}
