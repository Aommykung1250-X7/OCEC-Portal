import { isOnlineCenter } from "../../centers.js";
import { compareCompetitionYearsDescending, formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { Button, Icon } from "../../components/ui/index.jsx";
import { AdminFormOptionAccordion, CenterCatalogContent } from "./CatalogResources.jsx";
import { PastPaperCatalogSection } from "./PastPaperCatalogSection.jsx";

const CONTROL_CLASS = "min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#d7e0ee] bg-white px-2.5 text-sm text-[#0f1b44] shadow-none outline-none transition-colors placeholder:text-[#94a3b8] hover:border-[#b9c8e3] focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none sm:h-9 sm:min-h-0 sm:text-xs";

function summarizeSelectedYears(years = []) {
  if (!years.length) return "ซ่อนทุกปี";
  return `เปิดแสดง ${years.length} ปี: ${years.join(", ")}`;
}

export function CatalogOptions({
  examCatalog = [],
  centerCatalog,
  centerFile,
  centerPreview,
  excludeCenterIssues,
  setExcludeCenterIssues,
  onStageCenterFile,
  onApplyCenterImport,
  onSaveCenterEdit,
  onUpdateCenter,
  onDeleteCenter,
  newCenterCode,
  setNewCenterCode,
  newCenterName,
  setNewCenterName,
  onAddCenter,
  centerPosterVersion,
  onCenterPosterVersionChange,
  pastPaperCatalog,
  catalogRevision = 1,
  backendEnabled = false,
  onCatalogSynced,
  notify,
  competitionCatalog,
  newCompetition,
  setNewCompetition,
  addCompetitionChoice,
  updateCompetitionChoice,
  removeCompetitionChoice,
  publicVisibility = null,
  onUpdatePublicVisibility,
  paymentAccounts,
  newPaymentAccount,
  setNewPaymentAccount,
  addPaymentAccount,
  updatePaymentAccount,
  togglePaymentAccountActive,
  removePaymentAccount,
  saveCatalogOptions,
  catalogSaveState,
}) {
  const selectedHeatAccount = (paymentAccounts || []).find((account) => account.active !== false && account.showInHeatForm);
  const selectedFinalAccount = (paymentAccounts || []).find((account) => account.active !== false && account.showInFinalForm);
  const paymentCategoryLabel = (category) => category === "president" ? "บัญชีประธาน" : "บัญชีอื่น";
  const resultYears = Array.isArray(publicVisibility?.resultsYears) ? publicVisibility.resultsYears : [];
  const statusYears = Array.isArray(publicVisibility?.statusYears) ? publicVisibility.statusYears : [];
  const availableYearOptions = [...new Set([
    ...(publicVisibility?.availableYears || []),
    ...(examCatalog || []).map((exam) => formatGregorianCompetitionYear(exam.year)),
    ...resultYears,
    ...statusYears,
  ].map((year) => formatGregorianCompetitionYear(year)).filter(Boolean))].sort(compareCompetitionYearsDescending);

  function toggleVisibilityYear(field, year) {
    if (typeof onUpdatePublicVisibility !== "function") return;
    onUpdatePublicVisibility((current) => {
      const base = current || {
        resultsYears: [],
        statusYears: [],
        resultsConfigured: false,
        statusConfigured: false,
        availableYears: availableYearOptions,
      };
      const existing = Array.isArray(base[field]) ? base[field] : [];
      const next = existing.includes(year)
        ? existing.filter((item) => item !== year)
        : [...existing, year].sort(compareCompetitionYearsDescending);
      return {
        ...base,
        [field]: next,
        ...(field === "resultsYears" ? { resultsConfigured: true } : { statusConfigured: true }),
      };
    });
  }

  return (
    <section className="admin-form-options-accordions grid min-w-0 gap-3" aria-label="ตัวเลือกในแบบฟอร์มสมัคร">
      <AdminFormOptionAccordion
        id="payment-accounts-settings"
        title="บัญชีรับชำระเงิน"
        description="เลือกบัญชีสำหรับแต่ละแบบฟอร์ม"
        count={`${paymentAccounts.filter((account) => account.active !== false).length} บัญชี`}
        panelClassName="admin-payment-accounts"
      >
        <div className="grid min-w-0 gap-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className={`rounded-xl border p-3 text-xs ${selectedHeatAccount ? "border-[#c9d8f5] bg-[#f5f8ff] text-[#1e3570]" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
              <strong className="block text-[11px] uppercase tracking-wide text-[#5a6782]">บัญชีฟอร์ม Heat (รายบุคคล + กลุ่ม)</strong>
              <span className="mt-1 block text-sm font-semibold text-[#0f1b44]">
                {selectedHeatAccount ? `${selectedHeatAccount.bankName} · ${selectedHeatAccount.accountNumber}` : "ยังไม่ได้เลือกบัญชีสำหรับฟอร์ม Heat"}
              </span>
            </div>
            <div className={`rounded-xl border p-3 text-xs ${selectedFinalAccount ? "border-[#c9d8f5] bg-[#f5f8ff] text-[#1e3570]" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
              <strong className="block text-[11px] uppercase tracking-wide text-[#5a6782]">บัญชีฟอร์ม Final / Final X</strong>
              <span className="mt-1 block text-sm font-semibold text-[#0f1b44]">
                {selectedFinalAccount ? `${selectedFinalAccount.bankName} · ${selectedFinalAccount.accountNumber}` : "ยังไม่ได้เลือกบัญชีสำหรับฟอร์ม Final / Final X"}
              </span>
            </div>
          </div>

          <div className="admin-payment-account-list grid gap-3">
            {paymentAccounts.map((account) => {
              const inactive = account.active === false;
              return (
                <article className={`admin-payment-account-row grid gap-3 rounded-[11px] border border-[#e2e8f4] bg-white p-3.5${inactive ? " opacity-60" : ""}`} key={account.id}>
                  <div className="admin-payment-account-fields grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                      <span>ธนาคาร</span>
                      <input className={CONTROL_CLASS} value={account.bankName || ""} onChange={(event) => updatePaymentAccount(account.id, "bankName", event.target.value)} aria-label={`ธนาคาร ${account.bankName}`} placeholder="ชื่อธนาคาร" />
                    </label>
                    <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                      <span>ชื่อบัญชี</span>
                      <input className={CONTROL_CLASS} value={account.accountName || ""} onChange={(event) => updatePaymentAccount(account.id, "accountName", event.target.value)} aria-label={`ชื่อบัญชี ${account.accountName}`} placeholder="ชื่อบัญชี" />
                    </label>
                    <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                      <span>เลขที่บัญชี</span>
                      <input className={CONTROL_CLASS} value={account.accountNumber || ""} onChange={(event) => updatePaymentAccount(account.id, "accountNumber", event.target.value)} aria-label={`เลขที่บัญชี ${account.accountNumber}`} placeholder="เลขที่บัญชี" />
                    </label>
                    <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                      <span>ประเภทบัญชี</span>
                      <select className={CONTROL_CLASS} value={account.category === "president" ? "president" : "other"} onChange={(event) => updatePaymentAccount(account.id, "category", event.target.value)} aria-label={`ประเภทบัญชี ${account.accountName}`}>
                        <option value="president">บัญชีประธาน</option>
                        <option value="other">บัญชีอื่น</option>
                      </select>
                    </label>
                  </div>
                  <div className="admin-payment-account-actions flex flex-wrap items-center justify-between gap-2 border-t border-[#eef2f8] pt-2.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[#d7e2f6] bg-[#f8fafe] px-3 py-1.5 text-xs font-semibold text-[#0f1b44] transition-colors hover:border-[#1d39a8]/40">
                        <input
                          type="radio"
                          name="payment-account-heat"
                          className="h-4 w-4 accent-[#1d39a8]"
                          checked={Boolean(account.showInHeatForm && !inactive)}
                          disabled={inactive}
                          onChange={() => updatePaymentAccount(account.id, "showInHeatForm", true)}
                        />
                        <span>แสดงในฟอร์ม Heat</span>
                      </label>
                      <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[#d7e2f6] bg-[#f8fafe] px-3 py-1.5 text-xs font-semibold text-[#0f1b44] transition-colors hover:border-[#1d39a8]/40">
                        <input
                          type="radio"
                          name="payment-account-final"
                          className="h-4 w-4 accent-[#1d39a8]"
                          checked={Boolean(account.showInFinalForm && !inactive)}
                          disabled={inactive}
                          onChange={() => updatePaymentAccount(account.id, "showInFinalForm", true)}
                        />
                        <span>แสดงในฟอร์ม Final / Final X</span>
                      </label>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-[#eef3fc] px-2.5 py-1 text-[11px] font-semibold text-[#1d39a8]">{paymentCategoryLabel(account.category)}</span>
                      <Button variant="outline" className="min-h-9 px-3 text-xs" onClick={() => togglePaymentAccountActive(account.id)}>{inactive ? "เปิดใช้งาน" : "ปิดใช้งาน"}</Button>
                      <Button variant="text" icon="close" ariaLabel={`ลบบัญชี ${account.accountName}`} onClick={() => removePaymentAccount(account.id)}>ลบ</Button>
                    </div>
                  </div>
                </article>
              );
            })}
            {!paymentAccounts.length ? <p className="m-0 rounded-lg border border-dashed border-[#d7dce6] bg-white p-3 text-xs text-[#64748b]">ยังไม่มีบัญชีรับชำระเงิน</p> : null}
          </div>

          <form
            className="admin-add-payment-account grid min-w-0 gap-3 rounded-[11px] border border-dashed border-[#c9d8f5] bg-[#f8fafe] p-3.5"
            onSubmit={(event) => { event.preventDefault(); addPaymentAccount(); }}
          >
            <strong className="text-xs font-semibold text-[#1d39a8]">เพิ่มบัญชีรับโอนเงินใหม่</strong>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                <span>ธนาคาร</span>
                <input className={CONTROL_CLASS} value={newPaymentAccount.bankName} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, bankName: event.target.value }))} placeholder="เช่น Kasikorn Bank" aria-label="ชื่อธนาคารใหม่" />
              </label>
              <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                <span>ชื่อบัญชี</span>
                <input className={CONTROL_CLASS} value={newPaymentAccount.accountName} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, accountName: event.target.value }))} placeholder="ชื่อบัญชี" aria-label="ชื่อบัญชีใหม่" />
              </label>
              <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                <span>เลขที่บัญชี</span>
                <input className={CONTROL_CLASS} value={newPaymentAccount.accountNumber} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, accountNumber: event.target.value }))} placeholder="เลขที่บัญชี" aria-label="เลขที่บัญชีใหม่" />
              </label>
              <label className="grid min-w-0 gap-1 text-[11px] font-semibold text-[#5a6782]">
                <span>ประเภทบัญชี</span>
                <select className={CONTROL_CLASS} value={newPaymentAccount.category} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, category: event.target.value }))} aria-label="ประเภทบัญชีใหม่">
                  <option value="president">บัญชีประธาน</option>
                  <option value="other">บัญชีอื่น</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium text-[#3d4f70]">
                  <input type="checkbox" className="h-4 w-4 accent-[#1d39a8]" checked={Boolean(newPaymentAccount.showInHeatForm)} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, showInHeatForm: event.target.checked }))} />
                  <span>ตั้งเป็นบัญชีฟอร์ม Heat</span>
                </label>
                <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium text-[#3d4f70]">
                  <input type="checkbox" className="h-4 w-4 accent-[#1d39a8]" checked={Boolean(newPaymentAccount.showInFinalForm)} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, showInFinalForm: event.target.checked }))} />
                  <span>ตั้งเป็นบัญชีฟอร์ม Final / Final X</span>
                </label>
              </div>
              <Button type="submit" variant="outline" icon="plus" className="min-h-10 whitespace-nowrap sm:min-h-9 sm:text-xs">เพิ่มบัญชีรับเงิน</Button>
            </div>
          </form>

          <div className="flex items-start gap-1.5 border-t border-[#edf0f5] pt-3 text-[11px] leading-[1.55] text-[#64748b]">
            <Icon className="mt-0.5 shrink-0" name="info" size={14} />
            <span>สามารถเลือกบัญชีรับโอนให้กลุ่ม Heat และ Final / Final X แยกกันได้ (หรือใช้บัญชีเดียวกันก็ได้) · ระบบบันทึกอัตโนมัติ</span>
          </div>
        </div>
      </AdminFormOptionAccordion>

      <AdminFormOptionAccordion
        id="center-catalog-settings"
        title="ศูนย์สอบกลาง"
        description="เพิ่มหรือนำเข้าศูนย์สอบ"
        count={`${centerCatalog.length + (centerCatalog.some(isOnlineCenter) ? 0 : 1)} ศูนย์`}
        panelClassName="centers-card"
      >
        <CenterCatalogContent
          centerCatalog={centerCatalog}
          centerFile={centerFile}
          centerPreview={centerPreview}
          excludeCenterIssues={excludeCenterIssues}
          onSetExcludeCenterIssues={setExcludeCenterIssues}
          onStageCenterFile={onStageCenterFile}
          onApplyCenterImport={onApplyCenterImport}
          onSaveCenterEdit={onSaveCenterEdit}
          onUpdateCenter={onUpdateCenter}
          onDeleteCenter={onDeleteCenter}
          newCenterCode={newCenterCode}
          onNewCenterCodeChange={setNewCenterCode}
          newCenterName={newCenterName}
          onNewCenterNameChange={setNewCenterName}
          onAddCenter={onAddCenter}
          centerPosterVersion={centerPosterVersion}
          onCenterPosterVersionChange={onCenterPosterVersionChange}
        />
      </AdminFormOptionAccordion>

      <AdminFormOptionAccordion
        id="past-paper-settings"
        title="คลังข้อสอบเก่าและราคา"
        description="จัดการคลังข้อสอบเก่ากลาง (เปิดขายได้ที่เมนู ตั้งค่าการขายข้อสอบเก่า)"
        count={`${pastPaperCatalog.length} รายการ`}
        panelClassName="admin-papers-catalog"
      >
        <PastPaperCatalogSection
          competitionCatalog={competitionCatalog}
          pastPaperCatalog={pastPaperCatalog}
          catalogRevision={catalogRevision}
          backendEnabled={backendEnabled}
          onCatalogSynced={onCatalogSynced}
          notify={notify}
        />
      </AdminFormOptionAccordion>

      <AdminFormOptionAccordion
        id="competition-catalog-settings"
        title="ตั้งค่าระบบ"
        description="จัดการรายการสอบทั้งหมด และกำหนดปีการศึกษาที่เปิดแสดงบนหน้าสาธารณะ"
        count={`${competitionCatalog.length} รายการ`}
        panelClassName="admin-competitions-catalog"
      >
        <div className="grid min-w-0 gap-5">
          <section className="grid min-w-0 gap-3.5" aria-labelledby="catalog-competitions-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 id="catalog-competitions-heading" className="m-0 text-sm font-bold text-[#0f1b44]">รายการสอบทั้งหมด</h3>
                <p className="m-0 mt-0.5 text-xs text-[#64748b]">เพิ่ม แก้ไข หรือลบชื่อรายการสอบที่ใช้ในระบบ</p>
              </div>
              <span className="rounded-full bg-[#eef3fc] px-2.5 py-1 text-[11px] font-semibold text-[#1d39a8]">{competitionCatalog.length} รายการ</span>
            </div>
            <div className="catalog-competition-list grid gap-2.5">
              {competitionCatalog.map((competition) => (
                <div className={`catalog-competition-row grid grid-cols-1 gap-2 rounded-[11px] border border-[#e2e8f4] bg-white p-3 sm:grid-cols-[110px_minmax(0,1fr)_auto] sm:items-center${competition.active === false ? " opacity-60" : ""}`} key={competition.id}>
                  <input className={CONTROL_CLASS} value={competition.short || ""} onChange={(event) => updateCompetitionChoice(competition.id, "short", event.target.value)} aria-label={`ชื่อย่อ ${competition.short || competition.name}`} placeholder="ชื่อย่อ" />
                  <input className={CONTROL_CLASS} value={competition.name || ""} onChange={(event) => updateCompetitionChoice(competition.id, "name", event.target.value)} aria-label={`ชื่อรายการสอบ ${competition.short || competition.name}`} placeholder="ชื่อรายการสอบ" />
                  <Button variant="text" icon="close" ariaLabel={`ลบรายการสอบ ${competition.short || competition.name}`} onClick={() => removeCompetitionChoice(competition.id)}>ลบ</Button>
                </div>
              ))}
            </div>
            <form
              className="catalog-competition-add grid grid-cols-1 gap-2 rounded-[11px] border border-dashed border-[#c9d8f5] bg-[#f8fafe] p-3 sm:grid-cols-2 lg:grid-cols-[120px_minmax(0,1fr)_auto] lg:items-center"
              onSubmit={(event) => { event.preventDefault(); addCompetitionChoice(); }}
            >
              <input className={CONTROL_CLASS} value={newCompetition.short} onChange={(event) => setNewCompetition((current) => ({ ...current, short: event.target.value }))} placeholder="ชื่อย่อ เช่น SMO" aria-label="ชื่อย่อรายการสอบใหม่" />
              <input className={CONTROL_CLASS} value={newCompetition.name} onChange={(event) => setNewCompetition((current) => ({ ...current, name: event.target.value }))} placeholder="ชื่อรายการสอบ เช่น SMO" aria-label="ชื่อรายการสอบใหม่" />
              <Button type="submit" variant="outline" icon="plus" className="min-h-10 whitespace-nowrap sm:min-h-9 sm:text-xs">เพิ่มรายการสอบ</Button>
            </form>
          </section>

          <section
            id="public-year-visibility-settings"
            className="grid min-w-0 gap-3.5 border-t border-[#e2e8f4] pt-4"
            aria-labelledby="public-year-visibility-heading"
          >
            <div>
              <h3 id="public-year-visibility-heading" className="m-0 text-sm font-bold text-[#0f1b44]">ปีการศึกษาที่แสดงบนหน้าสาธารณะ</h3>
              <p className="m-0 mt-0.5 text-xs leading-relaxed text-[#64748b]">
                กำหนดปีการศึกษาที่เปิดให้ค้นหาได้ในหน้าผลสอบและหน้าตรวจสอบสถานะ โดยไม่ลบข้อมูลปีเก่าออกจากฐานข้อมูล
              </p>
            </div>

            {availableYearOptions.length ? (
              <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
                <fieldset className="m-0 grid min-w-0 content-start gap-2.5 rounded-[11px] border border-[#e2e8f4] bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <legend className="p-0 text-xs font-bold text-[#0f1b44]">หน้าตรวจผลสอบ (/results)</legend>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${resultYears.length ? "bg-[#eef3fc] text-[#1d39a8]" : "bg-amber-50 text-amber-800"}`}>
                      {summarizeSelectedYears(resultYears)}
                    </span>
                  </div>
                  <p className="m-0 text-[11px] text-[#64748b]">ควบคุมรายการสอบใน dropdown และผลการค้นหาบนหน้าผลสอบสาธารณะ</p>
                  <div className="flex flex-wrap gap-2">
                    {availableYearOptions.map((year) => {
                      const checked = resultYears.includes(year);
                      return (
                        <label
                          key={`results-${year}`}
                          className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${checked ? "border-[#1d39a8] bg-[#eef3fc] text-[#1d39a8]" : "border-[#d7e0ee] bg-[#f8fafe] text-[#3d4f70] hover:border-[#b9c8e3]"}`}
                        >
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-[#1d39a8]"
                            checked={checked}
                            disabled={backendEnabled && !publicVisibility}
                            aria-label={`แสดงผลสอบปี ${year}`}
                            onChange={() => toggleVisibilityYear("resultsYears", year)}
                          />
                          <span>{year}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <fieldset className="m-0 grid min-w-0 content-start gap-2.5 rounded-[11px] border border-[#e2e8f4] bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <legend className="p-0 text-xs font-bold text-[#0f1b44]">หน้าตรวจสอบสถานะ (/status) และแก้ไขใบสมัคร (/edit)</legend>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusYears.length ? "bg-[#eef3fc] text-[#1d39a8]" : "bg-amber-50 text-amber-800"}`}>
                      {summarizeSelectedYears(statusYears)}
                    </span>
                  </div>
                  <p className="m-0 text-[11px] text-[#64748b]">ควบคุมใบสมัครที่ค้นหาได้บนหน้าตรวจสอบสถานะและการค้นหาเพื่อแก้ไขใบสมัคร</p>
                  <div className="flex flex-wrap gap-2">
                    {availableYearOptions.map((year) => {
                      const checked = statusYears.includes(year);
                      return (
                        <label
                          key={`status-${year}`}
                          className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${checked ? "border-[#1d39a8] bg-[#eef3fc] text-[#1d39a8]" : "border-[#d7e0ee] bg-[#f8fafe] text-[#3d4f70] hover:border-[#b9c8e3]"}`}
                        >
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-[#1d39a8]"
                            checked={checked}
                            disabled={backendEnabled && !publicVisibility}
                            aria-label={`แสดงสถานะและแก้ไขใบสมัครปี ${year}`}
                            onChange={() => toggleVisibilityYear("statusYears", year)}
                          />
                          <span>{year}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            ) : (
              <p className="m-0 rounded-lg border border-dashed border-[#d7dce6] bg-white p-3 text-xs text-[#64748b]">ยังไม่มีปีการศึกษาในระบบ</p>
            )}

            <div className="flex items-start gap-1.5 border-t border-[#edf0f5] pt-3 text-[11px] leading-[1.55] text-[#64748b]">
              <Icon className="mt-0.5 shrink-0" name="info" size={14} />
              <span>
                หน้า “ใบสมัครของฉัน” ของผู้เข้าสู่ระบบและรายงานฝั่งแอดมินยังคงดูข้อมูลได้ครบทุกปีตามเดิม
                {publicVisibility && (!publicVisibility.resultsConfigured || !publicVisibility.statusConfigured)
                  ? " · หากยังไม่เคยบันทึก ระบบจะเริ่มจากปีล่าสุดที่มีข้อมูลให้อัตโนมัติ"
                  : ""}
                {" · ระบบบันทึกอัตโนมัติ"}
              </span>
            </div>
          </section>
        </div>
      </AdminFormOptionAccordion>

      {typeof saveCatalogOptions === "function" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e2e8f4] bg-white px-5 py-3.5 shadow-portal-card">
          <span className="text-xs text-[#5a6782]">
            {catalogSaveState?.status === "saving"
              ? "กำลังบันทึกการตั้งค่า…"
              : catalogSaveState?.status === "error" || catalogSaveState?.status === "conflict"
                ? catalogSaveState.error
                : "ระบบจะบันทึกอัตโนมัติ หรือกดปุ่มนี้เพื่อบันทึกการตั้งค่าลงฐานข้อมูลทันที"}
          </span>
          <Button icon="check" disabled={catalogSaveState?.status === "saving"} onClick={() => saveCatalogOptions()}>
            {catalogSaveState?.status === "saving" ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
