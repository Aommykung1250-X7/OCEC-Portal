import { randomUUID } from 'node:crypto';
import { getPool, transaction } from './db.js';
import { expandAcademicYearValues, loadPublicVisibilityState, normalizePublicVisibilityInput, persistPublicVisibilitySettings } from './publicVisibility.js';
import { DEFAULT_CENTER_CATALOG, isOnlineCenter, ONLINE_CENTER_CODE, ONLINE_CENTER_ID } from '../src/centers.js';
import { finalPackageCatalogFields, finalPackagePriceColumns } from './finalPackages.js';
import { getCompetitionGradeLabels, normalizeGradeKey } from '../shared/competitionGrades.js';
import { formatGregorianCompetitionYear } from '../shared/competitionDisplay.js';
import { ACADEMIC_YEAR_PATTERN, computeRoundLifecycle, getExpectedYearlyRoundTypes, getRoundConfigBlockers, getSourceRoundTypeFor } from '../shared/roundLifecycle.js';
import {
  COMPETITION_PAST_PAPER_GROUP_TITLES,
  derivePastPaperGroupName,
  getPastPaperCompetitionId,
  isPastPaperCompleteForSale,
  normalizePaperRoundType,
  normalizePaperYear,
  normalizeRegistrationRoundType,
  normalizeSaleAcademicYear,
  parsePriceToSatang,
  resolvePastPaperSaleSetting,
  validatePastPaperFormInput,
} from '../shared/pastPapers.js';

const date = (value) => value ? (typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10)) : '';
const time = (value) => value ? String(value).slice(0, 5) : '';
const bangkokToday = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export const formatCatalogEtag = (revision) => `"catalog-rev-${Number(revision)}"`;

export function parseCatalogRevision(rawValue) {
  if (rawValue == null || rawValue === '') return null;
  if (typeof rawValue === 'number') {
    if (!Number.isSafeInteger(rawValue) || rawValue < 1) throw fail('Invalid catalog revision');
    return rawValue;
  }
  const text = String(rawValue).trim();
  const match = text.match(/^(?:W\/)?"?(?:catalog-rev-)?([1-9]\d*)"?$/);
  if (!match) throw fail('Invalid catalog revision or ETag');
  const parsed = Number(match[1]);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw fail('Invalid catalog revision or ETag');
  return parsed;
}

async function assertAndBumpCatalogRevision(client, { expectedRevision = null, expectedRevisionSource = 'body', actorId = null, requireRevision = false } = {}) {
  await client.query('INSERT INTO catalog_revisions(singleton, revision) VALUES(true, 1) ON CONFLICT (singleton) DO NOTHING');
  const currentResult = await client.query('SELECT revision FROM catalog_revisions WHERE singleton=true FOR UPDATE');
  const currentRevision = Number(currentResult.rows[0]?.revision || 1);
  if (requireRevision && expectedRevision == null) {
    const error = fail('ต้องระบุเลขเวอร์ชันแค็ตตาล็อก (If-Match หรือ expectedRevision) ก่อนบันทึก', 428);
    error.code = 'CATALOG_REVISION_REQUIRED';
    error.currentRevision = currentRevision;
    throw error;
  }
  if (expectedRevision != null && Number(expectedRevision) !== currentRevision) {
    const error = fail('ข้อมูลแค็ตตาล็อกมีการเปลี่ยนแปลงโดยผู้ดูแลระบบท่านอื่น โปรดโหลดข้อมูลล่าสุดใหม่ก่อนบันทึก', expectedRevisionSource === 'if-match' ? 412 : 409);
    error.code = 'CATALOG_REVISION_CONFLICT';
    error.currentRevision = currentRevision;
    throw error;
  }
  const bumped = await client.query('UPDATE catalog_revisions SET revision=revision+1, updated_at=now(), updated_by=$1 WHERE singleton=true RETURNING revision', [actorId || null]);
  return Number(bumped.rows[0].revision);
}

async function resolveCompetitionGradeIds(client, competitionId) {
  const fromSet = await client.query(
    `SELECT grade_id FROM competition_grade_sets
     WHERE competition_id=$1
     ORDER BY sort_order, grade_id`,
    [competitionId],
  );
  if (fromSet.rowCount) return fromSet.rows.map((row) => row.grade_id);
  const fallbackLabels = getCompetitionGradeLabels(competitionId);
  const allGrades = await client.query('SELECT id, label FROM grade_catalog WHERE active=true ORDER BY sort_order, label');
  const byKey = new Map(allGrades.rows.map((row) => [normalizeGradeKey(row.label), row.id]));
  return fallbackLabels.map((label) => byKey.get(normalizeGradeKey(label))).filter(Boolean);
}

async function hasSourceResultsPublished(client, competitionId, year, roundTypeValue) {
  const sourceType = getSourceRoundTypeFor(roundTypeValue);
  if (!sourceType) return true;
  const expanded = expandAcademicYearValues([year]);
  const years = expanded.length ? expanded : [String(year ?? '')];
  const res = await client.query(
    `SELECT 1 FROM (
       SELECT sr.id
       FROM results r
       JOIN application_items ai ON ai.id = r.application_item_id
       JOIN exam_rounds sr ON sr.id = ai.exam_round_id
       WHERE sr.competition_id = $1
         AND sr.year = ANY($2::text[])
         AND sr.round_type = $3
         AND r.published_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = sr.id)
       UNION ALL
       SELECT sr.id
       FROM result_heads h
       JOIN exam_rounds sr ON sr.id = h.exam_round_id
       WHERE sr.competition_id = $1
         AND sr.year = ANY($2::text[])
         AND sr.round_type = $3
     ) published_sources
     LIMIT 1`,
    [competitionId, years, sourceType],
  );
  return res.rowCount > 0;
}

/**
 * Read all catalog tables and `catalog_revisions` sequentially on ONE client
 * so callers inside a REPEATABLE READ or write transaction always get a
 * consistent data + revision snapshot.
 */
async function loadCatalogWithClient(client) {
  const rounds = await client.query('SELECT * FROM exam_rounds WHERE active=true ORDER BY year DESC, title');
  const grades = await client.query('SELECT * FROM grade_catalog WHERE active=true ORDER BY sort_order, label');
  const compGradeSets = await client.query(
    `SELECT cgs.competition_id, cgs.grade_id, gc.label, cgs.sort_order
     FROM competition_grade_sets cgs
     JOIN grade_catalog gc ON gc.id = cgs.grade_id
     ORDER BY cgs.competition_id, cgs.sort_order, gc.label`,
  );
  const centers = await client.query('SELECT * FROM exam_centers ORDER BY code');
  const links = await client.query(`SELECT exam_round_id, grade_id, NULL::text AS center_id FROM exam_round_grades
    UNION ALL
    SELECT rc.exam_round_id, NULL::text, rc.center_id FROM exam_round_centers rc
    JOIN exam_centers ec ON ec.id=rc.center_id WHERE ec.code <> '500'`);
  const pastPapers = await client.query(
    `SELECT * FROM past_papers
     WHERE archived=false
     ORDER BY paper_year DESC NULLS LAST, competition_id NULLS LAST, title, id`,
  );
  const saleSettingsRes = await client.query(
    `SELECT s.id, s.academic_year, s.registration_round_type, s.updated_at, s.updated_by,
            COALESCE(array_agg(i.past_paper_id ORDER BY i.past_paper_id) FILTER (WHERE i.past_paper_id IS NOT NULL), ARRAY[]::text[]) AS paper_ids
     FROM past_paper_sale_settings s
     LEFT JOIN past_paper_sale_items i ON i.sale_setting_id = s.id
     LEFT JOIN past_papers pp ON pp.id = i.past_paper_id AND pp.active = true AND pp.archived = false
     GROUP BY s.id
     ORDER BY s.academic_year DESC, s.registration_round_type`,
  );
  const sellablePaperIdSet = new Set(pastPapers.rows.filter((r) => isPastPaperCompleteForSale(r)).map((r) => r.id));
  const accounts = await client.query('SELECT * FROM payment_accounts WHERE active=true ORDER BY id');
  const competitions = await client.query('SELECT * FROM competitions ORDER BY id');
  const centerPoster = await client.query("SELECT to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS version FROM application_center_poster WHERE id=1");
  const shirtImages = await client.query("SELECT kind,to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS version FROM final_shirt_images");
  const roundShirtImages = await client.query("SELECT exam_round_id, kind, to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS version FROM exam_round_shirt_images");
  const publishedSourceRes = await client.query(
    `SELECT DISTINCT sr.competition_id, sr.year, sr.round_type
     FROM results res
     JOIN application_items ai ON ai.id = res.application_item_id
     JOIN exam_rounds sr ON sr.id = ai.exam_round_id
     WHERE res.published_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM result_heads rh WHERE rh.exam_round_id = sr.id)
     UNION
     SELECT DISTINCT sr.competition_id, sr.year, sr.round_type
     FROM result_heads h
     JOIN exam_rounds sr ON sr.id = h.exam_round_id`,
  );
  const revisionResult = await client.query('SELECT revision FROM catalog_revisions WHERE singleton=true');
  const publicVisibility = await loadPublicVisibilityState(client);

  const gradeById = new Map(grades.rows.map((grade) => [grade.id, grade.label]));
  const gradeOrder = new Map(grades.rows.map((grade, index) => [grade.label, index]));
  const competitionGrades = {};
  for (const row of compGradeSets.rows) {
    competitionGrades[row.competition_id] ||= [];
    competitionGrades[row.competition_id].push(row.label);
  }
  const publishedSources = new Set(publishedSourceRes.rows.map((row) => `${row.competition_id}:${formatGregorianCompetitionYear(row.year) || row.year}:${row.round_type}`));
  const globalShirtImages = Object.fromEntries(shirtImages.rows.map((row) => [row.kind, row.version]));
  const shirtImagesByRound = new Map();
  for (const row of roundShirtImages.rows) {
    const entry = shirtImagesByRound.get(row.exam_round_id) || {};
    entry[row.kind] = row.version;
    shirtImagesByRound.set(row.exam_round_id, entry);
  }

  const today = bangkokToday();
  const competitionOrder = ['hkimo', 'hkiso', 'hkico', 'timo', 'bbb'];
  const compById = new Map(competitions.rows.map((row) => [row.id, row]));
  const onlineCenter = centers.rows.find((center) => center.code === ONLINE_CENTER_CODE || center.id === ONLINE_CENTER_ID);
  const catalogCenters = centers.rows
    .filter((center) => !isOnlineCenter(center) && center.id !== 'center-final-overseas')
    .map((row) => ({ id: row.id, code: row.code, name: row.name, active: row.active }));
  catalogCenters.unshift({ ...DEFAULT_CENTER_CATALOG[0], id: onlineCenter?.id || DEFAULT_CENTER_CATALOG[0].id });

  return {
    progressionResultsPublished: publishedSourceRes.rows.some((row) => row.round_type === 'HEAT'
      || (row.competition_id === 'bbb' && row.round_type === 'FINAL')),
    competitions: competitions.rows.map((row) => ({
      id: row.id,
      short: row.short_name,
      name: row.name,
      subject: row.subject,
      active: row.active,
      gradeOptions: competitionGrades[row.id] || getCompetitionGradeLabels(row.id),
      pastPapersConfigured: Boolean(row.past_papers_configured),
      selectedPastPaperIds: Array.isArray(row.selected_past_paper_ids) ? row.selected_past_paper_ids : null,
      excludedPastPaperIds: Array.isArray(row.excluded_past_paper_ids) ? row.excluded_past_paper_ids : [],
    })).sort((left, right) => {
      const leftIndex = competitionOrder.indexOf(left.id);
      const rightIndex = competitionOrder.indexOf(right.id);
      return (leftIndex < 0 ? competitionOrder.length : leftIndex) - (rightIndex < 0 ? competitionOrder.length : rightIndex) || left.short.localeCompare(right.short);
    }),
    competitionGrades,
    exams: rounds.rows.map((row) => {
      const compRow = compById.get(row.competition_id);
      const openDate = date(row.open_date);
      const closeDate = date(row.close_date);
      const manuallyClosed = Boolean(row.final_manually_closed);
      const scheduleConfirmed = row.schedule_confirmed !== undefined ? Boolean(row.schedule_confirmed) : Boolean(openDate && closeDate);
      const manualOpenOverride = Boolean(row.manual_open_override);
      const sourceRoundType = getSourceRoundTypeFor(row.round_type);
      const sourceResultsPublished = sourceRoundType ? publishedSources.has(`${row.competition_id}:${formatGregorianCompetitionYear(row.year) || row.year}:${sourceRoundType}`) : true;
      const centerIds = links.rows.filter((item) => item.exam_round_id === row.id && item.center_id).map((item) => item.center_id);
      const boundGrades = links.rows
        .filter((item) => item.exam_round_id === row.id && item.grade_id)
        .map((item) => gradeById.get(item.grade_id))
        .filter(Boolean)
        .sort((left, right) => (gradeOrder.get(left) ?? 999) - (gradeOrder.get(right) ?? 999));
      const gradeOptions = boundGrades.length ? boundGrades : (competitionGrades[row.competition_id] || getCompetitionGradeLabels(row.competition_id));
      const pkgFields = finalPackageCatalogFields(row);
      const roundConfigured = Boolean(row.past_papers_configured);
      const pastPapersConfigured = roundConfigured;
      const selectedPastPaperIds = roundConfigured
        ? (Array.isArray(row.selected_past_paper_ids) ? row.selected_past_paper_ids : [])
        : null;
      const excludedPastPaperIds = roundConfigured
        ? (Array.isArray(row.excluded_past_paper_ids) ? row.excluded_past_paper_ids : [])
        : [];
      const roundBase = {
        ...pkgFields,
        id: row.id,
        competitionId: row.competition_id,
        title: row.title,
        year: row.year,
        roundType: row.round_type,
        round: row.round_type === 'HEAT' ? 'HEAT ROUND' : row.round_type === 'FINAL' ? 'FINAL ROUND' : 'FINAL X',
        openDate,
        closeDate,
        editCloseDate: date(row.edit_close_date),
        examDate: date(row.exam_date),
        examStartTime: time(row.exam_start_time),
        examEndTime: time(row.exam_end_time),
        finalConfirmCloseDate: row.round_type === 'FINAL' ? closeDate : date(row.final_confirm_close_date),
        finalManuallyClosed: manuallyClosed,
        scheduleConfirmed,
        manualOpenOverride,
        venueName: row.venue_name || '',
        sourceResultsPublished,
        accent: row.accent,
        logoDataUrl: row.logo_data_url || '',
        prices: { paperBased: row.paper_price_satang / 100, onlineExam: row.online_price_satang / 100 },
        description: row.description,
        gradeOptions,
        centerIds,
        shirtImages: shirtImagesByRound.get(row.id) || {},
        pastPapersConfigured,
        selectedPastPaperIds,
        excludedPastPaperIds,
      };
      const lifecycle = computeRoundLifecycle(roundBase, { today });
      return {
        ...roundBase,
        isOpen: lifecycle.isOpen,
        lifecycle,
      };
    }),
    grades: grades.rows.map((row) => ({ id: row.id, label: row.label, sortOrder: row.sort_order, active: row.active })),
    centers: catalogCenters,
    pastPapers: pastPapers.rows.map((row) => ({
      id: row.id,
      competitionId: row.competition_id || null,
      paperRoundType: row.paper_round_type || null,
      paperYear: row.paper_year != null ? Number(row.paper_year) : null,
      group: row.group_name,
      title: row.title,
      detail: row.detail || '',
      name: row.detail ? `${row.title} — ${row.detail}` : row.title,
      price: row.price_satang / 100,
      priceSatang: Number(row.price_satang || 0),
      active: row.active,
      archived: Boolean(row.archived),
      needsReview: Boolean(row.needs_review),
      createdAt: row.created_at?.toISOString?.() || row.created_at || null,
      updatedAt: row.updated_at?.toISOString?.() || row.updated_at || null,
    })),
    pastPaperSaleSettings: saleSettingsRes.rows.map((row) => ({
      id: row.id,
      academicYear: normalizeSaleAcademicYear(row.academic_year) || row.academic_year,
      registrationRoundType: row.registration_round_type,
      paperIds: (row.paper_ids || []).filter((paperId) => sellablePaperIdSet.has(paperId)),
      updatedAt: row.updated_at?.toISOString?.() || row.updated_at || null,
      updatedBy: row.updated_by || null,
    })),
    paymentAccounts: accounts.rows.map((row) => {
      const showInHeatForm = Boolean(row.show_in_heat_form);
      const showInFinalForm = Boolean(row.show_in_final_form);
      return {
        id: row.id,
        bankName: row.bank_name,
        accountName: row.account_name,
        accountNumber: row.account_number,
        category: row.category,
        showInHeatForm,
        showInFinalForm,
        showInForm: Boolean(showInHeatForm || showInFinalForm || row.show_in_form),
        active: row.active,
      };
    }),
    centerPosterVersion: centerPoster.rows[0]?.version || null,
    finalShirtImages: globalShirtImages,
    publicVisibility,
    revision: Number(revisionResult.rows[0]?.revision || 1),
  };
}

/**
 * Project the internal admin catalog into a strict Public Catalog DTO:
 * - Omits the full pastPapers catalog (including unsellable/archived/needsReview items).
 * - Omits pastPaperSaleSettings and all internal admin metadata (updatedBy, legacy per-round paper config).
 * Public registration flows load sellable past papers strictly via GET /api/past-papers/sellable.
 */
export function toPublicCatalogDto(catalog) {
  if (!catalog) return catalog;
  return {
    progressionResultsPublished: Boolean(catalog.progressionResultsPublished),
    publicFinalYears: catalog.publicVisibility?.finalYears ?? null,
    publicStatusYears: Array.isArray(catalog.publicVisibility?.statusYears) ? catalog.publicVisibility.statusYears : [],
    competitions: (catalog.competitions || []).map((comp) => ({
      id: comp.id,
      short: comp.short,
      name: comp.name,
      subject: comp.subject,
      active: comp.active,
      gradeOptions: comp.gradeOptions,
    })),
    competitionGrades: catalog.competitionGrades,
    exams: (catalog.exams || []).map((exam) => {
      const {
        pastPapersConfigured: _cfg,
        selectedPastPaperIds: _sel,
        excludedPastPaperIds: _exc,
        ...publicExam
      } = exam;
      return publicExam;
    }),
    grades: catalog.grades,
    centers: catalog.centers,
    paymentAccounts: catalog.paymentAccounts,
    centerPosterVersion: catalog.centerPosterVersion,
    finalShirtImages: catalog.finalShirtImages,
    revision: catalog.revision,
  };
}

export async function loadPublicCatalog() {
  const catalog = await loadCatalog();
  return toPublicCatalogDto(catalog);
}

export async function loadCatalog() {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = await loadCatalogWithClient(client);
    await client.query('COMMIT');
    return snapshot;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const cleanText = (value, field, maxLength = 255) => {
  const result = String(value ?? '').trim();
  if (!result || result.length > maxLength) throw fail(`${field} is required and must be at most ${maxLength} characters`);
  return result;
};
const safeId = (value, field) => {
  const result = cleanText(value, field, 180);
  if (!/^[\p{L}\p{N}_.:-]+$/u.test(result)) throw fail(`${field} contains unsupported characters`);
  return result;
};
const roundType = (exam) => exam.roundType || (String(exam.round || '').toUpperCase().includes('FINAL X') ? 'FINAL_X' : String(exam.round || '').toUpperCase().includes('FINAL') ? 'FINAL' : 'HEAT');

export function normalizePaymentAccounts(paymentAccounts) {
  if (!Array.isArray(paymentAccounts)) throw fail('Catalog field paymentAccounts must be an array');
  const hasGroupFlags = paymentAccounts.length > 0 && paymentAccounts.every(
    (account) => Object.hasOwn(account || {}, 'showInHeatForm') || Object.hasOwn(account || {}, 'showInFinalForm'),
  );
  const accounts = paymentAccounts.map((account) => {
    const id = safeId(account.id, 'Payment account ID');
    const category = account.category === 'president' ? 'president' : account.category === 'other' ? 'other' : null;
    if (!category) throw fail('Payment account category must be president or other');
    const showInHeatForm = hasGroupFlags ? account.showInHeatForm === true : account.showInForm === true;
    const showInFinalForm = hasGroupFlags ? account.showInFinalForm === true : account.showInForm === true;
    return {
      id,
      bankName: cleanText(account.bankName, 'Bank name'),
      accountName: cleanText(account.accountName, 'Account name'),
      accountNumber: cleanText(account.accountNumber, 'Account number', 80),
      category,
      showInHeatForm,
      showInFinalForm,
      showInForm: Boolean(showInHeatForm || showInFinalForm),
      active: account.active !== false,
    };
  });
  const accountNumbers = new Set();
  if (accounts.some((account) => {
    const key = account.accountNumber.replace(/\D/g, '');
    const duplicate = accountNumbers.has(key);
    accountNumbers.add(key);
    return duplicate;
  })) throw fail('Payment account numbers must be unique');
  const activeAccountCount = accounts.filter((account) => account.active).length;
  const heatCount = accounts.filter((account) => account.active && account.showInHeatForm).length;
  const finalCount = accounts.filter((account) => account.active && account.showInFinalForm).length;
  if (heatCount > 1) throw fail('Only one active payment account can be shown in the Heat form');
  if (finalCount > 1) throw fail('Only one active payment account can be shown in the Final / Final X form');
  if (activeAccountCount > 0 && heatCount !== 1) {
    throw fail('Select one active payment account to show in the Heat application form');
  }
  if (activeAccountCount > 0 && finalCount !== 1) {
    throw fail('Select one active payment account to show in the Final / Final X application form');
  }
  return accounts;
}

async function persistPaymentAccounts(accounts, actorId, action, revisionOptions = {}) {
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const before = await catalogAuditSnapshot(client);
    await client.query('UPDATE payment_accounts SET active=false');
    for (const account of accounts) {
      await client.query(
        `INSERT INTO payment_accounts(id,bank_name,account_name,account_number,category,show_in_form,show_in_heat_form,show_in_final_form,active)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT(id) DO UPDATE SET
           bank_name=excluded.bank_name,
           account_name=excluded.account_name,
           account_number=excluded.account_number,
           category=excluded.category,
           show_in_form=excluded.show_in_form,
           show_in_heat_form=excluded.show_in_heat_form,
           show_in_final_form=excluded.show_in_final_form,
           active=excluded.active`,
        [
          account.id,
          account.bankName,
          account.accountName,
          account.accountNumber,
          account.category,
          account.showInForm,
          account.showInHeatForm,
          account.showInFinalForm,
          account.active,
        ],
      );
    }
    const after = await catalogAuditSnapshot(client);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
      VALUES($1,'catalog','payment-accounts',$2,$3,$4)`, [actorId, action, before, after]);
    const catalog = await loadCatalogWithClient(client);
    return { paymentAccounts: catalog.paymentAccounts, revision: catalog.revision };
  });
}

/** Persist just the payment-account selection, independent from unrelated catalog validation. */
export async function savePaymentAccountsSnapshot(paymentAccounts, actorId, revisionOptions = {}) {
  const accounts = normalizePaymentAccounts(paymentAccounts);
  return persistPaymentAccounts(accounts, actorId, 'payment_accounts_replace', revisionOptions);
}

function normalizeGeneralCatalogSections(snapshot, { gradesOptional = false, papersOptional = false } = {}) {
  const requiredKeys = [
    ...(gradesOptional ? [] : ['grades']),
    'centers',
    ...(papersOptional ? [] : ['pastPapers']),
  ];
  for (const key of requiredKeys) {
    if (!Array.isArray(snapshot?.[key])) throw fail(`Catalog field ${key} must be an array`);
  }
  const labelIds = new Map();
  const duplicateGradeIds = [];
  const grades = Array.isArray(snapshot?.grades) ? snapshot.grades.flatMap((grade, index) => {
    const label = cleanText(typeof grade === 'string' ? grade : grade.label, 'Grade label', 120);
    const normalized = normalizeGradeKey(label);
    const id = safeId((typeof grade === 'object' && grade.id) || `grade-${label.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}`, 'Grade ID');
    if (labelIds.has(normalized)) {
      if (id !== labelIds.get(normalized)) duplicateGradeIds.push(id);
      return [];
    }
    labelIds.set(normalized, id);
    return [{ id, label, sortOrder: Number.isInteger(grade.sortOrder) ? grade.sortOrder : index + 1 }];
  }) : [];

  const centerIds = new Set();
  const centerCodes = new Set();
  const onlineCenter = snapshot.centers.find((center) => center.code === ONLINE_CENTER_CODE || center.id === ONLINE_CENTER_ID);
  const submittedCenters = [
    ...snapshot.centers.filter((center) => !isOnlineCenter(center)),
    { ...DEFAULT_CENTER_CATALOG[0], id: onlineCenter?.id || DEFAULT_CENTER_CATALOG[0].id },
  ];
  const centers = submittedCenters.map((center) => {
    const id = safeId(center.id, 'Exam center ID');
    const code = center.id === ONLINE_CENTER_ID ? ONLINE_CENTER_CODE : cleanText(center.code, 'Exam center code', 3);
    const name = center.id === ONLINE_CENTER_ID ? DEFAULT_CENTER_CATALOG[0].name : cleanText(center.name, 'Exam center name', 255);
    if (!/^\d{3}$/.test(code)) throw fail('Exam center codes must contain exactly three digits');
    if (centerIds.has(id) || centerCodes.has(code)) throw fail('Exam center IDs and codes must be unique');
    centerIds.add(id); centerCodes.add(code);
    return { id, code, name, active: center.id === ONLINE_CENTER_ID || center.active !== false };
  });
  const competitionIds = new Set();
  const competitionShorts = new Set();
  const competitions = (snapshot.competitions || []).map((competition) => {
    const id = safeId(competition.id, 'Competition ID');
    const short = cleanText(competition.short || competition.name, 'Competition short name', 30);
    const name = cleanText(competition.name || competition.short, 'Competition name', 255);
    const subject = cleanText(competition.subject || 'Mathematics', 'Competition subject', 80);
    const shortKey = short.toLocaleLowerCase();
    if (competitionIds.has(id) || competitionShorts.has(shortKey)) throw fail('Competition IDs and short names must be unique');
    competitionIds.add(id); competitionShorts.add(shortKey);
    return { id, short, name, subject, active: competition.active !== false };
  });
  const hasPastPapers = Array.isArray(snapshot?.pastPapers);
  const papers = hasPastPapers ? snapshot.pastPapers.map((paper) => {
    const id = safeId(paper.id, 'Past paper ID');
    const name = String(paper.name || '').trim();
    const title = cleanText(paper.title || name.split(' — ')[0], 'Past paper title', 255);
    const detail = String(paper.detail ?? (name.includes(' — ') ? name.slice(name.indexOf(' — ') + 3) : '')).trim().slice(0, 255);
    const competitionId = getPastPaperCompetitionId(paper);
    const paperRoundType = normalizePaperRoundType(paper.paperRoundType ?? paper.paper_round_type) || null;
    const paperYear = normalizePaperYear(paper.paperYear ?? paper.paper_year);
    const group = String(paper.group || '').trim() || derivePastPaperGroupName(competitionId, competitions);
    const priceSatang = parsePriceToSatang(paper.price);
    if (priceSatang === null) throw fail(`Invalid price for past paper ${title}`);
    return {
      id,
      title,
      detail,
      group,
      competitionId,
      paperRoundType,
      paperYear,
      priceSatang,
      active: paper.active !== false,
    };
  }) : null;
  if (papers) {
    const paperIds = new Set();
    if (papers.some((paper) => paperIds.has(paper.id) || !paperIds.add(paper.id))) throw fail('Past paper IDs must be unique');
  }
  return { labelIds, duplicateGradeIds, grades, centers, competitions, papers };
}

/**
 * Persist general form-option catalog entries (centers, competitions, and optionally legacy pastPapers)
 * WITHOUT overwriting DB-managed competition grade sets, exam rounds, or payment accounts.
 */
export async function saveGeneralCatalogOptions(snapshot, actorId, revisionOptions = {}) {
  const { centers, competitions, papers } = normalizeGeneralCatalogSections(snapshot, { gradesOptional: true, papersOptional: true });
  const publicVisibilityInput = normalizePublicVisibilityInput(snapshot?.publicVisibility);
  const expectedRevision = revisionOptions.expectedRevision ?? parseCatalogRevision(snapshot?.expectedRevision ?? snapshot?.revision);
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, {
      expectedRevision,
      expectedRevisionSource: revisionOptions.expectedRevisionSource || 'body',
      requireRevision: revisionOptions.requireRevision === true,
      actorId,
    });
    const before = await catalogAuditSnapshot(client);

    await client.query("UPDATE exam_centers SET active=false WHERE code <> '500'");
    for (const center of centers) {
      await client.query(`INSERT INTO exam_centers(id,code,name,active) VALUES($1,$2,$3,$4)
        ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,active=excluded.active`, [center.id, center.code, center.name, center.active]);
    }
    const activePhysicalCenterIds = centers.filter((center) => center.active && center.code !== '500').map((center) => center.id);
    await client.query('DELETE FROM exam_round_centers WHERE NOT (center_id = ANY($1::text[]))', [activePhysicalCenterIds]);

    const existingCompetitions = await client.query('SELECT id,short_name,name,subject,active FROM competitions');
    const compById = new Map(existingCompetitions.rows.map((item) => [item.id, item]));
    if (Array.isArray(snapshot.competitions)) {
      await client.query('UPDATE competitions SET active=false');
      for (const competition of competitions) {
        await client.query(`INSERT INTO competitions(id,short_name,name,subject,active) VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(id) DO UPDATE SET short_name=excluded.short_name,name=excluded.name,subject=excluded.subject,active=excluded.active`,
        [competition.id, competition.short, competition.name, competition.subject, competition.active]);
        compById.set(competition.id, { short_name: competition.short, name: competition.name, subject: competition.subject, active: competition.active });
      }
    }

    if (papers) {
      await client.query('UPDATE past_papers SET active=false, archived=true, updated_at=now() WHERE archived=false');
      for (const paper of papers) {
        if (paper.competitionId && !compById.has(paper.competitionId)) throw fail(`Unknown competition for past paper ${paper.title}`);
        const needsReview = Boolean(!paper.competitionId || !paper.paperRoundType || !paper.paperYear);
        await client.query(
          `INSERT INTO past_papers(id,competition_id,paper_round_type,paper_year,group_name,title,detail,price_satang,active,archived,needs_review,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,now())
           ON CONFLICT(id) DO UPDATE SET
             competition_id=COALESCE(excluded.competition_id, past_papers.competition_id),
             paper_round_type=COALESCE(excluded.paper_round_type, past_papers.paper_round_type),
             paper_year=COALESCE(excluded.paper_year, past_papers.paper_year),
             group_name=excluded.group_name,
             title=excluded.title,
             detail=excluded.detail,
             price_satang=excluded.price_satang,
             active=excluded.active,
             archived=false,
             needs_review=(COALESCE(excluded.competition_id, past_papers.competition_id) IS NULL
               OR COALESCE(excluded.paper_round_type, past_papers.paper_round_type) IS NULL
               OR COALESCE(excluded.paper_year, past_papers.paper_year) IS NULL),
             updated_at=now()`,
          [paper.id, paper.competitionId, paper.paperRoundType, paper.paperYear, paper.group, paper.title, paper.detail, paper.priceSatang, paper.active, needsReview],
        );
      }
      await client.query('DELETE FROM past_paper_sale_items WHERE past_paper_id IN (SELECT id FROM past_papers WHERE archived=true OR active=false)');
    }

    if (publicVisibilityInput) {
      await persistPublicVisibilitySettings(client, publicVisibilityInput, actorId);
    }

    const after = await catalogAuditSnapshot(client);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
      VALUES($1,'catalog','options','options_replace',$2,$3)`, [actorId, before, after]);
    return loadCatalogWithClient(client);
  });
}

/**
 * Single-step yearly competition setup: prepares Heat + Final (+ Final X for BBB)
 * as Draft rounds, creating ONLY missing rounds while preserving existing ones.
 */
export async function createYearlyCompetitionRounds({ competitionId, year }, actorId, revisionOptions = {}) {
  const cleanCompetitionId = safeId(competitionId, 'Competition ID').toLowerCase();
  const requestedYear = cleanText(year, 'Academic year', 8);
  const displayYear = formatGregorianCompetitionYear(requestedYear);
  if (!ACADEMIC_YEAR_PATTERN.test(requestedYear) || Number(displayYear) >= 2400) {
    throw fail('กรอกปีการศึกษา ค.ศ. 4 หลัก เช่น 2027');
  }

  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const compRes = await client.query(
      `SELECT id, short_name, name, subject, active,
              past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids
       FROM competitions WHERE id=$1`,
      [cleanCompetitionId],
    );
    const comp = compRes.rows[0];
    if (!comp || comp.active === false) {
      throw fail(`ไม่พบรายการสอบที่เปิดใช้งาน: ${cleanCompetitionId}`, 404);
    }

    const expectedTypes = getExpectedYearlyRoundTypes(cleanCompetitionId);
    const buddhistYear = String(Number(displayYear) + 543);
    const legacyYear = formatGregorianCompetitionYear(buddhistYear) === displayYear ? buddhistYear : displayYear;
    const existingRes = await client.query(
      `SELECT id, year, round_type
       FROM exam_rounds
       WHERE competition_id=$1 AND year IN ($2, $3) AND active=true
       ORDER BY CASE round_type WHEN 'HEAT' THEN 0 WHEN 'FINAL' THEN 1 ELSE 2 END, (year=$2) DESC`,
      [cleanCompetitionId, displayYear, legacyYear],
    );
    // Keep new rounds linked to the stored year of the existing source round.
    const cleanYear = existingRes.rows[0]?.year || displayYear;
    const gradeIds = await resolveCompetitionGradeIds(client, cleanCompetitionId);
    if (!gradeIds.length) {
      throw fail(`ไม่พบชุดระดับชั้นในฐานข้อมูลสำหรับรายการ ${comp.name}`);
    }
    const centersRes = await client.query("SELECT id FROM exam_centers WHERE active=true AND code <> '500' ORDER BY code");
    const activePhysicalCenterIds = centersRes.rows.map((row) => row.id);

    const accentByComp = { bbb: 'coral', hkiso: 'violet', hkico: 'pink', timo: 'blue', hkimo: 'emerald' };
    const createdRoundIds = [];
    const existingRoundIds = [];

    for (const type of expectedTypes) {
      const existing = existingRes.rows.find((round) => round.round_type === type);
      if (existing) {
        existingRoundIds.push(existing.id);
        continue;
      }
      const slugType = type.toLowerCase().replace('_', '-');
      let roundId = `${cleanCompetitionId}-${slugType}-${cleanYear}`;
      const collision = await client.query('SELECT id FROM exam_rounds WHERE id=$1', [roundId]);
      if (collision.rowCount) {
        let suffix = 2;
        while ((await client.query('SELECT 1 FROM exam_rounds WHERE id=$1', [`${roundId}-${suffix}`])).rowCount) {
          suffix += 1;
        }
        roundId = `${roundId}-${suffix}`;
      }
      const roundLabel = type === 'HEAT' ? 'HEAT ROUND' : type === 'FINAL' ? 'FINAL ROUND' : 'FINAL X';
      await client.query(
        `INSERT INTO exam_rounds(
           id, competition_id, title, year, round_type,
           open_date, close_date, edit_close_date, exam_date,
           schedule_confirmed, manual_open_override, final_manually_closed, is_open,
           venue_name, accent, paper_price_satang, online_price_satang,
           final_package_prices, final_guest_price_satang, description,
           past_papers_configured, selected_past_paper_ids, excluded_past_paper_ids, active
         )
         VALUES($1,$2,$3,$4,$5,NULL,NULL,NULL,NULL,false,false,false,false,NULL,$6,$7,$8,NULL,NULL,$9,$10,$11::jsonb,$12::jsonb,true)`,
        [
          roundId,
          cleanCompetitionId,
          comp.name,
          cleanYear,
          type,
          accentByComp[cleanCompetitionId] || 'blue',
          type === 'HEAT' ? 75500 : 0,
          type === 'HEAT' ? 65500 : 0,
          `${comp.name} · ${roundLabel} · ปีการศึกษา ${displayYear}`,
          false,
          null,
          '[]',
        ],
      );
      for (const gradeId of gradeIds) {
        await client.query('INSERT INTO exam_round_grades(exam_round_id, grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [roundId, gradeId]);
      }
      if (type === 'HEAT') {
        for (const centerId of activePhysicalCenterIds) {
          await client.query('INSERT INTO exam_round_centers(exam_round_id, center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [roundId, centerId]);
        }
      }
      createdRoundIds.push(roundId);
      await client.query(
        `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
         VALUES($1,'exam_round',$2,'create_yearly_draft',$3)`,
        [actorId, roundId, { id: roundId, competitionId: cleanCompetitionId, year: cleanYear, roundType: type, scheduleConfirmed: false }],
      );
    }

    const catalog = await loadCatalogWithClient(client);
    return {
      competitionId: cleanCompetitionId,
      year: cleanYear,
      createdRoundIds,
      existingRoundIds,
      exams: catalog.exams,
      revision: catalog.revision,
    };
  });
}

/** Create one or more new exam rounds independently of general catalog or payment account snapshots. */
export async function createExamRounds(examsInput, actorId, revisionOptions = {}) {
  if (!Array.isArray(examsInput) || !examsInput.length || examsInput.length > 20) {
    throw fail('At least one exam round is required');
  }
  const isoDate = (value, label) => {
    if (value == null || value === '') return null;
    const dateValue = String(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || Number.isNaN(Date.parse(`${dateValue}T00:00:00Z`))) throw fail(`${label} must be a valid date`);
    return dateValue;
  };
  const timeValue = (value, label) => {
    if (value == null || value === '') return null;
    const timeText = String(value);
    if (!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(timeText)) throw fail(`${label} must be a valid time`);
    return timeText.length === 5 ? `${timeText}:00` : timeText;
  };
  const price = (value, label) => {
    const amount = Number(value);
    if (!Number.isSafeInteger(Math.round(amount * 100)) || amount < 0) throw fail(`${label} must be a non-negative amount`);
    return Math.round(amount * 100);
  };

  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const centersResult = await client.query("SELECT id FROM exam_centers WHERE active=true AND code <> '500'");
    const activeCenterIds = new Set(centersResult.rows.map((row) => row.id));
    const compResult = await client.query('SELECT id FROM competitions');
    const knownComps = new Set(compResult.rows.map((row) => row.id));
    const compShort = (id) => ({ bbb: 'BBB', hkimo: 'HKIMO', hkiso: 'HKISO', hkico: 'HKICO', timo: 'TIMO' }[id] || id.toUpperCase().slice(0, 30));
    const todayResult = await client.query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today");
    const today = String(todayResult.rows[0].today).slice(0, 10);

    for (const exam of examsInput) {
      const id = safeId(exam.id, 'Exam round ID');
      const competitionId = safeId(exam.competitionId, 'Competition ID');
      const title = cleanText(exam.title, 'Exam title', 255);
      const year = cleanText(exam.year, 'Academic year', 8);
      const type = roundType(exam);
      if (!['HEAT', 'FINAL', 'FINAL_X'].includes(type)) throw fail(`Unsupported exam round type: ${type}`);
      if (type === 'FINAL_X' && competitionId !== 'bbb') throw fail('Final X เปิดให้เฉพาะ BBB');

      if (!knownComps.has(competitionId)) {
        const subject = /iso/i.test(competitionId) ? 'Science' : /ico/i.test(competitionId) ? 'Computer' : 'Mathematics';
        await client.query('INSERT INTO competitions(id,short_name,name,subject,active) VALUES($1,$2,$3,$4,true) ON CONFLICT(id) DO NOTHING', [competitionId, compShort(competitionId), title, subject]);
        knownComps.add(competitionId);
      }

      // Always bind DB-managed competition grade set automatically
      const selectedGrades = await resolveCompetitionGradeIds(client, competitionId);

      const selectedCenters = type === 'HEAT'
        ? [...new Set(exam.centerIds || [])]
            .map((centerId) => safeId(centerId, 'Exam center ID'))
            .filter((centerId) => centerId !== ONLINE_CENTER_ID)
        : [];
      if (selectedCenters.some((centerId) => !activeCenterIds.has(centerId))) {
        throw fail(`Unknown or inactive exam center selected for ${title}`);
      }
      const openDate = isoDate(exam.openDate, 'Opening date');
      const closeDate = isoDate(exam.closeDate, 'Registration close date');
      if (openDate && closeDate && openDate > closeDate) throw fail(`Opening date must be on or before the registration close date for ${title}`);
      const logo = String(exam.logoDataUrl || '');
      if (logo && (!/^data:image\/(png|jpeg|webp);base64,/.test(logo) || logo.length > 7_000_000)) {
        throw fail(`Logo for ${title} must be PNG/JPG/WEBP and no larger than 5 MB`);
      }
      const scheduleConfirmed = exam.scheduleConfirmed !== undefined
        ? Boolean(exam.scheduleConfirmed)
        : Boolean(openDate && closeDate);
      const manualOpenOverride = Boolean(exam.manualOpenOverride);
      const finalManuallyClosed = exam.finalManuallyClosed !== undefined ? Boolean(exam.finalManuallyClosed) : false;
      const sourcePublished = await hasSourceResultsPublished(client, competitionId, year, type);
      const venueName = type === 'HEAT' ? null : (String(exam.venueName || '').trim().slice(0, 255) || null);
      const finalPrices = finalPackagePriceColumns(competitionId, type, exam, {
        requireAtLeastOne: Boolean(exam.scheduleConfirmed !== false),
        requireStudentPackage: Boolean(scheduleConfirmed && !finalManuallyClosed),
      });
      const lifecycle = computeRoundLifecycle({
        competitionId, year, roundType: type, openDate: openDate || '', closeDate: closeDate || '',
        examDate: isoDate(exam.examDate, 'Exam date') || '', scheduleConfirmed, manualOpenOverride,
        finalManuallyClosed, venueName, centerIds: selectedCenters,
        prices: exam.prices || { paperBased: 0, onlineExam: 0 },
        packagePrices: finalPrices.hasPricingUpdate ? finalPrices.normalized.packagePrices : exam.packagePrices,
        guestPrice: finalPrices.hasPricingUpdate ? finalPrices.normalized.guestPrice : exam.guestPrice,
        sourceResultsPublished: sourcePublished,
      }, { today });

      const existing = await client.query('SELECT id FROM exam_rounds WHERE id=$1', [id]);
      if (existing.rowCount) throw fail(`Exam round already exists: ${id}`, 409);

      await client.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,exam_date,exam_start_time,exam_end_time,final_confirm_close_date,schedule_confirmed,manual_open_override,final_manually_closed,is_open,venue_name,accent,logo_data_url,paper_price_satang,online_price_satang,description,final_package_prices,final_guest_price_satang,active)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,true)`, [
        id, competitionId, title, year, type, openDate, closeDate,
        isoDate(exam.editCloseDate, 'Edit close date'), isoDate(exam.examDate, 'Exam date'),
        timeValue(exam.examStartTime, 'Exam start time'), timeValue(exam.examEndTime, 'Exam end time'),
        type === 'FINAL' ? closeDate : isoDate(exam.finalConfirmCloseDate, 'Final confirmation close date'),
        scheduleConfirmed, manualOpenOverride, finalManuallyClosed, lifecycle.isOpen, venueName,
        String(exam.accent || '').slice(0, 40) || null, logo || null,
        price(exam.prices?.paperBased ?? 0, 'Paper-Based price'), price(exam.prices?.onlineExam ?? 0, 'Online Exam price'),
        String(exam.description || '').slice(0, 1000), finalPrices.packagePrices ?? null, finalPrices.guestPrice ?? null,
      ]);
      for (const gradeId of selectedGrades) await client.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, gradeId]);
      for (const centerId of selectedCenters) await client.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, centerId]);
      await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,after_data)
        VALUES($1,'exam_round',$2,'create',$3)`, [actorId, id, { id, competitionId, title, year, roundType: type, scheduleConfirmed }]);
    }
    const catalog = await loadCatalogWithClient(client);
    return { exams: catalog.exams, revision: catalog.revision };
  });
}

async function catalogAuditSnapshot(client) {
  const result = await client.query(`SELECT jsonb_build_object(
    'rounds',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'competitionId',competition_id,'title',title,'year',year,'roundType',round_type,'openDate',open_date,'closeDate',close_date,'editCloseDate',edit_close_date,'examDate',exam_date,'scheduleConfirmed',schedule_confirmed,'manualOpenOverride',manual_open_override,'finalManuallyClosed',final_manually_closed,'venueName',venue_name,'isOpen',is_open,'active',active,'paperPriceSatang',paper_price_satang,'onlinePriceSatang',online_price_satang,'packagePrices',final_package_prices,'guestPriceSatang',final_guest_price_satang,'pastPapersConfigured',past_papers_configured,'selectedPastPaperIds',selected_past_paper_ids,'excludedPastPaperIds',excluded_past_paper_ids) ORDER BY id),'[]'::jsonb) FROM exam_rounds),
    'grades',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'sortOrder',sort_order,'active',active) ORDER BY sort_order,id),'[]'::jsonb) FROM grade_catalog),
    'centers',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,'active',active) ORDER BY code),'[]'::jsonb) FROM exam_centers),
    'pastPapers',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'competitionId',competition_id,'paperRoundType',paper_round_type,'paperYear',paper_year,'group',group_name,'title',title,'detail',detail,'priceSatang',price_satang,'active',active,'archived',archived,'needsReview',needs_review) ORDER BY id),'[]'::jsonb) FROM past_papers),
    'paymentAccounts',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'bankName',bank_name,'accountName',account_name,'accountLast4',right(regexp_replace(account_number,'[^0-9]','','g'),4),'category',category,'showInForm',show_in_form,'showInHeatForm',show_in_heat_form,'showInFinalForm',show_in_final_form,'active',active) ORDER BY id),'[]'::jsonb) FROM payment_accounts),
    'competitions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'short',short_name,'name',name,'subject',subject,'active',active,'pastPapersConfigured',past_papers_configured,'selectedPastPaperIds',selected_past_paper_ids,'excludedPastPaperIds',excluded_past_paper_ids) ORDER BY id),'[]'::jsonb) FROM competitions),
    'publicVisibility',coalesce((SELECT jsonb_build_object('resultsYears',results_years,'statusYears',status_years,'finalYears',final_years) FROM public_visibility_settings WHERE singleton=true), jsonb_build_object('resultsYears',NULL,'statusYears',NULL,'finalYears',NULL))
  ) AS snapshot`);
  return result.rows[0].snapshot;
}

/** Persist the current admin-edited catalog atomically; referenced rows are archived, never hard-deleted. */
export async function saveCatalogSnapshot(snapshot, actorId, revisionOptions = {}) {
  for (const key of ['exams', 'grades', 'centers', 'paymentAccounts']) {
    if (!Array.isArray(snapshot?.[key])) throw fail(`Catalog field ${key} must be an array`);
  }
  if (snapshot?.pastPapers !== undefined && !Array.isArray(snapshot.pastPapers)) {
    throw fail('Catalog field pastPapers must be an array');
  }
  const publicVisibilityInput = normalizePublicVisibilityInput(snapshot?.publicVisibility);
  const expectedRevision = revisionOptions.expectedRevision ?? parseCatalogRevision(snapshot?.expectedRevision ?? snapshot?.revision);
  const { labelIds, duplicateGradeIds, grades, centers, competitions, papers } = normalizeGeneralCatalogSections(snapshot, { papersOptional: true });
  const roundIds = new Set();
  const onlineCenterIds = new Set(centers.filter((center) => center.code === '500').map((center) => center.id));
  const exams = snapshot.exams.map((exam) => {
    const id = safeId(exam.id, 'Exam round ID');
    const competitionId = safeId(exam.competitionId, 'Competition ID');
    const title = cleanText(exam.title, 'Exam title', 255);
    const year = cleanText(exam.year, 'Academic year', 8);
    const type = roundType(exam);
    if (!['HEAT', 'FINAL', 'FINAL_X'].includes(type)) throw fail(`Unsupported exam round type: ${type}`);
    if (type === 'FINAL_X' && competitionId !== 'bbb') throw fail('Final X เปิดให้เฉพาะ BBB');
    if (roundIds.has(id)) throw fail(`Duplicate exam round: ${id}`);
    if (exam.isOpen && !Array.isArray(exam.gradeOptions ?? []) || exam.isOpen && !(exam.gradeOptions || []).length) throw fail(`Open round ${title} requires at least one grade`);
    const selectedGrades = [...new Set((exam.gradeOptions || []).map((label) => {
      const found = labelIds.get(normalizeGradeKey(label));
      if (!found) throw fail(`Unknown grade selected for ${title}: ${label}`);
      return found;
    }))];
    const selectedCenters = [...new Set(exam.centerIds || [])]
      .map((centerId) => safeId(centerId, 'Exam center ID'))
      .filter((centerId) => !onlineCenterIds.has(centerId));
    if (selectedCenters.some((centerId) => !centers.some((center) => center.id === centerId && center.active && center.code !== '500'))) throw fail(`Unknown or inactive exam center selected for ${title}`);
    const price = (value, label) => {
      const amount = Number(value);
      if (!Number.isSafeInteger(Math.round(amount * 100)) || amount < 0) throw fail(`${label} must be a non-negative amount`);
      return Math.round(amount * 100);
    };
    const isoDate = (value, label) => {
      if (value == null || value === '') return null;
      const dateValue = String(value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || Number.isNaN(Date.parse(`${dateValue}T00:00:00Z`))) throw fail(`${label} must be a valid date`);
      return dateValue;
    };
    const timeValue = (value, label) => {
      if (value == null || value === '') return null;
      const timeText = String(value);
      if (!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(timeText)) throw fail(`${label} must be a valid time`);
      return timeText.length === 5 ? `${timeText}:00` : timeText;
    };
    const logo = String(exam.logoDataUrl || '');
    if (logo && (!/^data:image\/(png|jpeg|webp);base64,/.test(logo) || logo.length > 7_000_000)) throw fail(`Logo for ${title} must be PNG/JPG/WEBP and no larger than 5 MB`);
    const openDate = isoDate(exam.openDate, 'Opening date');
    const closeDate = isoDate(exam.closeDate, 'Registration close date');
    if (openDate && closeDate && openDate > closeDate) throw fail(`Opening date must be on or before the registration close date for ${title}`);
    roundIds.add(id);
    const scheduleConfirmed = exam.scheduleConfirmed !== undefined ? Boolean(exam.scheduleConfirmed) : Boolean(openDate && closeDate);
    return {
      id, competitionId, title, year, type,
      finalPrices: finalPackagePriceColumns(competitionId, type, exam, {
        requireAtLeastOne: scheduleConfirmed,
        requireStudentPackage: false,
      }),
      openDate, closeDate,
      editCloseDate: isoDate(exam.editCloseDate, 'Edit close date'), examDate: isoDate(exam.examDate, 'Exam date'),
      finalConfirmCloseDate: type === 'FINAL' ? isoDate(exam.closeDate, 'Registration close date') : isoDate(exam.finalConfirmCloseDate, 'Final confirmation close date'),
      examStartTime: timeValue(exam.examStartTime, 'Exam start time'), examEndTime: timeValue(exam.examEndTime, 'Exam end time'),
      scheduleConfirmed,
      manualOpenOverride: Boolean(exam.manualOpenOverride),
      finalManuallyClosed: Boolean(exam.finalManuallyClosed),
      venueName: type === 'HEAT' ? null : (String(exam.venueName || '').trim().slice(0, 255) || null),
      isOpen: Boolean(exam.isOpen), accent: String(exam.accent || '').slice(0, 40) || null,
      description: String(exam.description || '').slice(0, 1000), logo, paperPrice: price(exam.prices?.paperBased ?? 0, 'Paper-Based price'),
      onlinePrice: price(exam.prices?.onlineExam ?? 0, 'Online Exam price'), gradeIds: selectedGrades, centerIds: selectedCenters,
    };
  });
  const accounts = normalizePaymentAccounts(snapshot.paymentAccounts);

  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, {
      expectedRevision,
      expectedRevisionSource: revisionOptions.expectedRevisionSource || 'body',
      requireRevision: revisionOptions.requireRevision === true,
      actorId,
    });
    if (duplicateGradeIds.length) {
      const referencedDuplicates = await client.query('SELECT DISTINCT grade_id FROM application_items WHERE grade_id=ANY($1::text[])', [duplicateGradeIds]);
      if (referencedDuplicates.rowCount) throw fail('Cannot merge duplicate grades that are used by existing applications');
    }
    const before = await catalogAuditSnapshot(client);
    const todayResult = await client.query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today");
    const today = String(todayResult.rows[0].today).slice(0, 10);
    const missingOpenRoundGrades = exams.find((exam) => !exam.finalManuallyClosed && exam.openDate && exam.closeDate
      && exam.openDate <= today && today <= exam.closeDate && !exam.gradeIds.length);
    if (missingOpenRoundGrades) throw fail(`Open round ${missingOpenRoundGrades.title} requires at least one grade`);

    await client.query('UPDATE grade_catalog SET active=false WHERE id NOT IN (SELECT grade_id FROM competition_grade_sets)');
    for (const grade of grades) {
      await client.query(`INSERT INTO grade_catalog(id,label,sort_order,active) VALUES($1,$2,$3,true)
        ON CONFLICT(id) DO UPDATE SET label=excluded.label,sort_order=excluded.sort_order,active=true`, [grade.id, grade.label, grade.sortOrder]);
    }

    await client.query("UPDATE exam_centers SET active=false WHERE code <> '500'");
    for (const center of centers) {
      await client.query(`INSERT INTO exam_centers(id,code,name,active) VALUES($1,$2,$3,$4)
        ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,active=excluded.active`, [center.id, center.code, center.name, center.active]);
    }

    const existingCompetitions = await client.query('SELECT id,short_name,name,subject,active FROM competitions');
    const compById = new Map(existingCompetitions.rows.map((item) => [item.id, item]));
    const normalizedCompetitions = new Map(competitions.map((item) => [item.id, item]));
    const compShort = (id) => ({ bbb: 'BBB', hkimo: 'HKIMO', hkiso: 'HKISO', hkico: 'HKICO', timo: 'TIMO' }[id] || id.toUpperCase().slice(0, 30));
    for (const exam of exams) {
      if (normalizedCompetitions.has(exam.competitionId)) continue;
      const prior = compById.get(exam.competitionId);
      normalizedCompetitions.set(exam.competitionId, {
        id: exam.competitionId, short: prior?.short_name || compShort(exam.competitionId),
        name: prior?.name || exam.title,
        subject: prior?.subject || (/iso/i.test(exam.competitionId) ? 'Science' : /ico/i.test(exam.competitionId) ? 'Computer' : 'Mathematics'),
        active: true,
      });
    }
    if (Array.isArray(snapshot.competitions)) await client.query('UPDATE competitions SET active=false');
    for (const competition of normalizedCompetitions.values()) {
      await client.query(`INSERT INTO competitions(id,short_name,name,subject,active) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(id) DO UPDATE SET short_name=excluded.short_name,name=excluded.name,subject=excluded.subject,active=excluded.active`,
      [competition.id, competition.short, competition.name, competition.subject, competition.active]);
      compById.set(competition.id, { short_name: competition.short, name: competition.name, subject: competition.subject, active: competition.active });
    }
    for (const exam of exams) {
      const prior = compById.get(exam.competitionId);
      const subject = prior?.subject || (/iso/i.test(exam.competitionId) ? 'Science' : /ico/i.test(exam.competitionId) ? 'Computer' : 'Mathematics');
      if (!prior) {
        await client.query('INSERT INTO competitions(id,short_name,name,subject,active) VALUES($1,$2,$3,$4,true)', [exam.competitionId, compShort(exam.competitionId), exam.title, subject]);
      }
    }
    await client.query('UPDATE exam_rounds SET active=false,is_open=false,updated_at=now() WHERE active');
    if (papers) {
      await client.query('UPDATE past_papers SET active=false, archived=true, updated_at=now() WHERE archived=false');
      for (const paper of papers) {
        if (paper.competitionId && !compById.has(paper.competitionId) && !exams.some((exam) => exam.competitionId === paper.competitionId)) throw fail(`Unknown competition for past paper ${paper.title}`);
        const needsReview = Boolean(!paper.competitionId || !paper.paperRoundType || !paper.paperYear);
        await client.query(
          `INSERT INTO past_papers(id,competition_id,paper_round_type,paper_year,group_name,title,detail,price_satang,active,archived,needs_review,updated_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,false,$10,now())
           ON CONFLICT(id) DO UPDATE SET
             competition_id=COALESCE(excluded.competition_id, past_papers.competition_id),
             paper_round_type=COALESCE(excluded.paper_round_type, past_papers.paper_round_type),
             paper_year=COALESCE(excluded.paper_year, past_papers.paper_year),
             group_name=excluded.group_name,
             title=excluded.title,
             detail=excluded.detail,
             price_satang=excluded.price_satang,
             active=excluded.active,
             archived=false,
             needs_review=(COALESCE(excluded.competition_id, past_papers.competition_id) IS NULL
               OR COALESCE(excluded.paper_round_type, past_papers.paper_round_type) IS NULL
               OR COALESCE(excluded.paper_year, past_papers.paper_year) IS NULL),
             updated_at=now()`,
          [paper.id, paper.competitionId, paper.paperRoundType, paper.paperYear, paper.group, paper.title, paper.detail, paper.priceSatang, paper.active, needsReview],
        );
      }
      await client.query('DELETE FROM past_paper_sale_items WHERE past_paper_id IN (SELECT id FROM past_papers WHERE archived=true OR active=false)');
    }
    for (const exam of exams) {
      await client.query(`INSERT INTO exam_rounds(id,competition_id,title,year,round_type,open_date,close_date,edit_close_date,exam_date,exam_start_time,exam_end_time,final_confirm_close_date,schedule_confirmed,manual_open_override,final_manually_closed,is_open,venue_name,accent,logo_data_url,paper_price_satang,online_price_satang,description,final_package_prices,final_guest_price_satang,active)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,true)
        ON CONFLICT(id) DO UPDATE SET competition_id=excluded.competition_id,title=excluded.title,year=excluded.year,round_type=excluded.round_type,
        open_date=excluded.open_date,close_date=excluded.close_date,edit_close_date=excluded.edit_close_date,exam_date=excluded.exam_date,
        exam_start_time=excluded.exam_start_time,exam_end_time=excluded.exam_end_time,final_confirm_close_date=excluded.final_confirm_close_date,
        schedule_confirmed=excluded.schedule_confirmed,manual_open_override=excluded.manual_open_override,
        final_manually_closed=excluded.final_manually_closed,is_open=excluded.is_open,venue_name=coalesce(excluded.venue_name,exam_rounds.venue_name),
        accent=excluded.accent,logo_data_url=excluded.logo_data_url,
        paper_price_satang=excluded.paper_price_satang,online_price_satang=excluded.online_price_satang,description=excluded.description,
        final_package_prices=CASE WHEN $25 THEN excluded.final_package_prices ELSE exam_rounds.final_package_prices END,
        final_guest_price_satang=CASE WHEN $25 THEN excluded.final_guest_price_satang ELSE exam_rounds.final_guest_price_satang END,
        active=true,updated_at=now()`,
      [exam.id, exam.competitionId, exam.title, exam.year, exam.type, exam.openDate, exam.closeDate, exam.editCloseDate, exam.examDate,
        exam.examStartTime, exam.examEndTime, exam.finalConfirmCloseDate, exam.scheduleConfirmed, exam.manualOpenOverride, exam.finalManuallyClosed,
        Boolean(exam.scheduleConfirmed && exam.openDate && exam.closeDate && exam.openDate <= today && today <= exam.closeDate && !exam.finalManuallyClosed),
        exam.venueName, exam.accent, exam.logo || null,
        exam.paperPrice, exam.onlinePrice, exam.description,
        exam.finalPrices.hasPricingUpdate ? exam.finalPrices.packagePrices : null,
        exam.finalPrices.hasPricingUpdate ? exam.finalPrices.guestPrice : null,
        Boolean(exam.finalPrices.hasPricingUpdate)]);
      await client.query('DELETE FROM exam_round_grades WHERE exam_round_id=$1', [exam.id]);
      for (const gradeId of exam.gradeIds) await client.query('INSERT INTO exam_round_grades(exam_round_id,grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [exam.id, gradeId]);
      await client.query('DELETE FROM exam_round_centers WHERE exam_round_id=$1', [exam.id]);
      for (const centerId of exam.centerIds) await client.query('INSERT INTO exam_round_centers(exam_round_id,center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [exam.id, centerId]);
    }

    await client.query('UPDATE payment_accounts SET active=false');
    for (const account of accounts) {
      await client.query(
        `INSERT INTO payment_accounts(id,bank_name,account_name,account_number,category,show_in_form,show_in_heat_form,show_in_final_form,active)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT(id) DO UPDATE SET
           bank_name=excluded.bank_name,
           account_name=excluded.account_name,
           account_number=excluded.account_number,
           category=excluded.category,
           show_in_form=excluded.show_in_form,
           show_in_heat_form=excluded.show_in_heat_form,
           show_in_final_form=excluded.show_in_final_form,
           active=excluded.active`,
        [account.id, account.bankName, account.accountName, account.accountNumber, account.category, account.showInForm, account.showInHeatForm, account.showInFinalForm, account.active],
      );
    }

    if (publicVisibilityInput) {
      await persistPublicVisibilitySettings(client, publicVisibilityInput, actorId);
    }

    const after = await catalogAuditSnapshot(client);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data)
      VALUES($1,'catalog','all','replace',$2,$3)`, [actorId, before, after]);
    return loadCatalogWithClient(client);
  });
}

export async function deleteUnusedCenter(id, actorId, revisionOptions = {}) {
  return transaction(async (client) => {
    const revision = await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const { rows: [center] } = await client.query('SELECT * FROM exam_centers WHERE id=$1 FOR UPDATE', [id]);
    if (!center) throw fail('ไม่พบศูนย์สอบ', 404);
    if (isOnlineCenter(center) || id === 'center-final-overseas') {
      throw fail('ลบศูนย์สอบของระบบไม่ได้', 409);
    }

    const { rows: [references] } = await client.query(
      `SELECT EXISTS (SELECT 1 FROM exam_round_centers WHERE center_id=$1)
           OR EXISTS (SELECT 1 FROM application_items WHERE center_id=$1)
           OR EXISTS (SELECT 1 FROM application_item_exam_number_history WHERE center_id=$1) AS in_use`,
      [id],
    );
    if (references.in_use) {
      throw Object.assign(fail('ลบไม่ได้ เพราะมีรอบสอบหรือข้อมูลผู้สมัครอ้างอิงศูนย์นี้', 409), { code: 'CENTER_IN_USE' });
    }

    await client.query('DELETE FROM exam_centers WHERE id=$1', [id]);
    await client.query(`INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data)
      VALUES($1,'exam_center',$2,'delete',$3)`, [actorId, id, center]);
    return { ok: true, revision };
  });
}

export async function archiveExamRound(id, actorId, revisionOptions = {}) {
  return transaction(async (client) => {
    const nextRevision = await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const prior = await client.query('SELECT * FROM exam_rounds WHERE id=$1 AND active=true FOR UPDATE', [id]);
    if (!prior.rowCount) return false;
    await client.query('UPDATE exam_rounds SET active=false,is_open=false,updated_at=now() WHERE id=$1', [id]);
    await client.query('INSERT INTO audit_logs(actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,$2,$3,$4,$5,$6)', [actorId, 'exam_round', id, 'archive', prior.rows[0], { active: false, is_open: false }]);
    return { archived: true, revision: nextRevision };
  });
}

export async function updateExamRound(id, patch, actorId, revisionOptions = {}) {
  const allowed = {
    title: 'title',
    openDate: 'open_date',
    closeDate: 'close_date',
    editCloseDate: 'edit_close_date',
    examDate: 'exam_date',
    examStartTime: 'exam_start_time',
    examEndTime: 'exam_end_time',
    accent: 'accent',
    description: 'description',
    venueName: 'venue_name',
  };
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const prior = await client.query('SELECT * FROM exam_rounds WHERE id=$1 FOR UPDATE', [id]);
    if (!prior.rowCount) return null;
    const roundBefore = prior.rows[0];
    const dateResult = await client.query("SELECT (now() AT TIME ZONE 'Asia/Bangkok')::date AS today");
    const today = String(dateResult.rows[0].today).slice(0, 10);
    const action = patch.action ? String(patch.action).trim() : '';

    const patchedDate = (key, original) => {
      if (Object.hasOwn(patch, key)) return patch[key] || '';
      if (key === 'closeDate' && roundBefore.round_type === 'FINAL' && Object.hasOwn(patch, 'finalConfirmCloseDate')) return patch.finalConfirmCloseDate || '';
      return date(original);
    };

    const nextOpenDate = patchedDate('openDate', roundBefore.open_date);
    const nextCloseDate = patchedDate('closeDate', roundBefore.close_date);
    const nextExamDate = patchedDate('examDate', roundBefore.exam_date);
    if (nextOpenDate && nextCloseDate && nextOpenDate > nextCloseDate) {
      throw fail('วันเริ่มรับสมัครต้องไม่อยู่หลังวันปิดรับสมัคร', 400);
    }

    const nextVenueName = roundBefore.round_type === 'HEAT'
      ? null
      : (Object.hasOwn(patch, 'venueName') ? String(patch.venueName || '').trim().slice(0, 255) : String(roundBefore.venue_name || '').trim());

    const existingCentersRes = await client.query("SELECT rc.center_id FROM exam_round_centers rc JOIN exam_centers ec ON ec.id=rc.center_id WHERE rc.exam_round_id=$1 AND ec.code <> '500'", [id]);
    const nextCenterIds = roundBefore.round_type === 'HEAT'
      ? (Array.isArray(patch.centerIds) ? patch.centerIds : existingCentersRes.rows.map((r) => r.center_id))
      : [];

    if (Array.isArray(patch.centerIds) && roundBefore.round_type === 'HEAT') {
      const found = await client.query("SELECT id FROM exam_centers WHERE id=ANY($1::text[]) AND active=true AND code <> '500'", [patch.centerIds]);
      if (found.rowCount !== patch.centerIds.length) throw fail('Unknown or inactive exam center', 400);
    }

    const nextPaperPrice = Object.hasOwn(patch, 'prices') && patch.prices?.paperBased !== undefined
      ? Number(patch.prices.paperBased)
      : Number(roundBefore.paper_price_satang) / 100;
    const nextOnlinePrice = Object.hasOwn(patch, 'prices') && patch.prices?.onlineExam !== undefined
      ? Number(patch.prices.onlineExam)
      : Number(roundBefore.online_price_satang) / 100;

    const existingPkgFields = finalPackageCatalogFields(roundBefore);
    const hasFinalPricingPatch = roundBefore.round_type !== 'HEAT' && (Object.hasOwn(patch, 'packagePrices') || Object.hasOwn(patch, 'guestPrice'));
    const parsedFinalPrices = hasFinalPricingPatch
      ? finalPackagePriceColumns(roundBefore.competition_id, roundBefore.round_type, patch, {
        existing: existingPkgFields,
        requireAtLeastOne: true,
        requireStudentPackage: false,
      })
      : { hasPricingUpdate: false };
    const nextPackagePrices = parsedFinalPrices.hasPricingUpdate ? parsedFinalPrices.normalized.packagePrices : existingPkgFields.packagePrices;
    const nextGuestPrice = parsedFinalPrices.hasPricingUpdate ? parsedFinalPrices.normalized.guestPrice : existingPkgFields.guestPrice;

    const sourcePublished = await hasSourceResultsPublished(client, roundBefore.competition_id, roundBefore.year, roundBefore.round_type);

    let nextScheduleConfirmed = Object.hasOwn(patch, 'scheduleConfirmed')
      ? Boolean(patch.scheduleConfirmed)
      : Boolean(roundBefore.schedule_confirmed);
    let nextManualOpenOverride = Object.hasOwn(patch, 'manualOpenOverride')
      ? Boolean(patch.manualOpenOverride)
      : Boolean(roundBefore.manual_open_override);
    let nextManualClosed = Object.hasOwn(patch, 'manualClosed')
      ? Boolean(patch.manualClosed)
      : Object.hasOwn(patch, 'finalManuallyClosed')
        ? Boolean(patch.finalManuallyClosed)
        : Object.hasOwn(patch, 'isOpen')
          ? !patch.isOpen
          : Boolean(roundBefore.final_manually_closed);

    const candidateForValidation = {
      competitionId: roundBefore.competition_id,
      year: roundBefore.year,
      roundType: roundBefore.round_type,
      openDate: nextOpenDate,
      closeDate: nextCloseDate,
      examDate: nextExamDate,
      centerIds: nextCenterIds,
      venueName: nextVenueName,
      prices: { paperBased: nextPaperPrice, onlineExam: nextOnlinePrice },
      packagePrices: nextPackagePrices,
      guestPrice: nextGuestPrice,
      sourceResultsPublished: sourcePublished,
    };

    if (action === 'save_draft') {
      nextScheduleConfirmed = false;
      nextManualOpenOverride = false;
      nextManualClosed = false;
    } else if (action === 'confirm_schedule') {
      const configBlockers = getRoundConfigBlockers(candidateForValidation);
      if (configBlockers.length) throw fail(configBlockers[0], 400);
      nextScheduleConfirmed = true;
      nextManualClosed = false;
      if (nextOpenDate > today) nextManualOpenOverride = false;
    } else if (action === 'open_now') {
      const configBlockers = getRoundConfigBlockers(candidateForValidation);
      if (configBlockers.length) throw fail(configBlockers[0], 400);
      if (!sourcePublished) {
        throw fail(roundBefore.round_type === 'FINAL_X' ? 'รอประกาศผล Final ก่อนเปิดรับสมัคร' : 'รอประกาศผล Heat ก่อนเปิดรับสมัคร', 409);
      }
      if (nextCloseDate && today > nextCloseDate) {
        throw fail('วันปิดรับสมัครผ่านไปแล้ว กรุณาตั้งวันปิดรับสมัครใหม่ก่อนเปิดรับ', 409);
      }
      nextScheduleConfirmed = true;
      nextManualOpenOverride = true;
      nextManualClosed = false;
    } else if (action === 'close_now') {
      nextManualClosed = true;
      nextManualOpenOverride = false;
    } else if (action === 'reopen') {
      if (!nextCloseDate || nextCloseDate < today) {
        throw fail('กรุณากำหนดวันปิดรับสมัครใหม่ตั้งแต่วันนี้เป็นต้นไปก่อนเปิดรับสมัครต่อ', 400);
      }
      if (!sourcePublished) {
        throw fail(roundBefore.round_type === 'FINAL_X' ? 'รอประกาศผล Final ก่อนเปิดรับสมัคร' : 'รอประกาศผล Heat ก่อนเปิดรับสมัคร', 409);
      }
      const configBlockers = getRoundConfigBlockers(candidateForValidation);
      if (configBlockers.length) throw fail(configBlockers[0], 400);
      nextScheduleConfirmed = true;
      nextManualClosed = false;
      nextManualOpenOverride = Boolean(nextOpenDate && today < nextOpenDate);
    } else if (Object.hasOwn(patch, 'manualClosed') || Object.hasOwn(patch, 'finalManuallyClosed') || Object.hasOwn(patch, 'isOpen')) {
      if (nextManualClosed === false) {
        if (!nextOpenDate || !nextCloseDate || today < nextOpenDate || today > nextCloseDate) {
          throw fail('เปิดรับสมัครได้เฉพาะภายในช่วงวันที่กำหนด', 409);
        }
        if (!sourcePublished) {
          throw fail(roundBefore.round_type === 'FINAL_X' ? 'รอประกาศผล Final ก่อนเปิดรับสมัคร' : 'รอประกาศผล Heat ก่อนเปิดรับสมัคร', 409);
        }
        const configBlockers = getRoundConfigBlockers(candidateForValidation);
        if (configBlockers.length) throw fail(configBlockers[0], 400);
        nextScheduleConfirmed = true;
      } else {
        nextManualOpenOverride = false;
      }
    } else if (roundBefore.round_type !== 'HEAT' && parsedFinalPrices.hasPricingUpdate && (nextScheduleConfirmed || nextManualOpenOverride) && !nextManualClosed) {
      if (Object.keys(parsedFinalPrices.normalized.packagePrices).length === 0) {
        throw fail('มีเฉพาะราคา Guest · กรุณาตั้งราคาอย่างน้อย 1 แพ็กเกจสำหรับผู้สมัคร (Competition Only, Full Student หรือ Online) ก่อนเปิดรับสมัคร', 400);
      }
    }

    const nextLifecycle = computeRoundLifecycle({
      ...candidateForValidation,
      scheduleConfirmed: nextScheduleConfirmed,
      manualOpenOverride: nextManualOpenOverride,
      finalManuallyClosed: nextManualClosed,
    }, { today });

    const normalizedPatch = { ...patch };
    if (Object.hasOwn(patch, 'venueName')) {
      normalizedPatch.venueName = nextVenueName || null;
    }
    if (roundBefore.round_type === 'FINAL') {
      if (Object.hasOwn(patch, 'closeDate')) normalizedPatch.finalConfirmCloseDate = patch.closeDate;
      else if (Object.hasOwn(patch, 'finalConfirmCloseDate')) normalizedPatch.closeDate = patch.finalConfirmCloseDate;
    }
    if (Array.isArray(patch.gradeOptions)) {
      const allGrades = await client.query('SELECT id, label FROM grade_catalog WHERE active=true');
      const byKey = new Map(allGrades.rows.map((row) => [normalizeGradeKey(row.label), row]));
      if (patch.gradeOptions.some((label) => !byKey.has(normalizeGradeKey(label)))) {
        throw fail('Unknown or inactive grade', 400);
      }
    }

    const assignments = [];
    const values = [];
    for (const [key, column] of Object.entries(allowed)) {
      if (Object.hasOwn(normalizedPatch, key)) {
        values.push(normalizedPatch[key]);
        assignments.push(`${column}=$${values.length}`);
      }
    }
    if (Object.hasOwn(normalizedPatch, 'finalConfirmCloseDate')) {
      values.push(normalizedPatch.finalConfirmCloseDate || null);
      assignments.push(`final_confirm_close_date=$${values.length}`);
    }
    values.push(nextScheduleConfirmed);
    assignments.push(`schedule_confirmed=$${values.length}`);
    values.push(nextManualOpenOverride);
    assignments.push(`manual_open_override=$${values.length}`);
    values.push(nextManualClosed);
    assignments.push(`final_manually_closed=$${values.length}`);
    values.push(nextLifecycle.isOpen);
    assignments.push(`is_open=$${values.length}`);

    if (Object.hasOwn(patch, 'logoDataUrl')) {
      values.push(patch.logoDataUrl || null);
      assignments.push(`logo_data_url=$${values.length}`);
    }
    if (Object.hasOwn(patch, 'prices')) {
      if (patch.prices?.paperBased !== undefined) {
        values.push(Math.round(Number(patch.prices.paperBased) * 100));
        assignments.push(`paper_price_satang=$${values.length}`);
      }
      if (patch.prices?.onlineExam !== undefined) {
        values.push(Math.round(Number(patch.prices.onlineExam) * 100));
        assignments.push(`online_price_satang=$${values.length}`);
      }
    }
    if (roundBefore.round_type !== 'HEAT' && parsedFinalPrices.hasPricingUpdate) {
      values.push(JSON.stringify(parsedFinalPrices.packagePrices));
      assignments.push(`final_package_prices=$${values.length}::jsonb`);
      values.push(parsedFinalPrices.guestPrice);
      assignments.push(`final_guest_price_satang=$${values.length}`);
    }

    if (assignments.length) {
      values.push(id);
      await client.query(`UPDATE exam_rounds SET ${assignments.join(', ')}, updated_at=now() WHERE id=$${values.length}`, values);
    }

    // Ensure DB-managed grade set is bound if round has no grades yet
    const existingGrades = await client.query('SELECT 1 FROM exam_round_grades WHERE exam_round_id=$1 LIMIT 1', [id]);
    if (!existingGrades.rowCount) {
      const compGradeIds = await resolveCompetitionGradeIds(client, roundBefore.competition_id);
      for (const gradeId of compGradeIds) {
        await client.query('INSERT INTO exam_round_grades(exam_round_id, grade_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, gradeId]);
      }
    }

    if (Array.isArray(patch.centerIds) && roundBefore.round_type === 'HEAT') {
      await client.query('DELETE FROM exam_round_centers WHERE exam_round_id=$1', [id]);
      for (const centerId of patch.centerIds) {
        await client.query('INSERT INTO exam_round_centers(exam_round_id, center_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [id, centerId]);
      }
    }

    const after = await client.query('SELECT * FROM exam_rounds WHERE id=$1', [id]);
    await client.query(
      'INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data) VALUES($1,$2,$3,$4,$5,$6)',
      [actorId, 'exam_round', id, action || 'update', prior.rows[0], after.rows[0]],
    );
    const catalog = await loadCatalogWithClient(client);
    return {
      ...after.rows[0],
      exam: catalog.exams.find((exam) => exam.id === id) || null,
      exams: catalog.exams,
      competitions: catalog.competitions,
      revision: catalog.revision,
    };
  });
}

function mapAdminPastPaperRow(row, saleUsageByPaperId = new Map()) {
  const usage = saleUsageByPaperId.get(row.id) || [];
  return {
    id: row.id,
    competitionId: row.competition_id || null,
    paperRoundType: row.paper_round_type || null,
    paperYear: row.paper_year != null ? Number(row.paper_year) : null,
    group: row.group_name,
    title: row.title,
    detail: row.detail || '',
    name: row.detail ? `${row.title} — ${row.detail}` : row.title,
    price: Number(row.price_satang || 0) / 100,
    priceSatang: Number(row.price_satang || 0),
    active: row.active !== false,
    archived: Boolean(row.archived),
    needsReview: Boolean(row.needs_review),
    activeSaleScopes: usage,
    createdAt: row.created_at?.toISOString?.() || row.created_at || null,
    updatedAt: row.updated_at?.toISOString?.() || row.updated_at || null,
  };
}

async function loadAdminPastPapersWithClient(client) {
  const [papersRes, usageRes, compsRes, revRes] = await Promise.all([
    client.query(
      `SELECT * FROM past_papers
       ORDER BY archived ASC, paper_year DESC NULLS LAST, competition_id NULLS LAST, title, id`,
    ),
    client.query(
      `SELECT i.past_paper_id, s.academic_year, s.registration_round_type
       FROM past_paper_sale_items i
       JOIN past_paper_sale_settings s ON s.id = i.sale_setting_id
       ORDER BY s.academic_year DESC, s.registration_round_type`,
    ),
    client.query('SELECT id, short_name AS short, name, subject, active FROM competitions ORDER BY id'),
    client.query('SELECT revision FROM catalog_revisions WHERE singleton=true'),
  ]);
  const usageMap = new Map();
  for (const row of usageRes.rows) {
    if (!usageMap.has(row.past_paper_id)) usageMap.set(row.past_paper_id, []);
    usageMap.get(row.past_paper_id).push({
      academicYear: normalizeSaleAcademicYear(row.academic_year) || row.academic_year,
      registrationRoundType: row.registration_round_type,
    });
  }
  return {
    pastPapers: papersRes.rows.map((row) => mapAdminPastPaperRow(row, usageMap)),
    competitions: compsRes.rows,
    revision: Number(revRes.rows[0]?.revision || 1),
  };
}

export async function listAdminPastPapers() {
  const client = await getPool().connect();
  try {
    return await loadAdminPastPapersWithClient(client);
  } finally {
    client.release();
  }
}

async function assertNoDuplicatePastPaper(client, { competitionId, paperRoundType, paperYear, title, excludeId = null }) {
  const dup = await client.query(
    `SELECT id, title FROM past_papers
     WHERE archived = false
       AND competition_id = $1
       AND paper_round_type = $2
       AND paper_year = $3
       AND lower(btrim(title)) = lower(btrim($4))
       AND ($5::text IS NULL OR id <> $5)
     LIMIT 1`,
    [competitionId, paperRoundType, paperYear, title, excludeId],
  );
  if (dup.rowCount) {
    throw fail('มีข้อสอบเก่าที่มีรายการสอบ รอบสอบ ปีการศึกษา และชื่อเดียวกันอยู่ในคลังแล้ว', 409);
  }
}

export async function createPastPaper(input, actorId, revisionOptions = {}) {
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const compsRes = await client.query('SELECT id, short_name AS short, name, active FROM competitions');
    const validation = validatePastPaperFormInput(input, compsRes.rows);
    if (!validation.valid) {
      const firstError = Object.values(validation.errors)[0] || 'ข้อมูลข้อสอบเก่าไม่ถูกต้อง';
      throw Object.assign(fail(firstError, 400), { fieldErrors: validation.errors });
    }
    const { competitionId, paperRoundType, paperYear, title, priceSatang } = validation.normalized;
    await assertNoDuplicatePastPaper(client, { competitionId, paperRoundType, paperYear, title });

    const id = `pp-${randomUUID()}`;
    const groupName = derivePastPaperGroupName(competitionId, compsRes.rows);
    const inserted = await client.query(
      `INSERT INTO past_papers(id, competition_id, paper_round_type, paper_year, group_name, title, detail, price_satang, active, archived, needs_review, created_at, updated_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,false,false,now(),now())
       RETURNING *`,
      [id, competitionId, paperRoundType, paperYear, groupName, title, validation.normalized.detail, priceSatang],
    );
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, after_data)
       VALUES($1,'past_paper',$2,'create',$3)`,
      [actorId, id, inserted.rows[0]],
    );
    const catalog = await loadCatalogWithClient(client);
    const adminList = await loadAdminPastPapersWithClient(client);
    return {
      paper: adminList.pastPapers.find((p) => p.id === id) || mapAdminPastPaperRow(inserted.rows[0]),
      pastPapers: adminList.pastPapers,
      catalog,
      revision: catalog.revision,
    };
  });
}

export async function updatePastPaper(id, input, actorId, revisionOptions = {}) {
  const cleanId = safeId(id, 'Past paper ID');
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const existingRes = await client.query('SELECT * FROM past_papers WHERE id=$1 FOR UPDATE', [cleanId]);
    if (!existingRes.rowCount) throw fail('ไม่พบข้อสอบเก่าที่ต้องการแก้ไข', 404);
    const prior = existingRes.rows[0];

    const compsRes = await client.query('SELECT id, short_name AS short, name, active FROM competitions');
    const validation = validatePastPaperFormInput(input, compsRes.rows);
    if (!validation.valid) {
      const firstError = Object.values(validation.errors)[0] || 'ข้อมูลข้อสอบเก่าไม่ถูกต้อง';
      throw Object.assign(fail(firstError, 400), { fieldErrors: validation.errors });
    }
    const { competitionId, paperRoundType, paperYear, title, priceSatang } = validation.normalized;
    if (!prior.archived) {
      await assertNoDuplicatePastPaper(client, { competitionId, paperRoundType, paperYear, title, excludeId: cleanId });
    }

    const groupName = derivePastPaperGroupName(competitionId, compsRes.rows);
    const updated = await client.query(
      `UPDATE past_papers
       SET competition_id=$2,
           paper_round_type=$3,
           paper_year=$4,
           group_name=$5,
           title=$6,
           price_satang=$7,
           detail=$8,
           needs_review=false,
           updated_at=now()
       WHERE id=$1
       RETURNING *`,
      [cleanId, competitionId, paperRoundType, paperYear, groupName, title, priceSatang,
        input.detail === undefined ? prior.detail : validation.normalized.detail],
    );
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data)
       VALUES($1,'past_paper',$2,'update',$3,$4)`,
      [actorId, cleanId, prior, updated.rows[0]],
    );
    const catalog = await loadCatalogWithClient(client);
    const adminList = await loadAdminPastPapersWithClient(client);
    return {
      paper: adminList.pastPapers.find((p) => p.id === cleanId) || mapAdminPastPaperRow(updated.rows[0]),
      pastPapers: adminList.pastPapers,
      catalog,
      revision: catalog.revision,
    };
  });
}

export async function archivePastPaper(id, actorId, revisionOptions = {}) {
  const cleanId = safeId(id, 'Past paper ID');
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const existingRes = await client.query('SELECT * FROM past_papers WHERE id=$1 FOR UPDATE', [cleanId]);
    if (!existingRes.rowCount) throw fail('ไม่พบข้อสอบเก่า', 404);
    const prior = existingRes.rows[0];

    const impactedSales = await client.query(
      `SELECT s.id, s.academic_year, s.registration_round_type
       FROM past_paper_sale_items i
       JOIN past_paper_sale_settings s ON s.id = i.sale_setting_id
       WHERE i.past_paper_id = $1
       ORDER BY s.academic_year DESC, s.registration_round_type`,
      [cleanId],
    );
    if (impactedSales.rowCount) {
      await client.query('DELETE FROM past_paper_sale_items WHERE past_paper_id=$1', [cleanId]);
      await client.query(
        'UPDATE past_paper_sale_settings SET updated_at=now(), updated_by=$2 WHERE id=ANY($1::uuid[])',
        [impactedSales.rows.map((r) => r.id), actorId || null],
      );
    }
    const updated = await client.query(
      'UPDATE past_papers SET active=false, archived=true, updated_at=now() WHERE id=$1 RETURNING *',
      [cleanId],
    );
    const removedFromSales = impactedSales.rows.map((r) => ({
      academicYear: normalizeSaleAcademicYear(r.academic_year) || r.academic_year,
      registrationRoundType: r.registration_round_type,
    }));
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data)
       VALUES($1,'past_paper',$2,'archive',$3,$4)`,
      [actorId, cleanId, prior, { ...updated.rows[0], removedFromSales }],
    );
    const catalog = await loadCatalogWithClient(client);
    const adminList = await loadAdminPastPapersWithClient(client);
    return {
      paper: adminList.pastPapers.find((p) => p.id === cleanId) || mapAdminPastPaperRow(updated.rows[0]),
      removedFromSales,
      pastPapers: adminList.pastPapers,
      catalog,
      revision: catalog.revision,
    };
  });
}

export async function restorePastPaper(id, actorId, revisionOptions = {}) {
  const cleanId = safeId(id, 'Past paper ID');
  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });
    const existingRes = await client.query('SELECT * FROM past_papers WHERE id=$1 FOR UPDATE', [cleanId]);
    if (!existingRes.rowCount) throw fail('ไม่พบข้อสอบเก่า', 404);
    const prior = existingRes.rows[0];
    if (prior.competition_id && prior.paper_round_type && prior.paper_year) {
      await assertNoDuplicatePastPaper(client, {
        competitionId: prior.competition_id,
        paperRoundType: prior.paper_round_type,
        paperYear: prior.paper_year,
        title: prior.title,
        excludeId: cleanId,
      });
    }
    // Restoring returns the paper to the active catalog ONLY; NEVER auto-enables it in any sale setting.
    const updated = await client.query(
      'UPDATE past_papers SET active=true, archived=false, updated_at=now() WHERE id=$1 RETURNING *',
      [cleanId],
    );
    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data)
       VALUES($1,'past_paper',$2,'restore',$3,$4)`,
      [actorId, cleanId, prior, updated.rows[0]],
    );
    const catalog = await loadCatalogWithClient(client);
    const adminList = await loadAdminPastPapersWithClient(client);
    return {
      paper: adminList.pastPapers.find((p) => p.id === cleanId) || mapAdminPastPaperRow(updated.rows[0]),
      pastPapers: adminList.pastPapers,
      catalog,
      revision: catalog.revision,
    };
  });
}

export async function listPastPaperSaleSettings() {
  const catalog = await loadCatalog();
  return {
    saleSettings: catalog.pastPaperSaleSettings,
    pastPapers: catalog.pastPapers,
    competitions: catalog.competitions,
    exams: catalog.exams,
    revision: catalog.revision,
  };
}

export async function savePastPaperSaleSettings({ academicYear, registrationRoundType, paperIds = [] }, actorId, revisionOptions = {}) {
  const cleanYear = normalizeSaleAcademicYear(academicYear);
  if (!cleanYear) throw fail('กรุณาระบุปีการศึกษาที่เปิดรับสมัคร (ค.ศ. 4 หลัก เช่น 2027)');
  const cleanRound = normalizeRegistrationRoundType(registrationRoundType);
  if (!cleanRound) throw fail('กรุณาระบุรอบสมัครสอบที่ถูกต้อง (HEAT หรือ FINAL)');
  if (!Array.isArray(paperIds)) throw fail('paperIds must be an array');
  const uniqueIds = [...new Set(paperIds.map((paperId) => safeId(paperId, 'Past paper ID')))];

  return transaction(async (client) => {
    await assertAndBumpCatalogRevision(client, { ...revisionOptions, actorId });

    if (uniqueIds.length) {
      const found = await client.query(
        'SELECT id, competition_id, paper_round_type, paper_year, active, archived, needs_review FROM past_papers WHERE id=ANY($1::text[])',
        [uniqueIds],
      );
      const validIds = new Set(found.rows.filter((r) => isPastPaperCompleteForSale(r)).map((r) => r.id));
      const invalidIds = uniqueIds.filter((paperId) => !validIds.has(paperId));
      if (invalidIds.length) {
        const incompleteIds = found.rows
          .filter((r) => r.active !== false && !r.archived && !isPastPaperCompleteForSale(r))
          .map((r) => r.id);
        const message = incompleteIds.length
          ? 'พบข้อสอบเก่าที่ข้อมูลยังไม่ครบหรือรอตรวจสอบ (needs_review) กรุณาแก้ไขข้อมูลรายการสอบ รอบ และปีการศึกษาในคลังก่อนเปิดขาย'
          : 'พบข้อสอบเก่าที่ไม่มีอยู่ในคลัง ถูกปิดใช้งาน หรือถูกจัดเก็บ (Archive) แล้ว จึงไม่สามารถเปิดขายได้';
        throw Object.assign(fail(message, 400), {
          code: 'PAST_PAPER_NOT_FOR_SALE',
          invalidPastPaperIds: invalidIds,
        });
      }
    }

    const priorRes = await client.query(
      `SELECT s.id, COALESCE(array_agg(i.past_paper_id ORDER BY i.past_paper_id) FILTER (WHERE i.past_paper_id IS NOT NULL), ARRAY[]::text[]) AS paper_ids
       FROM past_paper_sale_settings s
       LEFT JOIN past_paper_sale_items i ON i.sale_setting_id = s.id
       WHERE s.academic_year=$1 AND s.registration_round_type=$2
       GROUP BY s.id`,
      [cleanYear, cleanRound],
    );
    const beforeData = priorRes.rowCount ? { academicYear: cleanYear, registrationRoundType: cleanRound, paperIds: priorRes.rows[0].paper_ids } : null;

    const upserted = await client.query(
      `INSERT INTO past_paper_sale_settings(academic_year, registration_round_type, updated_at, updated_by)
       VALUES($1, $2, now(), $3)
       ON CONFLICT (academic_year, registration_round_type)
       DO UPDATE SET updated_at=now(), updated_by=excluded.updated_by
       RETURNING id, academic_year, registration_round_type, updated_at, updated_by`,
      [cleanYear, cleanRound, actorId || null],
    );
    const settingId = upserted.rows[0].id;

    await client.query('DELETE FROM past_paper_sale_items WHERE sale_setting_id=$1', [settingId]);
    for (const paperId of uniqueIds) {
      await client.query(
        'INSERT INTO past_paper_sale_items(sale_setting_id, past_paper_id) VALUES($1, $2) ON CONFLICT DO NOTHING',
        [settingId, paperId],
      );
    }

    await client.query(
      `INSERT INTO audit_logs(actor_user_id, entity_type, entity_id, action, before_data, after_data)
       VALUES($1,'past_paper_sale_setting',$2,'save',$3,$4)`,
      [actorId, `${cleanYear}:${cleanRound}`, beforeData, { academicYear: cleanYear, registrationRoundType: cleanRound, paperIds: uniqueIds }],
    );

    const catalog = await loadCatalogWithClient(client);
    const savedSetting = catalog.pastPaperSaleSettings.find(
      (entry) => entry.academicYear === cleanYear && entry.registrationRoundType === cleanRound,
    ) || {
      id: settingId,
      academicYear: cleanYear,
      registrationRoundType: cleanRound,
      paperIds: uniqueIds,
      updatedAt: upserted.rows[0].updated_at?.toISOString?.() || upserted.rows[0].updated_at,
      updatedBy: actorId || null,
    };

    return {
      setting: savedSetting,
      saleSettings: catalog.pastPaperSaleSettings,
      catalog,
      revision: catalog.revision,
    };
  });
}

export async function previewCopyPastPaperSaleSettings({ sourceAcademicYear, targetAcademicYear, registrationRoundType }) {
  const cleanSourceYear = normalizeSaleAcademicYear(sourceAcademicYear);
  const cleanTargetYear = normalizeSaleAcademicYear(targetAcademicYear);
  const cleanRound = normalizeRegistrationRoundType(registrationRoundType);
  if (!cleanSourceYear || !cleanTargetYear || !cleanRound) {
    throw fail('กรุณาระบุปีต้นทาง ปีปลายทาง และรอบสมัครสอบให้ถูกต้อง');
  }
  const db = getPool();
  const settingRes = await db.query(
    'SELECT id FROM past_paper_sale_settings WHERE academic_year=$1 AND registration_round_type=$2',
    [cleanSourceYear, cleanRound],
  );
  if (!settingRes.rowCount) {
    return {
      sourceAcademicYear: cleanSourceYear,
      targetAcademicYear: cleanTargetYear,
      registrationRoundType: cleanRound,
      sourceConfigured: false,
      copyablePaperIds: [],
      copyablePapers: [],
      skippedArchivedPapers: [],
    };
  }
  const itemsRes = await db.query(
    `SELECT pp.id, pp.title, pp.competition_id, pp.paper_round_type, pp.paper_year, pp.price_satang, pp.active, pp.archived, pp.needs_review
     FROM past_paper_sale_items i
     JOIN past_papers pp ON pp.id = i.past_paper_id
     WHERE i.sale_setting_id = $1
     ORDER BY pp.paper_year DESC NULLS LAST, pp.title`,
    [settingRes.rows[0].id],
  );
  const copyablePapers = [];
  const skippedArchivedPapers = [];
  for (const row of itemsRes.rows) {
    const mapped = {
      id: row.id,
      title: row.title,
      competitionId: row.competition_id,
      paperRoundType: row.paper_round_type,
      paperYear: row.paper_year != null ? Number(row.paper_year) : null,
      price: Number(row.price_satang || 0) / 100,
      active: row.active !== false,
      archived: Boolean(row.archived),
      needsReview: Boolean(row.needs_review),
    };
    if (isPastPaperCompleteForSale(mapped)) copyablePapers.push(mapped);
    else skippedArchivedPapers.push(mapped);
  }
  return {
    sourceAcademicYear: cleanSourceYear,
    targetAcademicYear: cleanTargetYear,
    registrationRoundType: cleanRound,
    sourceConfigured: true,
    copyablePaperIds: copyablePapers.map((p) => p.id),
    copyablePapers,
    skippedArchivedPapers,
  };
}

export async function getPublicSellablePastPapers({ year, roundType = 'HEAT' }) {
  const academicYear = normalizeSaleAcademicYear(year);
  const registrationRoundType = normalizeRegistrationRoundType(roundType);
  if (!academicYear || !registrationRoundType) {
    throw fail('กรุณาระบุปีการศึกษาและรอบสมัครสอบให้ถูกต้อง');
  }
  const catalog = await loadCatalog();
  const setting = resolvePastPaperSaleSetting(catalog.pastPaperSaleSettings, {
    year: academicYear,
    roundType: registrationRoundType,
  });
  const allowed = new Set(setting.paperIds);
  const papers = setting.configured
    ? catalog.pastPapers
      .filter((p) => isPastPaperCompleteForSale(p) && allowed.has(p.id))
      .map((p) => ({
        id: p.id,
        competitionId: p.competitionId,
        paperRoundType: p.paperRoundType,
        paperYear: p.paperYear,
        group: p.group,
        title: p.title,
        detail: p.detail,
        name: p.name,
        price: p.price,
        priceSatang: p.priceSatang,
      }))
    : [];
  return {
    academicYear,
    registrationRoundType,
    configured: setting.configured,
    papers,
    revision: catalog.revision,
  };
}
