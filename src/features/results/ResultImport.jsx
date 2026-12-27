import { useEffect, useMemo, useState } from 'react';
import { Button, Icon } from '../../components/ui/index.jsx';
import { readWorkbook, worksheetRows } from '../../excel.js';
import { formatCompetitionRoundTitle, formatGregorianCompetitionYear } from '../../competitionDisplay.js';
import { mapSheet, suggestColumnMapping } from '../../../shared/resultColumns.js';
import {
  fetchColumnTemplate,
  saveColumnTemplate,
  uploadDraftInChunks,
} from './resultDraftApi.js';

const ROSTER_FIELDS = [
  { key: 'itemId', label: 'รหัสรายการสมัคร (ใช้เชื่อมบัญชี ถ้ามี)', required: false },
  { key: 'no', label: 'เลขประจำตัวสอบ', required: true },
  { key: 'name', label: 'ชื่อ-นามสกุล', required: true },
  { key: 'school', label: 'โรงเรียน', required: true },
  { key: 'grade', label: 'ระดับชั้น', required: true },
  { key: 'format', label: 'รูปแบบสอบ (ไม่บังคับ)', required: false },
  { key: 'center', label: 'ศูนย์สอบ (ไม่บังคับ)', required: false },
];

const AWARDS_FIELDS = [
  { key: 'no', label: 'เลขประจำตัวสอบ', required: true },
  { key: 'award', label: 'รางวัล', required: true },
  { key: 'name', label: 'ชื่อ-นามสกุล (แนะนำ)', required: false },
  { key: 'school', label: 'โรงเรียน (ไม่บังคับ)', required: false },
  { key: 'grade', label: 'ระดับชั้น (ไม่บังคับ)', required: false },
  { key: 'format', label: 'รูปแบบสอบ (ไม่บังคับ)', required: false },
  { key: 'center', label: 'ศูนย์สอบ (ไม่บังคับ)', required: false },
];

function createEmptyFileState() {
  return {
    fileName: '',
    workbook: null,
    sheetNames: [],
    sheetName: '',
    headers: [],
    cells: [],
    mapping: {},
    parseError: '',
  };
}

function applyTemplateOverSuggested(headers, suggested, templateMapping) {
  if (!templateMapping || typeof templateMapping !== 'object') return suggested;
  const headerSet = new Set(headers);
  const merged = { ...suggested };
  for (const [field, col] of Object.entries(templateMapping)) {
    if (col && headerSet.has(col)) merged[field] = col;
  }
  return merged;
}

export function ResultImport({
  rounds = [],
  selectedRoundId = '',
  onSelectRound,
  existingDraft = null,
  versions = [],
  baseVersionId = null,
  onClearBaseVersion,
  onResumeDraft,
  onOpenHistory,
  onDraftReady,
  notify,
}) {
  const [yearFilter, setYearFilter] = useState('');
  const [coverage, setCoverage] = useState('');
  const [roster, setRoster] = useState(createEmptyFileState);
  const [awards, setAwards] = useState(createEmptyFileState);
  const [templates, setTemplates] = useState({ roster: null, awards: null });
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [submitError, setSubmitError] = useState('');
  const [savingTemplate, setSavingTemplate] = useState('');

  const availableYears = useMemo(() => {
    const set = new Set(rounds.map((r) => formatGregorianCompetitionYear(r.year)).filter(Boolean));
    return [...set].sort((a, b) => Number(b) - Number(a));
  }, [rounds]);

  const filteredRounds = useMemo(() => (
    yearFilter
      ? rounds.filter((r) => formatGregorianCompetitionYear(r.year) === yearFilter)
      : rounds
  ), [rounds, yearFilter]);

  const selectedRound = useMemo(
    () => rounds.find((r) => r.id === selectedRoundId) || null,
    [rounds, selectedRoundId],
  );

  // Load saved column templates when competition changes
  useEffect(() => {
    if (!selectedRound?.competitionId) {
      setTemplates({ roster: null, awards: null });
      return undefined;
    }
    let cancelled = false;
    Promise.all([
      fetchColumnTemplate(selectedRound.competitionId, 'roster').catch(() => ({ template: null })),
      fetchColumnTemplate(selectedRound.competitionId, 'awards').catch(() => ({ template: null })),
    ]).then(([rRes, aRes]) => {
      if (cancelled) return;
      const next = {
        roster: rRes.template?.mapping || null,
        awards: aRes.template?.mapping || null,
      };
      setTemplates(next);
      setRoster((curr) => (curr.headers.length
        ? { ...curr, mapping: applyTemplateOverSuggested(curr.headers, curr.mapping, next.roster) }
        : curr));
      setAwards((curr) => (curr.headers.length
        ? { ...curr, mapping: applyTemplateOverSuggested(curr.headers, curr.mapping, next.awards) }
        : curr));
    });
    return () => { cancelled = true; };
  }, [selectedRound?.competitionId]);

  async function handleFileSelect(side, file) {
    const setter = side === 'roster' ? setRoster : setAwards;
    setSubmitError('');
    if (!file) {
      setter(createEmptyFileState());
      return;
    }
    try {
      const workbook = await readWorkbook(file);
      const sheetName = workbook.SheetNames[0];
      const cells = worksheetRows(workbook, sheetName);
      const headers = (cells[0] || []).map((cell) => String(cell ?? '').trim()).filter(Boolean);
      const suggested = suggestColumnMapping(side, headers);
      const mapping = applyTemplateOverSuggested(headers, suggested, templates[side]);
      setter({
        fileName: file.name,
        workbook,
        sheetNames: workbook.SheetNames,
        sheetName,
        headers,
        cells,
        mapping,
        parseError: '',
      });
    } catch (error) {
      setter({
        ...createEmptyFileState(),
        fileName: file.name,
        parseError: error?.message || 'ไม่สามารถอ่านไฟล์นี้ได้',
      });
    }
  }

  function handleSheetChange(side, nextSheetName) {
    const current = side === 'roster' ? roster : awards;
    const setter = side === 'roster' ? setRoster : setAwards;
    if (!current.workbook) return;
    const cells = worksheetRows(current.workbook, nextSheetName);
    const headers = (cells[0] || []).map((cell) => String(cell ?? '').trim()).filter(Boolean);
    const suggested = suggestColumnMapping(side, headers);
    const mapping = applyTemplateOverSuggested(headers, suggested, templates[side]);
    setter({ ...current, sheetName: nextSheetName, cells, headers, mapping, parseError: '' });
  }

  function handleMappingChange(side, fieldKey, columnName) {
    const setter = side === 'roster' ? setRoster : setAwards;
    setter((curr) => ({
      ...curr,
      mapping: { ...curr.mapping, [fieldKey]: columnName },
    }));
  }

  async function handleSaveTemplate(side) {
    if (!selectedRound?.competitionId) return;
    const current = side === 'roster' ? roster : awards;
    setSavingTemplate(side);
    try {
      await saveColumnTemplate(selectedRound.competitionId, side, current.mapping);
      setTemplates((curr) => ({ ...curr, [side]: { ...current.mapping } }));
      notify?.(`บันทึกแม่แบบคอลัมน์${side === 'roster' ? 'ไฟล์รายชื่อ' : 'ไฟล์ผลรางวัล'}สำหรับ ${selectedRound.shortName || selectedRound.competitionId.toUpperCase()} แล้ว`);
    } catch (error) {
      notify?.(error?.message || 'บันทึกแม่แบบคอลัมน์ไม่สำเร็จ');
    } finally {
      setSavingTemplate('');
    }
  }

  const rosterMapped = useMemo(() => {
    if (!roster.cells.length) return { rows: [], errors: [], headers: [] };
    return mapSheet('roster', roster.cells, roster.mapping, { sheetName: roster.sheetName });
  }, [roster.cells, roster.mapping, roster.sheetName]);

  const awardsMapped = useMemo(() => {
    if (!awards.cells.length) return { rows: [], errors: [], headers: [] };
    return mapSheet('awards', awards.cells, awards.mapping, { sheetName: awards.sheetName });
  }, [awards.cells, awards.mapping, awards.sheetName]);

  const hasFiles = Boolean(roster.fileName || awards.fileName);
  const totalMappingErrors = rosterMapped.errors.length + awardsMapped.errors.length
    + (roster.parseError ? 1 : 0) + (awards.parseError ? 1 : 0);
  const canStartMatching = Boolean(
    selectedRound
    && coverage
    && hasFiles
    && (rosterMapped.rows.length > 0 || awardsMapped.rows.length > 0)
    && totalMappingErrors === 0
    && !uploading,
  );

  async function handleStartMatching() {
    if (!canStartMatching) return;
    setUploading(true);
    setSubmitError('');
    setUploadProgress({ completedParts: 0, totalParts: 1 });
    try {
      const result = await uploadDraftInChunks({
        roundId: selectedRound.id,
        coverage,
        baseVersionId: baseVersionId || (versions[0]?.id || null),
        rosterMeta: roster.fileName
          ? { fileName: roster.fileName, sheetName: roster.sheetName, mapping: roster.mapping }
          : null,
        awardsMeta: awards.fileName
          ? { fileName: awards.fileName, sheetName: awards.sheetName, mapping: awards.mapping }
          : null,
        rosterRows: rosterMapped.rows,
        awardsRows: awardsMapped.rows,
        onProgress: setUploadProgress,
      });
      onDraftReady?.(result.draft, result.review);
    } catch (error) {
      setSubmitError(error?.message || 'อัปโหลดไฟล์เพื่อจับคู่ผลสอบไม่สำเร็จ');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  }

  const baseVersion = baseVersionId ? versions.find((v) => v.id === baseVersionId) : null;

  function renderFileSection(side, title, subtitle, state, fields, mapped) {
    const inputId = `result-upload-${side}`;
    return (
      <section className="res-card" aria-label={title}>
        <div className="res-card-head">
          <div>
            <h3>{title}</h3>
            <small style={{ color: '#486581' }}>{subtitle}</small>
          </div>
          {state.fileName && selectedRound ? (
            <Button
              variant="outline"
              disabled={savingTemplate === side}
              onClick={() => handleSaveTemplate(side)}
            >
              {savingTemplate === side ? 'กำลังบันทึกแม่แบบ...' : 'บันทึกแม่แบบคอลัมน์'}
            </Button>
          ) : null}
        </div>

        <div className="res-field">
          <label htmlFor={inputId}>เลือกไฟล์ Excel (.xlsx) หรือ CSV (.csv)</label>
          <input
            id={inputId}
            data-testid={`upload-${side}`}
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => handleFileSelect(side, e.target.files?.[0] || null)}
          />
          {state.fileName ? (
            <small style={{ color: '#065f46', fontWeight: 600 }}>
              ไฟล์ที่เลือก: {state.fileName} · พบข้อมูล {mapped.rows.length.toLocaleString()} แถว
            </small>
          ) : null}
        </div>

        {state.parseError ? (
          <div className="res-banner is-danger" role="alert">{state.parseError}</div>
        ) : null}

        {state.sheetNames.length > 1 ? (
          <div className="res-field">
            <label htmlFor={`sheet-${side}`}>เลือกชีต (Worksheet)</label>
            <select
              id={`sheet-${side}`}
              value={state.sheetName}
              onChange={(e) => handleSheetChange(side, e.target.value)}
            >
              {state.sheetNames.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </div>
        ) : null}

        {state.headers.length > 0 ? (
          <>
            <div className="res-mapping-grid">
              {fields.map((field) => (
                <div className="res-field" key={field.key}>
                  <label htmlFor={`map-${side}-${field.key}`}>
                    {field.label} {field.required ? <span style={{ color: '#dc2626' }}>*</span> : null}
                  </label>
                  <select
                    id={`map-${side}-${field.key}`}
                    value={state.mapping[field.key] || ''}
                    onChange={(e) => handleMappingChange(side, field.key, e.target.value)}
                  >
                    <option value="">— ไม่ใช้คอลัมน์นี้ —</option>
                    {state.headers.map((header) => (
                      <option key={header} value={header}>{header}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {mapped.errors.length > 0 ? (
              <div className="res-banner is-danger" role="alert">
                <div>
                  <strong>พบข้อผิดพลาดในไฟล์ {mapped.errors.length} รายการ (ต้องแก้ไขก่อนจับคู่):</strong>
                  <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                    {mapped.errors.slice(0, 8).map((err, index) => (
                      <li key={index}>
                        {err.sheet ? `ชีต ${err.sheet} · ` : ''}
                        {err.line ? `แถว ${err.line} · ` : ''}
                        {err.column ? `คอลัมน์ ${err.column}: ` : ''}
                        {err.message}
                      </li>
                    ))}
                    {mapped.errors.length > 8 ? (
                      <li>และอีก {mapped.errors.length - 8} รายการ...</li>
                    ) : null}
                  </ul>
                </div>
              </div>
            ) : null}

            {mapped.rows.length > 0 ? (
              <div>
                <small style={{ color: '#486581', display: 'block', marginBottom: 6 }}>
                  ตัวอย่างข้อมูล 5 แถวแรก (ตรวจสอบเลขประจำตัวสอบว่าไม่ตัดเลข 0 นำหน้า)
                </small>
                <div className="res-table-scroll">
                  <table className="res-table">
                    <thead>
                      <tr>
                        <th>แถว</th>
                        <th>เลขสอบ</th>
                        <th>ชื่อ-นามสกุล</th>
                        <th>โรงเรียน</th>
                        <th>ระดับชั้น</th>
                        {side === 'awards' ? <th>รางวัล</th> : null}
                        <th>รูปแบบ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mapped.rows.slice(0, 5).map((row) => (
                        <tr key={row.id}>
                          <td>{row.line}</td>
                          <td className="res-mono">{row.no}</td>
                          <td>{row.name || '—'}</td>
                          <td>{row.school || '—'}</td>
                          <td>{row.grade || '—'}</td>
                          {side === 'awards' ? <td><strong>{row.award || '—'}</strong></td> : null}
                          <td>{row.format || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </section>
    );
  }

  return (
    <div className="res-flow">
      <section className="res-card">
        <div className="res-card-head">
          <div>
            <h2>ขั้นตอนที่ 1 · เลือกรอบสอบและนำเข้าไฟล์ผลสอบ</h2>
            <small style={{ color: '#486581' }}>
              จับคู่จากไฟล์รายชื่อผู้เข้าสอบจริงและไฟล์ผลรางวัลเท่านั้น ไม่แก้ไขใบสมัครเดิมและรองรับผู้เข้าสอบเปลี่ยนชั้นหรือ Walk-in
            </small>
          </div>
          {selectedRound && versions.length > 0 ? (
            <Button variant="outline" onClick={onOpenHistory}>
              ประวัติเวอร์ชัน ({versions.length}) และผูกบัญชี
            </Button>
          ) : null}
        </div>

        <div className="res-grid-2">
          <div className="res-field">
            <label htmlFor="result-year-filter">กรองปีการแข่งขัน</label>
            <select
              id="result-year-filter"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
            >
              <option value="">ทุกปีการศึกษา</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>ปี {y}</option>
              ))}
            </select>
          </div>
          <div className="res-field">
            <label htmlFor="result-round-select">รายการและรอบสอบที่ต้องการจัดการผลสอบ *</label>
            <select
              id="result-round-select"
              value={selectedRoundId}
              onChange={(e) => {
                onSelectRound?.(e.target.value);
                setSubmitError('');
              }}
            >
              <option value="">— เลือกรอบสอบ (Heat / Final / Final X) —</option>
              {filteredRounds.map((round) => (
                <option key={round.id} value={round.id}>
                  {formatCompetitionRoundTitle(round.shortName || round.competitionId?.toUpperCase(), round)} ({round.id})
                </option>
              ))}
            </select>
          </div>
        </div>

        {baseVersion ? (
          <div className="res-banner is-info">
            <span>
              กำลังอัปโหลดไฟล์ชุดใหม่เพื่อสร้างเวอร์ชันต่อจาก <strong>ฉบับที่ {baseVersion.number}</strong>
            </span>
            <Button variant="outline" onClick={onClearBaseVersion}>ยกเลิกการอ้างอิง</Button>
          </div>
        ) : null}

        {existingDraft ? (
          <div className="res-banner is-warn">
            <div>
              <strong>พบฉบับร่างที่ยังค้างอยู่ในรอบนี้</strong>
              <div>
                สถานะ: {existingDraft.status === 'open' ? 'พร้อมตรวจสอบและจับคู่' : 'กำลังอัปโหลด'} ·
                บันทึกครั้งล่าสุด Revision {existingDraft.revision}
              </div>
            </div>
            <Button onClick={onResumeDraft}>เปิดฉบับร่างเดิมต่อ</Button>
          </div>
        ) : null}
      </section>

      {selectedRound ? (
        <>
          <div className="res-grid-2">
            {renderFileSection(
              'roster',
              'ไฟล์ที่ 1 · รายชื่อผู้เข้าสอบจริง (Roster)',
              'รายชื่อผู้เข้าสอบจริงตามหน้าห้องสอบ/ระบบสอบ (ใช้เลขสอบและระดับชั้นวันสอบจริง)',
              roster,
              ROSTER_FIELDS,
              rosterMapped,
            )}
            {renderFileSection(
              'awards',
              'ไฟล์ที่ 2 · ผลรางวัล (Awards)',
              'ไฟล์ประกาศรางวัลจากคณะกรรมการ สามารถอัปโหลดได้ทั้งแบบครบทุกคนหรือเฉพาะผู้ได้รางวัล',
              awards,
              AWARDS_FIELDS,
              awardsMapped,
            )}
          </div>

          <section className="res-card">
            <div className="res-card-head">
              <h3>ความครอบคลุมของไฟล์ผลรางวัล <span style={{ color: '#dc2626' }}>*</span></h3>
            </div>
            <div className="res-coverage-options" role="radiogroup" aria-label="ความครอบคลุมของไฟล์ผลรางวัล">
              <label className={`res-coverage-option${coverage === 'all' ? ' is-selected' : ''}`}>
                <input
                  type="radio"
                  name="result-coverage"
                  value="all"
                  checked={coverage === 'all'}
                  onChange={() => setCoverage('all')}
                />
                <span>
                  <strong>มีครบทุกคนที่เข้าสอบ (All Examinees)</strong>
                  <small>ผู้เข้าสอบทุกคนในรายชื่อควรมีแถวในไฟล์ผลรางวัล หากไม่พบถือเป็นรายการที่ต้องตรวจสอบ</small>
                </span>
              </label>
              <label className={`res-coverage-option${coverage === 'winners' ? ' is-selected' : ''}`}>
                <input
                  type="radio"
                  name="result-coverage"
                  value="winners"
                  checked={coverage === 'winners'}
                  onChange={() => setCoverage('winners')}
                />
                <span>
                  <strong>มีเฉพาะผู้ที่ได้รางวัล (Winners Only)</strong>
                  <small>รายชื่อที่ไม่มีในไฟล์รางวัลสามารถกำหนดสถานะ “ไม่ได้รับรางวัล” หรือ “ขาดสอบ” แบบกลุ่มในขั้นตอนถัดไปได้</small>
                </span>
              </label>
            </div>

            {submitError ? (
              <div className="res-banner is-danger" role="alert">{submitError}</div>
            ) : null}

            <div className="res-toolbar">
              <small style={{ color: '#486581' }}>
                {uploadProgress
                  ? `กำลังอัปโหลดข้อมูล ${uploadProgress.completedParts}/${uploadProgress.totalParts} ส่วน...`
                  : `พร้อมนำเข้า: รายชื่อ ${rosterMapped.rows.length.toLocaleString()} แถว · ผลรางวัล ${awardsMapped.rows.length.toLocaleString()} แถว`}
              </small>
              <Button
                disabled={!canStartMatching}
                onClick={handleStartMatching}
              >
                <Icon name="check" size={16} />
                <span>{uploading ? 'กำลังจับคู่ข้อมูล...' : 'เริ่มตรวจสอบและจับคู่ผลสอบ'}</span>
              </Button>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
