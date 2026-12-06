import { isOnlineCenter } from "../../centers.js";
import { Button, Icon } from "../../components/ui/index.jsx";
import { AdminFormOptionAccordion, CenterCatalogContent } from "./CatalogResources.jsx";

const CONTROL_CLASS = "min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#d7e0ee] bg-white px-2.5 text-sm text-[#0f1b44] shadow-none outline-none transition-colors placeholder:text-[#94a3b8] hover:border-[#b9c8e3] focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none sm:h-9 sm:min-h-0 sm:text-xs";

export function CatalogOptions({
  centerCatalog,
  centerFile,
  centerPreview,
  excludeCenterIssues,
  setExcludeCenterIssues,
  onStageCenterFile,
  onApplyCenterImport,
  onSaveCenterEdit,
  onUpdateCenter,
  onDeactivateCenter,
  newCenterCode,
  setNewCenterCode,
  newCenterName,
  setNewCenterName,
  onAddCenter,
  centerPosterVersion,
  onCenterPosterVersionChange,
  pastPaperCatalog,
  setPastPaperCatalog,
  paperGroupOptions,
  newPaperGroup,
  setNewPaperGroup,
  newPaperName,
  setNewPaperName,
  newPaperPrice,
  setNewPaperPrice,
  onAddPastPaper,
  onRemovePastPaper,
  competitionCatalog,
  newCompetition,
  setNewCompetition,
  addCompetitionChoice,
  updateCompetitionChoice,
  removeCompetitionChoice,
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
        description="จัดการรายการข้อสอบเก่า ราคา และสถานะการขาย"
        count={`${pastPaperCatalog.length} รายการ`}
        panelClassName="admin-papers-catalog"
      >
        <div className="admin-paper-table-wrap overflow-visible rounded-lg sm:overflow-auto">
          <table className="admin-paper-table block w-full min-w-0 border-collapse text-left sm:table sm:min-w-[560px]">
            <thead className="hidden sm:table-header-group">
              <tr className="bg-[#f8f9fd] text-[10px] text-[#738098]">
                <th className="px-3 py-2.5">กลุ่ม / รายการ</th>
                <th className="px-3 py-2.5">ราคา</th>
                <th className="px-3 py-2.5">สถานะ</th>
                <th className="px-3 py-2.5">จัดการ</th>
              </tr>
            </thead>
            <tbody className="block space-y-2 sm:table-row-group sm:space-y-0">
              {pastPaperCatalog.length ? pastPaperCatalog.map((paper) => {
                const displayName = paper.name || paper.title;
                return (
                  <tr className="admin-paper-mobile-row grid min-w-0 grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border border-[#e7e9f1] bg-white p-3 text-[11px] text-[#485772] sm:table-row sm:rounded-none sm:border-0 sm:border-t sm:border-[#eef0f5] sm:bg-transparent sm:p-0" key={paper.id}>
                    <td className="col-span-full min-w-0 px-0 py-0 sm:px-3 sm:py-2">
                      <small className="block text-[9px] text-[#8390a4]">{paper.group}</small>
                      <strong className="mt-0.5 block break-words text-[11px] text-[#374663]">{displayName}</strong>
                    </td>
                    <td className="min-w-0 px-0 py-0 sm:px-3 sm:py-2">
                      <span className="mb-1 block text-[10px] text-[#7a879b] sm:hidden">ราคา</span>
                      <label className="admin-paper-price flex w-full max-w-[125px] items-center gap-[5px] text-[#707d94]">
                        <span>฿</span>
                        <input
                          className="h-10 w-full min-w-0 rounded-md border border-solid border-[#dfe3ed] bg-white px-2 text-sm text-[#394966] shadow-none outline-none focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none sm:h-8 sm:text-[11px]"
                          aria-label={`ราคาของ ${displayName}`}
                          type="number"
                          min="0"
                          value={paper.price}
                          onChange={(event) => setPastPaperCatalog((current) => current.map((item) => item.id === paper.id ? { ...item, price: Math.max(0, Number(event.target.value) || 0) } : item))}
                        />
                      </label>
                    </td>
                    <td className="min-w-0 px-0 py-0 sm:px-3 sm:py-2">
                      <span className="mb-1 block text-[10px] text-[#7a879b] sm:hidden">สถานะ</span>
                      <span className={paper.active ? "schedule-open" : "closed-badge"}>{paper.active ? "เปิดขาย" : "ปิดขาย"}</span>
                    </td>
                    <td className="col-span-full min-w-0 px-0 py-0 sm:px-3 sm:py-2">
                      <span className="mb-1 block text-[10px] text-[#7a879b] sm:hidden">จัดการ</span>
                      <div className="admin-paper-actions flex items-center gap-[5px] whitespace-nowrap">
                        <Button
                          variant="outline"
                          className={`admin-paper-toggle min-h-11 rounded-[9px] font-bold shadow-sm sm:min-h-9 sm:px-3 sm:text-[11px] ${paper.active ? "admin-paper-toggle-close border-[#dcb8cd] bg-[#fff3f9] text-[#9a416f] hover:border-[#bd78a2] hover:bg-[#ffe5f2] hover:text-[#802653]" : "admin-paper-toggle-open border-[#a2d5b8] bg-[#eaf8ef] text-[#116545] hover:border-[#65b88b] hover:bg-[#d7f1e0] hover:text-[#0b5438]"} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d39a8]`}
                          icon={paper.active ? "close" : "check"}
                          ariaLabel={`${paper.active ? "ปิดขาย" : "เปิดขาย"}ข้อสอบเก่า ${displayName}`}
                          onClick={() => setPastPaperCatalog((current) => current.map((item) => item.id === paper.id ? { ...item, active: !item.active } : item))}
                        >
                          {paper.active ? "ปิดขาย" : "เปิดขาย"}
                        </Button>
                        <button
                          type="button"
                          className="admin-paper-delete grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-[#f0dce2] bg-[#fff8f9] text-[#a36572] transition-colors hover:border-[#e9b7c0] hover:bg-[#fff0f2] hover:text-[#a83f55] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d93972] sm:h-[30px] sm:w-[30px]"
                          aria-label={`ลบข้อสอบเก่า ${paper.title || paper.name}`}
                          title={`ลบข้อสอบเก่า ${paper.title || paper.name}`}
                          onClick={() => onRemovePastPaper(paper)}
                        >
                          <Icon name="close" size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              }) : (
                <tr className="block">
                  <td className="admin-paper-empty block px-3 py-[18px] text-center text-[#8491a4] sm:table-cell" colSpan="4">
                    ยังไม่มีรายการข้อสอบเก่า · สามารถเพิ่มรายการได้ด้านล่าง
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="admin-add-paper mt-3 grid min-w-0 grid-cols-1 items-center gap-2 min-[701px]:grid-cols-[minmax(130px,.9fr)_minmax(170px,1.3fr)_110px_auto]">
          <select className={CONTROL_CLASS} aria-label="กลุ่มข้อสอบเก่า" value={newPaperGroup} onChange={(event) => setNewPaperGroup(event.target.value)}>
            {paperGroupOptions.map((group) => <option key={group}>{group}</option>)}
          </select>
          <input className={CONTROL_CLASS} aria-label="ชื่อรายการข้อสอบเก่าใหม่" placeholder="ชื่อข้อสอบเก่าใหม่" value={newPaperName} onChange={(event) => setNewPaperName(event.target.value)} />
          <label className="flex min-w-0 items-center gap-1.5 text-[10px] text-[#7a879b]">
            <span>ราคา</span>
            <input className={CONTROL_CLASS} type="number" min="0" value={newPaperPrice} onChange={(event) => setNewPaperPrice(event.target.value)} />
          </label>
          <Button className="min-h-11 whitespace-nowrap sm:min-h-9 sm:text-[11px]" variant="outline" disabled={!newPaperName.trim()} onClick={onAddPastPaper}>เพิ่มข้อสอบเก่า</Button>
        </div>
        <div className="admin-fee-foot mt-3.5 flex items-start gap-2 border-t border-[#edf0f5] pt-3 text-[10px] leading-[1.55] text-[#79869c]">
          <span>รายการ ราคา และสถานะจะบันทึกอัตโนมัติ</span>
        </div>
      </AdminFormOptionAccordion>

      <AdminFormOptionAccordion
        title="ศูนย์สอบกลาง"
        description="นำเข้า แก้ไข และจัดการสถานะศูนย์สอบ"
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
          onDeactivateCenter={onDeactivateCenter}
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
