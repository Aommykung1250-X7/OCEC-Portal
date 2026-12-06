import { Button, Icon } from "../../components/ui/index.jsx";

export function CompetitionPastPaperSection({
  competitionId = "",
  competitionShort = "",
  roundLabel = "",
  matchingPapers = [],
  selectedIds = [],
  savedKnownIdSet = new Set(),
  hasPriorSave = false,
  dirty = false,
  saving = false,
  error = "",
  onTogglePaper,
  onSelectAll,
  onSave,
}) {
  if (!competitionId) return null;
  const selectedSet = new Set(selectedIds);
  const allSelected = matchingPapers.length > 0 && matchingPapers.every((paper) => selectedSet.has(paper.id));

  return (
    <section
      className="admin-competition-past-papers grid min-w-0 gap-4 rounded-xl border border-[#e2e8f4] bg-[#f9fbff] p-4"
      aria-label="ข้อสอบเก่า"
      data-past-papers-section={competitionId}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e8eef8] pb-3">
        <div className="min-w-0 flex-1">
          <p className="eyebrow m-0">
            ข้อสอบเก่าประจำรอบ · {competitionShort || competitionId.toUpperCase()}{roundLabel ? ` · ${roundLabel}` : ""}
          </p>
          <h4 className="m-0 mt-1 text-sm font-bold text-[#1d39a8]">
            4. ข้อสอบเก่าประจำรอบนี้{roundLabel ? ` (${roundLabel})` : ""}
          </h4>
          <p className="m-0 mt-1 text-xs leading-relaxed text-[#5a6782]">
            ดึงชื่อและราคาจากแค็ตตาล็อกในหน้า “ข้อมูลตัวเลือกในแบบฟอร์ม” อัตโนมัติ (การติ๊กออกมีผลกับใบสมัครใหม่ ยอดและประวัติการซื้อเดิมคงอยู่)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full border border-[#c9d8f5] bg-[#eef3fc] px-3 py-1 text-xs font-bold text-[#1d39a8]">
            เลือกแล้ว {selectedIds.length} จาก {matchingPapers.length} รายการ
          </span>
          <Button
            type="button"
            variant="outline"
            icon="check"
            className="min-h-10 sm:min-h-9 sm:text-xs"
            disabled={!matchingPapers.length || allSelected || saving}
            onClick={onSelectAll}
          >
            เลือกทั้งหมด
          </Button>
        </div>
      </div>

      {matchingPapers.length ? (
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          {matchingPapers.map((paper) => {
            const checked = selectedSet.has(paper.id);
            const isNewSinceLastSave = hasPriorSave && !savedKnownIdSet.has(paper.id);
            const title = paper.title || paper.name;
            return (
              <label
                key={paper.id}
                className={`flex min-h-12 min-w-0 cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 transition-colors ${
                  checked
                    ? "border-[#1d39a8] bg-[#f4f7fe]"
                    : "border-[#e2e8f4] bg-[#fafbfe] hover:border-[#c9d8f5]"
                }`}
              >
                <span className="flex min-w-0 flex-1 items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-[#1d39a8]"
                    checked={checked}
                    disabled={saving}
                    onChange={() => onTogglePaper(paper.id)}
                  />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <strong className="break-words text-sm font-semibold text-[#0f1b44]">{title}</strong>
                      {isNewSinceLastSave ? (
                        <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          รายการใหม่
                        </span>
                      ) : null}
                    </span>
                    {paper.detail ? (
                      <small className="break-words text-xs text-[#5a6782]">{paper.detail}</small>
                    ) : null}
                  </span>
                </span>
                <strong className="shrink-0 whitespace-nowrap text-sm font-bold text-[#1d39a8]">
                  ฿{Number(paper.price || 0).toLocaleString()}
                </strong>
              </label>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-[#dce4f5] bg-[#f8fafe] p-4 text-xs text-[#5a6782]">
          <Icon name="book" size={16} className="shrink-0 text-[#1d39a8]" />
          <span>
            ยังไม่มีข้อสอบเก่าสำหรับ {competitionShort || competitionId.toUpperCase()} ในแค็ตตาล็อก · สามารถเพิ่มได้ที่หน้า “ข้อมูลตัวเลือกในแบบฟอร์ม”
          </span>
        </div>
      )}

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800" role="alert">
          {error}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e8eef8] pt-3">
        <span className="text-xs text-[#5a6782]">
          {dirty
            ? "มีการเปลี่ยนแปลงรายการข้อสอบเก่าที่ยังไม่ได้บันทึก"
            : hasPriorSave
              ? "บันทึกการตั้งค่าข้อสอบเก่าแล้ว"
              : "ค่าเริ่มต้นเลือกข้อสอบเก่าที่ตรงกันทั้งหมด · กดบันทึกเพื่อยืนยันรายการเปิดขาย"}
        </span>
        <Button
          type="button"
          icon="check"
          disabled={saving || !matchingPapers.length}
          onClick={onSave}
        >
          {saving ? "กำลังบันทึกข้อสอบเก่า…" : "บันทึกข้อสอบเก่า"}
        </Button>
      </div>
    </section>
  );
}
