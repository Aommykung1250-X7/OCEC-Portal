import { isOnlineCenter, ONLINE_CENTER_CODE } from "../../centers.js";
import { Button, Icon } from "../../components/ui/index.jsx";
import { AdminFormOptionAccordion } from "./CatalogResources.jsx";
import { CenterPosterSettings } from "./CenterPosterSettings.jsx";

const CONTROL_CLASS = "min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#d7e0ee] bg-white px-2.5 text-sm text-[#0f1b44] shadow-none outline-none transition-colors placeholder:text-[#94a3b8] hover:border-[#b9c8e3] focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none sm:h-9 sm:min-h-0 sm:text-xs";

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
    <section className="admin-form-options-accordions grid min-w-0 gap-3" aria-label="ตัวเลือกในแบบฟอร์มสมัคร">
      <AdminFormOptionAccordion
        id="payment-accounts-settings"
        title="บัญชีรับชำระเงิน"
        description="เลือกบัญชีรับโอนแยกตามกลุ่มฟอร์ม Heat (รายบุคคล/โรงเรียน) และ Final / Final X"
        count={`${paymentAccounts.filter((account) => account.active !== false).length} บัญชี`}
        panelClassName="admin-payment-accounts"
      >
        <div className="grid min-w-0 gap-4">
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
            {!paymentAccounts.length ? <p className="m-0 rounded-lg border border-dashed border-[#d7dce6] bg-white p-3 text-xs text-[#64748b]">ยังไม่มีบัญชีรับชำระเงิน · โปรดเพิ่มบัญชีด้านล่าง</p> : null}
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
        title="ข้อสอบเก่าและราคา"
        description="จัดการรายการข้อสอบเก่า ราคา และสถานะการขายในแบบฟอร์มสมัคร"
        count={`${pastPaperCatalog.filter((paper) => paper.active).length} รายการ`}
        panelClassName="admin-papers-catalog"
      >
        <div className="grid min-w-0 gap-3.5">
          <div className="catalog-paper-list grid gap-2.5">
            {pastPaperCatalog.map((paper) => (
              <div className={`catalog-paper-row grid grid-cols-1 gap-2 rounded-[11px] border border-[#e2e8f4] bg-white p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_110px_auto] lg:items-center${paper.active ? "" : " opacity-65"}`} key={paper.id}>
                <input className={CONTROL_CLASS} value={paper.group} onChange={(event) => updatePastPaper(paper.id, "group", event.target.value)} aria-label={`หมวดข้อสอบ ${paper.title}`} placeholder="หมวดหมู่" />
                <input className={CONTROL_CLASS} value={paper.title} onChange={(event) => updatePastPaper(paper.id, "title", event.target.value)} aria-label={`ชื่อชุดข้อสอบ ${paper.title}`} placeholder="ชื่อชุดข้อสอบ" />
                <input className={CONTROL_CLASS} value={paper.detail} onChange={(event) => updatePastPaper(paper.id, "detail", event.target.value)} aria-label={`รายละเอียด ${paper.title}`} placeholder="รายละเอียด" />
                <input className={CONTROL_CLASS} type="number" min="0" value={paper.price} onChange={(event) => updatePastPaper(paper.id, "price", Math.max(0, Number(event.target.value) || 0))} aria-label={`ราคา ${paper.title}`} />
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" className="min-h-9 px-3 text-xs" onClick={() => togglePastPaperActive(paper.id)}>{paper.active ? "แสดงในแบบฟอร์ม" : "ซ่อนไว้"}</Button>
                  <Button variant="text" icon="close" ariaLabel={`ลบข้อสอบเก่า ${paper.title}`} onClick={() => removePastPaper(paper.id)}>ลบ</Button>
                </div>
              </div>
            ))}
            {!pastPaperCatalog.length ? <p className="m-0 rounded-lg border border-dashed border-[#d7dce6] bg-white p-3 text-center text-xs text-[#64748b]">ยังไม่มีรายการข้อสอบเก่า · สามารถเพิ่มรายการได้ด้านล่าง</p> : null}
          </div>

          <form
            className="catalog-paper-add grid grid-cols-1 gap-2 rounded-[11px] border border-dashed border-[#c9d8f5] bg-[#f8fafe] p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1.2fr_1fr_120px_auto] lg:items-center"
            onSubmit={(event) => { event.preventDefault(); addPastPaper(); }}
          >
            <input className={CONTROL_CLASS} value={newPastPaper.group} onChange={(event) => setNewPastPaper((current) => ({ ...current, group: event.target.value }))} placeholder="หมวด เช่น TIMO Past Papers" aria-label="หมวดข้อสอบเก่าใหม่" />
            <input className={CONTROL_CLASS} value={newPastPaper.title} onChange={(event) => setNewPastPaper((current) => ({ ...current, title: event.target.value }))} placeholder="ชื่อชุด เช่น Heat Round 2026" aria-label="ชื่อชุดข้อสอบเก่าใหม่" />
            <input className={CONTROL_CLASS} value={newPastPaper.detail} onChange={(event) => setNewPastPaper((current) => ({ ...current, detail: event.target.value }))} placeholder="รายละเอียด เช่น English Version" aria-label="รายละเอียดข้อสอบเก่าใหม่" />
            <input className={CONTROL_CLASS} type="number" min="0" value={newPastPaper.price} onChange={(event) => setNewPastPaper((current) => ({ ...current, price: event.target.value }))} placeholder="ราคา" aria-label="ราคาข้อสอบเก่าใหม่" />
            <Button type="submit" variant="outline" icon="plus" className="min-h-10 whitespace-nowrap sm:min-h-9 sm:text-xs">เพิ่มข้อสอบเก่า</Button>
          </form>
        </div>
      </AdminFormOptionAccordion>

      <AdminFormOptionAccordion
        title="ศูนย์สอบกลาง"
        description="จัดการศูนย์สอบ Paper-Based, โปสเตอร์ศูนย์สอบ และสถานะการใช้งาน"
        count={`${physicalCenters.filter((center) => center.active).length} ศูนย์`}
        panelClassName="centers-card"
      >
        <div className="grid min-w-0 gap-3.5">
          <p className="m-0 flex items-center gap-2 rounded-xl border border-[#dce4f5] bg-[#f5f8ff] px-3 py-2 text-xs text-[#3d4f70]">
            <Icon name="info" size={15} />
            <span><strong>{ONLINE_CENTER_CODE} — Online : Home Base</strong> เป็นศูนย์สอบออนไลน์เริ่มต้นและเปิดใช้งานเสมอ</span>
          </p>
          <CenterPosterSettings version={centerPosterVersion} onVersionChange={onCenterPosterVersionChange} notify={notify} />
          <div className="catalog-center-list grid max-h-[420px] gap-2 overflow-auto pr-0.5">
            {physicalCenters.map((center) => (
              <div className={`catalog-center-row flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e2e8f4] bg-white px-3 py-2.5${center.active ? "" : " opacity-60"}`} key={center.id}>
                <div className="flex min-w-0 items-center gap-2.5">
                  <strong className="mono-number rounded-md bg-[#eef3fc] px-2 py-0.5 text-xs font-bold text-[#1d39a8]">{center.code}</strong>
                  <span className="break-words text-sm font-medium text-[#0f1b44]">{center.name}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" className="min-h-9 px-3 text-xs" onClick={() => toggleCenter(center.id)}>{center.active ? "เปิดใช้งาน" : "ปิดใช้งาน"}</Button>
                  <Button variant="text" icon="close" ariaLabel={`ลบศูนย์ ${center.name}`} onClick={() => removeCenter(center.id)}>ลบ</Button>
                </div>
              </div>
            ))}
          </div>
          <form
            className="catalog-center-add grid grid-cols-1 gap-2 rounded-[11px] border border-dashed border-[#c9d8f5] bg-[#f8fafe] p-3 sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:items-center"
            onSubmit={(event) => { event.preventDefault(); addCenter(); }}
          >
            <input className={CONTROL_CLASS} value={newCenter.code} onChange={(event) => setNewCenter((current) => ({ ...current, code: event.target.value.replace(/\D/g, "").slice(0, 3) }))} placeholder="รหัส 3 หลัก" aria-label="รหัสศูนย์สอบใหม่" />
            <input className={CONTROL_CLASS} value={newCenter.name} onChange={(event) => setNewCenter((current) => ({ ...current, name: event.target.value }))} placeholder="ชื่อศูนย์สอบ เช่น 571 - โรงเรียนตัวอย่าง" aria-label="ชื่อศูนย์สอบใหม่" />
            <Button type="submit" variant="outline" icon="plus" className="min-h-10 whitespace-nowrap sm:min-h-9 sm:text-xs">เพิ่มศูนย์สอบ</Button>
          </form>
        </div>
      </AdminFormOptionAccordion>

      <AdminFormOptionAccordion
        title="รายการสอบทั้งหมด"
        description="จัดการชื่อรายการสอบ (ระดับชั้นของแต่ละรายการสอบผูกจากฐานข้อมูลโดยอัตโนมัติ)"
        count={`${competitionCatalog.length} รายการ`}
        panelClassName="admin-competitions-catalog"
      >
        <div className="grid min-w-0 gap-3.5">
          <p className="m-0 flex items-center gap-2 rounded-xl border border-[#dce4f5] bg-[#f5f8ff] px-3 py-2 text-xs text-[#3d4f70]">
            <Icon name="info" size={15} />
            <span>ระดับชั้นของแต่ละรายการสอบ (BBB / TIMO / HKIMO, HKISO, HKICO) กำหนดไว้ในฐานข้อมูลและผูกให้อัตโนมัติเมื่อสร้างรอบสอบ</span>
          </p>
          <div className="catalog-competition-list grid gap-2.5">
            {competitionCatalog.map((competition) => (
              <div className={`catalog-competition-row grid grid-cols-1 gap-2 rounded-[11px] border border-[#e2e8f4] bg-white p-3 sm:grid-cols-[110px_minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-center${competition.active === false ? " opacity-60" : ""}`} key={competition.id}>
                <input className={CONTROL_CLASS} value={competition.short || ""} onChange={(event) => updateCompetitionChoice(competition.id, "short", event.target.value)} aria-label={`ชื่อย่อ ${competition.short || competition.name}`} placeholder="ชื่อย่อ" />
                <input className={CONTROL_CLASS} value={competition.name || ""} onChange={(event) => updateCompetitionChoice(competition.id, "name", event.target.value)} aria-label={`ชื่อรายการสอบ ${competition.short || competition.name}`} placeholder="ชื่อรายการสอบ" />
                <input className={CONTROL_CLASS} value={competition.subject || ""} onChange={(event) => updateCompetitionChoice(competition.id, "subject", event.target.value)} aria-label={`วิชา ${competition.short || competition.name}`} placeholder="วิชา" />
                <Button variant="text" icon="close" ariaLabel={`ลบรายการสอบ ${competition.short || competition.name}`} onClick={() => removeCompetitionChoice(competition.id)}>ลบ</Button>
              </div>
            ))}
          </div>
          <form
            className="catalog-competition-add grid grid-cols-1 gap-2 rounded-[11px] border border-dashed border-[#c9d8f5] bg-[#f8fafe] p-3 sm:grid-cols-2 lg:grid-cols-[120px_minmax(0,1.3fr)_minmax(0,1fr)_auto] lg:items-center"
            onSubmit={(event) => { event.preventDefault(); addCompetitionChoice(); }}
          >
            <input className={CONTROL_CLASS} value={newCompetition.short} onChange={(event) => setNewCompetition((current) => ({ ...current, short: event.target.value }))} placeholder="ชื่อย่อ เช่น SMO" aria-label="ชื่อย่อรายการสอบใหม่" />
            <input className={CONTROL_CLASS} value={newCompetition.name} onChange={(event) => setNewCompetition((current) => ({ ...current, name: event.target.value }))} placeholder="ชื่อรายการสอบ เช่น SMO" aria-label="ชื่อรายการสอบใหม่" />
            <input className={CONTROL_CLASS} value={newCompetition.subject} onChange={(event) => setNewCompetition((current) => ({ ...current, subject: event.target.value }))} placeholder="วิชา เช่น Mathematics" aria-label="วิชารายการสอบใหม่" />
            <Button type="submit" variant="outline" icon="plus" className="min-h-10 whitespace-nowrap sm:min-h-9 sm:text-xs">เพิ่มรายการสอบ</Button>
          </form>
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
