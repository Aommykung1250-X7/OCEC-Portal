import { isOnlineCenter, ONLINE_CENTER_CODE } from "../../centers.js";
import { Button, Field, Icon } from "../../components/ui/index.jsx";
import { CenterPosterSettings } from "./CenterPosterSettings.jsx";

export function CatalogOptions({
  centerCatalog,
  newCenter,
  setNewCenter,
  addCenter,
  toggleCenter,
  removeCenter,
  centerPosterVersion,
  onCenterPosterVersionChange,
  pastPaperCatalog,
  competitionCatalog,
  newCompetition,
  setNewCompetition,
  addCompetitionChoice,
  updateCompetitionChoice,
  removeCompetitionChoice,
  newPastPaper,
  setNewPastPaper,
  addPastPaper,
  updatePastPaper,
  togglePastPaperActive,
  removePastPaper,
  paymentAccounts,
  newPaymentAccount,
  setNewPaymentAccount,
  addPaymentAccount,
  updatePaymentAccount,
  togglePaymentAccountActive,
  removePaymentAccount,
  saveCatalogOptions,
  catalogSaveState,
  notify,
}) {
  const physicalCenters = centerCatalog.filter((center) => !isOnlineCenter(center));
  const selectedHeatAccount = (paymentAccounts || []).find((account) => account.active !== false && account.showInHeatForm);
  const selectedFinalAccount = (paymentAccounts || []).find((account) => account.active !== false && account.showInFinalForm);
  const paymentCategoryLabel = (category) => category === "president" ? "บัญชีประธาน" : "บัญชีอื่น";

  return (
    <section className="admin-options-grid grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2" aria-label="ตัวเลือกในแบบฟอร์มสมัคร">
      <div className="surface catalog-option-card catalog-option-card-wide grid min-w-0 gap-3.5 rounded-2xl border border-[#e2e8f4] bg-white p-4 shadow-portal-card sm:p-5 xl:col-span-full">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">ตัวเลือกรายการสอบ</p>
            <h2 className="m-0 text-lg font-bold text-[#0f1b44]">รายการสอบทั้งหมด</h2>
            <p className="mt-1 mb-0 text-xs text-[#5a6782]">ระดับชั้นของแต่ละรายการสอบถูกกำหนดในฐานข้อมูลโดยอัตโนมัติ (BBB / TIMO / HKIMO, HKISO, HKICO)</p>
          </div>
          <span className="status-pill status-pending">{competitionCatalog.length} รายการ</span>
        </div>
        <div className="catalog-paper-list grid gap-2.5">
          {competitionCatalog.map((competition) => (
            <div className={`catalog-competition-row grid grid-cols-1 gap-2 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3 sm:grid-cols-[110px_minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-center${competition.active === false ? " opacity-60" : ""}`} key={competition.id}>
              <input value={competition.short || ""} onChange={(event) => updateCompetitionChoice(competition.id, "short", event.target.value)} aria-label={`ชื่อย่อ ${competition.short || competition.name}`} placeholder="ชื่อย่อ" />
              <input value={competition.name || ""} onChange={(event) => updateCompetitionChoice(competition.id, "name", event.target.value)} aria-label={`ชื่อรายการสอบ ${competition.short || competition.name}`} placeholder="ชื่อรายการสอบ" />
              <input value={competition.subject || ""} onChange={(event) => updateCompetitionChoice(competition.id, "subject", event.target.value)} aria-label={`วิชา ${competition.short || competition.name}`} placeholder="วิชา" />
              <Button variant="text" icon="close" ariaLabel={`ลบรายการสอบ ${competition.short || competition.name}`} onClick={() => removeCompetitionChoice(competition.id)}>ลบ</Button>
            </div>
          ))}
        </div>
        <div className="catalog-competition-add grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[120px_minmax(0,1.3fr)_minmax(0,1fr)_auto]">
          <input value={newCompetition.short} onChange={(event) => setNewCompetition((current) => ({ ...current, short: event.target.value }))} placeholder="ชื่อย่อ เช่น SMO" aria-label="ชื่อย่อรายการสอบใหม่" />
          <input value={newCompetition.name} onChange={(event) => setNewCompetition((current) => ({ ...current, name: event.target.value }))} placeholder="ชื่อรายการสอบ เช่น SMO" aria-label="ชื่อรายการสอบใหม่" />
          <input value={newCompetition.subject} onChange={(event) => setNewCompetition((current) => ({ ...current, subject: event.target.value }))} placeholder="วิชา เช่น Mathematics" aria-label="วิชารายการสอบใหม่" />
          <Button variant="outline" icon="plus" onClick={addCompetitionChoice}>เพิ่มรายการสอบ</Button>
        </div>
      </div>

      <div className="surface catalog-option-card catalog-option-card-wide grid min-w-0 gap-3.5 rounded-2xl border border-[#e2e8f4] bg-white p-4 shadow-portal-card sm:p-5 xl:col-span-full">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">ตัวเลือกศูนย์สอบ</p>
            <h2 className="m-0 text-lg font-bold text-[#0f1b44]">ศูนย์สอบทั้งหมด</h2>
          </div>
          <span className="status-pill status-pending">{physicalCenters.filter((center) => center.active).length} ศูนย์ Paper-Based</span>
        </div>
        <p className="m-0 flex items-center gap-2 rounded-xl border border-[#dce4f5] bg-[#f5f8ff] px-3 py-2 text-xs text-[#3d4f70]">
          <Icon name="info" size={15} />
          <span><strong>{ONLINE_CENTER_CODE} — Online : Home Base</strong> เป็นศูนย์สอบออนไลน์เริ่มต้นและเปิดใช้งานเสมอ</span>
        </p>
        <CenterPosterSettings version={centerPosterVersion} onVersionChange={onCenterPosterVersionChange} notify={notify} />
        <div className="catalog-center-list grid gap-2">
          {physicalCenters.map((center) => (
            <div className={`catalog-center-row flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] px-3 py-2.5${center.active ? "" : " opacity-60"}`} key={center.id}>
              <div className="flex items-center gap-2.5 min-w-0">
                <strong className="mono-number rounded-md bg-[#eef3fc] px-2 py-0.5 text-xs font-bold text-[#1d39a8]">{center.code}</strong>
                <span className="text-sm font-medium text-[#0f1b44] break-words">{center.name}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => toggleCenter(center.id)}>{center.active ? "เปิดใช้งาน" : "ปิดใช้งาน"}</Button>
                <Button variant="text" icon="close" ariaLabel={`ลบศูนย์ ${center.name}`} onClick={() => removeCenter(center.id)}>ลบ</Button>
              </div>
            </div>
          ))}
        </div>
        <div className="catalog-center-add grid grid-cols-1 gap-2 sm:grid-cols-[120px_minmax(0,1fr)_auto]">
          <input value={newCenter.code} onChange={(event) => setNewCenter((current) => ({ ...current, code: event.target.value.replace(/\D/g, "").slice(0, 3) }))} placeholder="รหัส 3 หลัก" aria-label="รหัสศูนย์สอบใหม่" />
          <input value={newCenter.name} onChange={(event) => setNewCenter((current) => ({ ...current, name: event.target.value }))} placeholder="ชื่อศูนย์สอบ เช่น 571 - โรงเรียนตัวอย่าง" aria-label="ชื่อศูนย์สอบใหม่" />
          <Button variant="outline" icon="plus" onClick={addCenter}>เพิ่มศูนย์สอบ</Button>
        </div>
      </div>

      <div className="surface catalog-option-card catalog-option-card-wide grid min-w-0 gap-3.5 rounded-2xl border border-[#e2e8f4] bg-white p-4 shadow-portal-card sm:p-5 xl:col-span-full">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">ตัวเลือกข้อสอบเก่า</p>
            <h2 className="m-0 text-lg font-bold text-[#0f1b44]">ข้อสอบเก่าและราคา</h2>
          </div>
          <span className="status-pill status-pending">{pastPaperCatalog.filter((paper) => paper.active).length} รายการ</span>
        </div>
        <div className="catalog-paper-list grid gap-2.5">
          {pastPaperCatalog.map((paper) => (
            <div className={`catalog-paper-row grid grid-cols-1 gap-2 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_110px_auto] lg:items-center${paper.active ? "" : " opacity-60"}`} key={paper.id}>
              <input value={paper.group} onChange={(event) => updatePastPaper(paper.id, "group", event.target.value)} aria-label={`หมวดข้อสอบ ${paper.title}`} placeholder="หมวดหมู่" />
              <input value={paper.title} onChange={(event) => updatePastPaper(paper.id, "title", event.target.value)} aria-label={`ชื่อชุดข้อสอบ ${paper.title}`} placeholder="ชื่อชุดข้อสอบ" />
              <input value={paper.detail} onChange={(event) => updatePastPaper(paper.id, "detail", event.target.value)} aria-label={`รายละเอียด ${paper.title}`} placeholder="รายละเอียด" />
              <input type="number" min="0" value={paper.price} onChange={(event) => updatePastPaper(paper.id, "price", Math.max(0, Number(event.target.value) || 0))} aria-label={`ราคา ${paper.title}`} />
              <div className="flex items-center gap-1.5">
                <Button variant="outline" onClick={() => togglePastPaperActive(paper.id)}>{paper.active ? "แสดงในแบบฟอร์ม" : "ซ่อนไว้"}</Button>
                <Button variant="text" icon="close" ariaLabel={`ลบข้อสอบเก่า ${paper.title}`} onClick={() => removePastPaper(paper.id)}>ลบ</Button>
              </div>
            </div>
          ))}
        </div>
        <div className="catalog-paper-add grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1.2fr_1fr_120px_auto]">
          <input value={newPastPaper.group} onChange={(event) => setNewPastPaper((current) => ({ ...current, group: event.target.value }))} placeholder="หมวด เช่น TIMO Past Papers" aria-label="หมวดข้อสอบเก่าใหม่" />
          <input value={newPastPaper.title} onChange={(event) => setNewPastPaper((current) => ({ ...current, title: event.target.value }))} placeholder="ชื่อชุด เช่น Heat Round 2026" aria-label="ชื่อชุดข้อสอบเก่าใหม่" />
          <input value={newPastPaper.detail} onChange={(event) => setNewPastPaper((current) => ({ ...current, detail: event.target.value }))} placeholder="รายละเอียด เช่น English Version" aria-label="รายละเอียดข้อสอบเก่าใหม่" />
          <input type="number" min="0" value={newPastPaper.price} onChange={(event) => setNewPastPaper((current) => ({ ...current, price: event.target.value }))} placeholder="ราคา" aria-label="ราคาข้อสอบเก่าใหม่" />
          <Button variant="outline" icon="plus" onClick={addPastPaper}>เพิ่มข้อสอบเก่า</Button>
        </div>
      </div>

      <div className="surface catalog-option-card catalog-option-card-wide grid min-w-0 gap-4 rounded-2xl border border-[#e2e8f4] bg-white p-4 shadow-portal-card sm:p-5 xl:col-span-full" id="payment-accounts-settings">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">ตัวเลือกการรับชำระเงิน</p>
            <h2 className="m-0 text-lg font-bold text-[#0f1b44]">บัญชีรับชำระเงินแยกตามกลุ่มฟอร์ม</h2>
            <p className="mt-1 mb-0 text-xs text-[#5a6782]">เลือกบัญชีที่แสดงในฟอร์ม Heat (รายบุคคลและโรงเรียน) และฟอร์ม Final / Final X แยกกันได้ สามารถใช้บัญชีเดียวกันหรือคนละบัญชีก็ได้</p>
          </div>
          <span className="status-pill status-pending">{paymentAccounts.filter((account) => account.active !== false).length} บัญชีที่เปิดใช้งาน</span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className={`rounded-xl border p-3 text-xs ${selectedHeatAccount ? "border-[#c9d8f5] bg-[#f5f8ff] text-[#1e3570]" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
            <strong className="block text-[11px] uppercase tracking-wide text-[#5a6782]">บัญชีฟอร์ม Heat (รายบุคคล + โรงเรียน)</strong>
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

        <div className="grid gap-3">
          {paymentAccounts.map((account) => {
            const inactive = account.active === false;
            return (
              <div className={`rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3.5 grid gap-3${inactive ? " opacity-60" : ""}`} key={account.id}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <input value={account.bankName || ""} onChange={(event) => updatePaymentAccount(account.id, "bankName", event.target.value)} aria-label={`ธนาคาร ${account.bankName}`} placeholder="ชื่อธนาคาร" />
                  <input value={account.accountName || ""} onChange={(event) => updatePaymentAccount(account.id, "accountName", event.target.value)} aria-label={`ชื่อบัญชี ${account.accountName}`} placeholder="ชื่อบัญชี" />
                  <input value={account.accountNumber || ""} onChange={(event) => updatePaymentAccount(account.id, "accountNumber", event.target.value)} aria-label={`เลขที่บัญชี ${account.accountNumber}`} placeholder="เลขที่บัญชี" />
                  <select value={account.category === "president" ? "president" : "other"} onChange={(event) => updatePaymentAccount(account.id, "category", event.target.value)} aria-label={`ประเภทบัญชี ${account.accountName}`}>
                    <option value="president">บัญชีประธาน</option>
                    <option value="other">บัญชีอื่น</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e8eef8] pt-2.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[#d7e2f6] bg-white px-3 py-1.5 text-xs font-semibold text-[#0f1b44]">
                      <input
                        type="radio"
                        name="payment-account-heat"
                        className="accent-[#1d39a8]"
                        checked={Boolean(account.showInHeatForm && !inactive)}
                        disabled={inactive}
                        onChange={() => updatePaymentAccount(account.id, "showInHeatForm", true)}
                      />
                      <span>แสดงในฟอร์ม Heat</span>
                    </label>
                    <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[#d7e2f6] bg-white px-3 py-1.5 text-xs font-semibold text-[#0f1b44]">
                      <input
                        type="radio"
                        name="payment-account-final"
                        className="accent-[#1d39a8]"
                        checked={Boolean(account.showInFinalForm && !inactive)}
                        disabled={inactive}
                        onChange={() => updatePaymentAccount(account.id, "showInFinalForm", true)}
                      />
                      <span>แสดงในฟอร์ม Final / Final X</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-full bg-[#eef3fc] px-2.5 py-1 text-[11px] font-semibold text-[#1d39a8]">{paymentCategoryLabel(account.category)}</span>
                    <Button variant="outline" onClick={() => togglePaymentAccountActive(account.id)}>{inactive ? "เปิดใช้งาน" : "ปิดใช้งาน"}</Button>
                    <Button variant="text" icon="close" ariaLabel={`ลบบัญชี ${account.accountName}`} onClick={() => removePaymentAccount(account.id)}>ลบ</Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-xl border border-dashed border-[#c9d8f5] bg-[#f8fafe] p-3.5 grid gap-3">
          <strong className="text-xs font-semibold text-[#1d39a8]">เพิ่มบัญชีรับโอนเงินใหม่</strong>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input value={newPaymentAccount.bankName} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, bankName: event.target.value }))} placeholder="ชื่อธนาคาร เช่น Kasikorn Bank" aria-label="ชื่อธนาคารใหม่" />
            <input value={newPaymentAccount.accountName} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, accountName: event.target.value }))} placeholder="ชื่อบัญชี" aria-label="ชื่อบัญชีใหม่" />
            <input value={newPaymentAccount.accountNumber} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, accountNumber: event.target.value }))} placeholder="เลขที่บัญชี" aria-label="เลขที่บัญชีใหม่" />
            <select value={newPaymentAccount.category} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, category: event.target.value }))} aria-label="ประเภทบัญชีใหม่">
              <option value="president">บัญชีประธาน</option>
              <option value="other">บัญชีอื่น</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium text-[#3d4f70]">
                <input type="checkbox" className="accent-[#1d39a8]" checked={Boolean(newPaymentAccount.showInHeatForm)} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, showInHeatForm: event.target.checked }))} />
                <span>ตั้งเป็นบัญชีฟอร์ม Heat</span>
              </label>
              <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs font-medium text-[#3d4f70]">
                <input type="checkbox" className="accent-[#1d39a8]" checked={Boolean(newPaymentAccount.showInFinalForm)} onChange={(event) => setNewPaymentAccount((current) => ({ ...current, showInFinalForm: event.target.checked }))} />
                <span>ตั้งเป็นบัญชีฟอร์ม Final / Final X</span>
              </label>
            </div>
            <Button variant="outline" icon="plus" onClick={addPaymentAccount}>เพิ่มบัญชีรับเงิน</Button>
          </div>
        </div>
      </div>

      {typeof saveCatalogOptions === "function" ? (
        <div className="xl:col-span-full flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e2e8f4] bg-white px-5 py-3.5 shadow-portal-card">
          <span className="text-xs text-[#5a6782]">
            {catalogSaveState?.status === "saving"
              ? "กำลังบันทึกการตั้งค่า…"
              : catalogSaveState?.status === "error" || catalogSaveState?.status === "conflict"
                ? catalogSaveState.error
                : "กดบันทึกเพื่ออัปเดตตัวเลือกในแบบฟอร์มและบัญชีรับชำระเงินลงฐานข้อมูล"}
          </span>
          <Button icon="check" disabled={catalogSaveState?.status === "saving"} onClick={() => saveCatalogOptions()}>
            {catalogSaveState?.status === "saving" ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
