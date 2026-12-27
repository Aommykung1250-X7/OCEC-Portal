import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/index.jsx';
import { downloadWorkbook, readWorkbook, worksheetRows } from '../../excel.js';
import { Download, UploadCloud, FileCheck2, FileSpreadsheet, Check, History } from 'lucide-react';
import { AdminExamImport } from '../admin/AdminExamImport.jsx';
import { fields as reportFields, presets, RESULT_ROSTER } from '../../../shared/reportFields.js';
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
  shell,
  existingDraft = null,
  versions = [],
  baseVersionId = null,
  onClearBaseVersion,
  onResumeDraft,
  onOpenHistory,
  onDraftReady,
  notify,
}) {
  const selectedRound = shell.scope.competitionId && shell.target?.competitionId === shell.scope.competitionId ? shell.target : null;
  const [roster, setRoster] = useState(createEmptyFileState);
  const [awards, setAwards] = useState(createEmptyFileState);
  const [templates, setTemplates] = useState({ roster: null, awards: null });
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [submitError, setSubmitError] = useState('');
  const [savingTemplate, setSavingTemplate] = useState('');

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

  const hasFiles = Boolean(roster.fileName && awards.fileName);
  const totalMappingErrors = rosterMapped.errors.length + awardsMapped.errors.length
    + (roster.parseError ? 1 : 0) + (awards.parseError ? 1 : 0);
  const canStartMatching = Boolean(
    selectedRound
    && hasFiles
    && rosterMapped.rows.length > 0 && awardsMapped.rows.length > 0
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
        coverage: 'all',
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

  async function template(side) {
    const headers = side === 'roster'
      ? presets[RESULT_ROSTER].columns.map(key => reportFields[key])
      : ['CANDIDATE NO', 'GRADE', 'SCHOOL NAME', 'CANDIDATE NAME', 'AWARD'];
    try {
      await downloadWorkbook([{ name: 'Import', rows: [headers] }], `ocec-results-${side}.xlsx`);
    } catch (error) {
      notify?.(error.message || 'ดาวน์โหลดไฟล์ตัวอย่างไม่สำเร็จ');
    }
  }

  const files = [
    {side:'roster', title:'รายชื่อผู้เข้าสอบ', state:roster, fields:ROSTER_FIELDS, mapped:rosterMapped},
    {side:'awards', title:'ผลรางวัล', state:awards, fields:AWARDS_FIELDS, mapped:awardsMapped},
  ];
  const disabled = !selectedRound || uploading;

  function filePicker({side,title,state,mapped}) {
    return <div className="import-file" key={side}>
      <div className="import-file-head">
        <h2>{title}</h2>
        <button onClick={()=>template(side)} aria-label={`ดาวน์โหลดไฟล์ตัวอย่าง${title}`}><Download size={16}/>ตัวอย่าง</button>
      </div>
      <label className={'results-import-file-drop' + (disabled ? ' file-disabled' : '')}
        onDragOver={event=>event.preventDefault()}
        onDrop={event=>{
          event.preventDefault();
          if (!disabled) handleFileSelect(side,event.dataTransfer.files[0]);
        }}>
        {state.fileName ? <FileSpreadsheet size={30}/> : <UploadCloud size={30}/>}
        <span className="file-drop-copy"><strong>{state.fileName || 'ลากไฟล์มาวาง หรือคลิกเลือกไฟล์'}</strong></span>
        <span className="file-select-label">{state.fileName
          ? (state.parseError || mapped.errors.length ? 'ตรวจสอบไฟล์ด้านล่าง' : `${mapped.rows.length.toLocaleString()} แถว · เปลี่ยนไฟล์`)
          : 'Excel (.xlsx) หรือ CSV ไม่เกิน 25 MB'}</span>
        <input type="file" data-testid={`upload-${side}`} aria-label={`นำเข้า${title}`} disabled={disabled} accept=".xlsx,.csv"
          onChange={event=>{
            if (event.target.files[0]) handleFileSelect(side,event.target.files[0]);
            event.target.value='';
          }}/>
      </label>
    </div>;
  }

  function fileDetails({side,title,state,fields,mapped}) {
    return (
      <section className="res-card" key={side} aria-label={title}>
        <div className="import-file-head">
          <h2>{title} · {mapped.rows.length.toLocaleString()} แถว</h2>
          {state.headers.length > 0 && <button disabled={savingTemplate === side || uploading}
            onClick={() => handleSaveTemplate(side)}>
            {savingTemplate === side ? 'กำลังบันทึกแม่แบบ...' : 'บันทึกแม่แบบคอลัมน์'}
          </button>}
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


  const settingsActions = selectedRound && (versions.length || existingDraft) ? (
    <div className="import-filters">
      {existingDraft?.status === 'open' && <button disabled={uploading} onClick={onResumeDraft}>เปิดฉบับร่างเดิมต่อ</button>}
      {versions.length > 0 && <button disabled={uploading} onClick={onOpenHistory}><History size={16}/> ประวัติและผูกบัญชี ({versions.length})</button>}
    </div>
  ) : null;
  const reviewPanel = (
    <section className="import-review">
      <div className="import-review-head">
        <h2><FileCheck2 size={20}/>ตรวจสอบการจับคู่</h2>
        <button disabled={!canStartMatching} onClick={handleStartMatching}>
          <Check size={17}/>{uploading ? 'กำลังจับคู่ข้อมูล…' : 'เริ่มตรวจสอบและจับคู่ผลสอบ'}
        </button>
      </div>
      {baseVersion && <div className="res-banner is-info">
        <span>นำเข้าไฟล์ชุดใหม่ต่อจากฉบับที่ {baseVersion.number}</span>
        <Button variant="outline" onClick={onClearBaseVersion}>ยกเลิกการอ้างอิง</Button>
      </div>}
      {submitError && <div className="res-banner is-danger" role="alert">{submitError}</div>}
      {uploadProgress && <p role="status">กำลังอัปโหลด {uploadProgress.completedParts}/{uploadProgress.totalParts} ส่วน</p>}
      {!roster.fileName && !awards.fileName ? <div className="import-empty">
        <FileSpreadsheet size={32}/>
        <h3>จับคู่ด้วยเลขประจำตัวสอบ</h3>
        <p>ใช้รายชื่อจากเมนูรายงาน “{RESULT_ROSTER}” คู่กับไฟล์ผลรางวัลของผู้เข้าสอบทุกคน</p>
        <div>{['เลขประจำตัวสอบ','ชื่อผู้สมัคร','โรงเรียน','ระดับชั้น','รางวัล'].map(label=><span key={label}>{label}</span>)}</div>
      </div> : <>
        {!hasFiles && <p role="status">กรุณาแนบไฟล์{roster.fileName ? 'ผลรางวัล' : 'รายชื่อผู้เข้าสอบ'}เพื่อจับคู่ข้อมูล</p>}
        <div className={hasFiles ? 'res-grid-2' : 'res-flow'}>{files.filter(f=>f.state.fileName).map(fileDetails)}</div>
      </>}
    </section>
  );
  return <AdminExamImport {...shell} busy={uploading} settingsActions={settingsActions}
    filePanel={<div className="result-file-pair">{files.map(filePicker)}</div>}
    reviewPanel={reviewPanel}/>;
}
