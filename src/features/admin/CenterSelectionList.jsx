import { isOnlineCenter } from "../../centers.js";

export function CenterSelectionList({ centerCatalog = [], selectedIds = [], onChange }) {
  const physicalCenters = (centerCatalog || []).filter((center) => center.active !== false && !isOnlineCenter(center));
  const selectedSet = new Set(selectedIds || []);

  function toggle(centerId) {
    if (selectedSet.has(centerId)) {
      onChange(selectedIds.filter((id) => id !== centerId));
    } else {
      onChange([...selectedIds, centerId]);
    }
  }

  return (
    <div className="admin-center-selection grid min-w-0 gap-2 rounded-xl border border-[#e2e8f4] bg-[#f8fafe] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#3d4f70]">
          เลือกแล้ว {physicalCenters.filter((c) => selectedSet.has(c.id)).length} จาก {physicalCenters.length} ศูนย์
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="cursor-pointer rounded-md border border-[#d7e2f6] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1d39a8] hover:bg-[#eef3fc]"
            onClick={() => onChange(physicalCenters.map((c) => c.id))}
          >
            เลือกทั้งหมด
          </button>
          <button
            type="button"
            className="cursor-pointer rounded-md border border-[#d7e2f6] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#5a6782] hover:bg-slate-50"
            onClick={() => onChange([])}
          >
            ล้างทั้งหมด
          </button>
        </div>
      </div>
      <div className="grid max-h-64 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
        {physicalCenters.map((center) => {
          const checked = selectedSet.has(center.id);
          return (
            <label
              key={center.id}
              className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                checked
                  ? "border-[#1d39a8] bg-[#eef3fc] font-semibold text-[#0f1b44]"
                  : "border-[#dce4f5] bg-white text-[#3d4f70] hover:border-[#1d39a8]/50"
              }`}
            >
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-[#1d39a8]"
                checked={checked}
                onChange={() => toggle(center.id)}
              />
              <span className="truncate">{center.name}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
